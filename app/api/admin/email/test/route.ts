import { NextRequest, NextResponse } from 'next/server';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import {
  isResendTestSender,
  isTransactionalEmailConfigured,
  renderOrivaEmailTemplate,
  sendTransactionalEmail,
} from '@/lib/integrations/email';
import { checkSharedRateLimit } from '@/lib/rate-limit';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

/**
 * POST /api/admin/email/test
 * Strictly Super Admin-only. Sends a single diagnostic email ONLY to the
 * authenticated Super Admin's own verified email address (never arbitrary recipients).
 */
export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, { requireSuperAdmin: true });
    const rl = await checkSharedRateLimit(`admin_email_test:${ctx.firebaseUser.uid}`, 5, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many test emails requested. Please wait a minute.' },
        {
          status: 429,
          headers: rl.retryAfterSeconds > 0 ? { 'Retry-After': String(rl.retryAfterSeconds) } : undefined,
        }
      );
    }

    const recipient = ctx.firebaseUser.email?.trim();
    if (!recipient) {
      return NextResponse.json(
        { error: 'Your Super Admin account does not have a verified email address.' },
        { status: 400 }
      );
    }

    if (!isTransactionalEmailConfigured()) {
      return NextResponse.json(
        {
          status: 'unconfigured',
          error:
            'RESEND_API_KEY and/or EMAIL_FROM_ADDRESS are not configured on the server.',
        },
        { status: 503 }
      );
    }

    const usingTestSender = isResendTestSender();
    const { html, text } = renderOrivaEmailTemplate({
      heading: 'ORIVA Transactional Email Test',
      bodyParagraphs: [
        'This is a diagnostic test email sent from ORIVA System Health strictly to your verified Super Admin account.',
        usingTestSender
          ? 'Current sender is onboarding@resend.dev (Resend testing mode — delivers only to the Resend account owner email).'
          : 'Current sender is configured with your organization domain.',
        `Requested at: ${new Date().toISOString()}`,
      ],
      ctaLabel: 'Open System Health',
      ctaUrl: undefined,
    });

    const supabase = getSupabaseAdminClient();
    const result = await sendTransactionalEmail(supabase, {
      to: recipient,
      recipientUserId: ctx.firebaseUser.uid,
      templateKey: 'security_alert',
      subject: 'ORIVA — System Health Email Test',
      html,
      text,
      idempotencyKey: `email:admin_test:${ctx.firebaseUser.uid}:${Date.now()}`,
    });

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'admin_test_email_attempted',
      entityType: 'email_delivery_logs',
      entityId: result.messageId || 'none',
      logCategory: 'security',
      metadata: {
        status: result.status,
        provider: result.provider,
        usingTestSender,
      },
    });

    if (result.status !== 'sent') {
      return NextResponse.json(
        {
          status: result.status,
          usingTestSender,
          error: result.error || 'Email delivery test did not succeed.',
        },
        { status: result.status === 'unconfigured' ? 503 : 502 }
      );
    }

    return NextResponse.json({
      status: 'sent',
      provider: result.provider,
      messageId: result.messageId || null,
      usingTestSender,
      note: usingTestSender
        ? 'Delivered via onboarding@resend.dev test sender (account owner only). Verify a domain for member-wide emails.'
        : 'Delivered via configured domain sender.',
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to send test email.' }, { status: 500 });
  }
}
