'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { AutoResizeTextarea } from '@/components/ui/auto-resize-textarea';
import { StatusText } from '@/components/ui/status-text';
import { OrivaAssistantPanel } from '@/components/ai/oriva-assistant-panel';
import { useAuth } from '@/components/providers/auth-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type { SupportRequestRecord } from '@/lib/types';

export default function DashboardSupportPage() {
  const { authFetch, profile, firebaseUser } = useAuth();
  const [requests, setRequests] = useState<SupportRequestRecord[]>([]);
  const [category, setCategory] = useState<
    'general' | 'membership' | 'ticketing' | 'payment' | 'technical' | 'governance'
  >('general');
  const [priority, setPriority] = useState<'low' | 'normal' | 'high'>('normal');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const loadRequests = useCallback(async () => {
    const res = await authFetch('/api/support?scope=mine');
    if (res.ok) {
      const data = await res.json();
      setRequests(data.requests || []);
    }
  }, [authFetch]);

  useEffect(() => {
    if (firebaseUser?.emailVerified) {
      void Promise.resolve().then(() => loadRequests());
    }
  }, [firebaseUser, loadRequests]);

  useOrivaRealtime(['support_requests'], loadRequests, Boolean(firebaseUser?.emailVerified));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await authFetch('/api/support', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requesterName: profile?.full_name || firebaseUser?.displayName || 'User',
          requesterEmail: profile?.email || firebaseUser?.email || '',
          category,
          priority,
          subject,
          description,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not create support request.');
      } else {
        setSubject('');
        setDescription('');
        await loadRequests();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <WorkspaceShell title="Support & Issue Reporting" breadcrumb="ORIVA / Workspace / Support">
      <div className="space-y-6">
        <OrivaAssistantPanel module="support" onActionExecuted={loadRequests} />
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        <form
          onSubmit={handleSubmit}
          className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-4 lg:col-span-5"
        >
          <h2 className="font-display text-lg font-semibold text-[#1E1617]">
            Submit New Request
          </h2>
          {error && (
            <div className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
              {error}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as typeof category)}
              className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
            >
              <option value="general">General</option>
              <option value="membership">Membership</option>
              <option value="ticketing">Ticketing</option>
              <option value="payment">Payment</option>
              <option value="technical">Technical</option>
              <option value="governance">Governance</option>
            </select>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as typeof priority)}
              className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
            >
              <option value="low">Low Priority</option>
              <option value="normal">Normal Priority</option>
              <option value="high">High Priority</option>
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="sup-subject" className="block text-xs font-medium text-[#1E1617]">
              Subject
            </label>
            <input
              id="sup-subject"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g., Payment receipt confirmation or department assignment"
              className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm focus:border-[#8A112C] focus:outline-none"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="sup-desc" className="block text-xs font-medium text-[#1E1617]">
              Description &amp; Context
            </label>
            <AutoResizeTextarea
              id="sup-desc"
              minRows={4}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe the issue, ticket code, or administrative action needed..."
              className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm focus:border-[#8A112C] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-[#8A112C] py-2.5 text-sm font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
          >
            {submitting ? 'Submitting...' : 'Submit Support Request'}
          </button>
        </form>

        <section className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-4 lg:col-span-7">
          <h2 className="font-display text-lg font-semibold text-[#1E1617]">
            My Support Tickets
          </h2>
          {requests.length === 0 ? (
            <p className="text-sm text-[#5E514F]">No support tickets logged yet.</p>
          ) : (
            <div className="divide-y divide-[#E3D4B7]">
              {requests.map((r) => (
                <div key={r.id} className="py-3.5 first:pt-0 last:pb-0 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-medium text-[#8A112C]">
                      {r.ticket_code}
                    </span>
                    <StatusText status={r.status} />
                  </div>
                  <p className="text-sm font-medium text-[#1E1617]">{r.subject}</p>
                  <p className="text-xs text-[#5E514F]">{r.description}</p>
                  {r.resolution_notes && (
                    <p className="rounded bg-[#FAF1DF] p-2 text-xs text-[#1E1617]">
                      Resolution: {r.resolution_notes}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
        </div>
      </div>
    </WorkspaceShell>
  );
}
