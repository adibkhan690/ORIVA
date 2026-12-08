'use client';

import React, { useState } from 'react';
import { CheckCircle2, Upload } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { ROLE_LABELS } from '@/lib/types';

export default function ProfilePage() {
  const { profile, role, authFetch, refreshSession } = useAuth();
  const [fullNameDraft, setFullNameDraft] = useState<string | null>(null);
  const [phoneDraft, setPhoneDraft] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [bioDraft, setBioDraft] = useState<string | null>(null);
  const [avatarDraft, setAvatarDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [error, setError] = useState('');

  const fullName = fullNameDraft ?? profile?.full_name ?? '';
  const phone = phoneDraft ?? profile?.phone ?? '';
  const organizationTitle = titleDraft ?? profile?.organization_title ?? '';
  const bio = bioDraft ?? profile?.bio ?? '';
  const avatarUrl = avatarDraft ?? profile?.avatar_url ?? '';

  const handleAvatarUpload = async (file: File) => {
    setError('');
    const fd = new FormData();
    fd.append('bucket', 'profile-avatars');
    fd.append('file', file);
    const res = await authFetch('/api/storage/upload', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || 'Avatar upload failed.');
      return;
    }
    setAvatarDraft(data.publicUrl || '');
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
        setError(data.error || 'Unable to update profile.');
      } else {
        setSavedMsg('Profile changes saved.');
        await refreshSession(false);
      }
    } catch {
      setError('Network error while saving profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <WorkspaceShell title="Profile" breadcrumb="ORIVA / Workspace / Profile">
      <div className="max-w-2xl rounded-xl border border-[#E5DDD0] bg-white p-6 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E5DDD0] pb-5">
          <div className="flex items-center gap-4">
            <div className="h-16 w-16 overflow-hidden rounded-full border border-[#E5DDD0] bg-[#F3EDE4] flex items-center justify-center font-display text-lg font-bold text-[#6B1D2F]">
              {avatarUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img src={avatarUrl} alt={fullName} className="h-full w-full object-cover" />
              ) : (
                (fullName || 'O').slice(0, 1).toUpperCase()
              )}
            </div>
            <div>
              <p className="font-display text-lg font-semibold text-[#1B1615]">{fullName || profile?.email}</p>
              <p className="text-xs text-[#5C514E]">
                {ROLE_LABELS[role]} · {profile?.email}
              </p>
            </div>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3.5 py-2 text-xs font-medium text-[#1B1615] hover:bg-[#F3EDE4]">
            <Upload className="h-3.5 w-3.5 text-[#6B1D2F]" />
            <span>Upload Photo</span>
            <input
              type="file"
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
              <label htmlFor="prof-name" className="block text-sm font-medium text-[#1B1615]">
                Full Name
              </label>
              <input
                id="prof-name"
                required
                value={fullName}
                onChange={(e) => setFullNameDraft(e.target.value)}
                className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3.5 py-2 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="prof-phone" className="block text-sm font-medium text-[#1B1615]">
                Phone Number
              </label>
              <input
                id="prof-phone"
                value={phone}
                onChange={(e) => setPhoneDraft(e.target.value)}
                className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3.5 py-2 text-sm"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="prof-title" className="block text-sm font-medium text-[#1B1615]">
              Organizational Title
            </label>
            <input
              id="prof-title"
              value={organizationTitle}
              onChange={(e) => setTitleDraft(e.target.value)}
              placeholder="e.g. Research Fellow, Program Coordinator"
              className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3.5 py-2 text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="prof-bio" className="block text-sm font-medium text-[#1B1615]">
              Short Biography
            </label>
            <textarea
              id="prof-bio"
              rows={4}
              value={bio}
              onChange={(e) => setBioDraft(e.target.value)}
              className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3.5 py-2 text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-[#6B1D2F] px-5 py-2.5 text-sm font-medium text-[#FAF7F2] hover:bg-[#541524] disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save Profile'}
          </button>
        </form>
      </div>
    </WorkspaceShell>
  );
}
