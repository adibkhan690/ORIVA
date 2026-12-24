'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { StatusText } from '@/components/ui/status-text';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type { SupportRequestRecord, SupportStatus } from '@/lib/types';

export default function AdminSupportPage() {
  const { authFetch, firebaseUser, hasPermission, loading: authLoading } = useAuth();
  const notify = useNotify();
  const [requests, setRequests] = useState<SupportRequestRecord[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});

  const canManageSupport = hasPermission('support.edit');

  const loadRequests = useCallback(async () => {
    const res = await authFetch('/api/support');
    if (res.ok) {
      const data = await res.json();
      setRequests(data.requests || []);
    }
  }, [authFetch]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && canManageSupport) {
      void Promise.resolve().then(() => loadRequests());
    }
  }, [firebaseUser, canManageSupport, loadRequests]);

  useOrivaRealtime(
    ['support_requests'],
    loadRequests,
    Boolean(firebaseUser?.emailVerified && canManageSupport)
  );

  const updateStatus = async (id: string, status: SupportStatus) => {
    const res = await authFetch(`/api/support/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status,
        resolutionNotes: notes[id],
      }),
    });
    if (res.ok) {
      notify.success('Ticket updated', `Support status changed to ${status.replace('_', ' ')}.`);
      await loadRequests();
    } else {
      const errData = await res.json().catch(() => ({}));
      notify.error('Update failed', errData.error || 'Could not update support ticket.');
    }
  };

  return (
    <WorkspaceShell title="Support Desk Queue" breadcrumb="ORIVA / Admin / Support">
      {!authLoading && !canManageSupport ? (
        <AccessDeniedPanel message="Support queue management requires authorized support administration permissions." />
      ) : (
        <div className="space-y-4">
          {requests.length === 0 ? (
            <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-8 text-center text-sm text-[#665E59]">
              No support requests in the queue.
            </div>
          ) : (
            requests.map((r) => (
              <div key={r.id} className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-xs text-[#571C2C]">
                      {r.ticket_code} · <span className="capitalize">{r.category}</span>
                    </p>
                    <h2 className="font-display text-base font-semibold text-[#282321]">{r.subject}</h2>
                    <p className="text-xs text-[#665E59]">
                      From {r.requester_name} ({r.requester_email})
                    </p>
                  </div>
                  <StatusText status={r.status} />
                </div>

                <p className="rounded-lg bg-[#F8F4ED] p-3 text-xs text-[#665E59]">{r.description}</p>

                <div className="flex flex-wrap items-center gap-3">
                  <input
                    value={notes[r.id] ?? r.resolution_notes ?? ''}
                    onChange={(e) => setNotes((p) => ({ ...p, [r.id]: e.target.value }))}
                    placeholder="Resolution notes..."
                    className="flex-1 min-w-[200px] rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs"
                  />
                  <select
                    value={r.status}
                    onChange={(e) => updateStatus(r.id, e.target.value as SupportStatus)}
                    className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs"
                  >
                    <option value="open">Open</option>
                    <option value="in_progress">In Progress</option>
                    <option value="resolved">Resolved</option>
                    <option value="closed">Closed</option>
                  </select>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </WorkspaceShell>
  );
}
