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

export interface JobExecutionOutcome {
  outcome: 'completed' | 'skipped' | 'failed' | 'dead_lettered' | 'already_claimed';
  error?: string;
}

interface BackgroundJobRow {
  id: string;
  job_type: string;
  payload?: Record<string, unknown> | null;
  idempotency_key?: string | null;
  attempts?: number | null;
  max_attempts?: number | null;
  status?: string;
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

async function claimAndExecuteJob(
  supabase: SupabaseClient,
  job: BackgroundJobRow
): Promise<JobExecutionOutcome> {
  const nextAttempts = Number(job.attempts || 0) + 1;
  const maxAttempts = Number(job.max_attempts || 5);

  // Atomic claim: prevents duplicate execution across event-driven dispatch and daily cron recovery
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
    return { outcome: 'already_claimed' };
  }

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

    return { outcome: completionNote ? 'skipped' : 'completed' };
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

    return {
      outcome: isDeadLetter ? 'dead_lettered' : 'failed',
      error: msg,
    };
  }
}

/**
 * Event-driven immediate execution helper for a newly queued job.
 * Uses the exact same atomic claim, retry backoff, and idempotency protections as cron recovery.
 */
export async function processBackgroundJobById(
  supabase: SupabaseClient,
  jobId: string
): Promise<JobExecutionOutcome> {
  const { data: job, error } = await supabase
    .from('background_jobs')
    .select('*')
    .eq('id', jobId)
    .in('status', ['pending', 'failed'])
    .maybeSingle();

  if (error || !job) {
    return { outcome: 'already_claimed' };
  }

  return claimAndExecuteJob(supabase, job as BackgroundJobRow);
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
    const res = await claimAndExecuteJob(supabase, job as BackgroundJobRow);
    if (res.outcome === 'already_claimed') continue;

    processed += 1;
    if (res.outcome === 'completed') completed += 1;
    else if (res.outcome === 'skipped') skipped += 1;
    else if (res.outcome === 'dead_lettered') deadLettered += 1;
    else if (res.outcome === 'failed') failed += 1;
  }

  return {
    processed,
    completed,
    failed,
    deadLettered,
    skipped,
  };
}
