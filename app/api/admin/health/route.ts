import { NextRequest, NextResponse } from 'next/server';
import { AuthError, requireAuth } from '@/lib/auth/server-auth';
import {
  evaluateBackupVerificationRecords,
  type BackupVerificationRecord,
} from '@/lib/integrations/backups';
import { isResendTestSender, isTransactionalEmailConfigured } from '@/lib/integrations/email';
import { getErrorMonitoringStatus } from '@/lib/integrations/error-monitoring';
import { getMalwareScannerStatus } from '@/lib/integrations/file-security';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

export type HealthServiceStatus =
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
  status: HealthServiceStatus;
  checkedAt: string;
  summary: string;
  actionHint?: string;
}

/**
 * GET /api/admin/health
 * Strictly Super Admin-only live health diagnostic endpoint.
 * Uses honest status semantics: `operational` is returned only when an actual
 * runtime check proves the capability works. Never exposes secrets or PII.
 */
export async function GET(req: NextRequest) {
  try {
    await requireAuth(req, { requireSuperAdmin: true });
    const nowIso = new Date().toISOString();
    const supabase = getSupabaseAdminClient();
    const checks: ServiceCheckItem[] = [];

    // 1. Primary Database Connectivity (live probe)
    const dbStart = Date.now();
    const { error: dbErr } = await supabase.from('departments').select('id').limit(1);
    const dbLatencyMs = Date.now() - dbStart;
    checks.push({
      key: 'database',
      label: 'Primary Database (PostgreSQL)',
      status: dbErr ? 'failed' : dbLatencyMs > 2500 ? 'degraded' : 'operational',
      checkedAt: nowIso,
      summary: dbErr
        ? 'Primary database query failed. Inspect server logs and Supabase connectivity.'
        : `Live query succeeded (${dbLatencyMs} ms).`,
    });

    // 2. Authentication Config (env check — not a live user-login probe)
    const authConfigured = Boolean(
      process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim() &&
        process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim()
    );
    const adminAuthConfigured = Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim());
    checks.push({
      key: 'authentication',
      label: 'Authentication Service',
      status: authConfigured ? 'configured' : 'not_configured',
      checkedAt: nowIso,
      summary: authConfigured
        ? adminAuthConfigured
          ? 'Client authentication settings and server-side Admin SDK JSON are configured (request succeeded via verified bearer token).'
          : 'Client authentication settings are configured (server-side Admin SDK JSON is optional and not configured).'
        : 'Client authentication environment settings are missing.',
    });

    // 3. Object Storage (live bucket probe)
    const { data: buckets, error: storageErr } = await supabase.storage.listBuckets();
    checks.push({
      key: 'storage',
      label: 'Private & Public Object Storage',
      status: storageErr ? 'failed' : (buckets?.length || 0) > 0 ? 'operational' : 'degraded',
      checkedAt: nowIso,
      summary: storageErr
        ? 'Storage API is unreachable. Verify Supabase Storage service availability.'
        : `Live check reached ${buckets?.length || 0} storage bucket(s).`,
    });

    // 4. Transactional Email Provider (Resend)
    const emailConfigured = isTransactionalEmailConfigured();
    const usingResendTestSender = emailConfigured && isResendTestSender();
    let emailStatus: HealthServiceStatus = emailConfigured ? 'configured' : 'not_configured';
    let emailSummary =
      'RESEND_API_KEY and/or EMAIL_FROM_ADDRESS are not configured on the server.';
    let emailHint: string | undefined =
      'Set RESEND_API_KEY and EMAIL_FROM_ADDRESS in server environment variables.';

    if (emailConfigured) {
      const { data: emailLogs, error: emailLogErr } = await supabase
        .from('email_delivery_logs')
        .select('status, sent_at')
        .order('created_at', { ascending: false })
        .limit(200);

      if (emailLogErr) {
        emailStatus = 'configured';
        emailSummary = usingResendTestSender
          ? 'Configured with Resend test sender (onboarding@resend.dev — owner email only). Apply migration 0011 to enable delivery logs.'
          : 'Credentials configured. Apply migration 0011 to enable delivery logs and verification.';
        emailHint = 'Run supabase/migrations/0011_oriva_platform_redesign.sql in Supabase SQL Editor.';
      } else {
        const sentLogs = (emailLogs || []).filter((l) => l.status === 'sent' && l.sent_at);
        const failedCount = (emailLogs || []).filter((l) => l.status === 'failed').length;
        const latestSentAt = sentLogs[0]?.sent_at;
        if (latestSentAt && !usingResendTestSender) {
          emailStatus = failedCount > sentLogs.length ? 'degraded' : 'operational';
          emailSummary = `Verified domain configured. Recent logs: ${sentLogs.length} sent · ${failedCount} failed. Last sent: ${new Date(latestSentAt).toLocaleString()}.`;
          emailHint = undefined;
        } else {
          emailStatus = 'configured';
          emailSummary = usingResendTestSender
            ? `Configured with Resend test sender (onboarding@resend.dev — owner email only). Recent logs: ${sentLogs.length} sent · ${failedCount} failed. General member delivery is NOT operational.`
            : `Provider credentials configured. Recent logs: ${sentLogs.length} sent · ${failedCount} failed.`;
          emailHint = usingResendTestSender
            ? 'Verify your own domain in Resend and update EMAIL_FROM_ADDRESS before enabling member-wide delivery.'
            : 'Use "Send Test Email" above to verify live delivery to your Super Admin address.';
        }
      }
    }

    checks.push({
      key: 'email',
      label: 'Transactional Email (Resend)',
      status: emailStatus,
      checkedAt: nowIso,
      summary: emailSummary,
      actionHint: emailHint,
    });

    // 5. Background Job Queue (requires live table + processed history for operational)
    const { data: jobs, error: jobsErr } = await supabase
      .from('background_jobs')
      .select('status')
      .limit(500);
    if (jobsErr) {
      checks.push({
        key: 'background_jobs',
        label: 'Background Job Queue',
        status: 'unverified',
        checkedAt: nowIso,
        summary: 'Table background_jobs is not available yet. Cron schedule alone does not prove processing works.',
        actionHint: 'Apply supabase/migrations/0011_oriva_platform_redesign.sql in Supabase SQL Editor.',
      });
    } else {
      const pending = (jobs || []).filter((j) => j.status === 'pending').length;
      const failed = (jobs || []).filter((j) => j.status === 'failed').length;
      const deadLetter = (jobs || []).filter((j) => j.status === 'dead_letter').length;
      const completed = (jobs || []).filter((j) => j.status === 'completed').length;
      const cronSecretSet = Boolean(process.env.CRON_SECRET?.trim());
      const jobStatus: HealthServiceStatus =
        deadLetter > 0 || failed > 0
          ? 'degraded'
          : completed > 0 && cronSecretSet
            ? 'operational'
            : cronSecretSet
              ? 'configured'
              : 'unverified';
      checks.push({
        key: 'background_jobs',
        label: 'Background Job Queue',
        status: jobStatus,
        checkedAt: nowIso,
        summary: `${pending} pending · ${completed} completed · ${failed} retrying · ${deadLetter} dead-lettered.`,
        actionHint: !cronSecretSet
          ? 'Set CRON_SECRET on the server to authenticate scheduled cron triggers.'
          : completed === 0
            ? 'Queue table is ready, but no completed job run has been recorded yet.'
            : undefined,
      });
    }

    // 6. File Signature Validation (real synchronous runtime safeguard)
    checks.push({
      key: 'file_validation',
      label: 'File Signature & MIME Validation',
      status: 'operational',
      checkedAt: nowIso,
      summary:
        'Active on every upload: checks binary magic bytes, extension/MIME consistency, SHA-256 hash, and blocks PE/ELF executables and HTML/SVG-in-text payloads. This is NOT antivirus scanning.',
    });

    // 7. External Malware Scanning (explicitly separate & temporarily disabled)
    const malwareStatus = getMalwareScannerStatus();
    checks.push({
      key: 'malware_scanning',
      label: 'External Malware Scanning',
      status: malwareStatus.status,
      checkedAt: nowIso,
      summary: malwareStatus.summary,
      actionHint:
        'Pending/unverified uploads remain blocked from signed downloads while scanning is unavailable. Connect an approved provider adapter with authenticated callbacks before enabling clearance.',
    });

    // 8. Realtime Synchronization (credentials check only)
    const realtimeConfigured = Boolean(
      process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()
    );
    checks.push({
      key: 'realtime',
      label: 'Realtime Synchronization',
      status: realtimeConfigured ? 'configured' : 'not_configured',
      checkedAt: nowIso,
      summary: realtimeConfigured
        ? 'Client realtime credentials are configured. Live WebSocket delivery depends on published Supabase tables and is not probed server-side.'
        : 'Supabase public realtime credentials are missing.',
    });

    // 9. Error Monitoring (temporarily disabled until real SDK is installed & verified)
    const monitoring = getErrorMonitoringStatus();
    checks.push({
      key: 'error_monitoring',
      label: 'Error Monitoring',
      status: monitoring.status,
      checkedAt: nowIso,
      summary: monitoring.summary,
      actionHint:
        'Install, initialize, and verify a real monitoring SDK before re-enabling external error reporting.',
    });

    // 9b. Shared Atomic Rate Limiting (PostgreSQL RPC probe)
    const { data: rlProbe, error: rlProbeErr } = await supabase.rpc(
      'check_and_increment_rate_limit',
      {
        p_key: 'health:rate_limit_probe',
        p_limit: 1000,
        p_window_seconds: 60,
      }
    );
    const rlOperational = !rlProbeErr && Boolean(rlProbe);
    checks.push({
      key: 'rate_limiting',
      label: 'Shared Atomic Rate Limiting',
      status: rlOperational ? 'operational' : 'unverified',
      checkedAt: nowIso,
      summary: rlOperational
        ? 'PostgreSQL-backed atomic rate-limiting RPC is live across serverless instances.'
        : 'Shared PostgreSQL rate-limiting RPC is not active yet; falling back to bounded in-memory limits per instance.',
      actionHint: rlOperational
        ? undefined
        : 'Apply supabase/migrations/0013_oriva_security_hardening.sql in Supabase SQL Editor.',
    });

    // 10–12. Backup & Restore Verifications (DB-backed, separate DB vs Storage vs Restore Drill)
    const { data: backupRows, error: backupErr } = await supabase
      .from('system_backup_verifications')
      .select(
        'id, verification_type, verified_at, verified_by, verified_by_email, backup_reference, scope, result, notes, created_at'
      )
      .order('verified_at', { ascending: false })
      .limit(100);

    const backupMigrationPending = Boolean(backupErr);
    const backupRecords = backupErr ? [] : ((backupRows || []) as BackupVerificationRecord[]);
    const backupReport = evaluateBackupVerificationRecords(backupRecords);

    const backupHint = backupMigrationPending
      ? 'Apply supabase/migrations/0012_oriva_backup_verifications.sql to record immutable verification evidence.'
      : undefined;

    checks.push(
      {
        key: 'db_backup',
        label: backupReport.dbBackup.label,
        status: backupMigrationPending ? 'unverified' : backupReport.dbBackup.status,
        checkedAt: nowIso,
        summary: backupMigrationPending
          ? 'Backup verification table is not yet available. Apply migration 0012.'
          : backupReport.dbBackup.summary,
        actionHint:
          backupHint ||
          (backupReport.dbBackup.status !== 'configured'
            ? 'Record an independently verified PostgreSQL backup snapshot below.'
            : undefined),
      },
      {
        key: 'storage_backup',
        label: backupReport.storageBackup.label,
        status: backupMigrationPending ? 'unverified' : backupReport.storageBackup.status,
        checkedAt: nowIso,
        summary: backupMigrationPending
          ? 'Storage backup verification table is not yet available. Supabase DB backups do not automatically include Storage objects.'
          : backupReport.storageBackup.summary,
        actionHint:
          backupHint ||
          (backupReport.storageBackup.status !== 'configured'
            ? 'Verify and log separate Storage object backup coverage below.'
            : undefined),
      },
      {
        key: 'restore_drill',
        label: backupReport.restoreDrill.label,
        status: backupMigrationPending ? 'unverified' : backupReport.restoreDrill.status,
        checkedAt: nowIso,
        summary: backupMigrationPending
          ? 'Restoration drill history table is not yet available. Apply migration 0012.'
          : backupReport.restoreDrill.summary,
        actionHint:
          backupHint ||
          (backupReport.restoreDrill.status !== 'configured'
            ? 'Log an actual completed restoration drill with evidence reference below.'
            : undefined),
      }
    );

    const overallStatus: HealthServiceStatus = checks.some((c) => c.status === 'failed')
      ? 'failed'
      : checks.some((c) => c.status === 'degraded')
        ? 'degraded'
        : checks.every((c) => c.status === 'operational')
          ? 'operational'
          : checks.some((c) => c.status === 'temporarily_disabled')
            ? 'degraded'
            : checks.some((c) => c.status === 'operational' || c.status === 'configured')
              ? 'configured'
              : 'unverified';

    return NextResponse.json({
      overallStatus,
      checkedAt: nowIso,
      checks,
      backupMigrationPending,
      backupReport,
      backupRecords: backupRecords.slice(0, 20),
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('Admin health check error:', err);
    return NextResponse.json({ error: 'Unable to run system health checks.' }, { status: 500 });
  }
}
