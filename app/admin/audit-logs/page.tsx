'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Lock, Search, X } from 'lucide-react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type { AuditLogRecord } from '@/lib/types';

const PAGE_SIZE = 15;

export default function AdminAuditLogsPage() {
  const { authFetch, role, firebaseUser, hasPermission, loading: authLoading } = useAuth();
  const [logs, setLogs] = useState<AuditLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [entityFilter, setEntityFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');
  const [page, setPage] = useState(1);
  const [inspectLog, setInspectLog] = useState<AuditLogRecord | null>(null);

  const canViewAudit = role === 'super_admin' || hasPermission('audit.view');

  const loadLogs = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/settings');
      if (res.ok) {
        const data = await res.json();
        setLogs(data.auditLogs || []);
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && canViewAudit) {
      void Promise.resolve().then(() => loadLogs());
    }
  }, [firebaseUser, canViewAudit, loadLogs]);

  useOrivaRealtime(['audit_logs'], loadLogs, Boolean(firebaseUser?.emailVerified && canViewAudit));

  const entityTypes = useMemo(
    () => Array.from(new Set(logs.map((l) => l.entity_type).filter(Boolean))).sort(),
    [logs]
  );

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (entityFilter !== 'all' && l.entity_type !== entityFilter) return false;
      if (dateFilter && !l.created_at.startsWith(dateFilter)) return false;
      if (!q) return true;
      return (
        l.action.toLowerCase().includes(q) ||
        (l.actor_email || '').toLowerCase().includes(q) ||
        (l.entity_type || '').toLowerCase().includes(q) ||
        (l.entity_id || '').toLowerCase().includes(q) ||
        JSON.stringify(l.metadata || {}).toLowerCase().includes(q)
      );
    });
  }, [logs, search, entityFilter, dateFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredLogs.length / PAGE_SIZE));
  const pagedLogs = filteredLogs.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <WorkspaceShell title="Audit Logs" breadcrumb="ORIVA / Admin / Audit Logs">
      {!authLoading && !canViewAudit ? (
        <AccessDeniedPanel message="Institutional audit trails are restricted to the Super Admin and authorized governance auditors." />
      ) : loading && canViewAudit ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#E3D4B7] bg-[#FFFDF8]" />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2 text-xs text-[#5E514F]">
              <Lock className="h-3.5 w-3.5 text-[#8A112C]" />
              <span>Immutable Governance Ledger — Append-only records cannot be edited or deleted.</span>
            </div>
            <span className="font-mono text-xs text-[#5E514F] tabular-nums">
              {filteredLogs.length} event(s)
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4 sm:grid-cols-4">
            <div className="relative sm:col-span-2">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#5E514F]" />
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search actor, action, entity ID, or details..."
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] pl-8 pr-3 py-1.5 text-xs"
              />
            </div>
            <select
              value={entityFilter}
              onChange={(e) => {
                setEntityFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
            >
              <option value="all">All Entities</option>
              {entityTypes.map((et) => (
                <option key={et} value={et}>
                  {et}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => {
                setDateFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
            />
          </div>

          <div className="overflow-x-auto rounded-xl border border-[#E3D4B7] bg-[#FFFDF8]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E3D4B7] bg-[#FAF1DF] font-medium text-[#5E514F]">
                <tr>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Entity</th>
                  <th className="px-4 py-3">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3D4B7]">
                {pagedLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-[#5E514F]">
                      No audit events match your filter criteria.
                    </td>
                  </tr>
                ) : (
                  pagedLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-[#FAF1DF]/60">
                      <td className="px-4 py-3 font-mono text-[#5E514F] tabular-nums whitespace-nowrap">
                        {new Date(log.created_at).toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-[#1E1617]">{log.actor_email || 'System'}</td>
                      <td className="px-4 py-3 font-mono font-medium text-[#8A112C]">
                        {log.action}
                      </td>
                      <td className="px-4 py-3 font-mono text-[#5E514F]">
                        {log.entity_type} {log.entity_id ? `(${log.entity_id.slice(0, 8)})` : ''}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => setInspectLog(log)}
                          className="font-medium text-[#8A112C] hover:underline"
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-[#5E514F]">
              <span className="tabular-nums">
                Page {page} of {totalPages}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 disabled:opacity-40"
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {inspectLog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1E1617]/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#1E1617]">
                Audit Event Record
              </h3>
              <button
                type="button"
                onClick={() => setInspectLog(null)}
                className="rounded-lg p-1 text-[#5E514F] hover:bg-[#FAF1DF]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-1 text-xs">
              <p>
                <strong>Action:</strong> <span className="font-mono text-[#8A112C]">{inspectLog.action}</span>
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
            <pre className="max-h-64 overflow-auto rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-3 font-mono text-[11px] text-[#1E1617]">
              {JSON.stringify(inspectLog.metadata || {}, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </WorkspaceShell>
  );
}
