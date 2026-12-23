import type { SupabaseClient } from '@supabase/supabase-js';
import { getPublicAppUrl } from '@/lib/env';
import {
  isTransactionalEmailConfigured,
  renderOrivaEmailTemplate,
  type EmailTemplateKey,
} from '@/lib/integrations/email';
import { enqueueBackgroundJob, processBackgroundJobById } from '@/lib/jobs/queue';

const SIMPLE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sanitizeRecipientEmail(email: string | null | undefined): string | null {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean || clean.length > 200 || !SIMPLE_EMAIL_REGEX.test(clean)) {
    return null;
  }
  return clean;
}

function absoluteUrl(path: string): string | undefined {
  const base = getPublicAppUrl();
  if (!base || !/^https?:\/\//i.test(base)) return undefined;
  return `${base.replace(/\/$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
}

async function enqueueWorkflowEmail(
  supabase: SupabaseClient,
  params: {
    to: string | null | undefined;
    recipientUserId?: string | null;
    templateKey: EmailTemplateKey;
    idempotencyKey: string;
    subject: string;
    heading: string;
    bodyParagraphs: string[];
    ctaLabel?: string;
    ctaPath?: string;
  }
) {
  const recipient = sanitizeRecipientEmail(params.to);
  if (!recipient) {
    return { queued: false, skippedReason: 'invalid_recipient_email' };
  }

  const { html, text } = renderOrivaEmailTemplate({
    heading: params.heading,
    bodyParagraphs: params.bodyParagraphs,
    ctaLabel: params.ctaLabel,
    ctaUrl: params.ctaPath ? absoluteUrl(params.ctaPath) : undefined,
  });

  const queued = await enqueueBackgroundJob(supabase, {
    jobType: 'send_email',
    idempotencyKey: params.idempotencyKey,
    payload: {
      to: recipient,
      recipientUserId: params.recipientUserId || null,
      templateKey: params.templateKey,
      subject: params.subject,
      html,
      text,
    },
  });

  // Duplicate idempotency key or queue unavailable — never trigger duplicate delivery.
  if (!queued.queued || !queued.id) {
    return queued;
  }

  // Event-driven immediate dispatch so transactional emails do not wait for the daily Hobby cron.
  // If credentials are absent, keep the job queued as `pending` for recovery once configured.
  if (isTransactionalEmailConfigured()) {
    try {
      const dispatch = await processBackgroundJobById(supabase, queued.id);
      return { ...queued, dispatchOutcome: dispatch.outcome };
    } catch {
      // Leave persisted job in `failed`/`pending` for daily /api/cron/jobs recovery.
      return { ...queued, dispatchOutcome: 'deferred_to_cron' as const };
    }
  }

  return { ...queued, dispatchOutcome: 'queued_unconfigured' as const };
}

export function enqueueApplicationReceivedEmail(
  supabase: SupabaseClient,
  params: {
    applicationId: string;
    recipientUserId: string;
    recipientEmail: string | null | undefined;
    applicantName: string;
  }
) {
  return enqueueWorkflowEmail(supabase, {
    to: params.recipientEmail,
    recipientUserId: params.recipientUserId,
    templateKey: 'application_update',
    idempotencyKey: `email:app_received:${params.applicationId}`,
    subject: 'ORIVA — Membership Application Received',
    heading: 'We received your membership application',
    bodyParagraphs: [
      `Hello ${params.applicantName || 'Applicant'},`,
      'Thank you for applying to ORIVA. Your application has been received and queued for review by our team.',
      'You will receive another update once a review decision is finalized.',
    ],
    ctaLabel: 'View Application Status',
    ctaPath: '/dashboard/membership',
  });
}

export function enqueueApplicationDecisionEmail(
  supabase: SupabaseClient,
  params: {
    applicationId: string;
    recipientUserId: string;
    recipientEmail: string | null | undefined;
    applicantName: string;
    decision: 'approved' | 'rejected';
    departmentName?: string;
    memberCode?: string;
  }
) {
  const isApproved = params.decision === 'approved';
  return enqueueWorkflowEmail(supabase, {
    to: params.recipientEmail,
    recipientUserId: params.recipientUserId,
    templateKey: 'application_update',
    idempotencyKey: `email:app_${params.decision}:${params.applicationId}`,
    subject: isApproved
      ? 'ORIVA — Membership Application Approved'
      : 'ORIVA — Membership Application Update',
    heading: isApproved
      ? 'Your ORIVA membership is approved'
      : 'Update on your membership application',
    bodyParagraphs: isApproved
      ? [
          `Hello ${params.applicantName || 'Member'},`,
          `Congratulations! Your membership application has been approved${params.departmentName ? ` for ${params.departmentName}` : ''}.`,
          params.memberCode
            ? `Your Digital ORIVA ID code is ${params.memberCode}. Sign in to view your membership status and next steps.`
            : 'Sign in to your ORIVA dashboard to view your membership details and next steps.',
        ]
      : [
          `Hello ${params.applicantName || 'Applicant'},`,
          'Thank you for your interest in ORIVA. Your membership application was not approved during this review cycle.',
          'Sign in to your dashboard to view your application record or future recruitment openings.',
        ],
    ctaLabel: isApproved ? 'Open Member Dashboard' : 'View Membership Page',
    ctaPath: isApproved ? '/dashboard' : '/dashboard/membership',
  });
}

export function enqueuePaymentSubmittedEmail(
  supabase: SupabaseClient,
  params: {
    paymentId: string;
    recipientUserId?: string | null;
    recipientEmail: string | null | undefined;
    paymentType: 'ticket_order' | 'membership_payment';
    referenceLabel: string;
    amount: number;
    currency?: string;
  }
) {
  const currency = (params.currency || 'BDT').toUpperCase();
  const isTicket = params.paymentType === 'ticket_order';
  return enqueueWorkflowEmail(supabase, {
    to: params.recipientEmail,
    recipientUserId: params.recipientUserId,
    templateKey: 'payment_update',
    idempotencyKey: `email:pay_submitted:${params.paymentType}:${params.paymentId}`,
    subject: isTicket
      ? `ORIVA — Payment Submitted (${params.referenceLabel})`
      : 'ORIVA — Membership Fee Submission Received',
    heading: 'Payment submission received',
    bodyParagraphs: [
      `We received your ${isTicket ? 'event order' : 'membership fee'} payment submission of ${currency} ${Number(params.amount || 0).toFixed(2)}.`,
      `Reference: ${params.referenceLabel}.`,
      'Our Finance team will verify your submission and send an update once reviewed. No sensitive receipt attachments are included in this email.',
    ],
    ctaLabel: isTicket ? 'View Event Passes' : 'View Membership Status',
    ctaPath: isTicket ? '/dashboard/tickets' : '/dashboard/membership',
  });
}

export function enqueuePaymentDecisionEmail(
  supabase: SupabaseClient,
  params: {
    paymentId: string;
    recipientUserId?: string | null;
    recipientEmail: string | null | undefined;
    paymentType: 'ticket_order' | 'membership_payment';
    decision: 'verified' | 'rejected';
    referenceLabel: string;
  }
) {
  const isVerified = params.decision === 'verified';
  const isTicket = params.paymentType === 'ticket_order';
  return enqueueWorkflowEmail(supabase, {
    to: params.recipientEmail,
    recipientUserId: params.recipientUserId,
    templateKey: 'payment_update',
    idempotencyKey: `email:pay_${params.decision}:${params.paymentType}:${params.paymentId}`,
    subject: isVerified
      ? `ORIVA — Payment Approved (${params.referenceLabel})`
      : `ORIVA — Payment Declined (${params.referenceLabel})`,
    heading: isVerified ? 'Your payment has been verified' : 'Your payment could not be verified',
    bodyParagraphs: isVerified
      ? [
          `Your ${isTicket ? 'event order' : 'membership fee'} payment (${params.referenceLabel}) has been approved by ORIVA Finance.`,
          isTicket
            ? 'Your event passes are now being issued and available in your dashboard.'
            : 'Your membership standing and Digital ORIVA ID validity have been updated.',
        ]
      : [
          `Your ${isTicket ? 'event order' : 'membership fee'} payment (${params.referenceLabel}) was not approved.`,
          'Please sign in to review your payment status or contact ORIVA support if you need assistance.',
        ],
    ctaLabel: isTicket ? 'Open Event Passes' : 'Open Digital ID',
    ctaPath: isTicket ? '/dashboard/tickets' : '/dashboard/id-card',
  });
}

export function enqueueTicketIssuedEmail(
  supabase: SupabaseClient,
  params: {
    orderId: string;
    orderNumber: string;
    recipientUserId?: string | null;
    recipientEmail: string | null | undefined;
    holderName: string;
    ticketCount: number;
  }
) {
  return enqueueWorkflowEmail(supabase, {
    to: params.recipientEmail,
    recipientUserId: params.recipientUserId,
    templateKey: 'ticket_issued',
    idempotencyKey: `email:ticket_issued:${params.orderId}`,
    subject: `ORIVA — Event Tickets Issued (${params.orderNumber})`,
    heading: 'Your event tickets are ready',
    bodyParagraphs: [
      `Hello ${params.holderName || 'Guest'},`,
      `${params.ticketCount} QR event pass(es) for order ${params.orderNumber} have been verified and issued.`,
      'Sign in or look up your order using your order reference to access your passes.',
    ],
    ctaLabel: 'View Event Passes',
    ctaPath: '/dashboard/tickets',
  });
}

export function enqueueFeeWaiverEmail(
  supabase: SupabaseClient,
  params: {
    paymentId: string;
    recipientUserId: string;
    recipientEmail: string | null | undefined;
    fullName?: string | null;
  }
) {
  return enqueueWorkflowEmail(supabase, {
    to: params.recipientEmail,
    recipientUserId: params.recipientUserId,
    templateKey: 'payment_update',
    idempotencyKey: `email:fee_waiver:${params.paymentId}`,
    subject: 'ORIVA — Membership Fee Administratively Waived',
    heading: 'Your membership fee has been waived',
    bodyParagraphs: [
      `Hello ${params.fullName || 'Member'},`,
      'ORIVA Super Admin has approved an administrative fee waiver for your membership standing.',
      'Your Digital ORIVA ID is now active. Sign in to view your membership status.',
    ],
    ctaLabel: 'Open Digital ID',
    ctaPath: '/dashboard/id-card',
  });
}

/**
 * Mandatory account status notification (cannot be disabled by optional email preferences).
 */
export function enqueueAccountStatusEmail(
  supabase: SupabaseClient,
  params: {
    userId: string;
    recipientEmail: string | null | undefined;
    fullName?: string | null;
    action: 'suspend' | 'reinstate';
    effectiveAtIso: string;
  }
) {
  const isSuspend = params.action === 'suspend';
  const eventKey = params.effectiveAtIso.slice(0, 16); // minute-level idempotency window
  return enqueueWorkflowEmail(supabase, {
    to: params.recipientEmail,
    recipientUserId: params.userId,
    templateKey: 'account_status_changed',
    idempotencyKey: `email:account_${params.action}:${params.userId}:${eventKey}`,
    subject: isSuspend
      ? 'ORIVA — Important Account Status Update'
      : 'ORIVA — Your Account Has Been Reinstated',
    heading: isSuspend
      ? 'Your ORIVA account access has been suspended'
      : 'Your ORIVA account access is active again',
    bodyParagraphs: isSuspend
      ? [
          `Hello ${params.fullName || 'Member'},`,
          'Your ORIVA account standing has been updated to suspended. Some platform actions and member credentials are paused while this status is in effect.',
          'Sign in to review your account standing or contact ORIVA administration if you have questions. Internal review notes are not included in this email.',
        ]
      : [
          `Hello ${params.fullName || 'Member'},`,
          'Your ORIVA account access has been reinstated and is now active.',
          'You may sign in normally to access your dashboard and member services.',
        ],
    ctaLabel: 'Go to Account Settings',
    ctaPath: '/dashboard/settings',
  });
}
