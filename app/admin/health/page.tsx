'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  DatabaseBackup,
  HeartPulse,
  HelpCircle,
  MinusCircle,
  PauseCircle,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';

type HealthStatus =
  | 'not_configured'
  | 'configured'
  | 'operational'
  | 'degraded'
  | 'failed'
  | 'temporarily_disabled'
  | 'unverified';

interface ServiceCheckItem {
  key: string;
  label: string;
  status: HealthStatus;
  checkedAt: string;
  summary: string;
  actionHint?: string;
}

interface BackupVerificationRecord {
  id: string;
  verification_type: 'db_backup' | 'storage_backup' | 'restore_drill';
  verified_at: string;
  verified_by_email: string;
  backup_reference: string;
  scope: string;
  result: 'succeeded' | 'failed';
  notes: string;
}

interface ReconciliationFinding {
  checkKey: string;
  severity: 'info' | 'warning' | 'critical';
  count: number;
  summary: string;
  sampleIds: string[];
}

interface ReconciliationReport {
  runAt: string;
  discrepanciesCount: number;
  findings: ReconciliationFinding[];
  summary: Record<string, number>;
}

const STATUS_META: Record<
  HealthStatus,
  { label: string; tone: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  not_configured: { label: 'Not Configured', tone: 'text-[#665E59]', Icon: MinusCircle },
  configured: { label: 'Configured', tone: 'text-[#82612E]', Icon: ShieldCheck },
  operational: { label: 'Operational', tone: 'text-[#245C3E]', Icon: CheckCircle2 },
  degraded: { label: 'Degraded', tone: 'text-[#8A5618]', Icon: AlertTriangle },
  failed: { label: 'Failed', tone: 'text-[#9B2C2C]', Icon: XCircle },
  temporarily_disabled: { label: 'Temporarily Disabled', tone: 'text-[#8A5618]', Icon: PauseCircle },
  unverified: { label: 'Unverified', tone: 'text-[#665E59]', Icon: HelpCircle },
};

const BACKUP_TYPE_LABEL: Record<BackupVerificationRecord['verification_type'], string> = {
  db_backup: 'Database Backup',
  storage_backup: 'Storage Backup',
  restore_drill: 'Restoration Drill',
};

function toLocalDatetimeValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function AdminSystemHealthPage() {
  const { authFetch, role, firebaseUser, loading: authLoading } = useAuth();
  const notify = useNotify();

  const isSuperAdmin = role === 'super_admin';
  const [checks, setChecks] = useState<ServiceCheckItem[]>([]);
  const [overallStatus, setOverallStatus] = useState<HealthStatus>('unverified');
  const [checkedAt, setCheckedAt] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [backupMigrationPending, setBackupMigrationPending] = useState(false);
  const [backupRecords, setBackupRecords] = useState<BackupVerificationRecord[]>([]);
  const [savingBackup, setSavingBackup] = useState(false);
  const [verificationType, setVerificationType] =
    useState<BackupVerificationRecord['verification_type']>('db_backup');
  const [verifiedAt, setVerifiedAt] = useState(() => toLocalDatetimeValue(new Date()));
  const [backupReference, setBackupReference] = useState('');
  const [scope, setScope] = useState('Supabase PostgreSQL Production');
  const [result, setResult] = useState<BackupVerificationRecord['result']>('succeeded');
  const [notes, setNotes] = useState('');

  const [runningRecon, setRunningRecon] = useState(false);
  const [reconReport, setReconReport] = useState<ReconciliationReport | null>(null);
  const [processingJobs, setProcessingJobs] = useState(false);
  const [sendingTestEmail, setSendingTestEmail] = useState(false);

  const loadHealth = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await authFetch('/api/admin/health');
      const data = await res.json();
      if (res.ok) {
        setChecks(data.checks || []);
        setOverallStatus(data.overallStatus || 'unverified');
        setCheckedAt(data.checkedAt || new Date().toISOString());
        setBackupMigrationPending(Boolean(data.backupMigrationPending));
        setBackupRecords(data.backupRecords || []);
      } else {
        notify.error('Health check failed', data.error || 'Could not load system health.');
      }
    } catch {
      notify.error('Connection error', 'Could not reach system health endpoint.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [authFetch, notify]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && isSuperAdmin) {
      void Promise.resolve().then(() => loadHealth());
    }
  }, [firebaseUser, isSuperAdmin, loadHealth]);

  const handleRecordBackupVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedMs = Date.parse(verifiedAt);
    if (!verifiedAt || Number.isNaN(parsedMs)) {
      notify.error('Invalid date', 'Please enter a valid verification date and time.');
      return;
    }
    setSavingBackup(true);
    try {
      const res = await authFetch('/api/admin/backups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          verificationType,
          verifiedAt: new Date(parsedMs).toISOString(),
          backupReference,
          scope,
          result,
          notes,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        notify.success(
          'Verification recorded',
          'Immutable backup/restore verification entry saved to the audit record.'
        );
        setBackupReference('');
        setNotes('');
        setVerifiedAt(toLocalDatetimeValue(new Date()));
        await loadHealth();
      } else {
        notify.error('Could not record verification', data.error || 'Please check the fields and try again.');
      }
    } catch {
      notify.error('Connection error', 'Could not reach backup verification endpoint.');
    } finally {
      setSavingBackup(false);
    }
  };

  const handleRunReconciliation = async () => {
    setRunningRecon(true);
    try {
      const res = await authFetch('/api/admin/reconciliation', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.report) {
        setReconReport(data.report);
        notify.success(
          'Reconciliation complete',
          data.report.discrepanciesCount === 0
            ? 'No inconsistencies detected.'
            : `${data.report.discrepanciesCount} discrepancy item(s) flagged for review.`
        );
      } else {
        notify.error('Reconciliation failed', data.error || 'Could not run consistency check.');
      }
    } catch {
      notify.error('Connection error', 'Could not reach reconciliation endpoint.');
    } finally {
      setRunningRecon(false);
    }
  };

  const handleProcessJobs = async () => {
    setProcessingJobs(true);
    try {
      const res = await authFetch('/api/cron/jobs', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        notify.success(
          'Job queue processed',
          data.migrationPending
            ? 'Apply migration 0011 to enable persistent background jobs.'
            : `Completed ${data.completed || 0}, failed ${data.failed || 0}, dead-letter ${data.deadLettered || 0}.`
        );
        await loadHealth();
      } else {
        notify.error('Queue run failed', data.error || 'Could not process background jobs.');
      }
    } catch {
      notify.error('Connection error', 'Could not reach background job queue endpoint.');
    } finally {
      setProcessingJobs(false);
    }
  };

  const handleSendTestEmail = async () => {
    setSendingTestEmail(true);
    try {
      const res = await authFetch('/api/admin/email/test', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.status === 'sent') {
        notify.success('Test email sent', data.note || 'Check your Super Admin inbox.');
        await loadHealth();
      } else {
        notify.error('Test email failed', data.error || 'Transactional email could not be sent.');
      }
    } catch {
      notify.error('Connection error', 'Could not reach test email endpoint.');
    } finally {
      setSendingTestEmail(false);
    }
  };

  const overallMeta = STATUS_META[overallStatus] || STATUS_META.unverified;
  const OverallIcon = overallMeta.Icon;

  return (
    <WorkspaceShell
      title="System Health & Diagnostics"
      breadcrumb="ORIVA / Admin / System Health"
      actions={
        isSuperAdmin ? (
          <button
            type="button"
            disabled={refreshing}
            onClick={loadHealth}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 text-xs font-medium text-[#282321] hover:bg-[#EEE7DD] disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-[#571C2C] ${refreshing ? 'animate-spin' : ''}`} />
            <span>Re-check</span>
          </button>
        ) : undefined
      }
    >
      {!authLoading && !isSuperAdmin ? (
        <AccessDeniedPanel message="Only Super Admin may inspect live System Health diagnostics, backup verifications, background queues, and data reconciliation reports." />
      ) : loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="h-32 oriva-skeleton rounded-xl border border-[#DDD4C6] bg-[#FFFCF7]" />
          ))}
        </div>
      ) : (
        <div className="space-y-8">
          {/* Overall Status Banner */}
          <section className="flex flex-col gap-4 rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <div className="rounded-xl border border-[#DDD4C6] bg-[#F8F4ED] p-2.5">
                <HeartPulse className="h-5 w-5 text-[#571C2C]" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-lg font-semibold text-[#282321]">
                    Overall Status:
                  </h2>
                  <span className={`inline-flex items-center gap-1 text-sm font-semibold ${overallMeta.tone}`}>
                    <OverallIcon className="h-4 w-4" />
                    {overallMeta.label}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#665E59]">
                  Honest runtime check — <span className="font-medium text-[#282321]">Operational</span> is shown
                  only when a live probe proves capability works. Disabled, placeholder, or unverified integrations
                  appear as <span className="font-medium text-[#282321]">Temporarily Disabled</span>,{' '}
                  <span className="font-medium text-[#282321]">Not Configured</span>, or{' '}
                  <span className="font-medium text-[#282321]">Unverified</span>.
                  {checkedAt ? ` Last checked: ${new Date(checkedAt).toLocaleString()}.` : ''}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={sendingTestEmail}
                onClick={handleSendTestEmail}
                className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3.5 py-2 text-xs font-medium text-[#282321] hover:bg-[#EEE7DD] disabled:opacity-60"
              >
                {sendingTestEmail ? 'Sending...' : 'Send Test Email'}
              </button>
              <button
                type="button"
                disabled={processingJobs}
                onClick={handleProcessJobs}
                className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3.5 py-2 text-xs font-medium text-[#282321] hover:bg-[#EEE7DD] disabled:opacity-60"
              >
                {processingJobs ? 'Processing...' : 'Run Job Queue'}
              </button>
              <button
                type="button"
                disabled={runningRecon}
                onClick={handleRunReconciliation}
                className="rounded-lg bg-[#571C2C] px-3.5 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
              >
                {runningRecon ? 'Scanning...' : 'Run Reconciliation Scan'}
              </button>
            </div>
          </section>

          {/* Service Health Cards */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {checks.map((item) => {
              const meta = STATUS_META[item.status] || STATUS_META.unverified;
              const Icon = meta.Icon;
              return (
                <div
                  key={item.key}
                  className="flex flex-col justify-between space-y-3 rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-display text-sm font-semibold text-[#282321]">
                        {item.label}
                      </h3>
                      <span className={`inline-flex shrink-0 items-center gap-1 text-xs font-semibold ${meta.tone}`}>
                        <Icon className="h-3.5 w-3.5" />
                        {meta.label}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-[#665E59]">{item.summary}</p>
                  </div>
                  {item.actionHint && (
                    <p className="rounded-lg bg-[#F8F4ED] px-3 py-2 text-[11px] text-[#72283D]">
                      {item.actionHint}
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          {/* Immutable Backup & Restore Verification Log */}
          <section className="space-y-5 rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <DatabaseBackup className="h-4 w-4 text-[#571C2C]" />
                <h2 className="font-display text-base font-semibold text-[#282321]">
                  Backup &amp; Restoration Verification Log
                </h2>
              </div>
              <span className="text-[11px] text-[#665E59]">
                Immutable · Super Admin only · DB &amp; Storage verified separately
              </span>
            </div>

            <p className="text-xs text-[#665E59]">
              Record only independently verified backup checks or completed restoration drills. Supabase managed
              database backups do <strong>not</strong> automatically include Storage object files.
            </p>

            {backupMigrationPending ? (
              <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-4 text-xs text-[#72283D]">
                Apply <strong>supabase/migrations/0012_oriva_backup_verifications.sql</strong> in Supabase SQL Editor
                to enable immutable backup and restoration verification records.
              </div>
            ) : (
              <form onSubmit={handleRecordBackupVerification} className="grid grid-cols-1 gap-4 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-4 md:grid-cols-2">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#282321]">Verification Type</label>
                  <select
                    value={verificationType}
                    onChange={(e) => {
                      const next = e.target.value as BackupVerificationRecord['verification_type'];
                      setVerificationType(next);
                      setScope(
                        next === 'storage_backup'
                          ? 'Supabase Storage Private & Public Buckets'
                          : next === 'restore_drill'
                            ? 'Isolated Staging Database Restore Drill'
                            : 'Supabase PostgreSQL Production'
                      );
                    }}
                    className="h-9 w-full rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 text-xs text-[#282321]"
                  >
                    <option value="db_backup">Database Backup</option>
                    <option value="storage_backup">Storage Object Backup</option>
                    <option value="restore_drill">Restoration Drill</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#282321]">Result</label>
                  <select
                    value={result}
                    onChange={(e) => setResult(e.target.value as BackupVerificationRecord['result'])}
                    className="h-9 w-full rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 text-xs text-[#282321]"
                  >
                    <option value="succeeded">Succeeded (with evidence)</option>
                    <option value="failed">Failed</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#282321]">Verified At</label>
                  <input
                    type="datetime-local"
                    required
                    value={verifiedAt}
                    onChange={(e) => setVerifiedAt(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 text-xs text-[#282321]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#282321]">Evidence / Backup Reference</label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    placeholder="e.g., Supabase backup ID or drill ticket"
                    value={backupReference}
                    onChange={(e) => setBackupReference(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 text-xs text-[#282321]"
                  />
                </div>

                <div className="space-y-1 md:col-span-2">
                  <label className="block text-xs font-medium text-[#282321]">Scope</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={scope}
                    onChange={(e) => setScope(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 text-xs text-[#282321]"
                  />
                </div>

                <div className="space-y-1 md:col-span-2">
                  <label className="block text-xs font-medium text-[#282321]">Verification Notes</label>
                  <textarea
                    required
                    minLength={5}
                    rows={2}
                    placeholder="Describe how the backup or restore outcome was independently verified."
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-2 text-xs text-[#282321]"
                  />
                </div>

                <div className="flex justify-end md:col-span-2">
                  <button
                    type="submit"
                    disabled={savingBackup}
                    className="rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
                  >
                    {savingBackup ? 'Saving...' : 'Record Verification'}
                  </button>
                </div>
              </form>
            )}

            {backupRecords.length > 0 && (
              <div className="divide-y divide-[#DDD4C6] overflow-x-auto">
                {backupRecords.map((rec) => (
                  <div key={rec.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-xs">
                    <div className="space-y-0.5">
                      <p className="font-medium text-[#282321]">
                        {BACKUP_TYPE_LABEL[rec.verification_type]} ·{' '}
                        <span className="font-mono text-[11px] text-[#665E59]">{rec.backup_reference}</span>
                      </p>
                      <p className="text-[#665E59]">{rec.scope} — {rec.notes}</p>
                      <p className="text-[11px] text-[#665E59]">
                        Verified {new Date(rec.verified_at).toLocaleString()} by {rec.verified_by_email || 'Super Admin'}
                      </p>
                    </div>
                    <span
                      className={`font-semibold capitalize ${
                        rec.result === 'succeeded' ? 'text-[#82612E]' : 'text-[#9B2C2C]'
                      }`}
                    >
                      {rec.result}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Data Reconciliation Report */}
          <section className="space-y-4 rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-[#571C2C]" />
                <h2 className="font-display text-base font-semibold text-[#282321]">
                  Data Consistency &amp; Reconciliation Report
                </h2>
              </div>
              <Link
                href="/admin/audit-logs"
                className="text-xs font-medium text-[#571C2C] hover:underline"
              >
                Open Audit Logs
              </Link>
            </div>

            {!reconReport ? (
              <p className="text-xs text-[#665E59]">
                Click <strong>Run Reconciliation Scan</strong> above to inspect all 11 ORIVA integrity checks
                (active members without departments, duplicate Digital IDs, paid orders without tickets,
                unbacked tickets, duplicate attendance points, expired restrictions, stuck jobs, duplicate
                payment references, inconsistent statuses, quarantined files, and stale unread notifications).
              </p>
            ) : reconReport.findings.length === 0 ? (
              <div className="flex items-center gap-2 rounded-lg border border-[#245C3E]/30 bg-[#F8F4ED] p-4 text-sm text-[#245C3E]">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>
                  All 11 reconciliation checks passed with zero discrepancies at{' '}
                  {new Date(reconReport.runAt).toLocaleString()}.
                </span>
              </div>
            ) : (
              <div className="divide-y divide-[#DDD4C6]">
                {reconReport.findings.map((f) => (
                  <div key={f.checkKey} className="flex flex-wrap items-start justify-between gap-3 py-3">
                    <div className="space-y-0.5">
                      <p className="text-sm font-medium text-[#282321]">{f.summary}</p>
                      {f.sampleIds.length > 0 && (
                        <p className="font-mono text-[11px] text-[#665E59]">
                          Samples: {f.sampleIds.join(', ')}
                        </p>
                      )}
                    </div>
                    <span
                      className={`text-xs font-semibold capitalize ${
                        f.severity === 'critical'
                          ? 'text-[#9B2C2C]'
                          : f.severity === 'warning'
                            ? 'text-[#8A5618]'
                            : 'text-[#665E59]'
                      }`}
                    >
                      {f.severity} ({f.count})
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </WorkspaceShell>
  );
}
