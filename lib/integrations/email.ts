import type { SupabaseClient } from '@supabase/supabase-js';

export type EmailTemplateKey =
  | 'security_alert'
  | 'account_status_changed'
  | 'application_update'
  | 'payment_update'
  | 'event_reminder'
  | 'ticket_issued'
  | 'general_notice';

const MANDATORY_TEMPLATES = new Set<EmailTemplateKey>([
  'security_alert',
  'account_status_changed',
]);

export interface SendEmailInput {
  to: string;
  subject: string;
  html: string;
  text: string;
  templateKey: EmailTemplateKey;
  idempotencyKey?: string;
  recipientUserId?: string | null;
}

export interface SendEmailResult {
  status: 'sent' | 'failed' | 'skipped' | 'unconfigured';
  provider: string;
  messageId?: string;
  error?: string;
}

export function isTransactionalEmailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM_ADDRESS?.trim());
}

export function isResendTestSender(): boolean {
  const fromAddress = process.env.EMAIL_FROM_ADDRESS?.trim().toLowerCase() || '';
  return fromAddress.includes('onboarding@resend.dev');
}

/**
 * Simple branded HTML wrapper matching ORIVA Burgundy/Cream identity.
 */
export function renderOrivaEmailTemplate(params: {
  heading: string;
  bodyParagraphs: string[];
  ctaLabel?: string;
  ctaUrl?: string;
}): { html: string; text: string } {
  const escapeHtml = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const safeHeading = escapeHtml(params.heading);
  const paragraphsHtml = params.bodyParagraphs
    .map((p) => `<p style="margin:0 0 12px;color:#282321;font-size:14px;line-height:1.6;">${escapeHtml(p)}</p>`)
    .join('');

  const safeCtaUrl =
    params.ctaUrl && /^https?:\/\//i.test(params.ctaUrl) ? escapeHtml(params.ctaUrl) : '';
  const ctaHtml =
    params.ctaLabel && safeCtaUrl
      ? `<p style="margin:20px 0 0;"><a href="${safeCtaUrl}" style="display:inline-block;background:#571C2C;color:#F8F4ED;text-decoration:none;padding:10px 18px;border-radius:8px;font-size:13px;font-weight:600;">${escapeHtml(params.ctaLabel)}</a></p>`
      : '';

  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#F8F4ED;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#FFFCF7;border:1px solid #DDD4C6;border-radius:12px;overflow:hidden;">
    <tr><td style="background:#571C2C;padding:18px 24px;color:#F8F4ED;font-size:18px;font-weight:700;letter-spacing:0.04em;">ORIVA</td></tr>
    <tr><td style="padding:24px;">
      <h1 style="margin:0 0 14px;color:#282321;font-size:18px;">${safeHeading}</h1>
      ${paragraphsHtml}
      ${ctaHtml}
    </td></tr>
    <tr><td style="padding:14px 24px;background:#EEE7DD;color:#665E59;font-size:11px;border-top:1px solid #DDD4C6;">Official ORIVA organizational notification. Manage optional email preferences in Account Settings.</td></tr>
  </table></body></html>`;

  const text = [
    'ORIVA',
    params.heading,
    '',
    ...params.bodyParagraphs,
    ...(params.ctaLabel && params.ctaUrl ? ['', `${params.ctaLabel}: ${params.ctaUrl}`] : []),
  ].join('\n');

  return { html, text };
}

/**
 * Provider-agnostic transactional email sender (Resend HTTP API boundary).
 * Never throws or blocks core app operations; logs honest status to email_delivery_logs.
 */
export async function sendTransactionalEmail(
  supabase: SupabaseClient,
  input: SendEmailInput
): Promise<SendEmailResult> {
  const isMandatory = MANDATORY_TEMPLATES.has(input.templateKey);

  // Respect user notification preferences for non-mandatory emails
  if (!isMandatory && input.recipientUserId) {
    try {
      const { data: prefs } = await supabase
        .from('notification_preferences')
        .select('email_enabled, event_reminders, application_updates, payment_updates')
        .eq('user_id', input.recipientUserId)
        .maybeSingle();

      if (prefs) {
        if (!prefs.email_enabled) {
          return { status: 'skipped', provider: 'none' };
        }
        if (input.templateKey === 'event_reminder' && !prefs.event_reminders) {
          return { status: 'skipped', provider: 'none' };
        }
        if (input.templateKey === 'application_update' && !prefs.application_updates) {
          return { status: 'skipped', provider: 'none' };
        }
        if (input.templateKey === 'payment_update' && !prefs.payment_updates) {
          return { status: 'skipped', provider: 'none' };
        }
      }
    } catch {
      // Preferences table may not be migrated yet; proceed safely
    }
  }

  // Idempotency check
  if (input.idempotencyKey) {
    try {
      const { data: existing } = await supabase
        .from('email_delivery_logs')
        .select('status, provider, provider_message_id')
        .eq('idempotency_key', input.idempotencyKey)
        .maybeSingle();
      if (existing && existing.status === 'sent') {
        return {
          status: 'sent',
          provider: existing.provider || 'resend',
          messageId: existing.provider_message_id || undefined,
        };
      }
    } catch {
      // Table may not exist yet
    }
  }

  const apiKey = process.env.RESEND_API_KEY?.trim();
  const fromAddress = process.env.EMAIL_FROM_ADDRESS?.trim();

  if (!apiKey || !fromAddress) {
    await supabase
      .from('email_delivery_logs')
      .upsert(
        {
          idempotency_key: input.idempotencyKey || null,
          template_key: input.templateKey,
          recipient_email: input.to,
          subject: input.subject,
          status: 'unconfigured',
          provider: 'none',
          attempts: 0,
          last_error: 'RESEND_API_KEY or EMAIL_FROM_ADDRESS is not configured.',
        },
        { onConflict: 'idempotency_key' }
      )
      .then(() => undefined, () => undefined);

    return {
      status: 'unconfigured',
      provider: 'none',
      error: 'Transactional email provider credentials are not configured on the server.',
    };
  }

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddress,
        to: [input.to],
        subject: input.subject,
        html: input.html,
        text: input.text,
      }),
      signal: AbortSignal.timeout(5000),
    });

    const json = (await res.json().catch(() => ({}))) as { id?: string; message?: string };

    if (!res.ok) {
      const errMsg = json.message || `Email provider returned HTTP ${res.status}`;
      await supabase
        .from('email_delivery_logs')
        .upsert(
          {
            idempotency_key: input.idempotencyKey || null,
            template_key: input.templateKey,
            recipient_email: input.to,
            subject: input.subject,
            status: 'failed',
            provider: 'resend',
            attempts: 1,
            last_error: errMsg,
          },
          { onConflict: 'idempotency_key' }
        )
        .then(() => undefined, () => undefined);

      return { status: 'failed', provider: 'resend', error: errMsg };
    }

    await supabase
      .from('email_delivery_logs')
      .upsert(
        {
          idempotency_key: input.idempotencyKey || null,
          template_key: input.templateKey,
          recipient_email: input.to,
          subject: input.subject,
          status: 'sent',
          provider: 'resend',
          provider_message_id: json.id || null,
          attempts: 1,
          sent_at: new Date().toISOString(),
        },
        { onConflict: 'idempotency_key' }
      )
      .then(() => undefined, () => undefined);

    return { status: 'sent', provider: 'resend', messageId: json.id };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Network error sending email';
    await supabase
      .from('email_delivery_logs')
      .upsert(
        {
          idempotency_key: input.idempotencyKey || null,
          template_key: input.templateKey,
          recipient_email: input.to,
          subject: input.subject,
          status: 'failed',
          provider: 'resend',
          attempts: 1,
          last_error: errMsg,
        },
        { onConflict: 'idempotency_key' }
      )
      .then(() => undefined, () => undefined);
    return { status: 'failed', provider: 'resend', error: errMsg };
  }
}
