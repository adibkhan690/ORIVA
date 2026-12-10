'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, ShieldCheck, Upload } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { StatusText } from '@/components/ui/status-text';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type { Department, MembershipApplication } from '@/lib/types';

export default function DashboardMembershipPage() {
  const { profile, membership, role, authFetch, refreshSession, firebaseUser } = useAuth();
  const notify = useNotify();

  const [applications, setApplications] = useState<MembershipApplication[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);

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
  const [withdrawTarget, setWithdrawTarget] = useState<MembershipApplication | null>(null);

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
    try {
      const fd = new FormData();
      fd.append('bucket', 'application-documents');
      fd.append('file', file);
      const res = await authFetch('/api/storage/upload', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Document upload failed.');
      setDocPaths((prev) => [...prev, data.path]);
      notify.success('Document uploaded', file.name);
    } catch (err) {
      notify.error('Upload failed', err instanceof Error ? err.message : 'Unable to upload file.');
    } finally {
      setUploadingDoc(false);
    }
  };

  const handleSubmitApp = async (action: 'save_draft' | 'submit') => {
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
        notify.error('Application failed', data.error || 'Please check required fields.');
      } else {
        notify.success(
          action === 'submit' ? 'Application submitted successfully' : 'Draft saved',
          action === 'submit'
            ? 'Your membership application has been queued for administrative review.'
            : 'You can return to complete and submit your draft anytime.'
        );
        setMotivation('');
        setExperience('');
        setDocPaths([]);
        await loadData();
      }
    } catch {
      notify.error('Network connection error', 'Please try submitting again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleWithdraw = async () => {
    if (!withdrawTarget) return;
    const res = await authFetch('/api/applications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: withdrawTarget.id,
        fullName: withdrawTarget.full_name,
        phone: withdrawTarget.phone,
        preferredDepartmentId: withdrawTarget.preferred_department_id,
        motivation: withdrawTarget.motivation,
        experienceSummary: withdrawTarget.experience_summary,
        documentPaths: withdrawTarget.document_paths,
        action: 'withdraw',
      }),
    });
    if (res.ok) {
      notify.info('Application withdrawn', 'Your application has been withdrawn.');
      await loadData();
    } else {
      notify.error('Could not withdraw', 'Unable to withdraw application.');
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
      notify.success('Renewal requested', 'Membership renewal submitted to administrators.');
      await refreshSession(false);
    } else {
      notify.error('Renewal failed', 'Unable to submit renewal request.');
    }
  };

  return (
    <WorkspaceShell title="Membership Portal" breadcrumb="ORIVA / Workspace / Membership">
      <div className="space-y-8">
        {membership && (
          <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6">
            <div className="space-y-1">
              <p className="text-xs font-medium text-[#D05D48]">
                {role === 'super_admin' ? 'Executive Super Admin Credential' : 'Active Standing'}
              </p>
              <h2 className="font-display text-xl font-bold text-[#1E1617]">
                Digital ORIVA ID{' '}
                <span className="font-mono text-[#8A112C] tabular-nums">
                  {membership.member_code}
                </span>
              </h2>
              <div className="flex flex-wrap items-center gap-3 text-xs text-[#5E514F]">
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
            {role === 'super_admin' ? (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-[#8A112C]/30 bg-[#FAF1DF] px-4 py-2 text-xs font-medium text-[#8A112C]">
                <ShieldCheck className="h-4 w-4" />
                <span>Auto-Verified Super Admin</span>
              </div>
            ) : (
              membership.renewal_enabled &&
              membership.status === 'active' && (
                <button
                  type="button"
                  onClick={handleRequestRenewal}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-4 py-2 text-xs font-medium text-[#1E1617] hover:bg-[#F3E7CE]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Request Renewal</span>
                </button>
              )
            )}
          </section>
        )}

        {role === 'super_admin' ? (
          <section className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-2">
            <h2 className="font-display text-lg font-semibold text-[#1E1617]">
              Super Admin Provisioned Verification
            </h2>
            <p className="text-sm text-[#5E514F]">
              Your Super Admin account is automatically verified through secure server-side
              provisioning and does not require submitting ordinary membership verification documents.
            </p>
          </section>
        ) : (
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            <section className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-5 lg:col-span-7">
              <div className="space-y-1">
                <h2 className="font-display text-lg font-semibold text-[#1E1617]">
                  Submit Membership Application
                </h2>
                <p className="text-xs text-[#5E514F]">
                  Save as draft or submit directly for review. Supporting documents are stored privately.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#1E1617]">Full Name</label>
                  <input
                    required
                    value={fullName}
                    onChange={(e) => setFullNameDraft(e.target.value)}
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#1E1617]">Phone</label>
                  <input
                    value={phone}
                    onChange={(e) => setPhoneDraft(e.target.value)}
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#1E1617]">
                  Preferred Department
                </label>
                <select
                  value={preferredDeptId}
                  onChange={(e) => setPreferredDeptId(e.target.value)}
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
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
                <label className="block text-xs font-medium text-[#1E1617]">
                  Statement of Motivation (min. 10 characters)
                </label>
                <textarea
                  rows={4}
                  required
                  value={motivation}
                  onChange={(e) => setMotivation(e.target.value)}
                  placeholder="Describe why you wish to join ORIVA and how you intend to contribute..."
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#1E1617]">
                  Relevant Experience Summary
                </label>
                <textarea
                  rows={3}
                  value={experience}
                  onChange={(e) => setExperience(e.target.value)}
                  placeholder="Leadership, research, partnerships, or operational background..."
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                />
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium text-[#1E1617]">
                  Supporting Documents (CV / ID / Portfolio, PDF or Image, max 10MB)
                </label>
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2.5 text-xs text-[#5E514F] hover:border-[#8A112C]">
                  <Upload className="h-4 w-4 text-[#8A112C]" />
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
                  className="rounded-lg bg-[#8A112C] px-5 py-2.5 text-sm font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
                >
                  {submitting ? 'Submitting...' : 'Submit Application'}
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleSubmitApp('save_draft')}
                  className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-4 py-2.5 text-sm font-medium text-[#1E1617] hover:bg-[#F3E7CE] disabled:opacity-60"
                >
                  Save as Draft
                </button>
              </div>
            </section>

            <section className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-4 lg:col-span-5">
              <h2 className="font-display text-lg font-semibold text-[#1E1617]">
                My Applications
              </h2>
              {loading ? (
                <p className="text-sm text-[#5E514F]">Loading applications...</p>
              ) : applications.length === 0 ? (
                <p className="text-sm text-[#5E514F]">
                  No applications submitted yet. Complete the form to apply for ORIVA membership.
                </p>
              ) : (
                <div className="space-y-3">
                  {applications.map((app) => (
                    <div key={app.id} className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-[#1E1617]">
                          {app.department?.name || 'General Membership'}
                        </p>
                        <StatusText status={app.status} />
                      </div>
                      <p className="text-xs text-[#5E514F] line-clamp-2">{app.motivation}</p>
                      <p className="font-mono text-xs text-[#5E514F] tabular-nums">
                        Updated {new Date(app.updated_at).toLocaleDateString()}
                      </p>
                      {app.review_notes && (
                        <p className="rounded bg-[#FFFDF8] p-2 text-xs text-[#1E1617]">
                          Reviewer Note: {app.review_notes}
                        </p>
                      )}
                      {['draft', 'submitted'].includes(app.status) && (
                        <button
                          type="button"
                          onClick={() => setWithdrawTarget(app)}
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
        )}
      </div>

      {withdrawTarget && (
        <ConfirmDialog
          open={Boolean(withdrawTarget)}
          title="Withdraw Application"
          description="Are you sure you want to withdraw this membership application? You can submit a new application later if needed."
          confirmLabel="Withdraw Application"
          variant="warning"
          onConfirm={handleWithdraw}
          onClose={() => setWithdrawTarget(null)}
        />
      )}
    </WorkspaceShell>
  );
}
