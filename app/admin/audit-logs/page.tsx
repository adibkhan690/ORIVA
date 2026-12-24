'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Lock,
  Play,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { StatusText } from '@/components/ui/status-text';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type {
  AuditLogRecord,
  AuditRetentionPolicy,
  CleanupExecutionLogRecord,
} from '@/lib/types';

interface SecurityMonitorStats {
  recentPermissionChangesCount: number;
  activeTemporaryGrantsCount: number;
  expiringTemporaryGrantsCount: number;
  recentUnauthorizedCount: number;
  recentFailureCount: number;
  recentSuspensionsOrRevocationsCount: number;
  totalProtectedFinancialLogs: number;
  totalUnderInvestigationLogs: number;
  lastCleanup: CleanupExecutionLogRecord | null;
}

export default function AdminAuditLogsPage() {
  const { authFetch, role, firebaseUser, hasPermission, loading: authLoading } = useAuth();
  const notify = useNotify();

  const [logs, setLogs] = useState<AuditLogRecord[]>([]);
  const [entityTypes, setEntityTypes] = useState<string[]>([]);
  const [cleanupLogs, setCleanupLogs] = useState<CleanupExecutionLogRecord[]>([]);
  const [securityMonitor, setSecurityMonitor] = useState<SecurityMonitorStats | null>(null);
  const [pagination, setPagination] = useState({
    page: 1,
    pageSize: 20,
    totalItems: 0,
    totalPages: 1,
  });

  const [loading, setLoading] = useState(true);
  const [migrationPending, setMigrationPending] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [searchParamApplied, setSearchParamApplied] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [outcomeFilter, setOutcomeFilter] = useState('all');
  const [entityFilter, setEntityFilter] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [page, setPage] = useState(1);

  // Retention config
  const [opRetentionDays, setOpRetentionDays] = useState(7);
  const [secRetentionDays, setSecRetentionDays] = useState(90);
  const [batchSize, setBatchSize] = useState(500);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [runningCleanup, setRunningCleanup] = useState(false);

  const [inspectLog, setInspectLog] = useState<AuditLogRecord | null>(null);
  const [updatingHoldId, setUpdatingHoldId] = useState<string | null>(null);

  const isSuperAdmin = role === 'super_admin';
  const canViewAudit = isSuperAdmin || hasPermission('audit.view');
  const canExport = isSuperAdmin || hasPermission('audit.export');

  const buildQueryString = useCallback(
    (overrideFormat?: string) => {
      const qs = new URLSearchParams();
      qs.set('page', String(page));
      qs.set('pageSize', '20');
      if (categoryFilter !== 'all') qs.set('category', categoryFilter);
      if (outcomeFilter !== 'all') qs.set('outcome', outcomeFilter);
      if (entityFilter !== 'all') qs.set('entityType', entityFilter);
      if (search.trim()) qs.set('search', search.trim());
      if (startDate) qs.set('startDate', startDate);
      if (endDate) qs.set('endDate', endDate);
      if (overrideFormat) qs.set('format', overrideFormat);
      return qs.toString();
    },
    [page, categoryFilter, outcomeFilter, entityFilter, search, startDate, endDate]
  );

  const loadLogs = useCallback(async () => {
    try {
      const res = await authFetch(`/api/admin/audit-logs?${buildQueryString()}`);
      if (res.ok) {
        const data = await res.json();
        setLogs(data.logs || []);
        setEntityTypes(data.entityTypes || []);
        setCleanupLogs(data.cleanupLogs || []);
        setSecurityMonitor(data.securityMonitor || null);
        setMigrationPending(Boolean(data.migrationPending));
        if (data.pagination) setPagination(data.pagination);
        if (data.retentionPolicy) {
          const rp = data.retentionPolicy as AuditRetentionPolicy;
          setOpRetentionDays(rp.operationalRetentionDays);
          setSecRetentionDays(rp.securityRetentionDays);
          setBatchSize(rp.batchSize);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch, buildQueryString]);

  useEffect(() => {
    void Promise.resolve().then(() => {
      try {
        const param = new URLSearchParams(window.location.search).get('search');
        if (param && param.trim()) {
          setSearch(param.trim().slice(0, 160));
          setPage(1);
        }
      } catch {
        // Ignore URL parsing errors
      } finally {
        setSearchParamApplied(true);
      }
    });
  }, []);

  useEffect(() => {
    if (searchParamApplied && firebaseUser?.emailVerified && canViewAudit) {
      void Promise.resolve().then(() => loadLogs());
    }
  }, [searchParamApplied, firebaseUser, canViewAudit, loadLogs]);

  useOrivaRealtime(
    ['audit_logs', 'cleanup_execution_logs', 'permission_change_history', 'temporary_permission_grants'],
    loadLogs,
    Boolean(firebaseUser?.emailVerified && canViewAudit)
  );

  const handleSaveRetentionPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPolicy(true);
    try {
      const res = await authFetch('/api/admin/audit-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_retention_policy',
          operationalRetentionDays: Number(opRetentionDays),
          securityRetentionDays: Number(secRetentionDays),
          batchSize: Number(batchSize),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Save failed', data.error || 'Could not update retention policy.');
      } else {
        notify.success(
          'Retention policy updated',
          `Operational logs expire after ${opRetentionDays}d; security logs retained ${secRetentionDays}d+.`
        );
        await loadLogs();
      }
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleRunCleanupNow = async () => {
    setRunningCleanup(true);
    try {
      const res = await authFetch('/api/admin/audit-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run_cleanup_now' }),
      });
      const data = await res.json();
      if (data.status === 'migration_pending') {
        notify.warning('Migration needed', data.errorMessage || 'Apply SQL migration 0005 first.');
      } else if (!res.ok || data.status === 'failed') {
        notify.error('Cleanup failed', data.errorMessage || data.error || 'Cleanup run failed.');
      } else {
        notify.success(
          'Audit cleanup completed',
          `Removed ${data.deletedCount} expired operational log(s); all security, financial, and hold logs preserved.`
        );
        await loadLogs();
      }
    } finally {
      setRunningCleanup(false);
    }
  };

  const handleToggleHold = async (log: AuditLogRecord) => {
    setUpdatingHoldId(log.id);
    try {
      const nextHold = !log.under_investigation;
      const res = await authFetch('/api/admin/audit-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'toggle_investigation_hold',
          logId: log.id,
          underInvestigation: nextHold,
          reason: nextHold ? 'Marked under governance investigation hold' : 'Released hold',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Hold update failed', data.error || 'Unable to change investigation hold.');
      } else {
        notify.success(
          nextHold ? 'Investigation hold enabled' : 'Investigation hold released',
          'This record is explicitly exempt from automated operational cleanup while held.'
        );
        if (inspectLog?.id === log.id) {
          setInspectLog({ ...inspectLog, under_investigation: nextHold });
        }
        await loadLogs();
      }
    } finally {
      setUpdatingHoldId(null);
    }
  };

  const handleExportCsv = async () => {
    const res = await authFetch(`/api/admin/audit-logs?${buildQueryString('csv')}`);
    if (!res.ok) {
      notify.error('Export denied', 'Audit export permission is required.');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `oriva-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <WorkspaceShell
      title="Audit Logs & Security Monitor"
      breadcrumb="ORIVA / Admin / Audit Logs"
      actions={
        canExport ? (
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3.5 py-1.5 text-xs font-medium text-[#571C2C] hover:bg-[#F8F4ED]"
          >
            <Download className="h-3.5 w-3.5" />
            Export Filtered CSV
          </button>
        ) : undefined
      }
    >
      {!authLoading && !canViewAudit ? (
        <AccessDeniedPanel message="Institutional audit trails and security monitoring are restricted to the Super Admin and authorized governance auditors." />
      ) : loading && canViewAudit ? (
        <div className="h-64 oriva-skeleton rounded-xl border border-[#DDD4C6] bg-[#FFFCF7]" />
      ) : (
        <div className="space-y-6">
          {migrationPending && (
            <div className="rounded-xl border border-[#8A5618]/40 bg-[#FFFCF7] p-4 text-xs text-[#6E4412]">
              Database migration <code className="font-mono">0005_oriva_rbac_directory_audit.sql</code> has not been executed in Supabase yet. Audit events are classified safely in-memory, while two-tier cleanup execution logs and investigation holds activate once <code className="font-mono">0005</code> is applied.
            </div>
          )}

          {/* Security Monitoring Telemetry */}
          {securityMonitor && (
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
              <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4">
                <p className="text-[11px] text-[#665E59]">Perm Changes (7d)</p>
                <p className="mt-1 font-mono text-xl font-bold text-[#571C2C] tabular-nums">
                  {securityMonitor.recentPermissionChangesCount}
                </p>
              </div>
              <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4">
                <p className="text-[11px] text-[#665E59]">Active Temp Grants</p>
                <p className="mt-1 font-mono text-xl font-bold text-[#282321] tabular-nums">
                  {securityMonitor.activeTemporaryGrantsCount}
                </p>
                <p className="text-[10px] text-[#8A5618] tabular-nums">
                  {securityMonitor.expiringTemporaryGrantsCount} expiring &le;48h
                </p>
              </div>
              <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4">
                <p className="text-[11px] text-[#665E59]">Denied Access (7d)</p>
                <p className="mt-1 font-mono text-xl font-bold text-[#9B2C2C] tabular-nums">
                  {securityMonitor.recentUnauthorizedCount}
                </p>
              </div>
              <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4">
                <p className="text-[11px] text-[#665E59]">Suspensions / Fails</p>
                <p className="mt-1 font-mono text-xl font-bold text-[#72283D] tabular-nums">
                  {securityMonitor.recentSuspensionsOrRevocationsCount} / {securityMonitor.recentFailureCount}
                </p>
              </div>
              <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4">
                <p className="text-[11px] text-[#665E59]">Protected Logs</p>
                <p className="mt-1 font-mono text-xl font-bold text-[#245C3E] tabular-nums">
                  {securityMonitor.totalProtectedFinancialLogs}
                </p>
                <p className="text-[10px] text-[#665E59] tabular-nums">
                  {securityMonitor.totalUnderInvestigationLogs} on hold
                </p>
              </div>
              <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4">
                <p className="text-[11px] text-[#665E59]">Last Cleanup</p>
                {securityMonitor.lastCleanup ? (
                  <>
                    <p className="mt-1 font-mono text-sm font-bold text-[#282321] tabular-nums">
                      {securityMonitor.lastCleanup.deleted_count} purged
                    </p>
                    <p className="text-[10px] text-[#665E59] truncate">
                      {new Date(securityMonitor.lastCleanup.executed_at).toLocaleDateString()} ·{' '}
                      {securityMonitor.lastCleanup.status}
                    </p>
                  </>
                ) : (
                  <p className="mt-1 text-xs text-[#665E59]">No runs recorded</p>
                )}
              </div>
            </div>
          )}

          {/* Two-Tier Retention Policy & Automated Cleanup (Super Admin Only) */}
          {isSuperAdmin && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <form
                onSubmit={handleSaveRetentionPolicy}
                className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-4 lg:col-span-7"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#282321] flex items-center gap-2">
                      <Clock className="h-4 w-4 text-[#571C2C]" />
                      Two-Tier Audit Retention Policy
                    </h2>
                    <p className="text-xs text-[#665E59]">
                      Operational activity logs auto-clean daily at 03:00 UTC. Security, financial/payment/ticket records, and logs under investigation are strictly exempt.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
                  <div>
                    <label className="block font-medium text-[#282321] mb-1">
                      Operational Retention (days)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={365}
                      value={opRetentionDays}
                      onChange={(e) => setOpRetentionDays(Number(e.target.value))}
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[#282321] mb-1">
                      Security Retention (days &ge;90)
                    </label>
                    <input
                      type="number"
                      min={90}
                      max={3650}
                      value={secRetentionDays}
                      onChange={(e) => setSecRetentionDays(Number(e.target.value))}
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[#282321] mb-1">
                      Cleanup Batch Size
                    </label>
                    <input
                      type="number"
                      min={50}
                      max={2000}
                      value={batchSize}
                      onChange={(e) => setBatchSize(Number(e.target.value))}
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 font-mono text-sm"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="submit"
                    disabled={savingPolicy}
                    className="rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
                  >
                    {savingPolicy ? 'Saving...' : 'Save Retention Policy'}
                  </button>
                  <button
                    type="button"
                    disabled={runningCleanup}
                    onClick={handleRunCleanupNow}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-4 py-2 text-xs font-medium text-[#571C2C] hover:bg-[#EEE7DD] disabled:opacity-60"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {runningCleanup ? 'Running Cleanup...' : 'Run Cleanup Job Now'}
                  </button>
                </div>
              </form>

              <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-3 lg:col-span-5">
                <h2 className="font-display text-sm font-semibold text-[#282321]">
                  Recent Cleanup Executions
                </h2>
                {cleanupLogs.length === 0 ? (
                  <p className="text-xs text-[#665E59]">No cleanup jobs executed yet.</p>
                ) : (
                  <div className="divide-y divide-[#DDD4C6] max-h-40 overflow-y-auto text-xs">
                    {cleanupLogs.map((cl) => (
                      <div key={cl.id} className="flex items-center justify-between gap-2 py-2 first:pt-0">
                        <div className="min-w-0">
                          <p className="font-medium text-[#282321]">
                            {cl.deleted_count} operational deleted ({cl.retention_days_used}d cutoff)
                          </p>
                          <p className="text-[11px] text-[#665E59] truncate">
                            By {cl.triggered_by} · {new Date(cl.executed_at).toLocaleString()}
                          </p>
                        </div>
                        <StatusText status={cl.status} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Filter Toolbar */}
          <div className="flex flex-col gap-3 rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2 text-xs text-[#665E59]">
              <Lock className="h-3.5 w-3.5 text-[#571C2C]" />
              <span>
                Two-Tier Governance Ledger — Security, financial, and held logs cannot be altered or purged.
              </span>
            </div>
            <span className="font-mono text-xs text-[#665E59] tabular-nums">
              {pagination.totalItems} matching event(s)
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 sm:grid-cols-6">
            <div className="relative sm:col-span-2">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#665E59]" />
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search actor, action, entity ID..."
                className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] pl-8 pr-3 py-1.5 text-xs"
              />
            </div>
            <select
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-2.5 py-1.5 text-xs"
            >
              <option value="all">All Categories</option>
              <option value="security">Security &amp; Governance</option>
              <option value="operational">Operational</option>
            </select>
            <select
              value={outcomeFilter}
              onChange={(e) => {
                setOutcomeFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-2.5 py-1.5 text-xs"
            >
              <option value="all">All Outcomes</option>
              <option value="success">Success</option>
              <option value="denied">Denied</option>
              <option value="failure">Failure</option>
            </select>
            <select
              value={entityFilter}
              onChange={(e) => {
                setEntityFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-2.5 py-1.5 text-xs"
            >
              <option value="all">All Entities</option>
              {entityTypes.map((et) => (
                <option key={et} value={et}>
                  {et}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                aria-label="Start date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setPage(1);
                }}
                className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-2 py-1.5 text-xs"
              />
              <input
                type="date"
                aria-label="End date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setPage(1);
                }}
                className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-2 py-1.5 text-xs"
              />
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-[#DDD4C6] bg-[#FFFCF7]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#DDD4C6] bg-[#F8F4ED] font-medium text-[#665E59]">
                <tr>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Tier &amp; Protection</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Outcome</th>
                  <th className="px-4 py-3">Entity</th>
                  <th className="px-4 py-3">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DDD4C6]">
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-[#665E59]">
                      No audit events match your filter criteria.
                    </td>
                  </tr>
                ) : (
                  logs.map((log) => (
                    <tr key={log.id} className="hover:bg-[#F8F4ED]/60">
                      <td className="px-4 py-3 font-mono text-[#665E59] tabular-nums whitespace-nowrap">
                        {new Date(log.created_at).toLocaleString()}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {log.log_category === 'security' ? (
                            <span className="inline-flex items-center gap-1 font-medium text-[#571C2C]">
                              <ShieldCheck className="h-3.5 w-3.5" />
                              Security
                            </span>
                          ) : (
                            <span className="text-[#665E59]">Operational</span>
                          )}
                          {log.is_financial_protected && (
                            <span
                              title="Financial / Payment / Ticket Protected"
                              className="text-[10px] font-semibold text-[#245C3E]"
                            >
                              · Financial
                            </span>
                          )}
                          {log.under_investigation && (
                            <span
                              title="Exempt from cleanup under investigation hold"
                              className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#8A5618]"
                            >
                              <AlertTriangle className="h-3 w-3" />
                              Hold
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[#282321]">{log.actor_email || 'System'}</td>
                      <td className="px-4 py-3 font-mono font-medium text-[#571C2C]">
                        {log.action}
                      </td>
                      <td className="px-4 py-3">
                        {log.outcome === 'denied' ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-[#9B2C2C]">
                            <ShieldAlert className="h-3.5 w-3.5" />
                            denied
                          </span>
                        ) : log.outcome === 'failure' ? (
                          <span className="font-semibold text-[#8A5618]">failure</span>
                        ) : (
                          <span className="text-[#245C3E]">success</span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-[#665E59]">
                        {log.entity_type} {log.entity_id ? `(${log.entity_id.slice(0, 8)})` : ''}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => setInspectLog(log)}
                            className="font-medium text-[#571C2C] hover:underline"
                          >
                            Inspect
                          </button>
                          {isSuperAdmin && (
                            <button
                              type="button"
                              disabled={updatingHoldId === log.id}
                              onClick={() => handleToggleHold(log)}
                              className="text-[11px] font-medium text-[#72283D] hover:underline disabled:opacity-50"
                            >
                              {log.under_investigation ? 'Release Hold' : 'Hold'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {pagination.totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-[#665E59]">
              <span className="tabular-nums">
                Page {pagination.page} of {pagination.totalPages} ({pagination.totalItems} events)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-1.5 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </button>
                <button
                  type="button"
                  disabled={page >= pagination.totalPages}
                  onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-1.5 disabled:opacity-40"
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {inspectLog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#282321]/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#282321]">
                Audit Event Record
              </h3>
              <button
                type="button"
                onClick={() => setInspectLog(null)}
                className="rounded-lg p-1 text-[#665E59] hover:bg-[#F8F4ED]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-1 text-xs">
              <p>
                <strong>Action:</strong>{' '}
                <span className="font-mono text-[#571C2C]">{inspectLog.action}</span>
              </p>
              <p>
                <strong>Category &amp; Outcome:</strong>{' '}
                <span className="font-mono">
                  {inspectLog.log_category} · {inspectLog.outcome}
                </span>
              </p>
              <p>
                <strong>Retention Protection:</strong>{' '}
                {inspectLog.is_financial_protected
                  ? 'Financial / Order / Ticket Protected (Permanent)'
                  : inspectLog.under_investigation
                    ? 'Under Investigation Hold (Protected)'
                    : inspectLog.log_category === 'security'
                      ? `Security Log (${inspectLog.retention_days || 90}+ days)`
                      : `Operational Log (${inspectLog.retention_days || 7} days)`}
              </p>
              <p>
                <strong>Actor:</strong> {inspectLog.actor_email || 'System'}
              </p>
              <p>
                <strong>Entity:</strong> {inspectLog.entity_type} · {inspectLog.entity_id || '—'}
              </p>
              <p>
                <strong>Timestamp:</strong> {new Date(inspectLog.created_at).toLocaleString()}
              </p>
            </div>
            <pre className="max-h-64 overflow-auto rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-3 font-mono text-[11px] text-[#282321]">
              {JSON.stringify(inspectLog.metadata || {}, null, 2)}
            </pre>
            {isSuperAdmin && (
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={updatingHoldId === inspectLog.id}
                  onClick={() => handleToggleHold(inspectLog)}
                  className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-4 py-2 text-xs font-medium text-[#571C2C] hover:bg-[#EEE7DD]"
                >
                  {inspectLog.under_investigation
                    ? 'Release Investigation Hold'
                    : 'Place Under Investigation Hold'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </WorkspaceShell>
  );
}
