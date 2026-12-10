import type { SupabaseClient } from '@supabase/supabase-js';
import { classifyAuditEvent, writeAuditLog } from '@/lib/auth/server-auth';
import type { AuditRetentionPolicy } from '@/lib/types';

export const DEFAULT_RETENTION_POLICY: AuditRetentionPolicy = {
  operationalRetentionDays: 7,
  securityRetentionDays: 90,
  protectFinancialLogs: true,
  protectInvestigationLogs: true,
  batchSize: 500,
};

export interface AuditCandidateRow {
  id: string;
  action: string;
  entity_type: string;
  log_category?: string | null;
  is_financial_protected?: boolean | null;
  under_investigation?: boolean | null;
  created_at: string;
}

export function normalizeRetentionPolicy(raw: unknown): AuditRetentionPolicy {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const opDays = Number(obj.operationalRetentionDays);
  const secDays = Number(obj.securityRetentionDays);
  const batch = Number(obj.batchSize);

  return {
    operationalRetentionDays:
      Number.isFinite(opDays) && opDays >= 1 ? Math.min(365, Math.floor(opDays)) : 7,
    securityRetentionDays:
      Number.isFinite(secDays) && secDays >= 90 ? Math.min(3650, Math.floor(secDays)) : 90,
    protectFinancialLogs:
      obj.protectFinancialLogs === undefined ? true : Boolean(obj.protectFinancialLogs),
    protectInvestigationLogs:
      obj.protectInvestigationLogs === undefined ? true : Boolean(obj.protectInvestigationLogs),
    batchSize:
      Number.isFinite(batch) && batch >= 50 ? Math.min(2000, Math.floor(batch)) : 500,
  };
}

export function isAuditLogEligibleForCleanup(
  row: AuditCandidateRow,
  cutoffIso: string
): boolean {
  if (!row.id || !row.created_at) return false;
  if (row.log_category !== 'operational') return false;
  if (row.is_financial_protected) return false;
  if (row.under_investigation) return false;

  // Secondary safety classification guard against mislabeled security/financial rows
  const check = classifyAuditEvent({
    action: row.action,
    entityType: row.entity_type,
  });
  if (check.isFinancialProtected || check.logCategory === 'security') {
    return false;
  }

  return new Date(row.created_at).getTime() < new Date(cutoffIso).getTime();
}

export async function loadRetentionPolicy(
  supabase: SupabaseClient
): Promise<AuditRetentionPolicy> {
  const { data } = await supabase
    .from('platform_settings')
    .select('value')
    .eq('key', 'audit_retention_policy')
    .maybeSingle();

  if (!data?.value) return { ...DEFAULT_RETENTION_POLICY };
  return normalizeRetentionPolicy(data.value);
}

export interface AuditCleanupResult {
  status: 'success' | 'failed' | 'migration_pending';
  deletedCount: number;
  retentionDaysUsed: number;
  cutoffAt: string;
  batchesProcessed: number;
  errorMessage?: string;
}

export async function executeAuditCleanup(
  supabase: SupabaseClient,
  actor: { mode: 'cron' | 'super_admin'; uid: string | null; email: string }
): Promise<AuditCleanupResult> {
  const policy = await loadRetentionPolicy(supabase);
  const cutoffAt = new Date(
    Date.now() - policy.operationalRetentionDays * 24 * 60 * 60 * 1000
  ).toISOString();

  let totalDeleted = 0;
  let batchesProcessed = 0;
  const maxBatches = 10;

  try {
    for (let i = 0; i < maxBatches; i++) {
      const { data: candidates, error: selectErr } = await supabase
        .from('audit_logs')
        .select('id, action, entity_type, log_category, is_financial_protected, under_investigation, created_at')
        .eq('log_category', 'operational')
        .eq('is_financial_protected', false)
        .eq('under_investigation', false)
        .lt('created_at', cutoffAt)
        .order('created_at', { ascending: true })
        .limit(policy.batchSize);

      if (selectErr) {
        if (selectErr.code === '42703' || /column/i.test(selectErr.message || '')) {
          return {
            status: 'migration_pending',
            deletedCount: 0,
            retentionDaysUsed: policy.operationalRetentionDays,
            cutoffAt,
            batchesProcessed: 0,
            errorMessage:
              'Migration 0005 is required before automated two-tier audit retention cleanup can classify operational logs safely.',
          };
        }
        throw new Error(selectErr.message || 'Failed selecting cleanup candidates.');
      }

      const rows = (candidates || []) as AuditCandidateRow[];
      const eligibleIds = rows
        .filter((r) => isAuditLogEligibleForCleanup(r, cutoffAt))
        .map((r) => r.id);

      if (eligibleIds.length === 0) {
        break;
      }

      const { error: deleteErr } = await supabase
        .from('audit_logs')
        .delete()
        .in('id', eligibleIds);

      if (deleteErr) {
        throw new Error(deleteErr.message || 'Failed deleting batch of operational audit logs.');
      }

      totalDeleted += eligibleIds.length;
      batchesProcessed += 1;

      if (rows.length < policy.batchSize) {
        break;
      }
    }

    const logRes = await supabase.from('cleanup_execution_logs').insert({
      triggered_by: actor.mode,
      actor_email: actor.email,
      deleted_count: totalDeleted,
      retention_days_used: policy.operationalRetentionDays,
      cutoff_at: cutoffAt,
      status: 'success',
      error_message: '',
    });
    if (logRes.error && logRes.error.code !== '42P01') {
      console.error('cleanup_execution_logs write warning:', logRes.error.message);
    }

    await writeAuditLog({
      actorUserId: actor.uid,
      actorEmail: actor.email,
      action: 'audit_cleanup_executed',
      entityType: 'cleanup_execution_logs',
      entityId: actor.mode,
      logCategory: 'security',
      outcome: 'success',
      metadata: {
        deleted_count: totalDeleted,
        retention_days_used: policy.operationalRetentionDays,
        cutoff_at: cutoffAt,
        batches_processed: batchesProcessed,
      },
    });

    return {
      status: 'success',
      deletedCount: totalDeleted,
      retentionDaysUsed: policy.operationalRetentionDays,
      cutoffAt,
      batchesProcessed,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown cleanup error';
    await supabase.from('cleanup_execution_logs').insert({
      triggered_by: actor.mode,
      actor_email: actor.email,
      deleted_count: totalDeleted,
      retention_days_used: policy.operationalRetentionDays,
      cutoff_at: cutoffAt,
      status: 'failed',
      error_message: msg,
    });

    await writeAuditLog({
      actorUserId: actor.uid,
      actorEmail: actor.email,
      action: 'audit_cleanup_failed',
      entityType: 'cleanup_execution_logs',
      entityId: actor.mode,
      logCategory: 'security',
      outcome: 'failure',
      metadata: { error: msg, deleted_before_failure: totalDeleted },
    });

    return {
      status: 'failed',
      deletedCount: totalDeleted,
      retentionDaysUsed: policy.operationalRetentionDays,
      cutoffAt,
      batchesProcessed,
      errorMessage: msg,
    };
  }
}
