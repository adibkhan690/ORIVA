import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { verifyFirebaseIdToken } from '@/lib/firebase/server-verify';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { checkRateLimit } from '@/lib/rate-limit';

const createOrderSchema = z.object({
  eventId: z.string().uuid(),
  ticketTypeId: z.string().uuid(),
  quantity: z.number().int().min(1).max(20),
  buyerName: z.string().min(2).max(120),
  buyerEmail: z.string().email().max(160),
  buyerPhone: z.string().max(40).optional().default(''),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const supabase = getSupabaseAdminClient();
    const canViewAll =
      ctx.role === 'super_admin' ||
      ctx.role === 'administrator' ||
      ctx.permissions.includes('verify_payments') ||
      ctx.permissions.includes('manage_events');

    const scope = req.nextUrl.searchParams.get('scope');
    let query = supabase
      .from('orders')
      .select(
        '*, event:events(id, title, slug, start_at, venue_name), ticket_type:ticket_types(id, name, price_amount, currency), payment:payments(*), tickets(*)'
      )
      .order('created_at', { ascending: false });

    if (!canViewAll || scope === 'mine') {
      query = query.eq('buyer_user_id', ctx.firebaseUser.uid);
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ error: 'Unable to fetch orders.' }, { status: 500 });
    }
    return NextResponse.json({ orders: data || [] });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for') || 'unknown';
  const rl = checkRateLimit(`order_create:${ip}`, 20, 60_000);
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Too many order attempts. Please wait a minute.' }, { status: 429 });
  }

  try {
    const body = await req.json();
    const parsed = createOrderSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Please provide valid ticket and attendee details.' },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();

    // Check optional authenticated buyer
    let buyerUserId: string | null = null;
    const authHeader = req.headers.get('authorization') || '';
    if (authHeader.startsWith('Bearer ')) {
      try {
        const fbUser = await verifyFirebaseIdToken(authHeader.slice(7).trim());
        if (fbUser.emailVerified) {
          buyerUserId = fbUser.uid;
        }
      } catch {
        // Ignore invalid optional token for guest checkout
      }
    }

    const [{ data: event }, { data: ticketType }, { data: paymentSettings }] = await Promise.all([
      supabase.from('events').select('*').eq('id', parsed.data.eventId).maybeSingle(),
      supabase.from('ticket_types').select('*').eq('id', parsed.data.ticketTypeId).maybeSingle(),
      supabase.from('platform_settings').select('value').eq('key', 'payment_instructions').maybeSingle(),
    ]);

    if (!event || !event.is_published) {
      return NextResponse.json({ error: 'Event is not open for registration.' }, { status: 404 });
    }

    if (new Date(event.registration_deadline).getTime() < Date.now()) {
      return NextResponse.json({ error: 'Registration deadline for this event has passed.' }, { status: 400 });
    }

    if (!ticketType || ticketType.event_id !== event.id) {
      return NextResponse.json({ error: 'Selected ticket category was not found.' }, { status: 404 });
    }

    if (parsed.data.quantity > ticketType.max_per_order) {
      return NextResponse.json(
        { error: `Maximum ${ticketType.max_per_order} tickets allowed per order for this category.` },
        { status: 400 }
      );
    }

    const remaining = ticketType.quantity_total - ticketType.quantity_sold;
    if (parsed.data.quantity > remaining) {
      return NextResponse.json(
        { error: `Only ${remaining} ticket(s) remaining in this category.` },
        { status: 400 }
      );
    }

    if (ticketType.members_only) {
      if (!buyerUserId) {
        return NextResponse.json(
          { error: 'This ticket category is reserved for active ORIVA members. Please sign in first.' },
          { status: 403 }
        );
      }
      const { data: membership } = await supabase
        .from('memberships')
        .select('status')
        .eq('user_id', buyerUserId)
        .maybeSingle();
      if (!membership || membership.status !== 'active') {
        return NextResponse.json(
          { error: 'An active ORIVA membership is required for this ticket category.' },
          { status: 403 }
        );
      }
    }

    // Calculate total strictly on the server
    const serverTotal = Number((Number(ticketType.price_amount) * parsed.data.quantity).toFixed(2));
    const orderNumber = `ORV-ORD-${new Date().getUTCFullYear()}-${crypto
      .randomBytes(3)
      .toString('hex')
      .toUpperCase()}`;

    const { data: order, error: orderErr } = await supabase
      .from('orders')
      .insert({
        order_number: orderNumber,
        buyer_user_id: buyerUserId,
        buyer_name: parsed.data.buyerName.trim(),
        buyer_email: parsed.data.buyerEmail.trim().toLowerCase(),
        buyer_phone: parsed.data.buyerPhone.trim(),
        event_id: event.id,
        ticket_type_id: ticketType.id,
        quantity: parsed.data.quantity,
        total_amount: serverTotal,
        currency: ticketType.currency,
        status: 'pending_payment',
        is_guest_order: !buyerUserId,
      })
      .select(
        '*, event:events(id, title, slug, start_at, venue_name), ticket_type:ticket_types(id, name, price_amount, currency)'
      )
      .single();

    if (orderErr || !order) {
      return NextResponse.json({ error: 'Unable to create pending order.' }, { status: 500 });
    }

    await writeAuditLog({
      actorUserId: buyerUserId,
      actorEmail: parsed.data.buyerEmail.trim().toLowerCase(),
      action: 'order_created',
      entityType: 'orders',
      entityId: order.id,
      metadata: {
        order_number: orderNumber,
        quantity: parsed.data.quantity,
        total_amount: serverTotal,
        is_guest: !buyerUserId,
      },
    });

    return NextResponse.json(
      {
        order,
        paymentInstructions: paymentSettings?.value || null,
      },
      { status: 201 }
    );
  } catch (err) {
    console.error('Order creation error:', err);
    return NextResponse.json({ error: 'Server error while creating order.' }, { status: 500 });
  }
}
