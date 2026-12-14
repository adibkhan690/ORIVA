'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { BadgeCheck, Building2, CheckCircle2, KeyRound, ShieldCheck, Upload } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { AutoResizeTextarea } from '@/components/ui/auto-resize-textarea';
import { StatusText } from '@/components/ui/status-text';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify, friendlyErrorMessage } from '@/components/providers/notification-provider';
import { ROLE_LABELS } from '@/lib/types';

export default function ProfilePage() {
  const { notify } = useNotify();
  const {
    firebaseUser,
    profile,
    role,
    membership,
    assignedRoles,
    departmentMemberships,
    authFetch,
    refreshSession,
  } = useAuth();
  const [fullNameDraft, setFullNameDraft] = useState<string | null>(null);
  const [phoneDraft, setPhoneDraft] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [bioDraft, setBioDraft] = useState<string | null>(null);
  const [avatarDraft, setAvatarDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [error, setError] = useState('');

  const fullName = fullNameDraft ?? profile?.full_name ?? '';
  const phone = phoneDraft ?? profile?.phone ?? '';
  const organizationTitle = titleDraft ?? profile?.organization_title ?? '';
  const bio = bioDraft ?? profile?.bio ?? '';
  const avatarUrl = avatarDraft ?? profile?.avatar_url ?? '';

  const handleAvatarUpload = async (file: File) => {
    setError('');
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('bucket', 'profile-avatars');
      fd.append('file', file);
      const res = await authFetch('/api/storage/upload', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error || 'Avatar upload failed.';
        setError(msg);
        notify.error('Upload failed', msg);
        return;
      }
      setAvatarDraft(data.publicUrl || '');
      notify.info('Photo uploaded', 'Save your profile to apply the new photo.');
    } catch (err) {
      const msg = friendlyErrorMessage(err, 'Could not upload photo.');
      setError(msg);
      notify.error('Upload failed', msg);
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg('');
    setError('');
    try {
      const res = await authFetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName,
          phone,
          organizationTitle,
          bio,
          avatarUrl,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error || 'Unable to update profile.';
        setError(msg);
        notify.error('Save failed', msg);
      } else {
        setSavedMsg('Profile changes saved.');
        notify.success('Profile updated', 'Your ORIVA profile details have been saved.');
        await refreshSession(false);
      }
    } catch (err) {
      const msg = friendlyErrorMessage(err, 'Network connection error while saving profile.');
      setError(msg);
      notify.error('Network error', msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <WorkspaceShell title="Profile & Identity" breadcrumb="ORIVA / Workspace / Profile">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Editable Profile Form */}
        <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 sm:p-8 space-y-6 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E3D4B7] pb-5">
            <div className="flex items-center gap-4">
              <div className="h-16 w-16 overflow-hidden rounded-full border border-[#E3D4B7] bg-[#F3E7CE] flex items-center justify-center font-display text-lg font-bold text-[#8A112C]">
                {avatarUrl ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img src={avatarUrl} alt={fullName} className="h-full w-full object-cover" />
                ) : (
                  (fullName || 'O').slice(0, 1).toUpperCase()
                )}
              </div>
              <div>
                <p className="font-display text-lg font-semibold text-[#1E1617]">
                  {fullName || profile?.email}
                </p>
                <p className="text-xs text-[#5E514F]">
                  {ROLE_LABELS[role]} · {profile?.email}
                </p>
              </div>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2 text-xs font-medium text-[#1E1617] hover:bg-[#F3E7CE]">
              <Upload className="h-3.5 w-3.5 text-[#8A112C]" />
              <span>{uploading ? 'Uploading...' : 'Upload Photo'}</span>
              <input
                type="file"
                disabled={uploading}
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleAvatarUpload(f);
                }}
              />
            </label>
          </div>

          {savedMsg && (
            <div className="flex items-center gap-2 rounded-lg border border-[#166534]/30 bg-[#ECFDF5] px-4 py-3 text-xs text-[#166534]">
              <CheckCircle2 className="h-4 w-4" />
              <span>{savedMsg}</span>
            </div>
          )}
          {error && (
            <div className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="prof-name" className="block text-sm font-medium text-[#1E1617]">
                  Full Name
                </label>
                <input
                  id="prof-name"
                  required
                  value={fullName}
                  onChange={(e) => setFullNameDraft(e.target.value)}
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2 text-sm focus:border-[#8A112C] focus:outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="prof-phone" className="block text-sm font-medium text-[#1E1617]">
                  Phone Number
                </label>
                <input
                  id="prof-phone"
                  value={phone}
                  onChange={(e) => setPhoneDraft(e.target.value)}
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2 text-sm focus:border-[#8A112C] focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="prof-title" className="block text-sm font-medium text-[#1E1617]">
                Organizational Title
              </label>
              <input
                id="prof-title"
                value={organizationTitle}
                onChange={(e) => setTitleDraft(e.target.value)}
                placeholder="e.g. Research Fellow, Program Coordinator"
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2 text-sm focus:border-[#8A112C] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="prof-bio" className="block text-sm font-medium text-[#1E1617]">
                Short Biography
              </label>
              <AutoResizeTextarea
                id="prof-bio"
                minRows={4}
                value={bio}
                onChange={(e) => setBioDraft(e.target.value)}
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2 text-sm focus:border-[#8A112C] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={saving || uploading}
              className="rounded-lg bg-[#8A112C] px-5 py-2.5 text-sm font-medium text-[#FAF1DF] transition-colors hover:bg-[#680C21] disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Profile'}
            </button>
          </form>
        </div>

        {/* Read-Only Institutional Identity, Roles, Departments & Security Summary */}
        <div className="space-y-6 lg:col-span-5">
          {/* Digital ORIVA ID Summary */}
          <section className="rounded-xl border border-[#D29F58]/60 bg-[#FFFDF8] p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BadgeCheck className="h-4.5 w-4.5 text-[#8A112C]" />
                <h2 className="font-display text-base font-semibold text-[#1E1617]">
                  Digital ORIVA ID &amp; Membership
                </h2>
              </div>
              {membership && <StatusText status={membership.status} />}
            </div>

            {membership ? (
              <div className="space-y-3 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-4">
                <div>
                  <p className="text-[11px] text-[#5E514F]">Official Member Number</p>
                  <p className="font-mono text-lg font-bold text-[#8A112C]">
                    {membership.member_code}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <p className="text-[#5E514F]">Membership Tier</p>
                    <p className="font-medium text-[#1E1617]">{membership.tier}</p>
                  </div>
                  <div>
                    <p className="text-[#5E514F]">Validity</p>
                    <p className="font-mono tabular-nums text-[#1E1617]">
                      {membership.expires_at
                        ? new Date(membership.expires_at).toLocaleDateString()
                        : 'Perpetual'}
                    </p>
                  </div>
                </div>
                <div className="pt-1">
                  <Link
                    href="/dashboard/id-card"
                    className="inline-flex items-center text-xs font-medium text-[#8A112C] hover:underline"
                  >
                    Open Scannable Digital ID Card
                  </Link>
                </div>
              </div>
            ) : (
              <div className="space-y-2 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-4 text-xs text-[#5E514F]">
                <p>No active Digital ORIVA ID issued yet.</p>
                <Link href="/dashboard/membership" className="font-medium text-[#8A112C] hover:underline">
                  View Membership Application
                </Link>
              </div>
            )}
          </section>

          {/* Assigned Roles & Departments */}
          <section className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-4">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4.5 w-4.5 text-[#633056]" />
              <h2 className="font-display text-base font-semibold text-[#1E1617]">
                Assigned Organizational Roles
              </h2>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between rounded-lg bg-[#FAF1DF] px-3.5 py-2.5">
                <span className="text-[#5E514F]">Primary System Role</span>
                <span className="font-semibold text-[#8A112C]">{ROLE_LABELS[role]}</span>
              </div>

              {assignedRoles.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <p className="text-[#5E514F]">Assigned Custom Roles</p>
                  <div className="divide-y divide-[#E3D4B7] rounded-lg border border-[#E3D4B7] bg-[#FAF1DF]">
                    {assignedRoles.map((r) => (
                      <div key={r.id} className="flex items-center justify-between px-3 py-2">
                        <span className="font-medium text-[#1E1617]">{r.name}</span>
                        <span className="font-mono text-[11px] text-[#5E514F]">{r.status}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="border-t border-[#E3D4B7] pt-4 space-y-2">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-[#D05D48]" />
                <p className="text-xs font-semibold text-[#1E1617]">Department Placements</p>
              </div>
              {departmentMemberships.length === 0 ? (
                <p className="text-xs text-[#5E514F]">No department placements recorded.</p>
              ) : (
                <div className="divide-y divide-[#E3D4B7] rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] text-xs">
                  {departmentMemberships.map((dm) => (
                    <div key={dm.id} className="flex items-center justify-between px-3 py-2">
                      <span className="font-medium text-[#1E1617]">
                        {dm.department?.name || 'Department'}
                      </span>
                      <span className="text-[#5E514F]">{dm.role_title}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Account Security Information */}
          <section className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4.5 w-4.5 text-[#166534]" />
              <h2 className="font-display text-base font-semibold text-[#1E1617]">
                Account Security
              </h2>
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between py-1">
                <span className="text-[#5E514F]">Sign-in Email</span>
                <span className="font-mono text-[#1E1617]">{firebaseUser?.email}</span>
              </div>
              <div className="flex items-center justify-between border-t border-[#E3D4B7] py-1">
                <span className="text-[#5E514F]">Email Verification</span>
                <StatusText status={firebaseUser?.emailVerified ? 'verified' : 'pending'} />
              </div>
              <div className="flex items-center justify-between border-t border-[#E3D4B7] py-1">
                <span className="text-[#5E514F]">Account Standing</span>
                <StatusText status={profile?.account_status || 'active'} />
              </div>
            </div>
            <p className="text-[11px] text-[#5E514F]">
              Role tier, verification standing, and Digital ORIVA IDs are controlled by protected organizational policies.
            </p>
          </section>
        </div>
      </div>
    </WorkspaceShell>
  );
}
