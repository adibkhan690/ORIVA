import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, logUnauthorizedAccess, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { checkSharedRateLimit } from '@/lib/rate-limit';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const checkinSchema = z.object({
  code: z.string().min(4).max(160),
  eventId: z.string().uuid().optional(),
  notes: z.string().max(400).optional().default(''),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const rl = await checkSharedRateLimit(`ticket_checkin:${ctx.firebaseUser.uid}`, 120, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many check-in scans. Please pause briefly.' },
        {
          status: 429,
          headers: rl.retryAfterSeconds > 0 ? { 'Retry-After': String(rl.retryAfterSeconds) } : undefined,
        }
      );
    }
    if (
      ctx.role !== 'super_admin' &&
      !ctx.hasPermission('events.verify') &&
      !ctx.hasPermission('events.manage')
    ) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/tickets/checkin',
        reason: 'Missing events.verify or events.manage permission',
      });
      return NextResponse.json({ error: 'Permission required to verify and check in tickets.' }, { status: 403 });
    }

    const body = await req.json();
    const parsed = checkinSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Provide a valid Ticket Number or QR Token.' }, { status: 400 });
    }

    const code = parsed.data.code.trim();
    const supabase = getSupabaseAdminClient();

    const { data: byNumber } = await supabase
      .from('tickets')
      .select('*, event:events(id, title, start_at), ticket_type:ticket_types(id, name)')
      .eq('ticket_number', code)
      .maybeSingle();

    const ticket =
      byNumber ||
      (
        await supabase
          .from('tickets')
          .select('*, event:events(id, title, start_at), ticket_type:ticket_types(id, name)')
          .eq('qr_token', code)
          .maybeSingle()
      ).data;

    if (!ticket) {
      return NextResponse.json({ error: 'Ticket not recognized in ORIVA registry.' }, { status: 404 });
    }

    if (parsed.data.eventId && ticket.event_id !== parsed.data.eventId) {
      return NextResponse.json(
        { error: 'This ticket belongs to a different event.' },
        { status: 400 }
      );
    }

    if (ticket.status === 'cancelled') {
      return NextResponse.json({ error: 'This ticket has been cancelled and is invalid.' }, { status: 400 });
    }

    if (ticket.status === 'checked_in') {
      return NextResponse.json(
        { error: 'Duplicate scan blocked: Ticket is already checked in.' },
        { status: 409 }
      );
    }

    // Confirm parent order is verified
    const { data: order } = await supabase
      .from('orders')
      .select('status')
      .eq('id', ticket.order_id)
      .single();

    if (!order || order.status !== 'verified') {
      return NextResponse.json(
        { error: 'Ticket order payment is not verified.' },
        { status: 403 }
      );
    }

    const { data: checkinRow, error: checkinErr } = await supabase
      .from('event_checkins')
      .insert({
        ticket_id: ticket.id,
        event_id: ticket.event_id,
        checked_in_by: ctx.firebaseUser.uid,
        notes: parsed.data.notes,
      })
      .select('id')
      .single();

    if (checkinErr || !checkinRow) {
      return NextResponse.json({ error: 'Ticket already checked in.' }, { status: 409 });
    }

    const { data: updatedTicket, error: ticketUpdErr } = await supabase
      .from('tickets')
      .update({ status: 'checked_in' })
      .eq('id', ticket.id)
      .eq('status', 'valid')
      .select('id')
      .maybeSingle();

    if (ticketUpdErr || !updatedTicket) {
      await supabase.from('event_checkins').delete().eq('id', checkinRow.id);
      return NextResponse.json(
        { error: 'Ticket status changed concurrently and could not be checked in.' },
        { status: 409 }
      );
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'ticket_checked_in',
      entityType: 'tickets',
      entityId: ticket.id,
      metadata: { ticket_number: ticket.ticket_number, event_id: ticket.event_id },
    });

    return NextResponse.json({
      checkedIn: true,
      ticket: {
        ...ticket,
        status: 'checked_in',
      },
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Check-in failed.' }, { status: 500 });
  }
}
