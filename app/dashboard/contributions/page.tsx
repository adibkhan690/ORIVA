'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Award, CheckCircle2, ExternalLink, Plus, Trash2, Upload } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { AutoResizeTextarea } from '@/components/ui/auto-resize-textarea';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { StatusText } from '@/components/ui/status-text';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type { ContributionType, Department, MemberContributionRecord } from '@/lib/types';

interface MemberActivitySummary {
  user_id: string;
  full_name: string;
  email: string;
  member_code: string;
  membership_status: string;
  completed_tasks_count: number;
  attended_activities_count: number;
  verified_contributions_count: number;
}

const CONTRIBUTION_LABELS: Record<ContributionType, string> = {
  task_completion: 'Task Completion',
  event_participation: 'Event Participation',
  meeting_attendance: 'Meeting Attendance',
  responsibility: 'Assigned Responsibility',
  project: 'Project Deliverable',
  verified_contribution: 'Verified Contribution',
};

export default function DashboardContributionsPage() {
  const { authFetch, firebaseUser } = useAuth();
  const notify = useNotify();

  const [summaries, setSummaries] = useState<MemberActivitySummary[]>([]);
  const [contributions, setContributions] = useState<MemberContributionRecord[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [canViewAll, setCanViewAll] = useState(false);
  const [canDelete, setCanDelete] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState('');
  const [loading, setLoading] = useState(true);

  const [showForm, setShowForm] = useState(false);
  const [targetUser, setTargetUser] = useState('');
  const [contribType, setContribType] = useState<ContributionType>('verified_contribution');
  const [deptId, setDeptId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [activityDate, setActivityDate] = useState('');
  const [verificationNote, setVerificationNote] = useState('');
  const [evidencePaths, setEvidencePaths] = useState<string[]>([]);
  const [uploadingEvidence, setUploadingEvidence] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<MemberContributionRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const qs = selectedUserId ? `?userId=${encodeURIComponent(selectedUserId)}` : '';
      const res = await authFetch(`/api/contributions${qs}`);
      const data = await res.json();
      if (res.ok) {
        setSummaries(data.summaries || []);
        setContributions(data.contributions || []);
        setDepartments(data.departments || []);
        setCanManage(Boolean(data.canManage));
        setCanViewAll(Boolean(data.canViewAll));
        setCanDelete(Boolean(data.canDelete));
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch, selectedUserId]);

  useEffect(() => {
    if (firebaseUser?.emailVerified) {
      void Promise.resolve().then(() => loadData());
    }
  }, [firebaseUser, loadData]);

  useOrivaRealtime(
    ['member_contributions', 'tasks', 'attendance_records'],
    () => {
      void loadData();
    },
    Boolean(firebaseUser?.emailVerified)
  );

  const handleUploadEvidence = async (file: File) => {
    setUploadingEvidence(true);
    try {
      const fd = new FormData();
      fd.append('bucket', 'application-documents');
      fd.append('file', file);
      const res = await authFetch('/api/storage/upload', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed.');
      setEvidencePaths((prev) => [...prev, data.path]);
      notify.success('Evidence attached', file.name);
    } catch (err) {
      notify.error('Upload error', err instanceof Error ? err.message : 'Unable to upload file.');
    } finally {
      setUploadingEvidence(false);
    }
  };

  const openEvidence = async (path: string) => {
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
      notify.error('Preview error', 'Could not open contribution evidence file.');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetUser) {
      notify.warning('Select member', 'Choose a member for this contribution record.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await authFetch('/api/contributions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: targetUser,
          departmentId: deptId || null,
          contributionType: contribType,
          title,
          description,
          activityDate: activityDate || undefined,
          evidencePaths,
          verificationNote: verificationNote.trim(),
          verified: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Could not record', data.error || 'Failed to save contribution.');
      } else {
        notify.success('Contribution recorded', title);
        setTitle('');
        setDescription('');
        setVerificationNote('');
        setEvidencePaths([]);
        setShowForm(false);
        await loadData();
      }
    } catch {
      notify.error('Network connection error', 'Failed to save contribution.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteContribution = async () => {
    if (!deleteTarget) return;
    const res = await authFetch(`/api/contributions?id=${encodeURIComponent(deleteTarget.id)}`, {
      method: 'DELETE',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify.error('Delete denied', data.error || 'Unable to delete contribution record.');
    } else {
      notify.info('Contribution removed', `${deleteTarget.title} deleted.`);
      setDeleteTarget(null);
      await loadData();
    }
  };

  const toggleVerified = async (c: MemberContributionRecord) => {
    const res = await authFetch('/api/contributions', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: c.id,
        userId: c.user_id,
        departmentId: c.department_id,
        contributionType: c.contribution_type,
        title: c.title,
        description: c.description,
        verified: !c.verified,
      }),
    });
    if (res.ok) {
      notify.success('Verification updated', `${c.title} updated.`);
      await loadData();
    } else {
      notify.error('Update failed', 'Unable to update verification status.');
    }
  };

  return (
    <WorkspaceShell
      title="Contributions & Performance Record"
      breadcrumb="ORIVA / Workspace / Contributions"
      actions={
        canManage && (
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#8A112C] px-3.5 py-1.5 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Record Contribution</span>
          </button>
        )
      }
    >
      <div className="space-y-6">
        <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4 text-xs text-[#5E514F]">
          ORIVA tracks objective organizational participation — completed tasks, attended meetings/events, and verified departmental contributions — with transparent audit history and no arbitrary rankings.
        </div>

        {showForm && canManage && (
          <form
            onSubmit={handleCreate}
            className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-4"
          >
            <h2 className="font-display text-base font-semibold text-[#1E1617]">
              Add Verified Organizational Contribution
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <select
                required
                value={targetUser}
                onChange={(e) => setTargetUser(e.target.value)}
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
              >
                <option value="">Select Member...</option>
                {summaries.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.full_name} ({m.member_code || 'Member'})
                  </option>
                ))}
              </select>
              <select
                value={contribType}
                onChange={(e) => setContribType(e.target.value as ContributionType)}
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
              >
                {Object.entries(CONTRIBUTION_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <select
                value={deptId}
                onChange={(e) => setDeptId(e.target.value)}
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
              >
                <option value="">General Organization</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Contribution title (e.g. Summit Logistics Lead)"
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs sm:col-span-2"
              />
              <input
                type="date"
                value={activityDate}
                onChange={(e) => setActivityDate(e.target.value)}
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
              />
              <AutoResizeTextarea
                minRows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Objective summary of deliverable or participation..."
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs sm:col-span-3"
              />
              <input
                value={verificationNote}
                onChange={(e) => setVerificationNote(e.target.value)}
                placeholder="Verification note / supervisor confirmation (optional)"
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs sm:col-span-2"
              />
              <label className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs text-[#5E514F] hover:border-[#8A112C]">
                <Upload className="h-3.5 w-3.5 text-[#8A112C]" />
                <span>
                  {uploadingEvidence
                    ? 'Uploading...'
                    : evidencePaths.length > 0
                      ? `${evidencePaths.length} file(s) attached`
                      : 'Attach Evidence (Optional)'}
                </span>
                <input
                  type="file"
                  accept=".pdf,.docx,image/jpeg,image/png"
                  disabled={uploadingEvidence}
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadEvidence(f);
                  }}
                />
              </label>
            </div>
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF]"
              >
                {submitting ? 'Saving...' : 'Save Contribution'}
              </button>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-4 py-2 text-xs font-medium"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {canViewAll && summaries.length > 1 && (
          <div className="flex items-center gap-3 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
            <label className="text-xs font-medium text-[#1E1617]">Filter by Member:</label>
            <select
              value={selectedUserId}
              onChange={(e) => setSelectedUserId(e.target.value)}
              className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
            >
              <option value="">All Members ({summaries.length})</option>
              {summaries.map((s) => (
                <option key={s.user_id} value={s.user_id}>
                  {s.full_name} ({s.member_code})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Objective Activity Table */}
        <section className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] overflow-hidden">
          <div className="border-b border-[#E3D4B7] px-5 py-3.5">
            <h2 className="font-display text-base font-semibold text-[#1E1617]">
              Objective Activity Ledger
            </h2>
          </div>
          {loading ? (
            <p className="p-6 text-sm text-[#5E514F]">Loading records...</p>
          ) : summaries.length === 0 ? (
            <p className="p-6 text-sm text-[#5E514F]">No member contribution records available.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FAF1DF] text-[#5E514F]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Member</th>
                    <th className="px-4 py-3 font-medium">Standing</th>
                    <th className="px-4 py-3 font-medium text-right">Completed Tasks</th>
                    <th className="px-4 py-3 font-medium text-right">Attended Sessions</th>
                    <th className="px-4 py-3 font-medium text-right">Verified Records</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E3D4B7]">
                  {summaries.map((s) => (
                    <tr key={s.user_id}>
                      <td className="px-4 py-3">
                        <p className="font-medium text-[#1E1617]">{s.full_name}</p>
                        <p className="font-mono text-[11px] text-[#5E514F]">{s.member_code}</p>
                      </td>
                      <td className="px-4 py-3">
                        <StatusText status={s.membership_status} />
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-[#1E1617]">
                        {s.completed_tasks_count}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-[#1E1617]">
                        {s.attended_activities_count}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-[#8A112C]">
                        {s.verified_contributions_count}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Recorded Contributions Timeline */}
        <section className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Award className="h-4 w-4 text-[#8A112C]" />
            <h2 className="font-display text-base font-semibold text-[#1E1617]">
              Recorded Deliverables &amp; Responsibilities
            </h2>
          </div>
          {contributions.length === 0 ? (
            <p className="text-xs text-[#5E514F]">No individual contribution entries recorded yet.</p>
          ) : (
            <div className="divide-y divide-[#E3D4B7]">
              {contributions.map((c) => (
                <div key={c.id} className="py-3 flex flex-wrap items-start justify-between gap-3 text-xs">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[#1E1617]">{c.title}</span>
                      <span className="text-[#D05D48]">
                        {CONTRIBUTION_LABELS[c.contribution_type]}
                      </span>
                      {c.verified && (
                        <span className="inline-flex items-center gap-1 text-[#166534] font-medium">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Verified
                        </span>
                      )}
                    </div>
                    {c.description && <p className="text-[#5E514F]">{c.description}</p>}
                    {c.verification_note && (
                      <p className="text-[11px] text-[#1E1617]">
                        Verification note: {c.verification_note}
                      </p>
                    )}
                    {Array.isArray(c.evidence_paths) && c.evidence_paths.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-0.5">
                        {c.evidence_paths.map((ep) => (
                          <button
                            key={ep}
                            type="button"
                            onClick={() => void openEvidence(ep)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#8A112C] hover:underline"
                          >
                            <ExternalLink className="h-3 w-3" />
                            <span>{ep.split('/').pop()}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    <p className="font-mono text-[11px] text-[#5E514F]">
                      {c.profile?.full_name || c.user_id} · {c.department?.name || 'General'} ·{' '}
                      {new Date(c.activity_date).toLocaleDateString()}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => toggleVerified(c)}
                        className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-2.5 py-1 text-[11px] font-medium text-[#1E1617]"
                      >
                        {c.verified ? 'Mark Unverified' : 'Verify Entry'}
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        aria-label={`Delete ${c.title}`}
                        onClick={() => setDeleteTarget(c)}
                        className="rounded-lg border border-[#B91C1C]/30 bg-[#FFFDF8] p-1.5 text-[#B91C1C] hover:bg-[#FEF2F2]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
      {deleteTarget && (
        <ConfirmDialog
          open={Boolean(deleteTarget)}
          title="Delete Contribution Record"
          description={`Permanently delete "${deleteTarget.title}" from member contribution records?`}
          confirmLabel="Delete Record"
          variant="danger"
          onConfirm={handleDeleteContribution}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </WorkspaceShell>
  );
}
