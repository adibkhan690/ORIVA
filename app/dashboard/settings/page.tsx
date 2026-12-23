'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, CheckCircle2, Lock, Trash2, X } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { NotificationPreferencesCard } from '@/components/settings/notification-preferences-card';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import {
  reauthenticateCurrentUserWithPassword,
  sendPasswordReset,
} from '@/lib/firebase/client';
import { ROLE_LABELS, type AccountDeletionImpact } from '@/lib/types';

export default function DashboardSettingsPage() {
  const router = useRouter();
  const { firebaseUser, role, permissions, authFetch, signOut } = useAuth();
  const notify = useNotify();
  const [resetSent, setResetSent] = useState(false);

  // Self-service account deletion modal state
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [impact, setImpact] = useState<AccountDeletionImpact | null>(null);
  const [impactError, setImpactError] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [reason, setReason] = useState('');
  const [deletingState, setDeletingState] = useState<
    'idle' | 'reauthenticating' | 'processing' | 'completed' | 'failed'
  >('idle');
  const [deleteError, setDeleteError] = useState('');

  const handlePasswordReset = async () => {
    if (!firebaseUser?.email) return;
    await sendPasswordReset(firebaseUser.email);
    setResetSent(true);
  };

  const openSelfDeleteModal = async () => {
    setDeleteOpen(true);
    setInspecting(true);
    setImpactError('');
    setDeleteError('');
    setPassword('');
    setConfirmPhrase('');
    setAcknowledged(false);
    setDeletingState('idle');
    try {
      const res = await authFetch('/api/profile/delete');
      const data = await res.json();
      if (!res.ok) {
        setImpactError(data.error || 'Could not inspect account records.');
        setImpact(null);
      } else {
        setImpact(data.impact || null);
      }
    } catch {
      setImpactError('Network error while inspecting account deletion impact.');
    } finally {
      setInspecting(false);
    }
  };

  const handleConfirmSelfDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeleteError('');

    if (confirmPhrase.trim() !== 'DELETE') {
      setDeleteError('Type DELETE in all caps to confirm permanent account deletion.');
      return;
    }
    if (!acknowledged) {
      setDeleteError('You must acknowledge the consequences before deleting your account.');
      return;
    }
    if (!password.trim()) {
      setDeleteError('Enter your current password to verify ownership.');
      return;
    }

    try {
      setDeletingState('reauthenticating');
      const freshToken = await reauthenticateCurrentUserWithPassword(password);

      setDeletingState('processing');
      const res = await fetch('/api/profile/delete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freshToken}`,
        },
        body: JSON.stringify({
          confirmationPhrase: 'DELETE',
          acknowledgedConsequences: true,
          reason: reason.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setDeletingState('failed');
        setDeleteError(data.error || 'Unable to complete account deletion.');
        return;
      }

      setDeletingState('completed');
      notify.info('Account permanently deleted', 'Your ORIVA session has been closed.');
      await signOut().catch(() => {});
      router.replace('/');
    } catch (err) {
      setDeletingState('failed');
      setDeleteError(
        err instanceof Error
          ? err.message
          : 'Password verification failed. Check your password and try again.'
      );
    }
  };

  const isSuperAdmin = role === 'super_admin';

  return (
    <WorkspaceShell title="Account Settings" breadcrumb="ORIVA / Workspace / Settings">
      <div className="max-w-2xl space-y-6">
        <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4">
          <h2 className="font-display text-lg font-semibold text-[#282321]">
            Authentication &amp; Security
          </h2>
          <div className="space-y-2 text-sm">
            <p>
              <span className="text-[#665E59]">Email: </span>
              <span className="font-medium text-[#282321]">{firebaseUser?.email}</span>
            </p>
            <p>
              <span className="text-[#665E59]">Verification: </span>
              <span className="font-medium text-[#245C3E]">Verified email account</span>
            </p>
            <p>
              <span className="text-[#665E59]">Assigned Role: </span>
              <span className="font-medium text-[#571C2C]">{ROLE_LABELS[role]}</span>
            </p>
            {permissions.length > 0 && (
              <p>
                <span className="text-[#665E59]">Granted Permissions: </span>
                <span className="font-mono text-xs">{permissions.join(', ')}</span>
              </p>
            )}
          </div>

          <div className="border-t border-[#DDD4C6] pt-4">
            {resetSent ? (
              <div className="flex items-center gap-2 text-xs text-[#245C3E]">
                <CheckCircle2 className="h-4 w-4" />
                <span>Password reset link dispatched to {firebaseUser?.email}.</span>
              </div>
            ) : (
              <button
                type="button"
                onClick={handlePasswordReset}
                className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-4 py-2 text-xs font-medium text-[#282321] hover:bg-[#EEE7DD]"
              >
                Send Password Reset Email
              </button>
            )}
          </div>
        </section>

        <NotificationPreferencesCard />

        {/* Danger Zone: Self-Service Permanent Account Deletion */}
        <section className="rounded-xl border border-[#9B2C2C]/35 bg-[#FFFCF7] p-6 space-y-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#9B2C2C]" />
            <div className="space-y-1">
              <h2 className="font-display text-lg font-semibold text-[#9B2C2C]">
                Delete My Account
              </h2>
              <p className="text-xs leading-relaxed text-[#665E59]">
                Permanently remove your personal profile, Digital ORIVA ID, applications, and authentication access. Required financial payment histories, event order ledgers, and audit trails are anonymized for organizational compliance.
              </p>
            </div>
          </div>

          {isSuperAdmin ? (
            <div className="rounded-lg border border-[#C5A36B]/50 bg-[#F8F4ED] p-3.5 text-xs text-[#665E59]">
              Super Admin accounts cannot be deleted through self-service to prevent leaving ORIVA without executive stewardship. Transfer Super Admin authority first if departing.
            </div>
          ) : (
            <div>
              <button
                type="button"
                onClick={() => void openSelfDeleteModal()}
                className="inline-flex items-center gap-2 rounded-lg border border-[#9B2C2C] bg-[#FBF2F1] px-4 py-2 text-xs font-semibold text-[#7D2020] transition-colors hover:bg-[#9B2C2C] hover:text-white"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Delete My Account</span>
              </button>
            </div>
          )}
        </section>
      </div>

      {deleteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#282321]/65 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="self-delete-modal-title"
        >
          <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-[#9B2C2C]/40 bg-[#FFFCF7] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#DDD4C6] px-6 py-4">
              <div className="flex items-center gap-2">
                <Trash2 className="h-4 w-4 text-[#9B2C2C]" />
                <h3 id="self-delete-modal-title" className="font-display text-base font-bold text-[#282321]">
                  Permanent Account Deletion
                </h3>
              </div>
              <button
                type="button"
                onClick={() => deletingState === 'idle' || deletingState === 'failed' ? setDeleteOpen(false) : undefined}
                aria-label="Close deletion modal"
                className="rounded-lg p-1 text-[#665E59] hover:bg-[#F8F4ED]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-[80vh] overflow-y-auto p-6 space-y-4">
              {inspecting ? (
                <p className="text-xs text-[#665E59]">Inspecting account records and dependencies...</p>
              ) : impactError ? (
                <div className="rounded-lg border border-[#9B2C2C]/30 bg-[#FBF2F1] p-3 text-xs text-[#7D2020]">
                  {impactError}
                </div>
              ) : impact ? (
                <>
                  <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-3.5 text-xs space-y-2">
                    <p className="font-semibold text-[#282321]">What Happens When You Confirm:</p>
                    <ul className="list-disc pl-4 space-y-1 text-[#665E59]">
                      <li>
                        <strong>Deleted Permanently:</strong> Profile, sign-in account, Digital ORIVA ID ({impact.memberCode || 'None'}), {impact.counts.membershipApplications} application(s), {impact.counts.attendanceRecords} attendance record(s), {impact.counts.taskSubmissions} task submission(s), and {impact.counts.storageFiles} personal uploaded file(s).
                      </li>
                      <li>
                        <strong>Anonymized &amp; Retained for Compliance:</strong> {impact.counts.membershipPayments} membership payment(s), {impact.counts.eventOrders} event order(s), {impact.counts.supportRequests} support ticket(s), plus credit and audit logs (with all personal name, email, and phone stripped).
                      </li>
                    </ul>
                  </div>

                  {!impact.canDelete && impact.blockers.length > 0 ? (
                    <div className="rounded-lg border border-[#9B2C2C]/40 bg-[#FBF2F1] p-3 text-xs text-[#7D2020] space-y-1">
                      <p className="font-semibold">Account Deletion Currently Blocked</p>
                      {impact.blockers.map((b, idx) => (
                        <p key={idx}>{b}</p>
                      ))}
                    </div>
                  ) : (
                    <form onSubmit={handleConfirmSelfDelete} className="space-y-4">
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-[#282321]">
                          Optional Reason for Leaving
                        </label>
                        <input
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                          placeholder="Optional departure note..."
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-[#282321]">
                          <Lock className="mr-1 inline h-3 w-3 text-[#571C2C]" />
                          Confirm Current Password <span className="text-[#9B2C2C]">*</span>
                        </label>
                        <input
                          type="password"
                          required
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Enter your password to verify ownership"
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-[#282321]">
                          Type <span className="font-mono font-bold text-[#9B2C2C]">DELETE</span> to confirm <span className="text-[#9B2C2C]">*</span>
                        </label>
                        <input
                          required
                          value={confirmPhrase}
                          onChange={(e) => setConfirmPhrase(e.target.value)}
                          placeholder="DELETE"
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs font-mono"
                        />
                      </div>

                      <label className="flex items-start gap-2 text-xs text-[#282321] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={acknowledged}
                          onChange={(e) => setAcknowledged(e.target.checked)}
                          className="mt-0.5 accent-[#9B2C2C]"
                        />
                        <span>
                          I understand this action is permanent, irreversible, and immediately revokes access to my ORIVA account and Digital ID.
                        </span>
                      </label>

                      {deleteError && (
                        <div className="rounded-lg border border-[#9B2C2C]/30 bg-[#FBF2F1] p-3 text-xs text-[#7D2020]">
                          {deleteError}
                        </div>
                      )}

                      <div className="flex items-center justify-end gap-2 pt-2">
                        <button
                          type="button"
                          disabled={deletingState === 'reauthenticating' || deletingState === 'processing'}
                          onClick={() => setDeleteOpen(false)}
                          className="rounded-lg border border-[#DDD4C6] px-4 py-2 text-xs font-medium text-[#665E59] hover:bg-[#F8F4ED]"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={
                            deletingState === 'reauthenticating' ||
                            deletingState === 'processing' ||
                            confirmPhrase.trim() !== 'DELETE' ||
                            !acknowledged
                          }
                          className="rounded-lg bg-[#9B2C2C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7D2020] disabled:opacity-60"
                        >
                          {deletingState === 'reauthenticating'
                            ? 'Verifying password...'
                            : deletingState === 'processing'
                              ? 'Deleting account...'
                              : 'Permanently Delete Account'}
                        </button>
                      </div>
                    </form>
                  )}
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </WorkspaceShell>
  );
}
