'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type { AuditLogRecord } from '@/lib/types';

export default function AdminAuditLogsPage() {
  const { authFetch, role, firebaseUser } = useAuth();
  const [logs, setLogs] = useState<AuditLogRecord[]>([]);

  const loadLogs = useCallback(async () => {
    const res = await authFetch('/api/admin/settings');
    if (res.ok) {
      const data = await res.json();
      setLogs(data.auditLogs || []);
    }
  }, [authFetch]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && role === 'super_admin') {
      void Promise.resolve().then(() => loadLogs());
    }
  }, [firebaseUser, role, loadLogs]);

  useOrivaRealtime(['audit_logs'], loadLogs, Boolean(firebaseUser?.emailVerified && role === 'super_admin'));

  if (role !== 'super_admin') {
    return (
      <WorkspaceShell title="Audit Logs" breadcrumb="ORIVA / Admin / Audit Logs">
        <div className="rounded-xl border border-[#E5DDD0] bg-white p-8 text-sm text-[#5C514E]">
          Super Admin privileges are required to view institutional audit trails.
        </div>
      </WorkspaceShell>
    );
  }

  return (
    <WorkspaceShell title="Audit Logs" breadcrumb="ORIVA / Admin / Audit Logs">
      <div className="overflow-x-auto rounded-xl border border-[#E5DDD0] bg-white">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#E5DDD0] bg-[#FAF7F2] font-medium text-[#5C514E]">
            <tr>
              <th className="px-4 py-3">Timestamp</th>
              <th className="px-4 py-3">Actor</th>
              <th className="px-4 py-3">Action</th>
              <th className="px-4 py-3">Entity</th>
              <th className="px-4 py-3">Metadata</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E5DDD0]">
            {logs.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-[#5C514E]">
                  No audit events logged yet.
                </td>
              </tr>
            ) : (
              logs.map((log) => (
                <tr key={log.id} className="hover:bg-[#FAF7F2]/60">
                  <td className="px-4 py-3 font-mono text-[#5C514E] tabular-nums whitespace-nowrap">
                    {new Date(log.created_at).toLocaleString()}
                  </td>
                  <td className="px-4 py-3 text-[#1B1615]">{log.actor_email || 'System'}</td>
                  <td className="px-4 py-3 font-mono font-medium text-[#6B1D2F]">{log.action}</td>
                  <td className="px-4 py-3 font-mono text-[#5C514E]">
                    {log.entity_type} {log.entity_id ? `(${log.entity_id.slice(0, 8)})` : ''}
                  </td>
                  <td className="px-4 py-3 font-mono text-[#5C514E] max-w-xs truncate">
                    {JSON.stringify(log.metadata)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </WorkspaceShell>
  );
}
