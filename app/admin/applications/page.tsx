'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { StatusText } from '@/components/ui/status-text';
import { useAuth } from '@/components/providers/auth-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type { MembershipApplication } from '@/lib/types';

export default function AdminApplicationsPage() {
  const { authFetch, firebaseUser } = useAuth();
  const [applications, setApplications] = useState<MembershipApplication[]>([]);
  const [selected, setSelected] = useState<MembershipApplication | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [tier, setTier] = useState('Standard Member');
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState('');

  const loadApps = useCallback(async () => {
    const res = await authFetch('/api/applications');
    const data = await res.json();
    if (res.ok) {
      setApplications(data.applications || []);
    } else {
      setError(data.error || 'Access denied.');
    }
  }, [authFetch]);

  useEffect(() => {
    if (firebaseUser?.emailVerified) {
      void Promise.resolve().then(() => loadApps());
    }
  }, [firebaseUser, loadApps]);

  useOrivaRealtime(['membership_applications'], loadApps, Boolean(firebaseUser?.emailVerified));

  const openDocument = async (path: string) => {
    const res = await authFetch('/api/storage/signed-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bucket: 'application-documents', path }),
    });
    const data = await res.json();
    if (res.ok && data.signedUrl) {
      const a = document.createElement('a');
      a.href = data.signedUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
    }
  };

  const handleDecision = async (decision: 'under_review' | 'approved' | 'rejected') => {
    if (!selected) return;
    setProcessing(true);
    setError('');
    try {
      const res = await authFetch(`/api/applications/${selected.id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, reviewNotes, tier }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Review action failed.');
      } else {
        setSelected(null);
        setReviewNotes('');
        await loadApps();
      }
    } finally {
      setProcessing(false);
    }
  };

  return (
    <WorkspaceShell title="Membership Applications" breadcrumb="ORIVA / Admin / Applications">
      <div className="space-y-6">
        {error && (
          <div className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="divide-y divide-[#E5DDD0] rounded-xl border border-[#E5DDD0] bg-white lg:col-span-7">
            {applications.length === 0 ? (
              <p className="p-8 text-center text-sm text-[#5C514E]">
                No membership applications recorded yet.
              </p>
            ) : (
              applications.map((app) => (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => {
                    setSelected(app);
                    setReviewNotes(app.review_notes || '');
                  }}
                  className={`flex w-full items-center justify-between gap-4 p-4 text-left transition-colors hover:bg-[#FAF7F2] ${
                    selected?.id === app.id ? 'bg-[#FAF7F2]' : ''
                  }`}
                >
                  <div className="min-w-0">
                    <p className="font-medium text-[#1B1615] truncate">{app.full_name}</p>
                    <p className="text-xs text-[#5C514E] truncate">
                      {app.email} · {app.department?.name || 'General'}
                    </p>
                  </div>
                  <StatusText status={app.status} />
                </button>
              ))
            )}
          </div>

          <div className="rounded-xl border border-[#E5DDD0] bg-white p-6 lg:col-span-5">
            {!selected ? (
              <p className="text-sm text-[#5C514E]">
                Select an application on the left to inspect candidate details, open private documents, and record a decision.
              </p>
            ) : (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2 border-b border-[#E5DDD0] pb-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-[#1B1615]">
                      {selected.full_name}
                    </h2>
                    <p className="text-xs text-[#5C514E]">{selected.email}</p>
                  </div>
                  <StatusText status={selected.status} />
                </div>

                <div className="space-y-2 text-xs">
                  <p>
                    <span className="font-medium text-[#1B1615]">Department: </span>
                    <span className="text-[#5C514E]">
                      {selected.department?.name || 'Not specified'}
                    </span>
                  </p>
                  <p className="font-medium text-[#1B1615]">Motivation:</p>
                  <p className="rounded-lg bg-[#FAF7F2] p-3 text-[#5C514E]">{selected.motivation}</p>
                  {selected.experience_summary && (
                    <>
                      <p className="font-medium text-[#1B1615]">Experience:</p>
                      <p className="rounded-lg bg-[#FAF7F2] p-3 text-[#5C514E]">
                        {selected.experience_summary}
                      </p>
                    </>
                  )}
                </div>

                {selected.document_paths.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-[#1B1615]">Private Supporting Files:</p>
                    {selected.document_paths.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => openDocument(p)}
                        className="flex items-center gap-1.5 text-xs font-medium text-[#6B1D2F] hover:underline"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>Open {p.split('/').pop()}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="space-y-2 border-t border-[#E5DDD0] pt-3">
                  <input
                    value={tier}
                    onChange={(e) => setTier(e.target.value)}
                    placeholder="Membership Tier (e.g. Standard Member)"
                    className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-xs"
                  />
                  <textarea
                    rows={3}
                    value={reviewNotes}
                    onChange={(e) => setReviewNotes(e.target.value)}
                    placeholder="Internal review notes or decision rationale..."
                    className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-xs"
                  />
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={processing}
                    onClick={() => handleDecision('approved')}
                    className="rounded-lg bg-[#166534] px-3.5 py-2 text-xs font-medium text-white hover:opacity-90"
                  >
                    Approve &amp; Issue ID
                  </button>
                  <button
                    type="button"
                    disabled={processing}
                    onClick={() => handleDecision('under_review')}
                    className="rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3.5 py-2 text-xs font-medium text-[#1B1615]"
                  >
                    Mark Under Review
                  </button>
                  <button
                    type="button"
                    disabled={processing}
                    onClick={() => handleDecision('rejected')}
                    className="rounded-lg bg-[#B91C1C] px-3.5 py-2 text-xs font-medium text-white hover:opacity-90"
                  >
                    Reject
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </WorkspaceShell>
  );
}
