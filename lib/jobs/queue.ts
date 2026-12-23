import type { SupabaseClient } from '@supabase/supabase-js';
import { sendTransactionalEmail, type EmailTemplateKey } from '@/lib/integrations/email';

export type BackgroundJobType = 'send_email' | 'audit_digest' | 'reminder_dispatch';

export interface EnqueueJobInput {
  jobType: BackgroundJobType;
  payload: Record<string, unknown>;
  idempotencyKey?: string;
  maxAttempts?: number;
  runAfter?: Date;
}

export async function enqueueBackgroundJob(
  supabase: SupabaseClient,
  input: EnqueueJobInput
): Promise<{ queued: boolean; id?: string; skippedReason?: string }> {
  try {
    const { data, error } = await supabase
      .from('background_jobs')
      .insert({
        job_type: input.jobType,
        payload: input.payload,
        idempotency_key: input.idempotencyKey || null,
        max_attempts: input.maxAttempts ?? 5,
        next_run_at: (input.runAfter || new Date()).toISOString(),
        status: 'pending',
      })
      .select('id')
      .single();

    if (error) {
      if (error.code === '23505') {
        return { queued: false, skippedReason: 'duplicate_idempotency_key' };
      }
      return { queued: false, skippedReason: error.message };
    }
    return { queued: true, id: data?.id };
  } catch (err) {
    return { queued: false, skippedReason: err instanceof Error ? err.message : 'queue_unavailable' };
  }
}

export async function processPendingBackgroundJobs(
  supabase: SupabaseClient,
  batchSize = 20
): Promise<{
  processed: number;
  completed: number;
  failed: number;
  deadLettered: number;
  skipped: number;
  migrationPending?: boolean;
}> {
  const nowIso = new Date().toISOString();
  const { data: jobs, error } = await supabase
    .from('background_jobs')
    .select('*')
    .in('status', ['pending', 'failed'])
    .lte('next_run_at', nowIso)
    .order('next_run_at', { ascending: true })
    .limit(batchSize);

  if (error) {
    return {
      processed: 0,
      completed: 0,
      failed: 0,
      deadLettered: 0,
      skipped: 0,
      migrationPending: true,
    };
  }

  let processed = 0;
  let completed = 0;
  let failed = 0;
  let deadLettered = 0;
  let skipped = 0;

  for (const job of jobs || []) {
    const nextAttempts = Number(job.attempts || 0) + 1;
    const maxAttempts = Number(job.max_attempts || 5);

    // Atomic claim: prevents duplicate execution when cron runs overlap
    const { data: claimed } = await supabase
      .from('background_jobs')
      .update({
        status: 'processing',
        attempts: nextAttempts,
        updated_at: new Date().toISOString(),
      })
      .eq('id', job.id)
      .in('status', ['pending', 'failed'])
      .select('id')
      .maybeSingle();

    if (!claimed) {
      continue;
    }

    processed += 1;
    let completionNote: string | null = null;

    try {
      const payload = (job.payload || {}) as Record<string, unknown>;

      if (job.job_type === 'send_email') {
        const res = await sendTransactionalEmail(supabase, {
          to: String(payload.to || ''),
          subject: String(payload.subject || 'ORIVA Notification'),
          html: String(payload.html || ''),
          text: String(payload.text || ''),
          templateKey: (payload.templateKey as EmailTemplateKey) || 'general_notice',
          idempotencyKey: job.idempotency_key || `job-email-${job.id}`,
          recipientUserId: payload.recipientUserId ? String(payload.recipientUserId) : null,
        });
        if (res.status === 'failed') {
          throw new Error(res.error || 'Transactional email delivery failed');
        }
        if (res.status === 'unconfigured') {
          throw new Error(
            res.error ||
              'Transactional email provider is not configured (RESEND_API_KEY / EMAIL_FROM_ADDRESS).'
          );
        }
        if (res.status === 'skipped') {
          skipped += 1;
          completionNote = 'Skipped due to recipient notification preferences.';
        }
      }

      await supabase
        .from('background_jobs')
        .update({
          status: 'completed',
          last_error: completionNote,
          completed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', job.id);
      if (!completionNote) {
        completed += 1;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Job execution error';
      const isDeadLetter = nextAttempts >= maxAttempts;
      // Exponential backoff: 2, 4, 8, 16... minutes (capped at 60)
      const backoffMinutes = Math.min(60, Math.pow(2, nextAttempts));
      const nextRunAt = new Date(Date.now() + backoffMinutes * 60 * 1000).toISOString();

      await supabase
        .from('background_jobs')
        .update({
          status: isDeadLetter ? 'dead_letter' : 'failed',
          last_error: msg,
          next_run_at: nextRunAt,
          updated_at: new Date().toISOString(),
        })
        .eq('id', job.id);

      if (isDeadLetter) {
        deadLettered += 1;
      } else {
        failed += 1;
      }
    }
  }

  return {
    processed,
    completed,
    failed,
    deadLettered,
    skipped,
  };
}
