import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { markGuestCustomerEntitlement } from '@/lib/account-status';
import { checkSharedRateLimit, getClientIp } from '@/lib/rate-limit';

import {
  extractAttachmentVerificationMap,
  normalizeOrderPayment,
} from '@/lib/payments/helpers';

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
      ctx.hasPermission('finance.view') ||
      ctx.hasPermission('events.manage') ||
      ctx.hasPermission('guests.view');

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

    let attachmentMap = new Map();
    if (canViewAll && scope !== 'mine') {
      const { data: logs } = await supabase
        .from('audit_logs')
        .select('entity_type, entity_id, action, actor_email, metadata, created_at')
        .eq('entity_type', 'orders')
        .in('action', [
          'payment_attachment_verified',
          'payment_attachment_flagged',
          'payment_attachment_reset',
        ])
        .order('created_at', { ascending: false })
        .limit(500);
      if (Array.isArray(logs)) {
        attachmentMap = extractAttachmentVerificationMap(logs);
      }
    }

    const orders = (data || []).map((ord) => {
      const normalizedPayment = normalizeOrderPayment(ord.payment);
      const attachmentVerification = attachmentMap.get(`orders:${ord.id}`) || null;
      return {
        ...ord,
        payment: normalizedPayment
          ? { ...normalizedPayment, attachment_verification: attachmentVerification }
          : null,
        attachment_verification: attachmentVerification,
      };
    });

    return NextResponse.json({ orders });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const rl = await checkSharedRateLimit(`order_create:${ip}`, 20, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many order attempts. Please wait a minute.' },
      {
        status: 429,
        headers: rl.retryAfterSeconds > 0 ? { 'Retry-After': String(rl.retryAfterSeconds) } : undefined,
      }
    );
  }

  try {
    // Enforce authenticated & verified account before creating any ticket order
    const ctx = await requireAuth(req, { requireVerifiedEmail: true });
    const buyerUserId = ctx.firebaseUser.uid;

    const body = await req.json();
    const parsed = createOrderSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Please provide valid ticket and attendee details.' },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();

    const [{ data: event }, { data: ticketType }, { data: paymentSettings }] = await Promise.all([
      supabase.from('events').select('*').eq('id', parsed.data.eventId).maybeSingle(),
      supabase.from('ticket_types').select('*').eq('id', parsed.data.ticketTypeId).maybeSingle(),
      supabase.from('platform_settings').select('value').eq('key', 'payment_instructions').maybeSingle(),
    ]);

    if (!event || !event.is_published) {
      return NextResponse.json({ error: 'Event is not open for registration.' }, { status: 404 });
    }

    if (event.is_cancelled) {
      return NextResponse.json(
        { error: 'This event has been cancelled. Ticket orders are closed.' },
        { status: 400 }
      );
    }

    if (event.ticketing_mode === 'external') {
      return NextResponse.json(
        { error: 'This event sells tickets exclusively via its external ticketing partner.' },
        { status: 400 }
      );
    }

    const nowMs = Date.now();
    if (event.end_at && new Date(event.end_at).getTime() <= nowMs) {
      return NextResponse.json({ error: 'This event has already ended.' }, { status: 400 });
    }

    if (
      event.registration_deadline &&
      new Date(event.registration_deadline).getTime() < nowMs
    ) {
      return NextResponse.json({ error: 'Registration deadline for this event has passed.' }, { status: 400 });
    }

    if (!ticketType || ticketType.event_id !== event.id) {
      return NextResponse.json({ error: 'Selected ticket category was not found.' }, { status: 404 });
    }

    if (ticketType.available_from && new Date(ticketType.available_from).getTime() > nowMs) {
      return NextResponse.json(
        { error: 'Sales for this ticket tier have not opened yet.' },
        { status: 400 }
      );
    }

    if (ticketType.available_until && new Date(ticketType.available_until).getTime() < nowMs) {
      return NextResponse.json(
        { error: 'Sales window for this ticket tier has closed.' },
        { status: 400 }
      );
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

    const buyerEmail = (ctx.profile?.email || ctx.firebaseUser.email || parsed.data.buyerEmail)
      .trim()
      .toLowerCase();

    const { data: order, error: orderErr } = await supabase
      .from('orders')
      .insert({
        order_number: orderNumber,
        buyer_user_id: buyerUserId,
        buyer_name: parsed.data.buyerName.trim(),
        buyer_email: buyerEmail,
        buyer_phone: parsed.data.buyerPhone.trim(),
        event_id: event.id,
        ticket_type_id: ticketType.id,
        quantity: parsed.data.quantity,
        total_amount: serverTotal,
        currency: ticketType.currency,
        status: 'pending_payment',
        is_guest_order: !['member', 'department_head', 'administrator', 'super_admin'].includes(ctx.role),
      })
      .select(
        '*, event:events(id, title, slug, start_at, venue_name), ticket_type:ticket_types(id, name, price_amount, currency)'
      )
      .single();

    if (orderErr || !order) {
      return NextResponse.json({ error: 'Unable to create pending order.' }, { status: 500 });
    }

    await markGuestCustomerEntitlement(supabase, {
      userId: buyerUserId,
      email: buyerEmail,
      fullName: parsed.data.buyerName,
      phone: parsed.data.buyerPhone,
    });

    await writeAuditLog({
      actorUserId: buyerUserId,
      actorEmail: buyerEmail,
      action: 'order_created',
      entityType: 'orders',
      entityId: order.id,
      metadata: {
        order_number: orderNumber,
        quantity: parsed.data.quantity,
        total_amount: serverTotal,
        is_guest: order.is_guest_order,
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
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: 'Please sign in with a verified ORIVA account before purchasing tickets.' },
        { status: err.status }
      );
    }
    console.error('Order creation error:', err);
    return NextResponse.json({ error: 'Server error while creating order.' }, { status: 500 });
  }
}
