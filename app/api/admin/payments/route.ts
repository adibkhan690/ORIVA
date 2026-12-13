import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  AuthError,
  logUnauthorizedAccess,
  requireAuth,
  writeAuditLog,
} from '@/lib/auth/server-auth';
import { markGuestCustomerEntitlement } from '@/lib/account-status';
import { createNotification } from '@/lib/notifications/server-notifications';
import {
  CANCELLED_NOTE_PREFIX,
  normalizeOrderPayment,
} from '@/lib/payments/helpers';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const adminPaymentActionSchema = z.object({
  kind: z.enum(['order', 'membership']),
  targetId: z.string().uuid(),
  action: z.enum([
    'approve',
    'reject',
    'cancel',
    'delete',
    'verify_attachment',
    'flag_attachment',
    'reset_attachment',
  ]),
  notes: z.string().max(1000).optional().default(''),
  method: z.enum(['bank_transfer', 'mobile_financial_service', 'cash']).optional().default('cash'),
});

function hasPaymentActionPermission(
  ctx: Awaited<ReturnType<typeof requireAuth>>,
  action: z.infer<typeof adminPaymentActionSchema>['action']
): boolean {
  if (ctx.role === 'super_admin') return true;
  if (ctx.hasPermission('finance.verify') || ctx.hasPermission('verify_payments')) {
    return true;
  }
  switch (action) {
    case 'approve':
      return ctx.hasPermission('finance.approve');
    case 'reject':
    case 'cancel':
      return ctx.hasPermission('finance.reject') || ctx.hasPermission('finance.edit');
    case 'delete':
      return ctx.hasPermission('finance.delete') || ctx.hasPermission('finance.edit');
    case 'verify_attachment':
    case 'flag_attachment':
    case 'reset_attachment':
      return ctx.hasPermission('finance.approve') || ctx.hasPermission('finance.edit');
    default:
      return false;
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const body = await req.json();
    const parsed = adminPaymentActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid payment verification action payload.' },
        { status: 400 }
      );
    }

    const { kind, targetId, action, notes, method } = parsed.data;
    const trimmedNotes = notes.trim();

    if (!hasPaymentActionPermission(ctx, action)) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: `/api/admin/payments (${kind}:${action})`,
        reason: `Missing finance permission for ${action}`,
      });
      return NextResponse.json(
        { error: 'You do not have finance permission for this action.' },
        { status: 403 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const nowIso = new Date().toISOString();

    if (kind === 'order') {
      const { data: orderRow, error: orderErr } = await supabase
        .from('orders')
        .select('*, payment:payments(*), tickets(*)')
        .eq('id', targetId)
        .maybeSingle();

      if (orderErr || !orderRow) {
        return NextResponse.json({ error: 'Order request not found.' }, { status: 404 });
      }

      const payment = normalizeOrderPayment(orderRow.payment);
      const tickets = Array.isArray(orderRow.tickets) ? orderRow.tickets : [];
      const checkedInTickets = tickets.filter((t: { status?: string }) => t.status === 'checked_in');
      const validTickets = tickets.filter((t: { status?: string }) => t.status === 'valid');

      // Attachment verification actions
      if (
        action === 'verify_attachment' ||
        action === 'flag_attachment' ||
        action === 'reset_attachment'
      ) {
        const auditAction =
          action === 'verify_attachment'
            ? 'payment_attachment_verified'
            : action === 'flag_attachment'
              ? 'payment_attachment_flagged'
              : 'payment_attachment_reset';

        await writeAuditLog({
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          action: auditAction,
          entityType: 'orders',
          entityId: orderRow.id,
          logCategory: 'security',
          isFinancialProtected: true,
          retentionDays: 365,
          metadata: {
            order_number: orderRow.order_number,
            payment_id: payment?.id || null,
            receipt_path: payment?.receipt_path || '',
            note: trimmedNotes,
          },
        });

        return NextResponse.json({
          status:
            action === 'verify_attachment'
              ? 'verified'
              : action === 'flag_attachment'
                ? 'flagged'
                : 'unverified',
          attachment_verification: {
            status:
              action === 'verify_attachment'
                ? 'verified'
                : action === 'flag_attachment'
                  ? 'flagged'
                  : 'unverified',
            verifiedByEmail: ctx.firebaseUser.email,
            verifiedAt: nowIso,
            note: trimmedNotes,
          },
        });
      }

      if (action === 'approve') {
        if (orderRow.status === 'verified') {
          return NextResponse.json(
            { error: 'This order is already approved and verified.' },
            { status: 409 }
          );
        }

        const { data: ticketType } = await supabase
          .from('ticket_types')
          .select('*')
          .eq('id', orderRow.ticket_type_id)
          .single();

        const hasExistingTickets = tickets.length > 0;
        if (!hasExistingTickets) {
          if (!ticketType || ticketType.quantity_sold + orderRow.quantity > ticketType.quantity_total) {
            return NextResponse.json(
              { error: 'Insufficient remaining ticket capacity to approve this order.' },
              { status: 409 }
            );
          }
        }

        if (payment) {
          const { error: payErr } = await supabase
            .from('payments')
            .update({
              status: 'verified',
              verification_notes: trimmedNotes || payment.verification_notes || 'Approved by finance reviewer',
              verified_by: ctx.firebaseUser.uid,
              verified_at: nowIso,
            })
            .eq('id', payment.id);

          if (payErr) {
            return NextResponse.json({ error: 'Unable to update payment record.' }, { status: 500 });
          }
        } else {
          const { error: insertPayErr } = await supabase.from('payments').insert({
            order_id: orderRow.id,
            method,
            amount: orderRow.total_amount,
            transaction_reference: `ADMIN-APPROVED-${orderRow.order_number}`,
            payer_account_note: 'Manually approved via Payment Verification desk',
            receipt_path: '',
            status: 'verified',
            verification_notes: trimmedNotes || 'Manually approved by finance reviewer',
            verified_by: ctx.firebaseUser.uid,
            verified_at: nowIso,
            submitted_at: nowIso,
          });
          if (insertPayErr) {
            return NextResponse.json({ error: 'Unable to record payment approval.' }, { status: 500 });
          }
        }

        await supabase.from('orders').update({ status: 'verified' }).eq('id', orderRow.id);

        let issuedTickets = tickets;
        if (!hasExistingTickets && ticketType) {
          const { data: capUpdated, error: capErr } = await supabase
            .from('ticket_types')
            .update({ quantity_sold: ticketType.quantity_sold + orderRow.quantity })
            .eq('id', ticketType.id)
            .eq('quantity_sold', ticketType.quantity_sold)
            .select('id')
            .maybeSingle();

          if (capErr || !capUpdated) {
            return NextResponse.json(
              {
                error:
                  'Ticket inventory changed concurrently during approval. Please refresh and verify remaining capacity.',
              },
              { status: 409 }
            );
          }

          const ticketsToInsert = Array.from({ length: orderRow.quantity }).map((_, idx) => {
            const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
            return {
              ticket_number: `ORV-TKT-${new Date().getUTCFullYear()}-${rand}-${idx + 1}`,
              qr_token: `ORVQR-${crypto.randomBytes(16).toString('hex')}`,
              order_id: orderRow.id,
              event_id: orderRow.event_id,
              ticket_type_id: orderRow.ticket_type_id,
              holder_user_id: orderRow.buyer_user_id,
              holder_name: orderRow.buyer_name,
              holder_email: orderRow.buyer_email,
              status: 'valid',
            };
          });

          const { data: createdTickets, error: ticketErr } = await supabase
            .from('tickets')
            .insert(ticketsToInsert)
            .select('*');

          if (ticketErr) {
            return NextResponse.json(
              { error: 'Order approved, but QR ticket issuance failed.' },
              { status: 500 }
            );
          }
          issuedTickets = createdTickets || [];
        } else if (validTickets.length === 0 && tickets.length > 0) {
          // Reactivate previously cancelled tickets for this order if re-approved
          await supabase
            .from('tickets')
            .update({ status: 'valid' })
            .eq('order_id', orderRow.id)
            .eq('status', 'cancelled');
          if (ticketType) {
            await supabase
              .from('ticket_types')
              .update({ quantity_sold: ticketType.quantity_sold + tickets.length })
              .eq('id', ticketType.id);
          }
        }

        await markGuestCustomerEntitlement(supabase, {
          userId: orderRow.buyer_user_id,
          email: orderRow.buyer_email,
          fullName: orderRow.buyer_name,
          phone: orderRow.buyer_phone || '',
        });

        if (orderRow.buyer_user_id) {
          await createNotification(supabase, {
            userId: orderRow.buyer_user_id,
            category: 'event',
            title: `Event Tickets Issued (${orderRow.order_number})`,
            body: `${issuedTickets.length || orderRow.quantity} QR pass(es) approved and ready in Event Passes.`,
            actionHref: '/dashboard/tickets',
          });
        }

        await writeAuditLog({
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          action: 'payment_verified_and_tickets_issued',
          entityType: 'orders',
          entityId: orderRow.id,
          logCategory: 'security',
          isFinancialProtected: true,
          retentionDays: 365,
          metadata: {
            order_number: orderRow.order_number,
            payment_id: payment?.id || null,
            tickets_issued: issuedTickets.length,
            notes: trimmedNotes,
          },
        });

        return NextResponse.json({ status: 'verified', tickets: issuedTickets });
      }

      if (action === 'reject') {
        if (orderRow.status === 'verified' || checkedInTickets.length > 0) {
          return NextResponse.json(
            { error: 'Verified or checked-in orders cannot be rejected. Cancel the request instead.' },
            { status: 409 }
          );
        }

        if (payment) {
          await supabase
            .from('payments')
            .update({
              status: 'rejected',
              verification_notes: trimmedNotes || 'Payment declined by finance reviewer',
              verified_by: ctx.firebaseUser.uid,
              verified_at: nowIso,
            })
            .eq('id', payment.id);
        }

        await supabase.from('orders').update({ status: 'rejected' }).eq('id', orderRow.id);

        if (orderRow.buyer_user_id) {
          await createNotification(supabase, {
            userId: orderRow.buyer_user_id,
            category: 'event',
            title: `Ticket Payment Declined (${orderRow.order_number})`,
            body: trimmedNotes
              ? `Payment was not verified: ${trimmedNotes}`
              : 'Payment could not be verified. Please contact Finance Support.',
            actionHref: '/dashboard/tickets',
          });
        }

        await writeAuditLog({
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          action: 'payment_rejected',
          entityType: 'orders',
          entityId: orderRow.id,
          logCategory: 'security',
          isFinancialProtected: true,
          retentionDays: 365,
          metadata: {
            order_number: orderRow.order_number,
            payment_id: payment?.id || null,
            notes: trimmedNotes,
          },
        });

        return NextResponse.json({ status: 'rejected' });
      }

      if (action === 'cancel') {
        if (checkedInTickets.length > 0) {
          return NextResponse.json(
            { error: 'Cannot cancel an order after attendees have already checked in.' },
            { status: 409 }
          );
        }

        if (validTickets.length > 0) {
          await supabase
            .from('tickets')
            .update({ status: 'cancelled' })
            .eq('order_id', orderRow.id)
            .eq('status', 'valid');

          const { data: ticketType } = await supabase
            .from('ticket_types')
            .select('id, quantity_sold')
            .eq('id', orderRow.ticket_type_id)
            .maybeSingle();

          if (ticketType) {
            await supabase
              .from('ticket_types')
              .update({ quantity_sold: Math.max(0, ticketType.quantity_sold - validTickets.length) })
              .eq('id', ticketType.id);
          }
        }

        if (payment && payment.status === 'pending') {
          await supabase
            .from('payments')
            .update({
              status: 'rejected',
              verification_notes: trimmedNotes || 'Order request cancelled by finance reviewer',
              verified_by: ctx.firebaseUser.uid,
              verified_at: nowIso,
            })
            .eq('id', payment.id);
        }

        await supabase.from('orders').update({ status: 'cancelled' }).eq('id', orderRow.id);

        if (orderRow.buyer_user_id) {
          await createNotification(supabase, {
            userId: orderRow.buyer_user_id,
            category: 'event',
            title: `Order Request Cancelled (${orderRow.order_number})`,
            body: trimmedNotes || 'Your ticket order request has been cancelled by Finance Operations.',
            actionHref: '/dashboard/tickets',
          });
        }

        await writeAuditLog({
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          action: 'order_request_cancelled',
          entityType: 'orders',
          entityId: orderRow.id,
          logCategory: 'security',
          isFinancialProtected: true,
          retentionDays: 365,
          metadata: {
            order_number: orderRow.order_number,
            cancelled_tickets_count: validTickets.length,
            notes: trimmedNotes,
          },
        });

        return NextResponse.json({ status: 'cancelled', cancelledTickets: validTickets.length });
      }

      if (action === 'delete') {
        if (checkedInTickets.length > 0) {
          return NextResponse.json(
            { error: 'Cannot delete an order that already has checked-in attendees.' },
            { status: 409 }
          );
        }

        if (validTickets.length > 0) {
          const { data: ticketType } = await supabase
            .from('ticket_types')
            .select('id, quantity_sold')
            .eq('id', orderRow.ticket_type_id)
            .maybeSingle();

          if (ticketType) {
            await supabase
              .from('ticket_types')
              .update({ quantity_sold: Math.max(0, ticketType.quantity_sold - validTickets.length) })
              .eq('id', ticketType.id);
          }
        }

        if (tickets.length > 0) {
          const { error: delTicketsErr } = await supabase
            .from('tickets')
            .delete()
            .eq('order_id', orderRow.id);
          if (delTicketsErr) {
            return NextResponse.json(
              { error: 'Unable to remove associated tickets for deletion.' },
              { status: 500 }
            );
          }
        }

        if (payment?.receipt_path && !payment.receipt_path.includes('..')) {
          await supabase.storage.from('payment-receipts').remove([payment.receipt_path]);
        }

        if (payment) {
          await supabase.from('payments').delete().eq('id', payment.id);
        }

        const { error: delOrderErr } = await supabase.from('orders').delete().eq('id', orderRow.id);
        if (delOrderErr) {
          return NextResponse.json({ error: 'Unable to delete order request.' }, { status: 500 });
        }

        await writeAuditLog({
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          action: 'order_request_deleted',
          entityType: 'orders',
          entityId: orderRow.id,
          logCategory: 'security',
          isFinancialProtected: true,
          retentionDays: 365,
          metadata: {
            order_number: orderRow.order_number,
            buyer_email: orderRow.buyer_email,
            total_amount: orderRow.total_amount,
            notes: trimmedNotes,
          },
        });

        return NextResponse.json({ deleted: true });
      }
    }

    // Membership fee payment actions
    const { data: mp, error: mpErr } = await supabase
      .from('membership_payments')
      .select('*')
      .eq('id', targetId)
      .maybeSingle();

    if (mpErr || !mp) {
      return NextResponse.json(
        { error: 'Membership payment request not found.' },
        { status: 404 }
      );
    }

    if (
      action === 'verify_attachment' ||
      action === 'flag_attachment' ||
      action === 'reset_attachment'
    ) {
      const auditAction =
        action === 'verify_attachment'
          ? 'payment_attachment_verified'
          : action === 'flag_attachment'
            ? 'payment_attachment_flagged'
            : 'payment_attachment_reset';

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: auditAction,
        entityType: 'membership_payments',
        entityId: mp.id,
        logCategory: 'security',
        isFinancialProtected: true,
        retentionDays: 365,
        metadata: {
          user_id: mp.user_id,
          transaction_reference: mp.transaction_reference,
          receipt_path: mp.receipt_path || '',
          note: trimmedNotes,
        },
      });

      return NextResponse.json({
        status:
          action === 'verify_attachment'
            ? 'verified'
            : action === 'flag_attachment'
              ? 'flagged'
              : 'unverified',
        attachment_verification: {
          status:
            action === 'verify_attachment'
              ? 'verified'
              : action === 'flag_attachment'
                ? 'flagged'
                : 'unverified',
          verifiedByEmail: ctx.firebaseUser.email,
          verifiedAt: nowIso,
          note: trimmedNotes,
        },
      });
    }

    if (action === 'approve') {
      if (mp.status === 'verified') {
        return NextResponse.json(
          { error: 'This membership payment has already been approved.' },
          { status: 409 }
        );
      }

      const { data: updated, error: updErr } = await supabase
        .from('membership_payments')
        .update({
          status: 'verified',
          verification_notes: trimmedNotes || 'Approved by finance reviewer',
          verified_by: ctx.firebaseUser.uid,
          verified_at: nowIso,
        })
        .eq('id', mp.id)
        .select('*')
        .single();

      if (updErr || !updated) {
        return NextResponse.json({ error: 'Unable to approve membership payment.' }, { status: 500 });
      }

      if (mp.membership_id) {
        const nextExpiry = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
        await supabase
          .from('memberships')
          .update({
            status: 'active',
            expires_at: nextExpiry,
            digital_id_status: 'active',
          })
          .eq('id', mp.membership_id);
      }

      await createNotification(supabase, {
        userId: mp.user_id,
        category: 'membership',
        title: `Membership ${mp.purpose === 'renewal' ? 'Renewal' : 'Activation'} Verified`,
        body: 'Finance has verified your membership fee. Your Digital ORIVA ID is active for another 12 months.',
        actionHref: '/dashboard/id-card',
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'membership_payment_verified',
        entityType: 'membership_payments',
        entityId: mp.id,
        logCategory: 'security',
        isFinancialProtected: true,
        retentionDays: 365,
        metadata: {
          user_id: mp.user_id,
          purpose: mp.purpose,
          amount: mp.amount,
          notes: trimmedNotes,
        },
      });

      return NextResponse.json({ payment: updated, status: 'verified' });
    }

    if (action === 'reject') {
      if (mp.status === 'verified') {
        return NextResponse.json(
          { error: 'Already verified membership payments cannot be rejected.' },
          { status: 409 }
        );
      }
      if (trimmedNotes.length < 3) {
        return NextResponse.json(
          { error: 'Please include a short verification note explaining why payment was rejected.' },
          { status: 400 }
        );
      }

      const { data: updated, error: updErr } = await supabase
        .from('membership_payments')
        .update({
          status: 'rejected',
          verification_notes: trimmedNotes,
          verified_by: ctx.firebaseUser.uid,
          verified_at: nowIso,
        })
        .eq('id', mp.id)
        .select('*')
        .single();

      if (updErr || !updated) {
        return NextResponse.json({ error: 'Unable to reject membership payment.' }, { status: 500 });
      }

      await createNotification(supabase, {
        userId: mp.user_id,
        category: 'membership',
        title: 'Membership Payment Declined',
        body: `Payment could not be verified: ${trimmedNotes}`,
        actionHref: '/dashboard/id-card',
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'membership_payment_rejected',
        entityType: 'membership_payments',
        entityId: mp.id,
        logCategory: 'security',
        isFinancialProtected: true,
        retentionDays: 365,
        metadata: {
          user_id: mp.user_id,
          purpose: mp.purpose,
          amount: mp.amount,
          notes: trimmedNotes,
        },
      });

      return NextResponse.json({ payment: updated, status: 'rejected' });
    }

    if (action === 'cancel') {
      if (mp.status === 'verified') {
        return NextResponse.json(
          { error: 'Already verified membership payments cannot be cancelled.' },
          { status: 409 }
        );
      }

      const cancelNote = `${CANCELLED_NOTE_PREFIX} ${trimmedNotes || 'Request cancelled by finance reviewer.'}`;
      const { data: updated, error: updErr } = await supabase
        .from('membership_payments')
        .update({
          status: 'rejected',
          verification_notes: cancelNote,
          verified_by: ctx.firebaseUser.uid,
          verified_at: nowIso,
        })
        .eq('id', mp.id)
        .select('*')
        .single();

      if (updErr || !updated) {
        return NextResponse.json({ error: 'Unable to cancel membership payment request.' }, { status: 500 });
      }

      await createNotification(supabase, {
        userId: mp.user_id,
        category: 'membership',
        title: 'Membership Fee Request Cancelled',
        body: trimmedNotes || 'Your membership fee payment request was cancelled by Finance Operations.',
        actionHref: '/dashboard/id-card',
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'membership_payment_cancelled',
        entityType: 'membership_payments',
        entityId: mp.id,
        logCategory: 'security',
        isFinancialProtected: true,
        retentionDays: 365,
        metadata: {
          user_id: mp.user_id,
          purpose: mp.purpose,
          amount: mp.amount,
          notes: trimmedNotes,
        },
      });

      return NextResponse.json({ payment: updated, status: 'cancelled' });
    }

    if (action === 'delete') {
      if (mp.receipt_path && !mp.receipt_path.includes('..')) {
        await supabase.storage.from('payment-receipts').remove([mp.receipt_path]);
      }

      const { error: delErr } = await supabase.from('membership_payments').delete().eq('id', mp.id);
      if (delErr) {
        return NextResponse.json(
          { error: 'Unable to delete membership payment request.' },
          { status: 500 }
        );
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'membership_payment_deleted',
        entityType: 'membership_payments',
        entityId: mp.id,
        logCategory: 'security',
        isFinancialProtected: true,
        retentionDays: 365,
        metadata: {
          user_id: mp.user_id,
          purpose: mp.purpose,
          amount: mp.amount,
          transaction_reference: mp.transaction_reference,
          notes: trimmedNotes,
        },
      });

      return NextResponse.json({ deleted: true });
    }

    return NextResponse.json({ error: 'Unsupported action.' }, { status: 400 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('Admin payment management error:', err);
    return NextResponse.json({ error: 'Server error managing payment request.' }, { status: 500 });
  }
}
