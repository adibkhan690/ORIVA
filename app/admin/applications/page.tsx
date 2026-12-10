'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ExternalLink, GitPullRequest, Search } from 'lucide-react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { StatusText } from '@/components/ui/status-text';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type { MembershipApplication } from '@/lib/types';

export default function AdminApplicationsPage() {
  const { authFetch, firebaseUser, hasPermission, loading: authLoading } = useAuth();
  const notify = useNotify();

  const [applications, setApplications] = useState<MembershipApplication[]>([]);
  const [selected, setSelected] = useState<MembershipApplication | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [tier, setTier] = useState('Standard Member');
  const [processing, setProcessing] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [confirmDecision, setConfirmDecision] = useState<'approved' | 'rejected' | null>(null);

  const canAccess =
    hasPermission('members.view') ||
    hasPermission('members.edit') ||
    hasPermission('approvals.view');

  const loadApps = useCallback(async () => {
    const res = await authFetch('/api/applications');
    const data = await res.json();
    if (res.ok) {
      setApplications(data.applications || []);
    } else {
      notify.error('Access denied', data.error || 'Could not load applications.');
    }
  }, [authFetch, notify]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && canAccess) {
      void Promise.resolve().then(() => loadApps());
    }
  }, [firebaseUser, canAccess, loadApps]);

  useOrivaRealtime(
    ['membership_applications'],
    loadApps,
    Boolean(firebaseUser?.emailVerified && canAccess)
  );

  const filteredApps = useMemo(() => {
    const q = search.trim().toLowerCase();
    return applications.filter((a) => {
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (!q) return true;
      return (
        a.full_name.toLowerCase().includes(q) ||
        a.email.toLowerCase().includes(q) ||
        (a.whatsapp_normalized || a.phone || '').toLowerCase().includes(q) ||
        (a.instagram_handle || '').toLowerCase().includes(q) ||
        (a.department?.name || '').toLowerCase().includes(q)
      );
    });
  }, [applications, search, statusFilter]);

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
    } else {
      notify.error('Document error', 'Unable to generate secure file preview link.');
    }
  };

  const handleDecision = async (decision: 'under_review' | 'approved' | 'rejected') => {
    if (!selected) return;
    setProcessing(true);
    try {
      const res = await authFetch(`/api/applications/${selected.id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, reviewNotes, tier }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Review failed', data.error || 'Review action could not be completed.');
      } else {
        if (decision === 'approved') {
          notify.success(
            'Membership approved',
            `${selected.full_name} is now verified with an active Digital ORIVA ID and department count updated.`
          );
        } else if (decision === 'rejected') {
          notify.info('Membership rejected', `${selected.full_name}'s application was declined.`);
        } else {
          notify.info('Application marked under review', `${selected.full_name} updated.`);
        }
        setSelected(null);
        setReviewNotes('');
        await loadApps();
      }
    } catch {
      notify.error('Network connection error', 'Unable to submit review decision.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <WorkspaceShell title="Membership Applications" breadcrumb="ORIVA / Admin / Applications">
      {!authLoading && !canAccess ? (
        <AccessDeniedPanel message="Membership application review requires authorized member management permissions." />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
            <div className="flex flex-1 flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#5E514F]" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter name, email, WhatsApp, Instagram, dept..."
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] pl-8 pr-3 py-1.5 text-xs"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
              >
                <option value="all">All Statuses ({applications.length})</option>
                <option value="submitted">Submitted</option>
                <option value="under_review">Under Review</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
                <option value="withdrawn">Withdrawn</option>
              </select>
            </div>
            <Link
              href="/admin/approvals"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs font-medium text-[#8A112C] hover:bg-[#F3E7CE]"
            >
              <GitPullRequest className="h-3.5 w-3.5" />
              <span>Open Unified Approvals Hub</span>
            </Link>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="divide-y divide-[#E3D4B7] rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] lg:col-span-7">
              {filteredApps.length === 0 ? (
                <p className="p-8 text-center text-sm text-[#5E514F]">
                  No membership applications match this filter.
                </p>
              ) : (
                filteredApps.map((app) => (
                  <button
                    key={app.id}
                    type="button"
                    onClick={() => {
                      setSelected(app);
                      setReviewNotes(app.review_notes || '');
                    }}
                    className={`flex w-full items-center justify-between gap-4 p-4 text-left transition-colors hover:bg-[#FAF1DF] ${
                      selected?.id === app.id ? 'bg-[#FAF1DF]' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-[#1E1617] truncate">{app.full_name}</p>
                      <p className="text-xs text-[#5E514F] truncate">
                        {app.email} · {app.department?.name || 'General'}
                        {app.instagram_handle ? ` · ${app.instagram_handle}` : ''}
                      </p>
                    </div>
                    <StatusText status={app.status} />
                  </button>
                ))
              )}
            </div>

            <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 lg:col-span-5">
              {!selected ? (
                <p className="text-sm text-[#5E514F]">
                  Select an application on the left to inspect candidate contact channels, background, optional CV, and record a decision.
                </p>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-2 border-b border-[#E3D4B7] pb-3">
                    <div>
                      <h2 className="font-display text-lg font-semibold text-[#1E1617]">
                        {selected.full_name}
                      </h2>
                      <p className="text-xs text-[#5E514F]">{selected.email}</p>
                    </div>
                    <StatusText status={selected.status} />
                  </div>

                  <div className="grid grid-cols-1 gap-2 rounded-lg bg-[#FAF1DF] p-3 text-xs sm:grid-cols-2">
                    <p>
                      <span className="font-medium text-[#1E1617]">WhatsApp: </span>
                      <span className="font-mono text-[#5E514F]">
                        {selected.whatsapp_normalized || selected.phone || '—'}
                      </span>
                    </p>
                    <p>
                      <span className="font-medium text-[#1E1617]">Instagram: </span>
                      <span className="font-mono text-[#5E514F]">
                        {selected.instagram_handle || selected.instagram_input || '—'}
                      </span>
                    </p>
                    {selected.date_of_birth && (
                      <p>
                        <span className="font-medium text-[#1E1617]">DOB: </span>
                        <span className="font-mono text-[#5E514F]">{selected.date_of_birth}</span>
                      </p>
                    )}
                    {selected.city_country && (
                      <p>
                        <span className="font-medium text-[#1E1617]">Location: </span>
                        <span className="text-[#5E514F]">{selected.city_country}</span>
                      </p>
                    )}
                    {selected.education_background && (
                      <p className="sm:col-span-2">
                        <span className="font-medium text-[#1E1617]">Education: </span>
                        <span className="text-[#5E514F]">{selected.education_background}</span>
                      </p>
                    )}
                    {selected.current_occupation && (
                      <p className="sm:col-span-2">
                        <span className="font-medium text-[#1E1617]">Occupation: </span>
                        <span className="text-[#5E514F]">{selected.current_occupation}</span>
                      </p>
                    )}
                    {selected.availability_hours && (
                      <p className="sm:col-span-2">
                        <span className="font-medium text-[#1E1617]">Availability: </span>
                        <span className="text-[#5E514F]">{selected.availability_hours}</span>
                      </p>
                    )}
                  </div>

                  <div className="space-y-2 text-xs">
                    <p>
                      <span className="font-medium text-[#1E1617]">Department: </span>
                      <span className="text-[#5E514F]">
                        {selected.department?.name || 'Not specified'}
                      </span>
                    </p>
                    {selected.skills && (
                      <>
                        <p className="font-medium text-[#1E1617]">Skills:</p>
                        <p className="rounded-lg bg-[#FAF1DF] p-3 text-[#5E514F]">{selected.skills}</p>
                      </>
                    )}
                    <p className="font-medium text-[#1E1617]">Motivation:</p>
                    <p className="rounded-lg bg-[#FAF1DF] p-3 text-[#5E514F]">{selected.motivation}</p>
                    {selected.experience_summary && (
                      <>
                        <p className="font-medium text-[#1E1617]">Experience:</p>
                        <p className="rounded-lg bg-[#FAF1DF] p-3 text-[#5E514F]">
                          {selected.experience_summary}
                        </p>
                      </>
                    )}
                  </div>

                  {(selected.cv_optional_path || selected.document_paths.length > 0) && (
                    <div className="space-y-1.5">
                      <p className="text-xs font-medium text-[#1E1617]">Private Supporting Files:</p>
                      {Array.from(
                        new Set([
                          ...(selected.cv_optional_path ? [selected.cv_optional_path] : []),
                          ...(selected.document_paths || []),
                        ])
                      ).map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => openDocument(p)}
                          className="flex items-center gap-1.5 text-xs font-medium text-[#8A112C] hover:underline"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span>Open {p.split('/').pop()}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="space-y-2 border-t border-[#E3D4B7] pt-3">
                    <input
                      value={tier}
                      onChange={(e) => setTier(e.target.value)}
                      placeholder="Membership Tier (e.g. Standard Member)"
                      className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                    />
                    <textarea
                      rows={3}
                      value={reviewNotes}
                      onChange={(e) => setReviewNotes(e.target.value)}
                      placeholder="Internal review notes or decision rationale..."
                      className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                    />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={processing}
                      onClick={() => setConfirmDecision('approved')}
                      className="rounded-lg bg-[#166534] px-3.5 py-2 text-xs font-medium text-white hover:opacity-90 disabled:opacity-60"
                    >
                      Approve &amp; Issue ID
                    </button>
                    <button
                      type="button"
                      disabled={processing}
                      onClick={() => handleDecision('under_review')}
                      className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2 text-xs font-medium text-[#1E1617] disabled:opacity-60"
                    >
                      Mark Under Review
                    </button>
                    <button
                      type="button"
                      disabled={processing}
                      onClick={() => setConfirmDecision('rejected')}
                      className="rounded-lg bg-[#B91C1C] px-3.5 py-2 text-xs font-medium text-white hover:opacity-90 disabled:opacity-60"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {selected && confirmDecision && (
        <ConfirmDialog
          open={Boolean(confirmDecision)}
          title={
            confirmDecision === 'approved'
              ? `Approve Membership: ${selected.full_name}`
              : `Reject Application: ${selected.full_name}`
          }
          description={
            confirmDecision === 'approved'
              ? `Approve ${selected.full_name}'s membership, issue a unique Digital ORIVA ID, and assign them to ${selected.department?.name || 'the organization'}?`
              : `Reject ${selected.full_name}'s membership application? They will be notified of your review notes.`
          }
          confirmLabel={confirmDecision === 'approved' ? 'Approve & Issue ID' : 'Confirm Rejection'}
          variant={confirmDecision === 'approved' ? 'primary' : 'danger'}
          onConfirm={() => handleDecision(confirmDecision)}
          onClose={() => setConfirmDecision(null)}
        />
      )}
    </WorkspaceShell>
  );
}
