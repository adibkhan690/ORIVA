import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, logUnauthorizedAccess, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { markGuestCustomerEntitlement } from '@/lib/account-status';
import { createNotification } from '@/lib/notifications/server-notifications';
import {
  enqueuePaymentDecisionEmail,
  enqueueTicketIssuedEmail,
} from '@/lib/notifications/email-workflows';
import { appendFinancialLedgerEntry } from '@/lib/payments/ledger';
import { checkSharedRateLimit } from '@/lib/rate-limit';
import { isValidUuid } from '@/lib/security/input';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const verifySchema = z.object({
  decision: z.enum(['verified', 'rejected']),
  verificationNotes: z.string().max(1000).optional().default(''),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireAuth(req);
    const rl = await checkSharedRateLimit(`payment_verify:${ctx.firebaseUser.uid}`, 40, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many verification requests. Please wait briefly.' },
        {
          status: 429,
          headers: rl.retryAfterSeconds > 0 ? { 'Retry-After': String(rl.retryAfterSeconds) } : undefined,
        }
      );
    }

    const { id } = await context.params;
    if (!isValidUuid(id)) {
      return NextResponse.json({ error: 'Invalid payment identifier.' }, { status: 400 });
    }
    const body = await req.json();
    const parsed = verifySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid verification decision.' }, { status: 400 });
    }

    const isReject = parsed.data.decision === 'rejected';
    const authorized =
      ctx.role === 'super_admin' ||
      ctx.hasPermission('finance.verify') ||
      (isReject ? ctx.hasPermission('finance.reject') : ctx.hasPermission('finance.approve'));

    if (!authorized) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: `/api/payments/${id}/verify`,
        reason: `Missing finance verification permission (${parsed.data.decision})`,
      });
      return NextResponse.json({ error: 'Finance verification access denied.' }, { status: 403 });
    }

    const supabase = getSupabaseAdminClient();
    const { data: payment } = await supabase
      .from('payments')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (!payment) {
      return NextResponse.json({ error: 'Payment record not found.' }, { status: 404 });
    }

    // Prevent duplicate payment verification
    if (payment.status === 'verified') {
      return NextResponse.json(
        { error: 'This payment has already been verified and cannot be verified again.' },
        { status: 409 }
      );
    }

    const { data: order } = await supabase
      .from('orders')
      .select('*')
      .eq('id', payment.order_id)
      .maybeSingle();

    if (!order) {
      return NextResponse.json({ error: 'Associated order not found.' }, { status: 404 });
    }

    const now = new Date().toISOString();

    if (parsed.data.decision === 'rejected') {
      const { data: rejectedRow, error: rejectErr } = await supabase
        .from('payments')
        .update({
          status: 'rejected',
          verification_notes: parsed.data.verificationNotes,
          verified_by: ctx.firebaseUser.uid,
          verified_at: now,
        })
        .eq('id', payment.id)
        .neq('status', 'verified')
        .select('id')
        .maybeSingle();

      if (rejectErr) {
        return NextResponse.json({ error: 'Failed to reject payment.' }, { status: 500 });
      }
      if (!rejectedRow) {
        return NextResponse.json(
          { error: 'This payment has already been verified and cannot be rejected.' },
          { status: 409 }
        );
      }

      await supabase.from('orders').update({ status: 'rejected' }).eq('id', order.id).neq('status', 'verified');

      if (order.buyer_user_id) {
        await createNotification(supabase, {
          userId: order.buyer_user_id,
          category: 'event',
          title: `Ticket Payment Declined (${order.order_number})`,
          body: parsed.data.verificationNotes
            ? `Payment was not verified: ${parsed.data.verificationNotes}`
            : 'Payment could not be verified. Please contact Finance Support.',
          actionHref: '/dashboard/tickets',
        });
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'payment_rejected',
        entityType: 'payments',
        entityId: payment.id,
        logCategory: 'security',
        isFinancialProtected: true,
        retentionDays: 365,
        metadata: {
          order_id: order.id,
          order_number: order.order_number,
          notes: parsed.data.verificationNotes,
        },
      });

      await appendFinancialLedgerEntry(supabase, {
        entryType: 'rejection',
        sourceType: 'ticket_order',
        sourceId: order.id,
        amount: Number(payment.amount || order.total_amount || 0),
        currency: 'BDT',
        status: 'rejected',
        transactionReference: payment.transaction_reference || null,
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        reason: parsed.data.verificationNotes || 'Payment rejected',
        idempotencyKey: `ledger:order_reject:${payment.id}`,
        metadata: { order_number: order.order_number, payment_id: payment.id },
      });

      await enqueuePaymentDecisionEmail(supabase, {
        paymentId: payment.id,
        recipientUserId: order.buyer_user_id,
        recipientEmail: order.buyer_email,
        paymentType: 'ticket_order',
        decision: 'rejected',
        referenceLabel: order.order_number || order.id,
      });

      return NextResponse.json({ status: 'rejected', ticketsIssued: 0 });
    }

    if (order.status === 'cancelled') {
      return NextResponse.json(
        { error: 'Cancelled orders cannot be verified.' },
        { status: 409 }
      );
    }

    // Prevent duplicate ticket issuance
    const { count: existingTicketCount } = await supabase
      .from('tickets')
      .select('*', { count: 'exact', head: true })
      .eq('order_id', order.id);

    if ((existingTicketCount ?? 0) > 0) {
      return NextResponse.json(
        { error: 'Tickets have already been issued for this order.' },
        { status: 409 }
      );
    }

    // Validate capacity remaining
    const { data: ticketType } = await supabase
      .from('ticket_types')
      .select('*')
      .eq('id', order.ticket_type_id)
      .single();

    if (!ticketType || ticketType.quantity_sold + order.quantity > ticketType.quantity_total) {
      return NextResponse.json(
        { error: 'Insufficient remaining ticket capacity to verify this order.' },
        { status: 409 }
      );
    }

    // Atomically claim payment verification so concurrent requests cannot double-verify
    const { data: claimedPayment, error: payUpdateErr } = await supabase
      .from('payments')
      .update({
        status: 'verified',
        verification_notes: parsed.data.verificationNotes,
        verified_by: ctx.firebaseUser.uid,
        verified_at: now,
      })
      .eq('id', payment.id)
      .neq('status', 'verified')
      .select('id')
      .maybeSingle();

    if (payUpdateErr) {
      return NextResponse.json({ error: 'Failed to lock payment verification.' }, { status: 500 });
    }
    if (!claimedPayment) {
      return NextResponse.json(
        { error: 'This payment has already been verified and cannot be verified again.' },
        { status: 409 }
      );
    }

    // Reserve capacity with optimistic locking; rollback payment status if inventory changed concurrently
    const { data: capUpdated, error: capErr } = await supabase
      .from('ticket_types')
      .update({ quantity_sold: ticketType.quantity_sold + order.quantity })
      .eq('id', ticketType.id)
      .eq('quantity_sold', ticketType.quantity_sold)
      .select('id')
      .maybeSingle();

    if (capErr || !capUpdated) {
      await supabase
        .from('payments')
        .update({
          status: payment.status,
          verification_notes: payment.verification_notes,
          verified_by: payment.verified_by,
          verified_at: payment.verified_at,
        })
        .eq('id', payment.id)
        .eq('status', 'verified');
      return NextResponse.json(
        {
          error:
            'Ticket inventory changed concurrently during verification. Please refresh and try again.',
        },
        { status: 409 }
      );
    }

    const { data: updatedOrder, error: orderUpdateErr } = await supabase
      .from('orders')
      .update({ status: 'verified' })
      .eq('id', order.id)
      .neq('status', 'cancelled')
      .select('id')
      .maybeSingle();

    if (orderUpdateErr || !updatedOrder) {
      await Promise.all([
        supabase
          .from('ticket_types')
          .update({ quantity_sold: ticketType.quantity_sold })
          .eq('id', ticketType.id)
          .eq('quantity_sold', ticketType.quantity_sold + order.quantity),
        supabase
          .from('payments')
          .update({
            status: payment.status,
            verification_notes: payment.verification_notes,
            verified_by: payment.verified_by,
            verified_at: payment.verified_at,
          })
          .eq('id', payment.id)
          .eq('status', 'verified'),
      ]);
      return NextResponse.json(
        { error: 'Order status changed concurrently and could not be verified.' },
        { status: orderUpdateErr ? 500 : 409 }
      );
    }

    // Issue unique cryptographic QR tickets
    const ticketsToInsert = Array.from({ length: order.quantity }).map((_, idx) => {
      const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
      const ticketNumber = `ORV-TKT-${new Date().getUTCFullYear()}-${rand}-${idx + 1}`;
      const qrToken = `ORVQR-${crypto.randomBytes(16).toString('hex')}`;
      return {
        ticket_number: ticketNumber,
        qr_token: qrToken,
        order_id: order.id,
        event_id: order.event_id,
        ticket_type_id: order.ticket_type_id,
        holder_user_id: order.buyer_user_id,
        holder_name: order.buyer_name,
        holder_email: order.buyer_email,
        status: 'valid',
      };
    });

    const { data: issuedTickets, error: ticketErr } = await supabase
      .from('tickets')
      .insert(ticketsToInsert)
      .select('*');

    if (ticketErr) {
      console.error('Ticket issuance failed, running compensating rollback:', ticketErr.message);
      await Promise.all([
        supabase
          .from('ticket_types')
          .update({ quantity_sold: ticketType.quantity_sold })
          .eq('id', ticketType.id)
          .eq('quantity_sold', ticketType.quantity_sold + order.quantity),
        supabase.from('orders').update({ status: order.status }).eq('id', order.id).eq('status', 'verified'),
        supabase
          .from('payments')
          .update({
            status: payment.status,
            verification_notes: payment.verification_notes,
            verified_by: payment.verified_by,
            verified_at: payment.verified_at,
          })
          .eq('id', payment.id)
          .eq('status', 'verified'),
      ]);
      return NextResponse.json(
        { error: 'Ticket issuance failed; verification has been rolled back safely. Please retry.' },
        { status: 500 }
      );
    }

    await markGuestCustomerEntitlement(supabase, {
      userId: order.buyer_user_id,
      email: order.buyer_email,
      fullName: order.buyer_name,
      phone: order.buyer_phone || '',
    });

    if (order.buyer_user_id) {
      await createNotification(supabase, {
        userId: order.buyer_user_id,
        category: 'event',
        title: `Event Tickets Issued (${order.order_number})`,
        body: `${issuedTickets?.length || order.quantity} QR pass(es) verified and ready in Event Passes.`,
        actionHref: '/dashboard/tickets',
      });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'payment_verified_and_tickets_issued',
      entityType: 'payments',
      entityId: payment.id,
      logCategory: 'security',
      isFinancialProtected: true,
      retentionDays: 365,
      metadata: {
        order_id: order.id,
        order_number: order.order_number,
        tickets_issued: issuedTickets?.length || 0,
      },
    });

    await appendFinancialLedgerEntry(supabase, {
      entryType: 'collected',
      sourceType: 'ticket_order',
      sourceId: order.id,
      amount: Number(payment.amount || order.total_amount || 0),
      currency: 'BDT',
      status: 'verified',
      transactionReference: payment.transaction_reference || null,
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      reason: parsed.data.verificationNotes || 'Payment verified and tickets issued',
      idempotencyKey: `ledger:order_collected:${payment.id}`,
      metadata: {
        order_number: order.order_number,
        payment_id: payment.id,
        tickets_issued: issuedTickets?.length || order.quantity,
      },
    });

    await enqueuePaymentDecisionEmail(supabase, {
      paymentId: payment.id,
      recipientUserId: order.buyer_user_id,
      recipientEmail: order.buyer_email,
      paymentType: 'ticket_order',
      decision: 'verified',
      referenceLabel: order.order_number || order.id,
    });

    await enqueueTicketIssuedEmail(supabase, {
      orderId: order.id,
      orderNumber: order.order_number || order.id,
      recipientUserId: order.buyer_user_id,
      recipientEmail: order.buyer_email,
      holderName: order.buyer_name || 'Guest',
      ticketCount: issuedTickets?.length || order.quantity,
    });

    return NextResponse.json({
      status: 'verified',
      tickets: issuedTickets || [],
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('Verify payment error:', err);
    return NextResponse.json({ error: 'Server error during payment verification.' }, { status: 500 });
  }
}
