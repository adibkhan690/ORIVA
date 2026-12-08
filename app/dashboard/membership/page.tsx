'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Upload } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { StatusText } from '@/components/ui/status-text';
import { useAuth } from '@/components/providers/auth-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type { Department, MembershipApplication } from '@/lib/types';

export default function DashboardMembershipPage() {
  const { profile, membership, authFetch, refreshSession, firebaseUser } = useAuth();
  const [applications, setApplications] = useState<MembershipApplication[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);

  // Application form
  const [fullNameDraft, setFullNameDraft] = useState<string | null>(null);
  const [phoneDraft, setPhoneDraft] = useState<string | null>(null);
  const fullName = fullNameDraft ?? profile?.full_name ?? '';
  const phone = phoneDraft ?? profile?.phone ?? '';
  const [preferredDeptId, setPreferredDeptId] = useState('');
  const [motivation, setMotivation] = useState('');
  const [experience, setExperience] = useState('');
  const [docPaths, setDocPaths] = useState<string[]>([]);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const loadData = useCallback(async () => {
    try {
      const [appRes, pubRes] = await Promise.all([
        authFetch('/api/applications?scope=mine'),
        fetch('/api/public/overview'),
      ]);
      const appData = await appRes.json();
      const pubData = await pubRes.json();
      if (Array.isArray(appData.applications)) setApplications(appData.applications);
      if (Array.isArray(pubData.departments)) setDepartments(pubData.departments);
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    if (firebaseUser?.emailVerified) {
      void Promise.resolve().then(() => loadData());
    }
  }, [firebaseUser, loadData]);

  useOrivaRealtime(
    ['membership_applications', 'memberships'],
    () => {
      void loadData();
      void refreshSession(false);
    },
    Boolean(firebaseUser?.emailVerified)
  );

  const handleUploadDoc = async (file: File) => {
    setUploadingDoc(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('bucket', 'application-documents');
      fd.append('file', file);
      const res = await authFetch('/api/storage/upload', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Document upload failed.');
      setDocPaths((prev) => [...prev, data.path]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploadingDoc(false);
    }
  };

  const handleSubmitApp = async (action: 'save_draft' | 'submit') => {
    setError('');
    setSuccessMsg('');
    setSubmitting(true);
    try {
      const res = await authFetch('/api/applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName,
          phone,
          preferredDepartmentId: preferredDeptId || null,
          motivation,
          experienceSummary: experience,
          documentPaths: docPaths,
          action,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to save application.');
      } else {
        setSuccessMsg(
          action === 'submit'
            ? 'Application submitted for administrative review.'
            : 'Application draft saved.'
        );
        setMotivation('');
        setExperience('');
        setDocPaths([]);
        await loadData();
      }
    } catch {
      setError('Network error while submitting application.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleWithdraw = async (app: MembershipApplication) => {
    const res = await authFetch('/api/applications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: app.id,
        fullName: app.full_name,
        phone: app.phone,
        preferredDepartmentId: app.preferred_department_id,
        motivation: app.motivation,
        experienceSummary: app.experience_summary,
        documentPaths: app.document_paths,
        action: 'withdraw',
      }),
    });
    if (res.ok) {
      await loadData();
    }
  };

  const handleRequestRenewal = async () => {
    const res = await authFetch('/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: profile?.full_name || fullName || 'Member',
        requestRenewal: true,
      }),
    });
    if (res.ok) {
      setSuccessMsg('Membership renewal request submitted to administrators.');
      await refreshSession(false);
    }
  };

  return (
    <WorkspaceShell title="Membership Portal" breadcrumb="ORIVA / Workspace / Membership">
      <div className="space-y-8">
        {membership && (
          <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E5DDD0] bg-white p-6">
            <div className="space-y-1">
              <p className="text-xs font-medium text-[#C45B3E]">Active Standing</p>
              <h2 className="font-display text-xl font-bold text-[#1B1615]">
                Member ID <span className="font-mono text-[#6B1D2F]">{membership.member_code}</span>
              </h2>
              <div className="flex items-center gap-3 text-xs text-[#5C514E]">
                <StatusText status={membership.status} />
                <span aria-hidden="true">·</span>
                <span>Tier: {membership.tier}</span>
                {membership.expires_at && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      Expires {new Date(membership.expires_at).toLocaleDateString()}
                    </span>
                  </>
                )}
              </div>
            </div>
            {membership.renewal_enabled && membership.status === 'active' && (
              <button
                type="button"
                onClick={handleRequestRenewal}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-4 py-2 text-xs font-medium text-[#1B1615] hover:bg-[#F3EDE4]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Request Renewal</span>
              </button>
            )}
          </section>
        )}

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          {/* Application Form */}
          <section className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-5 lg:col-span-7">
            <div className="space-y-1">
              <h2 className="font-display text-lg font-semibold text-[#1B1615]">
                Submit Membership Application
              </h2>
              <p className="text-xs text-[#5C514E]">
                Save as draft or submit directly for review. Supporting documents are stored privately.
              </p>
            </div>

            {error && (
              <div className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]">
                {error}
              </div>
            )}
            {successMsg && (
              <div className="rounded-lg border border-[#166534]/30 bg-[#ECFDF5] px-4 py-3 text-xs text-[#166534]">
                {successMsg}
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#1B1615]">Full Name</label>
                <input
                  required
                  value={fullName}
                  onChange={(e) => setFullNameDraft(e.target.value)}
                  className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#1B1615]">Phone</label>
                <input
                  value={phone}
                  onChange={(e) => setPhoneDraft(e.target.value)}
                  className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-[#1B1615]">
                Preferred Department
              </label>
              <select
                value={preferredDeptId}
                onChange={(e) => setPreferredDeptId(e.target.value)}
                className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
              >
                <option value="">Select a department...</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-[#1B1615]">
                Statement of Motivation (min. 10 characters)
              </label>
              <textarea
                rows={4}
                required
                value={motivation}
                onChange={(e) => setMotivation(e.target.value)}
                placeholder="Describe why you wish to join ORIVA and how you intend to contribute..."
                className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-[#1B1615]">
                Relevant Experience Summary
              </label>
              <textarea
                rows={3}
                value={experience}
                onChange={(e) => setExperience(e.target.value)}
                placeholder="Leadership, research, partnerships, or operational background..."
                className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
              />
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-[#1B1615]">
                Supporting Documents (CV / ID / Portfolio, PDF or Image, max 10MB)
              </label>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-[#E5DDD0] bg-[#FAF7F2] px-3.5 py-2.5 text-xs text-[#5C514E] hover:border-[#6B1D2F]">
                <Upload className="h-4 w-4 text-[#6B1D2F]" />
                <span>{uploadingDoc ? 'Uploading...' : 'Upload supporting document'}</span>
                <input
                  type="file"
                  accept=".pdf,image/jpeg,image/png"
                  disabled={uploadingDoc}
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadDoc(f);
                  }}
                />
              </label>
              {docPaths.length > 0 && (
                <ul className="space-y-1 text-xs text-[#166534]">
                  {docPaths.map((p) => (
                    <li key={p} className="font-mono truncate">
                      Attached: {p.split('/').pop()}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleSubmitApp('submit')}
                className="rounded-lg bg-[#6B1D2F] px-5 py-2.5 text-sm font-medium text-[#FAF7F2] hover:bg-[#541524] disabled:opacity-60"
              >
                {submitting ? 'Submitting...' : 'Submit Application'}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleSubmitApp('save_draft')}
                className="rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-4 py-2.5 text-sm font-medium text-[#1B1615] hover:bg-[#F3EDE4] disabled:opacity-60"
              >
                Save as Draft
              </button>
            </div>
          </section>

          {/* Application History */}
          <section className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-4 lg:col-span-5">
            <h2 className="font-display text-lg font-semibold text-[#1B1615]">
              My Applications
            </h2>
            {loading ? (
              <p className="text-sm text-[#5C514E]">Loading applications...</p>
            ) : applications.length === 0 ? (
              <p className="text-sm text-[#5C514E]">
                No applications submitted yet. Complete the form to apply for ORIVA membership.
              </p>
            ) : (
              <div className="space-y-3">
                {applications.map((app) => (
                  <div key={app.id} className="rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-[#1B1615]">
                        {app.department?.name || 'General Membership'}
                      </p>
                      <StatusText status={app.status} />
                    </div>
                    <p className="text-xs text-[#5C514E] line-clamp-2">{app.motivation}</p>
                    <p className="font-mono text-xs text-[#5C514E] tabular-nums">
                      Updated {new Date(app.updated_at).toLocaleDateString()}
                    </p>
                    {app.review_notes && (
                      <p className="rounded bg-white p-2 text-xs text-[#1B1615]">
                        Reviewer Note: {app.review_notes}
                      </p>
                    )}
                    {['draft', 'submitted'].includes(app.status) && (
                      <button
                        type="button"
                        onClick={() => handleWithdraw(app)}
                        className="text-xs font-medium text-[#B91C1C] hover:underline"
                      >
                        Withdraw Application
                      </button>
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
