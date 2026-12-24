import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyFirebaseIdToken } from '@/lib/firebase/server-verify';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { checkSharedRateLimit, getClientIp } from '@/lib/rate-limit';
import { AuthError, writeAuditLog } from '@/lib/auth/server-auth';
import { markGuestCustomerEntitlement } from '@/lib/account-status';

const lookupSchema = z.object({
  orderNumber: z.string().min(4).max(40),
  email: z.string().email().max(160),
  claim: z.boolean().optional().default(false),
});

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const rl = await checkSharedRateLimit(`order_lookup:${ip}`, 25, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many lookup requests. Try again shortly.' },
      {
        status: 429,
        headers: rl.retryAfterSeconds > 0 ? { 'Retry-After': String(rl.retryAfterSeconds) } : undefined,
      }
    );
  }

  try {
    const body = await req.json();
    const parsed = lookupSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Valid Order Number and Email are required.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const normalizedOrderNo = parsed.data.orderNumber.trim().toUpperCase();

    const { data: order, error } = await supabase
      .from('orders')
      .select(
        '*, event:events(id, title, slug, start_at, venue_name), ticket_type:ticket_types(id, name, price_amount, currency), payment:payments(*), tickets(*)'
      )
      .eq('order_number', normalizedOrderNo)
      .eq('buyer_email', normalizedEmail)
      .maybeSingle();

    if (error || !order) {
      return NextResponse.json(
        { error: 'No matching order found for that Order Number and Email.' },
        { status: 404 }
      );
    }

    const { data: paymentSettings } = await supabase
      .from('platform_settings')
      .select('value')
      .eq('key', 'payment_instructions')
      .maybeSingle();

    // Claim guest purchase after verified Firebase identity check
    if (parsed.data.claim) {
      const authHeader = req.headers.get('authorization') || '';
      if (!authHeader.startsWith('Bearer ')) {
        return NextResponse.json(
          { error: 'Sign in and verify your email before claiming a guest order.' },
          { status: 401 }
        );
      }

      let fbUser;
      try {
        fbUser = await verifyFirebaseIdToken(authHeader.slice(7).trim());
      } catch {
        return NextResponse.json(
          { error: 'Invalid or expired authentication token. Please sign in again.' },
          { status: 401 }
        );
      }
      if (!fbUser.emailVerified) {
        return NextResponse.json(
          { error: 'Please verify your Firebase email address before claiming guest purchases.' },
          { status: 403 }
        );
      }

      if (fbUser.email.toLowerCase() !== normalizedEmail) {
        return NextResponse.json(
          { error: 'Your verified account email must match the order email to claim this purchase.' },
          { status: 403 }
        );
      }

      if (order.buyer_user_id && order.buyer_user_id !== fbUser.uid) {
        return NextResponse.json(
          { error: 'This order is already linked to another ORIVA account.' },
          { status: 409 }
        );
      }

      const now = new Date().toISOString();
      const { data: claimedOrder, error: claimErr } = await supabase
        .from('orders')
        .update({
          buyer_user_id: fbUser.uid,
          is_guest_order: false,
          claimed_at: now,
        })
        .eq('id', order.id)
        .or(`buyer_user_id.is.null,buyer_user_id.eq.${fbUser.uid}`)
        .select('id')
        .maybeSingle();

      if (claimErr || !claimedOrder) {
        return NextResponse.json(
          { error: 'This order could not be claimed because it is already assigned.' },
          { status: 409 }
        );
      }

      await supabase
        .from('tickets')
        .update({ holder_user_id: fbUser.uid })
        .eq('order_id', order.id)
        .or(`holder_user_id.is.null,holder_user_id.eq.${fbUser.uid}`);

      // Assign guest_customer role only if visitor/unset; NEVER downgrade org members
      const { data: roleRow } = await supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', fbUser.uid)
        .maybeSingle();

      if (!roleRow || roleRow.role === 'public_visitor') {
        await supabase.from('user_roles').upsert(
          {
            user_id: fbUser.uid,
            role: 'guest_customer',
          },
          { onConflict: 'user_id' }
        );
      }

      await markGuestCustomerEntitlement(supabase, {
        userId: fbUser.uid,
        email: normalizedEmail,
        fullName: order.buyer_name || fbUser.name || normalizedEmail,
        phone: order.buyer_phone || '',
      });

      await writeAuditLog({
        actorUserId: fbUser.uid,
        actorEmail: fbUser.email,
        action: 'guest_order_claimed',
        entityType: 'orders',
        entityId: order.id,
        metadata: { order_number: order.order_number },
      });

      order.buyer_user_id = fbUser.uid;
      order.is_guest_order = false;
      order.claimed_at = now;
    }

    const stripInternalPaymentFields = (p: unknown) => {
      if (!p || typeof p !== 'object') return p;
      const copy = { ...(p as Record<string, unknown>) };
      delete copy.verified_by;
      return copy;
    };
    const safeOrder = {
      ...order,
      payment: Array.isArray(order.payment)
        ? order.payment.map(stripInternalPaymentFields)
        : stripInternalPaymentFields(order.payment),
    };

    return NextResponse.json({
      order: safeOrder,
      paymentInstructions: paymentSettings?.value || null,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('Order lookup error:', err);
    return NextResponse.json({ error: 'Unable to process order lookup.' }, { status: 500 });
  }
}
