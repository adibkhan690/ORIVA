import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, logUnauthorizedAccess, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { createNotification, notifySuperAdmins } from '@/lib/notifications/server-notifications';
import {
  enqueuePaymentDecisionEmail,
  enqueuePaymentSubmittedEmail,
} from '@/lib/notifications/email-workflows';
import {
  extractAttachmentVerificationMap,
  getEffectiveMembershipPaymentStatus,
  isMembershipPaymentRevenueExcluded,
  isWaivedMembershipPayment,
} from '@/lib/payments/helpers';
import { appendFinancialLedgerEntry } from '@/lib/payments/ledger';
import { checkSharedRateLimit } from '@/lib/rate-limit';
import { sanitizeStorageObjectPath } from '@/lib/security/input';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const submitMembershipPaymentSchema = z.object({
  purpose: z.enum(['activation', 'renewal']),
  method: z.enum(['bank_transfer', 'mobile_financial_service', 'cash']),
  transactionReference: z.string().min(2).max(140),
  payerAccountNote: z.string().max(400).optional().default(''),
  receiptPath: z.string().max(300).optional().default(''),
  amount: z.number().min(0).max(1000000).optional(),
});

const reviewMembershipPaymentSchema = z.object({
  id: z.string().uuid(),
  decision: z.enum(['verified', 'rejected']),
  verificationNotes: z.string().max(1000).optional().default(''),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const supabase = getSupabaseAdminClient();

    const isFinanceReviewer =
      ctx.role === 'super_admin' ||
      ctx.hasPermission('finance.view') ||
      ctx.hasPermission('finance.verify');

    const scope = req.nextUrl.searchParams.get('scope');

    const [feePolicyRes, payInstructionsRes, memRes] = await Promise.all([
      supabase.from('platform_settings').select('value').eq('key', 'membership_fee_policy').maybeSingle(),
      supabase.from('platform_settings').select('value').eq('key', 'payment_instructions').maybeSingle(),
      supabase
        .from('memberships')
        .select('id, member_code, status, expires_at, tier')
        .eq('user_id', ctx.firebaseUser.uid)
        .maybeSingle(),
    ]);

    let query = supabase
      .from('membership_payments')
      .select(
        '*, profile:profiles!membership_payments_user_id_fkey(id, full_name, email), membership:memberships(id, member_code, status, expires_at)'
      )
      .order('created_at', { ascending: false });

    if (!isFinanceReviewer || scope === 'mine') {
      query = query.eq('user_id', ctx.firebaseUser.uid);
    }

    const { data, error } = await query;

    if (error) {
      if (error.code === '42P01') {
        return NextResponse.json({
          payments: [],
          membershipFeePolicy: feePolicyRes.data?.value || null,
          paymentInstructions: payInstructionsRes.data?.value || null,
          membership: memRes.data || null,
          isFinanceReviewer,
          migrationPending: true,
        });
      }
      return NextResponse.json({ error: 'Unable to load membership payments.' }, { status: 500 });
    }

    let attachmentMap = new Map();
    if (isFinanceReviewer && scope !== 'mine') {
      const { data: logs } = await supabase
        .from('audit_logs')
        .select('entity_type, entity_id, action, actor_email, metadata, created_at')
        .eq('entity_type', 'membership_payments')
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

    const enrichedPayments = (data || []).map((p) => ({
      ...p,
      effective_status: getEffectiveMembershipPaymentStatus(p),
      attachment_verification: attachmentMap.get(`membership_payments:${p.id}`) || null,
    }));

    const collectedTotal = enrichedPayments
      .filter((p) => !isMembershipPaymentRevenueExcluded(p))
      .reduce((sum, p) => sum + Number(p.amount || 0), 0);
    const pendingTotal = enrichedPayments
      .filter((p) => p.effective_status === 'pending')
      .reduce((sum, p) => sum + Number(p.amount || 0), 0);
    const waivedRows = enrichedPayments.filter((p) => p.effective_status === 'administratively_waived');
    const waivedTotal = waivedRows.reduce(
      (sum, p) => sum + Number(p.waived_amount ?? p.original_amount ?? 0),
      0
    );

    let eligibleMembersForWaiver: {
      user_id: string;
      member_code: string;
      status: string;
      tier: string;
      full_name: string;
      email: string;
    }[] = [];

    if (ctx.role === 'super_admin' && scope !== 'mine') {
      const { data: memList } = await supabase
        .from('memberships')
        .select('user_id, member_code, status, tier, profile:profiles!memberships_user_id_fkey(id, full_name, email)')
        .order('joined_at', { ascending: false })
        .limit(200);

      eligibleMembersForWaiver = (memList || []).map((m) => {
        const profRaw = m.profile as
          | { full_name?: string; email?: string }
          | { full_name?: string; email?: string }[]
          | null;
        const prof = Array.isArray(profRaw) ? profRaw[0] : profRaw;
        return {
          user_id: m.user_id,
          member_code: m.member_code,
          status: m.status,
          tier: m.tier,
          full_name: prof?.full_name || m.member_code,
          email: prof?.email || '',
        };
      });
    }

    return NextResponse.json({
      payments: enrichedPayments,
      summary: {
        collectedTotal,
        pendingTotal,
        waivedCount: waivedRows.length,
        waivedTotal,
      },
      eligibleMembersForWaiver,
      membershipFeePolicy: feePolicyRes.data?.value || null,
      paymentInstructions: payInstructionsRes.data?.value || null,
      membership: memRes.data || null,
      isFinanceReviewer,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error loading membership payments.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const rl = await checkSharedRateLimit(`membership_pay_submit:${ctx.firebaseUser.uid}`, 15, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many membership payment submissions. Please wait briefly.' },
        {
          status: 429,
          headers: rl.retryAfterSeconds > 0 ? { 'Retry-After': String(rl.retryAfterSeconds) } : undefined,
        }
      );
    }
    const body = await req.json();
    const parsed = submitMembershipPaymentSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid membership payment submission.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const [{ data: policyRow }, { data: membership }, { data: approvedApp }] = await Promise.all([
      supabase.from('platform_settings').select('value').eq('key', 'membership_fee_policy').maybeSingle(),
      supabase
        .from('memberships')
        .select('id, status, member_code, tier')
        .eq('user_id', ctx.firebaseUser.uid)
        .maybeSingle(),
      supabase
        .from('membership_applications')
        .select('id, status')
        .eq('applicant_user_id', ctx.firebaseUser.uid)
        .eq('status', 'approved')
        .limit(1)
        .maybeSingle(),
    ]);

    const policy = (policyRow?.value as {
      enabled?: boolean;
      amount?: number;
      currency?: string;
    } | null) || { enabled: false, amount: 0, currency: 'BDT' };

    if (!membership && !approvedApp) {
      return NextResponse.json(
        { error: 'An approved application or active/pending renewal membership is required before fee payment.' },
        { status: 400 }
      );
    }

    const normalizedTxRef = parsed.data.transactionReference.trim();
    const escapedTxRef = normalizedTxRef.replace(/[\\%_]/g, '\\$&');
    const [{ data: dupMemberPays }, { data: dupOrderPays }] = await Promise.all([
      supabase
        .from('membership_payments')
        .select('id, status')
        .ilike('transaction_reference', escapedTxRef)
        .in('status', ['pending', 'verified'])
        .limit(1),
      supabase
        .from('payments')
        .select('id, status')
        .ilike('transaction_reference', escapedTxRef)
        .in('status', ['pending', 'verified'])
        .limit(1),
    ]);

    if ((dupMemberPays && dupMemberPays.length > 0) || (dupOrderPays && dupOrderPays.length > 0)) {
      return NextResponse.json(
        {
          error:
            'This transaction reference has already been used on an active payment submission.',
        },
        { status: 409 }
      );
    }

    let safeReceiptPath = '';
    if (parsed.data.receiptPath && parsed.data.receiptPath.trim().length > 0) {
      const sanitized = sanitizeStorageObjectPath(parsed.data.receiptPath, 300);
      if (!sanitized || !sanitized.startsWith(`${ctx.firebaseUser.uid}/`)) {
        return NextResponse.json(
          { error: 'Invalid membership payment receipt path.' },
          { status: 400 }
        );
      }
      safeReceiptPath = sanitized;
    }

    const policyAmount = Number(policy.amount ?? 0);
    if (policy.enabled && policyAmount <= 0) {
      return NextResponse.json(
        { error: 'Membership fee amount is not configured by Finance yet.' },
        { status: 400 }
      );
    }
    const authoritativeAmount =
      policyAmount > 0 ? policyAmount : Number(parsed.data.amount || 0);
    const currency = (policy.currency || 'BDT').toUpperCase();

    const { data: created, error } = await supabase
      .from('membership_payments')
      .insert({
        user_id: ctx.firebaseUser.uid,
        membership_id: membership?.id || null,
        purpose: parsed.data.purpose,
        tier_name: membership?.tier || 'General Member',
        method: parsed.data.method,
        amount: authoritativeAmount,
        currency,
        transaction_reference: normalizedTxRef,
        payer_account_note: parsed.data.payerAccountNote.trim(),
        receipt_path: safeReceiptPath,
        status: 'pending',
        submitted_at: new Date().toISOString(),
      })
      .select('*')
      .single();

    if (error || !created) {
      return NextResponse.json({ error: 'Unable to submit membership fee payment.' }, { status: 500 });
    }

    await notifySuperAdmins(supabase, {
      category: 'membership',
      title: `Membership Fee Submitted (${parsed.data.purpose})`,
      body: `${ctx.profile?.full_name || ctx.firebaseUser.email} submitted ${currency} ${created.amount} (${parsed.data.transactionReference.trim()}).`,
      actionHref: '/admin/payments',
    });

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'membership_payment_submitted',
      entityType: 'membership_payments',
      entityId: created.id,
      logCategory: 'security',
      isFinancialProtected: true,
      retentionDays: 365,
      metadata: {
        purpose: parsed.data.purpose,
        amount: created.amount,
        currency,
        transaction_reference: parsed.data.transactionReference.trim(),
      },
    });

    await appendFinancialLedgerEntry(supabase, {
      entryType: 'submission',
      sourceType: 'membership_payment',
      sourceId: created.id,
      amount: Number(created.amount || 0),
      currency,
      status: 'pending',
      transactionReference: normalizedTxRef,
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      reason: `Membership ${parsed.data.purpose} payment submitted`,
      idempotencyKey: `ledger:member_pay_submit:${created.id}`,
      metadata: { purpose: parsed.data.purpose, method: parsed.data.method },
    });

    await enqueuePaymentSubmittedEmail(supabase, {
      paymentId: created.id,
      recipientUserId: ctx.firebaseUser.uid,
      recipientEmail: ctx.firebaseUser.email,
      paymentType: 'membership_payment',
      referenceLabel: parsed.data.transactionReference.trim(),
      amount: Number(created.amount || 0),
      currency,
    });

    return NextResponse.json({ payment: created }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error submitting membership payment.' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const rl = await checkSharedRateLimit(`membership_pay_review:${ctx.firebaseUser.uid}`, 40, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many review requests. Please wait briefly.' },
        {
          status: 429,
          headers: rl.retryAfterSeconds > 0 ? { 'Retry-After': String(rl.retryAfterSeconds) } : undefined,
        }
      );
    }
    const body = await req.json();
    const parsed = reviewMembershipPaymentSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid verification payload.' }, { status: 400 });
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
        resource: '/api/membership/payments (PATCH)',
        reason: 'Missing finance verification permission',
      });
      return NextResponse.json({ error: 'Finance verification access denied.' }, { status: 403 });
    }

    if (isReject && parsed.data.verificationNotes.trim().length < 3) {
      return NextResponse.json(
        { error: 'Please include a short verification note explaining why payment was rejected.' },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const { data: existing } = await supabase
      .from('membership_payments')
      .select('*')
      .eq('id', parsed.data.id)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json({ error: 'Membership payment record not found.' }, { status: 404 });
    }

    if (existing.status === 'verified' || isWaivedMembershipPayment(existing)) {
      return NextResponse.json(
        { error: 'This membership payment has already been verified or administratively waived.' },
        { status: 409 }
      );
    }

    const nowIso = new Date().toISOString();
    const { data: updated, error } = await supabase
      .from('membership_payments')
      .update({
        status: parsed.data.decision,
        verification_notes: parsed.data.verificationNotes.trim(),
        verified_by: ctx.firebaseUser.uid,
        verified_at: nowIso,
      })
      .eq('id', existing.id)
      .neq('status', 'verified')
      .select('*')
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: 'Unable to update membership payment status.' }, { status: 500 });
    }
    if (!updated) {
      return NextResponse.json(
        { error: 'This membership payment has already been verified.' },
        { status: 409 }
      );
    }

    if (parsed.data.decision === 'verified' && existing.membership_id) {
      const nextExpiry = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
      const { error: memUpdErr } = await supabase
        .from('memberships')
        .update({
          status: 'active',
          expires_at: nextExpiry,
          digital_id_status: 'active',
        })
        .eq('id', existing.membership_id);
      if (memUpdErr?.code === '42703') {
        await supabase
          .from('memberships')
          .update({ status: 'active', expires_at: nextExpiry })
          .eq('id', existing.membership_id);
      }
    }

    await createNotification(supabase, {
      userId: existing.user_id,
      category: 'membership',
      title:
        parsed.data.decision === 'verified'
          ? `Membership ${existing.purpose === 'renewal' ? 'Renewal' : 'Activation'} Verified`
          : 'Membership Payment Declined',
      body:
        parsed.data.decision === 'verified'
          ? 'Finance has verified your membership fee. Your Digital ORIVA ID is active for another 12 months.'
          : `Payment could not be verified: ${parsed.data.verificationNotes.trim()}`,
      actionHref: '/dashboard/id-card',
    });

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action:
        parsed.data.decision === 'verified'
          ? 'membership_payment_verified'
          : 'membership_payment_rejected',
      entityType: 'membership_payments',
      entityId: existing.id,
      logCategory: 'security',
      isFinancialProtected: true,
      retentionDays: 365,
      metadata: {
        user_id: existing.user_id,
        purpose: existing.purpose,
        amount: existing.amount,
        notes: parsed.data.verificationNotes.trim(),
      },
    });

    await appendFinancialLedgerEntry(supabase, {
      entryType: parsed.data.decision === 'verified' ? 'collected' : 'rejection',
      sourceType: 'membership_payment',
      sourceId: existing.id,
      amount: Number(existing.amount || 0),
      currency: String(existing.currency || 'BDT').toUpperCase(),
      status: parsed.data.decision,
      transactionReference: existing.transaction_reference || null,
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      reason: parsed.data.verificationNotes.trim() || `Membership payment ${parsed.data.decision}`,
      idempotencyKey: `ledger:member_pay_${parsed.data.decision}:${existing.id}`,
      metadata: { purpose: existing.purpose, user_id: existing.user_id },
    });

    const { data: payerProfile } = await supabase
      .from('profiles')
      .select('email')
      .eq('id', existing.user_id)
      .maybeSingle();

    await enqueuePaymentDecisionEmail(supabase, {
      paymentId: existing.id,
      recipientUserId: existing.user_id,
      recipientEmail: payerProfile?.email,
      paymentType: 'membership_payment',
      decision: parsed.data.decision,
      referenceLabel: existing.transaction_reference || existing.id,
    });

    return NextResponse.json({ payment: updated });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error verifying membership payment.' }, { status: 500 });
  }
}
