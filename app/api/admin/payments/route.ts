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
import {
  createNotification,
  recordMembershipTransition,
} from '@/lib/notifications/server-notifications';
import {
  enqueueFeeWaiverEmail,
  enqueuePaymentDecisionEmail,
  enqueueTicketIssuedEmail,
} from '@/lib/notifications/email-workflows';
import {
  CANCELLED_NOTE_PREFIX,
  getEffectiveMembershipPaymentStatus,
  isWaivedMembershipPayment,
  normalizeOrderPayment,
} from '@/lib/payments/helpers';
import { appendFinancialLedgerEntry } from '@/lib/payments/ledger';
import { sanitizeStorageObjectPath } from '@/lib/security/input';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const waiveMembershipFeeSchema = z.object({
  kind: z.literal('membership').optional().default('membership'),
  action: z.literal('waive_membership_fee'),
  targetId: z.string().uuid().optional(),
  membershipPaymentId: z.string().uuid().optional(),
  userId: z.string().min(1).max(160).optional(),
  purpose: z.enum(['activation', 'renewal']).optional(),
  originalAmount: z.number().min(0).max(1000000).optional(),
  reason: z.string().trim().min(5, 'Waiver reason must be at least 5 characters.').max(600),
  confirmed: z.literal(true),
});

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

    // Super-Admin-Only Administrative Membership Fee Waiver / Bypass
    if (body && typeof body === 'object' && body.action === 'waive_membership_fee') {
      if (ctx.role !== 'super_admin') {
        await logUnauthorizedAccess({
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          resource: '/api/admin/payments (waive_membership_fee)',
          reason: `Non-Super Admin role (${ctx.role}) attempted administrative fee waiver`,
        });
        return NextResponse.json(
          { error: 'Only Super Admin may waive or bypass membership fees.' },
          { status: 403 }
        );
      }

      const waivedParsed = waiveMembershipFeeSchema.safeParse(body);
      if (!waivedParsed.success) {
        return NextResponse.json(
          {
            error:
              waivedParsed.error.issues[0]?.message ||
              'Provide a valid waiver reason (min 5 characters) and confirm the waiver.',
          },
          { status: 400 }
        );
      }

      const d = waivedParsed.data;
      const paymentId = d.membershipPaymentId || d.targetId;
      if (!paymentId && !d.userId) {
        return NextResponse.json(
          { error: 'Specify either a membership payment request or a target member account.' },
          { status: 400 }
        );
      }

      const supabase = getSupabaseAdminClient();
      const nowIso = new Date().toISOString();
      const { data: policyRow } = await supabase
        .from('platform_settings')
        .select('value')
        .eq('key', 'membership_fee_policy')
        .maybeSingle();

      const policy = (policyRow?.value as {
        amount?: number;
        currency?: string;
      } | null) || { amount: 0, currency: 'BDT' };
      const defaultCurrency = (policy.currency || 'BDT').toUpperCase();

      let targetUserId = d.userId || '';
      let targetMembershipId: string | null = null;
      let existingPayment: Record<string, unknown> | null = null;

      if (paymentId) {
        const { data: mp, error: mpErr } = await supabase
          .from('membership_payments')
          .select('*')
          .eq('id', paymentId)
          .maybeSingle();

        if (mpErr || !mp) {
          return NextResponse.json(
            { error: 'Membership payment request not found.' },
            { status: 404 }
          );
        }
        const effStatus = getEffectiveMembershipPaymentStatus(mp);
        if (effStatus === 'verified' || effStatus === 'administratively_waived') {
          return NextResponse.json(
            { error: 'This membership payment is already verified or administratively waived.' },
            { status: 409 }
          );
        }
        existingPayment = mp;
        targetUserId = String(mp.user_id);
        targetMembershipId = (mp.membership_id as string | null) || null;
      }

      const { data: targetProfile } = await supabase
        .from('profiles')
        .select('id, full_name, email')
        .eq('id', targetUserId)
        .maybeSingle();

      if (!targetProfile) {
        return NextResponse.json({ error: 'Target member profile not found.' }, { status: 404 });
      }

      const { data: membershipRow } = targetMembershipId
        ? await supabase.from('memberships').select('*').eq('id', targetMembershipId).maybeSingle()
        : await supabase.from('memberships').select('*').eq('user_id', targetUserId).maybeSingle();

      const originalAmount =
        typeof d.originalAmount === 'number'
          ? d.originalAmount
          : Number(
              existingPayment?.original_amount ??
                existingPayment?.amount ??
                policy.amount ??
                0
            );

      const waiverNote = `Administratively waived by Super Admin: ${d.reason}`;
      let savedPayment: Record<string, unknown> | null = null;

      if (existingPayment) {
        const { data: updated, error: updErr } = await supabase
          .from('membership_payments')
          .update({
            amount: 0,
            original_amount: originalAmount,
            waived_amount: originalAmount,
            transaction_reference: '',
            payer_account_note: '',
            status: 'administratively_waived',
            is_administratively_waived: true,
            waiver_reason: d.reason,
            waived_by: ctx.firebaseUser.uid,
            waived_by_email: ctx.firebaseUser.email,
            waived_at: nowIso,
            verified_by: ctx.firebaseUser.uid,
            verified_at: nowIso,
            verification_notes: waiverNote,
          })
          .eq('id', existingPayment.id)
          .neq('status', 'verified')
          .neq('status', 'administratively_waived')
          .select('*')
          .maybeSingle();

        if (updErr) {
          if (updErr.code === '42703' || updErr.code === '23514') {
            return NextResponse.json(
              {
                error:
                  'Database migration 0010_oriva_master_polish.sql must be applied in Supabase SQL Editor before issuing administrative fee waivers.',
              },
              { status: 503 }
            );
          }
          return NextResponse.json(
            { error: 'Unable to record administrative fee waiver.' },
            { status: 500 }
          );
        }
        if (!updated) {
          return NextResponse.json(
            { error: 'This membership payment is already verified or administratively waived.' },
            { status: 409 }
          );
        }
        savedPayment = updated;
      } else {
        const purpose =
          d.purpose ||
          (membershipRow?.status === 'pending_renewal' || membershipRow?.status === 'expired'
            ? 'renewal'
            : 'activation');

        const { data: inserted, error: insErr } = await supabase
          .from('membership_payments')
          .insert({
            user_id: targetUserId,
            membership_id: membershipRow?.id || null,
            purpose,
            tier_name: membershipRow?.tier || 'General Member',
            method: 'cash',
            amount: 0,
            original_amount: originalAmount,
            waived_amount: originalAmount,
            currency: defaultCurrency,
            transaction_reference: '',
            payer_account_note: '',
            receipt_path: '',
            status: 'administratively_waived',
            is_administratively_waived: true,
            waiver_reason: d.reason,
            waived_by: ctx.firebaseUser.uid,
            waived_by_email: ctx.firebaseUser.email,
            waived_at: nowIso,
            verified_by: ctx.firebaseUser.uid,
            verified_at: nowIso,
            verification_notes: waiverNote,
            submitted_at: nowIso,
          })
          .select('*')
          .single();

        if (insErr) {
          if (insErr.code === '42703' || insErr.code === '23514') {
            return NextResponse.json(
              {
                error:
                  'Database migration 0010_oriva_master_polish.sql must be applied in Supabase SQL Editor before issuing administrative fee waivers.',
              },
              { status: 503 }
            );
          }
          return NextResponse.json(
            { error: 'Unable to create administrative fee waiver record.' },
            { status: 500 }
          );
        }
        savedPayment = inserted;
      }

      if (membershipRow) {
        const prevStatus = membershipRow.status;
        const nextExpiry = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
        const { error: memUpdErr } = await supabase
          .from('memberships')
          .update({
            status: 'active',
            expires_at: nextExpiry,
            digital_id_status: 'active',
          })
          .eq('id', membershipRow.id);

        if (memUpdErr?.code === '42703') {
          await supabase
            .from('memberships')
            .update({
              status: 'active',
              expires_at: nextExpiry,
            })
            .eq('id', membershipRow.id);
        }

        if (prevStatus !== 'active') {
          await recordMembershipTransition(supabase, {
            userId: targetUserId,
            membershipId: membershipRow.id,
            previousStatus: prevStatus,
            newStatus: 'active',
            actorUserId: ctx.firebaseUser.uid,
            actorEmail: ctx.firebaseUser.email,
            reason: `Membership fee administratively waived: ${d.reason}`,
            adminNote: waiverNote,
          });
        }
      }

      await createNotification(supabase, {
        userId: targetUserId,
        category: 'membership',
        title: 'Membership Fee Administratively Waived',
        body: `Super Admin approved an administrative fee waiver for your ORIVA membership (${d.reason}). Your Digital ORIVA ID is active.`,
        actionHref: '/dashboard/id-card',
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'membership_fee_waived',
        entityType: 'membership_payments',
        entityId: String(savedPayment?.id || targetUserId),
        logCategory: 'security',
        isFinancialProtected: true,
        retentionDays: 365,
        targetSummary: `${targetProfile.full_name} (${membershipRow?.member_code || targetProfile.email})`,
        metadata: {
          user_id: targetUserId,
          member_code: membershipRow?.member_code || null,
          original_amount: originalAmount,
          waived_amount: originalAmount,
          collected_amount: 0,
          currency: String(savedPayment?.currency || defaultCurrency),
          reason: d.reason,
          actor_role: ctx.role,
          mode: existingPayment ? 'existing_request_waived' : 'direct_member_waiver',
        },
      });

      await appendFinancialLedgerEntry(supabase, {
        entryType: 'fee_waiver',
        sourceType: 'membership_payment',
        sourceId: String(savedPayment?.id || targetUserId),
        amount: 0,
        originalAmount,
        currency: String(savedPayment?.currency || defaultCurrency),
        status: 'administratively_waived',
        transactionReference: null,
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        reason: d.reason,
        idempotencyKey: `ledger:fee_waiver:${String(savedPayment?.id || targetUserId)}`,
        metadata: {
          user_id: targetUserId,
          member_code: membershipRow?.member_code || null,
          mode: existingPayment ? 'existing_request_waived' : 'direct_member_waiver',
        },
      });

      await enqueueFeeWaiverEmail(supabase, {
        paymentId: String(savedPayment?.id || targetUserId),
        recipientUserId: targetUserId,
        recipientEmail: targetProfile.email,
        fullName: targetProfile.full_name,
      });

      return NextResponse.json({
        payment: savedPayment,
        status: 'administratively_waived',
      });
    }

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

        const cancelledTickets = tickets.filter((t: { status?: string }) => t.status === 'cancelled');
        const hasExistingTickets = tickets.length > 0;
        let reservedNewCapacity = false;
        let reactivatedCapacity = 0;

        if (!hasExistingTickets) {
          if (!ticketType || ticketType.quantity_sold + orderRow.quantity > ticketType.quantity_total) {
            return NextResponse.json(
              { error: 'Insufficient remaining ticket capacity to approve this order.' },
              { status: 409 }
            );
          }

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
          reservedNewCapacity = true;
        } else if (validTickets.length === 0 && cancelledTickets.length > 0 && ticketType) {
          if (ticketType.quantity_sold + cancelledTickets.length > ticketType.quantity_total) {
            return NextResponse.json(
              { error: 'Insufficient remaining ticket capacity to reactivate cancelled tickets.' },
              { status: 409 }
            );
          }
          const { data: capUpdated, error: capErr } = await supabase
            .from('ticket_types')
            .update({ quantity_sold: ticketType.quantity_sold + cancelledTickets.length })
            .eq('id', ticketType.id)
            .eq('quantity_sold', ticketType.quantity_sold)
            .select('id')
            .maybeSingle();

          if (capErr || !capUpdated) {
            return NextResponse.json(
              {
                error:
                  'Ticket inventory changed concurrently during reactivation. Please refresh and try again.',
              },
              { status: 409 }
            );
          }
          reactivatedCapacity = cancelledTickets.length;
        }

        const releaseReservedCapacity = async () => {
          if (!ticketType) return;
          const delta = reservedNewCapacity ? orderRow.quantity : reactivatedCapacity;
          if (delta > 0) {
            await supabase
              .from('ticket_types')
              .update({ quantity_sold: ticketType.quantity_sold })
              .eq('id', ticketType.id)
              .eq('quantity_sold', ticketType.quantity_sold + delta);
          }
        };

        let effectivePaymentId: string = payment?.id || '';
        if (payment) {
          const { data: verifiedPay, error: payErr } = await supabase
            .from('payments')
            .update({
              status: 'verified',
              verification_notes: trimmedNotes || payment.verification_notes || 'Approved by finance reviewer',
              verified_by: ctx.firebaseUser.uid,
              verified_at: nowIso,
            })
            .eq('id', payment.id)
            .neq('status', 'verified')
            .select('id')
            .maybeSingle();

          if (payErr) {
            await releaseReservedCapacity();
            return NextResponse.json({ error: 'Unable to update payment record.' }, { status: 500 });
          }
          if (!verifiedPay) {
            await releaseReservedCapacity();
            return NextResponse.json(
              { error: 'This payment has already been verified concurrently.' },
              { status: 409 }
            );
          }
        } else {
          const { data: insertedPay, error: insertPayErr } = await supabase
            .from('payments')
            .insert({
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
            })
            .select('id')
            .single();
          if (insertPayErr || !insertedPay) {
            await releaseReservedCapacity();
            return NextResponse.json({ error: 'Unable to record payment approval.' }, { status: 500 });
          }
          effectivePaymentId = insertedPay.id;
        }

        await supabase.from('orders').update({ status: 'verified' }).eq('id', orderRow.id);

        let issuedTickets = tickets;
        if (!hasExistingTickets && ticketType) {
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
            console.error('Admin order approval ticket issuance failed, rolling back:', ticketErr.message);
            await Promise.all([
              releaseReservedCapacity(),
              supabase.from('orders').update({ status: orderRow.status }).eq('id', orderRow.id).eq('status', 'verified'),
              payment
                ? supabase
                    .from('payments')
                    .update({
                      status: payment.status,
                      verification_notes: payment.verification_notes,
                      verified_by: payment.verified_by,
                      verified_at: payment.verified_at,
                    })
                    .eq('id', payment.id)
                    .eq('status', 'verified')
                : effectivePaymentId
                  ? supabase.from('payments').delete().eq('id', effectivePaymentId)
                  : Promise.resolve(),
            ]);
            return NextResponse.json(
              { error: 'QR ticket issuance failed; approval has been rolled back safely. Please retry.' },
              { status: 500 }
            );
          }
          issuedTickets = createdTickets || [];
        } else if (reactivatedCapacity > 0) {
          // Reactivate previously cancelled tickets for this order if re-approved
          await supabase
            .from('tickets')
            .update({ status: 'valid' })
            .eq('order_id', orderRow.id)
            .eq('status', 'cancelled');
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
            payment_id: effectivePaymentId || null,
            tickets_issued: issuedTickets.length,
            notes: trimmedNotes,
          },
        });

        await appendFinancialLedgerEntry(supabase, {
          entryType: 'collected',
          sourceType: 'ticket_order',
          sourceId: orderRow.id,
          amount: Number(payment?.amount ?? orderRow.total_amount ?? 0),
          currency: 'BDT',
          status: 'verified',
          transactionReference: payment?.transaction_reference || `ADMIN-APPROVED-${orderRow.order_number}`,
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          reason: trimmedNotes || 'Approved by finance reviewer',
          idempotencyKey: `ledger:order_collected:${effectivePaymentId || orderRow.id}`,
          metadata: { order_number: orderRow.order_number, tickets_issued: issuedTickets.length },
        });

        await enqueuePaymentDecisionEmail(supabase, {
          paymentId: effectivePaymentId || orderRow.id,
          recipientUserId: orderRow.buyer_user_id,
          recipientEmail: orderRow.buyer_email,
          paymentType: 'ticket_order',
          decision: 'verified',
          referenceLabel: orderRow.order_number || orderRow.id,
        });

        await enqueueTicketIssuedEmail(supabase, {
          orderId: orderRow.id,
          orderNumber: orderRow.order_number || orderRow.id,
          recipientUserId: orderRow.buyer_user_id,
          recipientEmail: orderRow.buyer_email,
          holderName: orderRow.buyer_name || 'Guest',
          ticketCount: issuedTickets.length || orderRow.quantity,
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
          const { data: rejectedPay, error: rejPayErr } = await supabase
            .from('payments')
            .update({
              status: 'rejected',
              verification_notes: trimmedNotes || 'Payment declined by finance reviewer',
              verified_by: ctx.firebaseUser.uid,
              verified_at: nowIso,
            })
            .eq('id', payment.id)
            .neq('status', 'verified')
            .select('id')
            .maybeSingle();

          if (rejPayErr) {
            return NextResponse.json({ error: 'Unable to reject payment record.' }, { status: 500 });
          }
          if (!rejectedPay) {
            return NextResponse.json(
              { error: 'Verified payments cannot be rejected concurrently.' },
              { status: 409 }
            );
          }
        }

        const { data: rejectedOrder } = await supabase
          .from('orders')
          .update({ status: 'rejected' })
          .eq('id', orderRow.id)
          .neq('status', 'verified')
          .select('id')
          .maybeSingle();
        if (!rejectedOrder) {
          return NextResponse.json(
            { error: 'Order was verified concurrently and cannot be rejected.' },
            { status: 409 }
          );
        }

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

        await appendFinancialLedgerEntry(supabase, {
          entryType: 'rejection',
          sourceType: 'ticket_order',
          sourceId: orderRow.id,
          amount: Number(payment?.amount ?? orderRow.total_amount ?? 0),
          currency: 'BDT',
          status: 'rejected',
          transactionReference: payment?.transaction_reference || null,
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          reason: trimmedNotes || 'Payment declined by finance reviewer',
          idempotencyKey: `ledger:order_reject:${payment?.id || orderRow.id}`,
          metadata: { order_number: orderRow.order_number },
        });

        await enqueuePaymentDecisionEmail(supabase, {
          paymentId: String(payment?.id || orderRow.id),
          recipientUserId: orderRow.buyer_user_id,
          recipientEmail: orderRow.buyer_email,
          paymentType: 'ticket_order',
          decision: 'rejected',
          referenceLabel: orderRow.order_number || orderRow.id,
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

        await appendFinancialLedgerEntry(supabase, {
          entryType: orderRow.status === 'verified' ? 'reversal' : 'adjustment',
          sourceType: 'ticket_order',
          sourceId: orderRow.id,
          amount: Number(payment?.amount ?? orderRow.total_amount ?? 0),
          currency: 'BDT',
          status: 'cancelled',
          transactionReference: payment?.transaction_reference || null,
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          reason: trimmedNotes || 'Order request cancelled by finance reviewer',
          idempotencyKey: `ledger:order_cancel:${orderRow.id}`,
          metadata: {
            order_number: orderRow.order_number,
            cancelled_tickets_count: validTickets.length,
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

        const safeOrderReceipt = payment?.receipt_path
          ? sanitizeStorageObjectPath(payment.receipt_path, 300)
          : null;
        if (safeOrderReceipt) {
          await supabase.storage.from('payment-receipts').remove([safeOrderReceipt]);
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

    const currentMpStatus = getEffectiveMembershipPaymentStatus(mp);

    if (action === 'approve') {
      if (currentMpStatus === 'verified' || currentMpStatus === 'administratively_waived') {
        return NextResponse.json(
          { error: 'This membership payment has already been verified or administratively waived.' },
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
        .neq('status', 'verified')
        .neq('status', 'administratively_waived')
        .select('*')
        .maybeSingle();

      if (updErr) {
        return NextResponse.json({ error: 'Unable to approve membership payment.' }, { status: 500 });
      }
      if (!updated) {
        return NextResponse.json(
          { error: 'This membership payment has already been verified or administratively waived.' },
          { status: 409 }
        );
      }

      if (mp.membership_id) {
        const nextExpiry = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
        const { error: memUpdErr } = await supabase
          .from('memberships')
          .update({
            status: 'active',
            expires_at: nextExpiry,
            digital_id_status: 'active',
          })
          .eq('id', mp.membership_id);
        if (memUpdErr?.code === '42703') {
          await supabase
            .from('memberships')
            .update({ status: 'active', expires_at: nextExpiry })
            .eq('id', mp.membership_id);
        }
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

      await appendFinancialLedgerEntry(supabase, {
        entryType: 'collected',
        sourceType: 'membership_payment',
        sourceId: mp.id,
        amount: Number(mp.amount || 0),
        currency: String(mp.currency || 'BDT').toUpperCase(),
        status: 'verified',
        transactionReference: mp.transaction_reference || null,
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        reason: trimmedNotes || 'Approved by finance reviewer',
        idempotencyKey: `ledger:member_pay_verified:${mp.id}`,
        metadata: { purpose: mp.purpose, user_id: mp.user_id },
      });

      const { data: approvedPayerProfile } = await supabase
        .from('profiles')
        .select('email')
        .eq('id', mp.user_id)
        .maybeSingle();

      await enqueuePaymentDecisionEmail(supabase, {
        paymentId: mp.id,
        recipientUserId: mp.user_id,
        recipientEmail: approvedPayerProfile?.email,
        paymentType: 'membership_payment',
        decision: 'verified',
        referenceLabel: mp.transaction_reference || mp.id,
      });

      return NextResponse.json({ payment: updated, status: 'verified' });
    }

    if (action === 'reject') {
      if (currentMpStatus === 'verified' || currentMpStatus === 'administratively_waived') {
        return NextResponse.json(
          { error: 'Verified or administratively waived membership payments cannot be rejected.' },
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
        .neq('status', 'verified')
        .neq('status', 'administratively_waived')
        .select('*')
        .maybeSingle();

      if (updErr) {
        return NextResponse.json({ error: 'Unable to reject membership payment.' }, { status: 500 });
      }
      if (!updated) {
        return NextResponse.json(
          { error: 'Verified or administratively waived membership payments cannot be rejected.' },
          { status: 409 }
        );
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

      await appendFinancialLedgerEntry(supabase, {
        entryType: 'rejection',
        sourceType: 'membership_payment',
        sourceId: mp.id,
        amount: Number(mp.amount || 0),
        currency: String(mp.currency || 'BDT').toUpperCase(),
        status: 'rejected',
        transactionReference: mp.transaction_reference || null,
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        reason: trimmedNotes,
        idempotencyKey: `ledger:member_pay_rejected:${mp.id}`,
        metadata: { purpose: mp.purpose, user_id: mp.user_id },
      });

      const { data: rejectedPayerProfile } = await supabase
        .from('profiles')
        .select('email')
        .eq('id', mp.user_id)
        .maybeSingle();

      await enqueuePaymentDecisionEmail(supabase, {
        paymentId: mp.id,
        recipientUserId: mp.user_id,
        recipientEmail: rejectedPayerProfile?.email,
        paymentType: 'membership_payment',
        decision: 'rejected',
        referenceLabel: mp.transaction_reference || mp.id,
      });

      return NextResponse.json({ payment: updated, status: 'rejected' });
    }

    if (action === 'cancel') {
      if (currentMpStatus === 'verified' || currentMpStatus === 'administratively_waived') {
        return NextResponse.json(
          { error: 'Verified or administratively waived membership payments cannot be cancelled.' },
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
        .neq('status', 'verified')
        .neq('status', 'administratively_waived')
        .select('*')
        .maybeSingle();

      if (updErr) {
        return NextResponse.json({ error: 'Unable to cancel membership payment request.' }, { status: 500 });
      }
      if (!updated) {
        return NextResponse.json(
          { error: 'Verified or administratively waived membership payments cannot be cancelled.' },
          { status: 409 }
        );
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

      await appendFinancialLedgerEntry(supabase, {
        entryType: 'adjustment',
        sourceType: 'membership_payment',
        sourceId: mp.id,
        amount: Number(mp.amount || 0),
        currency: String(mp.currency || 'BDT').toUpperCase(),
        status: 'cancelled',
        transactionReference: mp.transaction_reference || null,
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        reason: trimmedNotes || 'Request cancelled by finance reviewer',
        idempotencyKey: `ledger:member_pay_cancelled:${mp.id}`,
        metadata: { purpose: mp.purpose, user_id: mp.user_id },
      });

      return NextResponse.json({ payment: updated, status: 'cancelled' });
    }

    if (action === 'delete') {
      if (isWaivedMembershipPayment(mp)) {
        return NextResponse.json(
          {
            error:
              'Administratively waived membership fee records are preserved for financial audit integrity.',
          },
          { status: 409 }
        );
      }

      const safeMemberReceipt = mp.receipt_path
        ? sanitizeStorageObjectPath(mp.receipt_path, 300)
        : null;
      if (safeMemberReceipt) {
        await supabase.storage.from('payment-receipts').remove([safeMemberReceipt]);
      }

      const { error: delErr } = await supabase
        .from('membership_payments')
        .delete()
        .eq('id', mp.id)
        .neq('status', 'administratively_waived');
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
