export type BackupVerificationType = 'db_backup' | 'storage_backup' | 'restore_drill';
export type BackupVerificationResult = 'succeeded' | 'failed';
export type BackupCheckStatus = 'unverified' | 'configured' | 'degraded' | 'failed';

export interface BackupVerificationRecord {
  id: string;
  verification_type: BackupVerificationType;
  verified_at: string;
  verified_by: string | null;
  verified_by_email: string;
  backup_reference: string;
  scope: string;
  result: BackupVerificationResult;
  notes: string;
  created_at: string;
}

export interface BackupFreshnessThresholds {
  dbBackupMaxAgeHours: number;
  storageBackupMaxAgeHours: number;
  restoreDrillMaxAgeHours: number;
}

export const DEFAULT_BACKUP_FRESHNESS_THRESHOLDS: BackupFreshnessThresholds = {
  dbBackupMaxAgeHours: 24,
  storageBackupMaxAgeHours: 24,
  restoreDrillMaxAgeHours: 24 * 30, // 30 days
};

export interface BackupCategoryStatus {
  type: BackupVerificationType;
  label: string;
  status: BackupCheckStatus;
  maxAgeHours: number;
  latestAttempt: BackupVerificationRecord | null;
  latestSuccess: BackupVerificationRecord | null;
  ageHours: number | null;
  stale: boolean;
  summary: string;
}

export interface BackupVerificationReport {
  dbBackup: BackupCategoryStatus;
  storageBackup: BackupCategoryStatus;
  restoreDrill: BackupCategoryStatus;
  thresholds: BackupFreshnessThresholds;
  disclaimer: string;
}

const LABELS: Record<BackupVerificationType, string> = {
  db_backup: 'Database Backup Verification',
  storage_backup: 'Storage Object Backup Verification',
  restore_drill: 'Restoration Drill Verification',
};

const MAX_AGE_BY_TYPE: Record<BackupVerificationType, keyof BackupFreshnessThresholds> = {
  db_backup: 'dbBackupMaxAgeHours',
  storage_backup: 'storageBackupMaxAgeHours',
  restore_drill: 'restoreDrillMaxAgeHours',
};

function evaluateSingleType(
  type: BackupVerificationType,
  records: BackupVerificationRecord[],
  nowMs: number,
  thresholds: BackupFreshnessThresholds
): BackupCategoryStatus {
  const maxAgeHours = thresholds[MAX_AGE_BY_TYPE[type]];
  const sorted = records
    .filter((r) => r.verification_type === type && !Number.isNaN(Date.parse(r.verified_at)))
    .sort((a, b) => Date.parse(b.verified_at) - Date.parse(a.verified_at));

  const latestAttempt = sorted[0] || null;
  const latestSuccess = sorted.find((r) => r.result === 'succeeded') || null;

  if (!latestAttempt) {
    return {
      type,
      label: LABELS[type],
      status: 'unverified',
      maxAgeHours,
      latestAttempt: null,
      latestSuccess: null,
      ageHours: null,
      stale: false,
      summary:
        type === 'storage_backup'
          ? 'No Storage object backup verification recorded. Supabase database backups do not automatically include Storage files.'
          : `No ${LABELS[type].toLowerCase()} record has been logged yet.`,
    };
  }

  const latestMs = Date.parse(latestAttempt.verified_at);
  const ageHours = Math.max(0, Math.round(((nowMs - latestMs) / (1000 * 60 * 60)) * 10) / 10);

  if (latestAttempt.result === 'failed') {
    return {
      type,
      label: LABELS[type],
      status: 'failed',
      maxAgeHours,
      latestAttempt,
      latestSuccess,
      ageHours,
      stale: false,
      summary: `Latest recorded attempt failed (${new Date(latestAttempt.verified_at).toLocaleString()}, ref: ${latestAttempt.backup_reference}).`,
    };
  }

  const stale = ageHours > maxAgeHours;
  if (stale) {
    return {
      type,
      label: LABELS[type],
      status: 'degraded',
      maxAgeHours,
      latestAttempt,
      latestSuccess,
      ageHours,
      stale: true,
      summary: `Last verified success is overdue (${ageHours}h ago; threshold is ${maxAgeHours}h, ref: ${latestAttempt.backup_reference}).`,
    };
  }

  return {
    type,
    label: LABELS[type],
    status: 'configured',
    maxAgeHours,
    latestAttempt,
    latestSuccess,
    ageHours,
    stale: false,
    summary: `Manual verification recorded (${ageHours}h ago, ref: ${latestAttempt.backup_reference}). This reflects human-entered evidence, not an automated live backup probe.`,
  };
}

/**
 * Evaluates immutable database-backed verification records separately for
 * database backups, Storage object backups, and restoration drills.
 * Never returns `operational` solely from a manual attestation record.
 */
export function evaluateBackupVerificationRecords(
  records: BackupVerificationRecord[],
  options: {
    nowMs?: number;
    thresholds?: Partial<BackupFreshnessThresholds>;
  } = {}
): BackupVerificationReport {
  const nowMs = options.nowMs ?? Date.now();
  const thresholds: BackupFreshnessThresholds = {
    dbBackupMaxAgeHours:
      options.thresholds?.dbBackupMaxAgeHours ?? DEFAULT_BACKUP_FRESHNESS_THRESHOLDS.dbBackupMaxAgeHours,
    storageBackupMaxAgeHours:
      options.thresholds?.storageBackupMaxAgeHours ??
      DEFAULT_BACKUP_FRESHNESS_THRESHOLDS.storageBackupMaxAgeHours,
    restoreDrillMaxAgeHours:
      options.thresholds?.restoreDrillMaxAgeHours ??
      DEFAULT_BACKUP_FRESHNESS_THRESHOLDS.restoreDrillMaxAgeHours,
  };

  return {
    dbBackup: evaluateSingleType('db_backup', records, nowMs, thresholds),
    storageBackup: evaluateSingleType('storage_backup', records, nowMs, thresholds),
    restoreDrill: evaluateSingleType('restore_drill', records, nowMs, thresholds),
    thresholds,
    disclaimer:
      'Supabase database backups do not automatically include Storage object contents. Manual verification records track evidence and never guarantee recoverability without periodic restore testing.',
  };
}
