'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CalendarRange, ExternalLink, GitPullRequest, Plus, Search, Trash2 } from 'lucide-react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { AutoResizeTextarea } from '@/components/ui/auto-resize-textarea';
import { ScopedCategorySelect } from '@/components/ui/scoped-category-select';
import { StatusText } from '@/components/ui/status-text';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import {
  CIRCULAR_PRESET_CATEGORIES,
  validateScopedCategoryInput,
} from '@/lib/validation/scoped-category';
import type { ApplicationCircular, Department, MembershipApplication } from '@/lib/types';

export default function AdminApplicationsPage() {
  const { authFetch, firebaseUser, hasPermission, loading: authLoading } = useAuth();
  const notify = useNotify();

  const [applications, setApplications] = useState<MembershipApplication[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [circulars, setCirculars] = useState<ApplicationCircular[]>([]);
  const [canManageCirculars, setCanManageCirculars] = useState(false);
  const [canDeleteCirculars, setCanDeleteCirculars] = useState(false);
  const [showCircularPanel, setShowCircularPanel] = useState(false);
  const [cTitle, setCTitle] = useState('');
  const [cCycle, setCCycle] = useState('');
  const [cUseCustomCategory, setCUseCustomCategory] = useState(false);
  const [cCustomCategory, setCCustomCategory] = useState('');
  const [cDeptId, setCDeptId] = useState('');
  const [cOpensAt, setCOpensAt] = useState('');
  const [cClosesAt, setCClosesAt] = useState('');
  const [cMaxApplicants, setCMaxApplicants] = useState('');
  const [cDesc, setCDesc] = useState('');
  const [savingCircular, setSavingCircular] = useState(false);
  const [circularError, setCircularError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [deleteCircularTarget, setDeleteCircularTarget] = useState<ApplicationCircular | null>(null);

  const [selected, setSelected] = useState<MembershipApplication | null>(null);
  const [approvedDeptId, setApprovedDeptId] = useState('');
  const [reviewNotes, setReviewNotes] = useState('');
  const [tier, setTier] = useState('Standard Member');
  const [processing, setProcessing] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [circularFilter, setCircularFilter] = useState('all');
  const [confirmDecision, setConfirmDecision] = useState<'approved' | 'rejected' | null>(null);

  const canAccess =
    hasPermission('members.view') ||
    hasPermission('members.edit') ||
    hasPermission('approvals.view');

  const loadApps = useCallback(async () => {
    setLoadError('');
    try {
      const [appRes, pubRes, circRes] = await Promise.all([
        authFetch('/api/applications'),
        fetch('/api/public/overview', { cache: 'no-store' }),
        authFetch('/api/circulars?includeAll=true'),
      ]);
      const data = await appRes.json();
      const pubData = await pubRes.json().catch(() => ({}));
      const circData = await circRes.json().catch(() => ({}));
      if (appRes.ok) {
        setApplications(data.applications || []);
      } else {
        const msg = data.error || 'Could not load applications.';
        setLoadError(msg);
        notify.error('Applications load failed', msg);
      }
      if (Array.isArray(pubData.departments)) {
        setDepartments(pubData.departments);
      }
      if (Array.isArray(circData.circulars)) {
        setCirculars(circData.circulars);
        setCanManageCirculars(Boolean(circData.canManageCirculars));
        setCanDeleteCirculars(Boolean(circData.canDeleteCirculars));
      }
    } catch {
      const msg = 'Unable to connect to the server to load membership applications.';
      setLoadError(msg);
      notify.error('Connection error', msg);
    }
  }, [authFetch, notify]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && canAccess) {
      void Promise.resolve().then(() => loadApps());
    }
  }, [firebaseUser, canAccess, loadApps]);

  useOrivaRealtime(
    ['membership_applications', 'application_circulars'],
    loadApps,
    Boolean(firebaseUser?.emailVerified && canAccess)
  );

  const handleCreateCircular = async (e: React.FormEvent) => {
    e.preventDefault();
    setCircularError('');
    if (!cTitle.trim() || !cOpensAt || !cClosesAt) {
      setCircularError('Circular title, opens-at, and closes-at timestamps are required.');
      notify.warning('Missing details', 'Circular title, opens-at, and closes-at timestamps are required.');
      return;
    }

    if (cUseCustomCategory) {
      const catCheck = validateScopedCategoryInput({
        customCategory: cCustomCategory,
        presetLabels: CIRCULAR_PRESET_CATEGORIES.map((c) => c.label),
        required: true,
      });
      if (!catCheck.valid) {
        setCircularError(catCheck.error || 'Enter a valid custom circular category.');
        return;
      }
    }

    setSavingCircular(true);
    try {
      const res = await authFetch('/api/circulars', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: cTitle.trim(),
          recruitmentCycle: cUseCustomCategory ? cCustomCategory.trim() : cCycle.trim(),
          customCategory: cUseCustomCategory ? cCustomCategory.trim() : '',
          departmentId: cDeptId || null,
          opensAt: new Date(cOpensAt).toISOString(),
          closesAt: new Date(cClosesAt).toISOString(),
          maxApplicants: cMaxApplicants ? Number(cMaxApplicants) : null,
          description: cDesc.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCircularError(data.error || 'Unable to create application circular.');
        notify.error('Circular error', data.error || 'Unable to create application circular.');
      } else {
        notify.success('Application Circular published', `${data.circular.title} (${data.circular.status})`);
        setCTitle('');
        setCCycle('');
        setCUseCustomCategory(false);
        setCCustomCategory('');
        setCDeptId('');
        setCOpensAt('');
        setCClosesAt('');
        setCMaxApplicants('');
        setCDesc('');
        await loadApps();
      }
    } finally {
      setSavingCircular(false);
    }
  };

  const handleCircularStatus = async (id: string, status: 'open' | 'closed' | 'cancelled') => {
    const res = await authFetch('/api/circulars', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, status }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify.error('Update failed', data.error || 'Could not change circular status.');
    } else {
      notify.success('Circular updated', `Circular marked as ${status}.`);
      await loadApps();
    }
  };

  const handleDeleteCircular = async () => {
    if (!deleteCircularTarget) return;
    const res = await authFetch(`/api/circulars?id=${encodeURIComponent(deleteCircularTarget.id)}`, {
      method: 'DELETE',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify.error('Delete blocked', data.error || 'Could not delete circular.');
    } else {
      notify.info('Circular deleted', `${deleteCircularTarget.title} removed.`);
      setDeleteCircularTarget(null);
      await loadApps();
    }
  };

  const filteredApps = useMemo(() => {
    const q = search.trim().toLowerCase();
    return applications.filter((a) => {
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (circularFilter !== 'all' && a.circular_id !== circularFilter) return false;
      if (!q) return true;
      return (
        a.full_name.toLowerCase().includes(q) ||
        a.email.toLowerCase().includes(q) ||
        (a.whatsapp_normalized || a.phone || '').toLowerCase().includes(q) ||
        (a.instagram_handle || '').toLowerCase().includes(q) ||
        (a.department?.name || '').toLowerCase().includes(q) ||
        (a.circular?.title || '').toLowerCase().includes(q)
      );
    });
  }, [applications, search, statusFilter, circularFilter]);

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
        body: JSON.stringify({
          decision,
          reviewNotes,
          tier,
          ...(decision === 'approved' && approvedDeptId ? { approvedDepartmentId: approvedDeptId } : {}),
        }),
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
          {loadError && (
            <div className="rounded-xl border border-[#B91C1C]/40 bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]">
              {loadError}
            </div>
          )}
          {/* Application Circulars Control Header & Panel */}
          <section className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CalendarRange className="h-4 w-4 text-[#8A112C]" />
                <div>
                  <h2 className="font-display text-sm font-semibold text-[#1E1617]">
                    Application Circulars ({circulars.filter((c) => c.status === 'open').length} Open · {circulars.length} Total)
                  </h2>
                  <p className="text-[11px] text-[#5E514F]">
                    Membership applications are accepted only during open circular intake windows.
                  </p>
                </div>
              </div>
              {canManageCirculars && (
                <button
                  type="button"
                  onClick={() => setShowCircularPanel((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#8A112C] px-3 py-1.5 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{showCircularPanel ? 'Hide Circular Manager' : 'Manage Circulars'}</span>
                </button>
              )}
            </div>

            {showCircularPanel && canManageCirculars && (
              <div className="grid grid-cols-1 gap-5 border-t border-[#E3D4B7] pt-4 lg:grid-cols-12">
                <form onSubmit={handleCreateCircular} className="space-y-3 lg:col-span-5">
                  <p className="text-xs font-semibold text-[#1E1617]">Publish New Application Circular</p>
                  {circularError && (
                    <p className="rounded border border-[#B91C1C]/35 bg-[#FEF2F2] px-3 py-1.5 text-xs text-[#B91C1C]">
                      {circularError}
                    </p>
                  )}
                  <input
                    required
                    value={cTitle}
                    onChange={(e) => setCTitle(e.target.value)}
                    placeholder="Circular title (e.g. Autumn 2026 General Intake)"
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs placeholder:text-[#5E514F]/65"
                  />
                  <ScopedCategorySelect
                    label="Circular Category / Track"
                    options={CIRCULAR_PRESET_CATEGORIES.map((c) => ({
                      value: c.value,
                      label: c.label,
                    }))}
                    selectedPreset={cCycle}
                    customCategory={cCustomCategory}
                    useCustom={cUseCustomCategory}
                    canAddNew={canManageCirculars}
                    onSelectPreset={(val) => setCCycle(val)}
                    onToggleCustom={(enabled) => setCUseCustomCategory(enabled)}
                    onCustomChange={(val) => setCCustomCategory(val)}
                    emptyOptionLabel="General Recruitment (Default)"
                    placeholder="e.g. Research Fellowship Track 2026"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      value={cCycle}
                      onChange={(e) => setCCycle(e.target.value)}
                      placeholder="Cycle code (e.g. 2026-Q3)"
                      className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs placeholder:text-[#5E514F]/65"
                    />
                    <input
                      type="number"
                      min={1}
                      value={cMaxApplicants}
                      onChange={(e) => setCMaxApplicants(e.target.value)}
                      placeholder="Max seats (optional)"
                      className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs placeholder:text-[#5E514F]/65"
                    />
                  </div>
                  <select
                    value={cDeptId}
                    onChange={(e) => setCDeptId(e.target.value)}
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
                  >
                    <option value="">All Active Departments</option>
                    {departments
                      .filter((d) => !d.status || d.status === 'active')
                      .map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                  </select>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="block text-[11px] text-[#5E514F]">Opens At</label>
                      <input
                        required
                        type="datetime-local"
                        value={cOpensAt}
                        onChange={(e) => setCOpensAt(e.target.value)}
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] text-[#5E514F]">Closes At</label>
                      <input
                        required
                        type="datetime-local"
                        value={cClosesAt}
                        onChange={(e) => setCClosesAt(e.target.value)}
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                  <AutoResizeTextarea
                    minRows={2}
                    value={cDesc}
                    onChange={(e) => setCDesc(e.target.value)}
                    placeholder="Summarize intake eligibility, orientation expectations, or department scope..."
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs placeholder:text-[#5E514F]/65"
                  />
                  <button
                    type="submit"
                    disabled={savingCircular}
                    className="rounded-lg bg-[#8A112C] px-4 py-1.5 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
                  >
                    {savingCircular ? 'Publishing...' : 'Publish Circular'}
                  </button>
                </form>

                <div className="space-y-2 lg:col-span-7">
                  <p className="text-xs font-semibold text-[#1E1617]">Configured Circulars</p>
                  {circulars.length === 0 ? (
                    <p className="rounded-lg bg-[#FAF1DF] p-4 text-xs text-[#5E514F]">
                      No Application Circulars created yet.
                    </p>
                  ) : (
                    <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                      {circulars.map((c) => (
                        <div
                          key={c.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-3 text-xs"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-[#1E1617] truncate">{c.title}</span>
                              <StatusText status={c.status} />
                              <span className="text-[11px] font-medium text-[#8A112C]">
                                · {c.department?.name ? `Fixed: ${c.department.name}` : 'All Active Departments'}
                              </span>
                              {(c.custom_category || c.recruitment_cycle) && (
                                <span className="text-[11px] text-[#633056]">
                                  · {c.custom_category || c.recruitment_cycle}
                                </span>
                              )}
                            </div>
                            <p className="font-mono text-[11px] text-[#5E514F] tabular-nums">
                              {new Date(c.opens_at).toLocaleDateString()} → {new Date(c.closes_at).toLocaleDateString()}
                              {typeof c.application_count === 'number'
                                ? ` · ${c.application_count}${c.max_applicants ? `/${c.max_applicants}` : ''} apps`
                                : c.max_applicants
                                ? ` · max ${c.max_applicants} seats`
                                : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {c.status !== 'open' && c.status !== 'cancelled' && (
                              <button
                                type="button"
                                onClick={() => void handleCircularStatus(c.id, 'open')}
                                className="rounded border border-[#166534]/40 bg-white px-2 py-1 text-[11px] font-medium text-[#166534] hover:bg-[#F0FDF4]"
                              >
                                Open
                              </button>
                            )}
                            {c.status === 'open' && (
                              <button
                                type="button"
                                onClick={() => void handleCircularStatus(c.id, 'closed')}
                                className="rounded border border-[#8F6224]/40 bg-white px-2 py-1 text-[11px] font-medium text-[#8F6224]"
                              >
                                Close
                              </button>
                            )}
                            {c.status !== 'cancelled' && (
                              <button
                                type="button"
                                onClick={() => void handleCircularStatus(c.id, 'cancelled')}
                                className="rounded border border-[#B91C1C]/30 bg-white px-2 py-1 text-[11px] font-medium text-[#B91C1C]"
                              >
                                Cancel
                              </button>
                            )}
                            {canDeleteCirculars && (c.application_count || 0) === 0 && (
                              <button
                                type="button"
                                aria-label={`Delete ${c.title}`}
                                onClick={() => setDeleteCircularTarget(c)}
                                className="rounded border border-[#B91C1C]/30 bg-white p-1 text-[#B91C1C]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>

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
              {circulars.length > 0 && (
                <select
                  value={circularFilter}
                  onChange={(e) => setCircularFilter(e.target.value)}
                  className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
                >
                  <option value="all">All Circulars</option>
                  {circulars.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              )}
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
                      setApprovedDeptId(
                        app.approved_department_id ||
                          app.requested_department_id ||
                          app.preferred_department_id ||
                          ''
                      );
                    }}
                    className={`flex w-full items-center justify-between gap-4 p-4 text-left transition-colors hover:bg-[#FAF1DF] ${
                      selected?.id === app.id ? 'bg-[#FAF1DF]' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-[#1E1617] truncate">{app.full_name}</p>
                      <p className="text-xs text-[#5E514F] truncate">
                        {app.email} · {app.department?.name || 'General'}
                        {app.circular?.title ? ` · ${app.circular.title}` : ''}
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
                      <span className="font-medium text-[#1E1617]">Requested Department: </span>
                      <span className="text-[#5E514F]">
                        {selected.department?.name || 'Not specified'}
                      </span>
                    </p>
                    {selected.approved_department_id &&
                      selected.approved_department_id !==
                        (selected.requested_department_id || selected.preferred_department_id) && (
                        <p>
                          <span className="font-medium text-[#8A112C]">Approved Assignment: </span>
                          <span className="text-[#1E1617]">
                            {departments.find((d) => d.id === selected.approved_department_id)?.name ||
                              selected.approved_department_id}
                          </span>
                        </p>
                      )}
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

                  {(selected.cv_optional_path || (selected.document_paths?.length ?? 0) > 0) && (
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
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-[#1E1617]">
                        Approved Department Assignment (Active Departments Only)
                      </label>
                      <select
                        value={approvedDeptId}
                        onChange={(e) => setApprovedDeptId(e.target.value)}
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                      >
                        <option value="">Use Requested Department</option>
                        {departments
                          .filter((d) => !d.status || d.status === 'active')
                          .map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                            </option>
                          ))}
                      </select>
                      {(selected.requested_department_id || selected.preferred_department_id) &&
                        departments.length > 0 &&
                        !departments.some(
                          (d) =>
                            d.id ===
                              (selected.requested_department_id || selected.preferred_department_id) &&
                            (!d.status || d.status === 'active')
                        ) && (
                          <p className="text-[11px] text-[#B91C1C]">
                            The candidate&apos;s requested department is inactive or archived. Select an active department above before approving.
                          </p>
                        )}
                    </div>
                    <input
                      value={tier}
                      onChange={(e) => setTier(e.target.value)}
                      placeholder="Membership Tier (e.g. Standard Member)"
                      className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                    />
                    <AutoResizeTextarea
                      minRows={3}
                      value={reviewNotes}
                      onChange={(e) => setReviewNotes(e.target.value)}
                      placeholder="Document verification findings, interview notes, or rationale for the applicant..."
                      className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs placeholder:text-[#5E514F]/65"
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
              ? `Approve ${selected.full_name}'s membership, issue a unique Digital ORIVA ID, and assign them to ${
                  departments.find((d) => d.id === approvedDeptId)?.name ||
                  selected.department?.name ||
                  'the organization'
                }?`
              : `Reject ${selected.full_name}'s membership application? They will be notified of your review notes.`
          }
          confirmLabel={confirmDecision === 'approved' ? 'Approve & Issue ID' : 'Confirm Rejection'}
          variant={confirmDecision === 'approved' ? 'primary' : 'danger'}
          onConfirm={() => handleDecision(confirmDecision)}
          onClose={() => setConfirmDecision(null)}
        />
      )}

      {deleteCircularTarget && (
        <ConfirmDialog
          open={Boolean(deleteCircularTarget)}
          title="Delete Application Circular"
          description={`Permanently delete "${deleteCircularTarget.title}"? This action is permitted only because zero applications are linked to it.`}
          confirmLabel="Delete Circular"
          variant="danger"
          onConfirm={handleDeleteCircular}
          onClose={() => setDeleteCircularTarget(null)}
        />
      )}
    </WorkspaceShell>
  );
}
