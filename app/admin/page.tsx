'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Megaphone, Shield } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';

export default function AdminOverviewPage() {
  const { role, permissions, authFetch, firebaseUser } = useAuth();
  const isAdmin = role === 'super_admin' || role === 'administrator';
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [priority, setPriority] = useState<'normal' | 'important' | 'urgent'>('normal');
  const [isPinned, setIsPinned] = useState(false);
  const [msg, setMsg] = useState('');

  const [pendingApps, setPendingApps] = useState(0);
  const [pendingPayments, setPendingPayments] = useState(0);

  const loadSummary = useCallback(async () => {
    const res = await authFetch('/api/dashboard/overview');
    if (res.ok) {
      const data = await res.json();
      setPendingApps(data.pendingApprovals?.applications?.length || 0);
      setPendingPayments(data.pendingApprovals?.payments?.length || 0);
    }
  }, [authFetch]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && (isAdmin || permissions.length > 0)) {
      void Promise.resolve().then(() => loadSummary());
    }
  }, [firebaseUser, isAdmin, permissions.length, loadSummary]);

  const handlePublishAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    const res = await authFetch('/api/admin/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create_announcement',
        title,
        body,
        priority,
        isPinned,
      }),
    });
    if (res.ok) {
      setTitle('');
      setBody('');
      setMsg('Announcement published to Command Centre.');
    }
  };

  if (!isAdmin && permissions.length === 0) {
    return (
      <WorkspaceShell title="Administration" breadcrumb="ORIVA / Admin">
        <div className="rounded-xl border border-[#E5DDD0] bg-white p-8 text-sm text-[#5C514E]">
          Administrative authorization is required to access this section.
        </div>
      </WorkspaceShell>
    );
  }

  return (
    <WorkspaceShell title="Administration Overview" breadcrumb="ORIVA / Admin">
      <div className="space-y-8">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Link
            href="/admin/applications"
            className="rounded-xl border border-[#E5DDD0] bg-white p-5 hover:border-[#6B1D2F]"
          >
            <p className="text-xs text-[#5C514E]">Pending Applications</p>
            <div className="mt-2 flex items-center justify-between">
              <span className="font-mono text-2xl font-semibold text-[#6B1D2F] tabular-nums">
                {pendingApps}
              </span>
              <ArrowRight className="h-4 w-4 text-[#5C514E]" />
            </div>
          </Link>

          <Link
            href="/admin/payments"
            className="rounded-xl border border-[#E5DDD0] bg-white p-5 hover:border-[#6B1D2F]"
          >
            <p className="text-xs text-[#5C514E]">Pending Payments</p>
            <div className="mt-2 flex items-center justify-between">
              <span className="font-mono text-2xl font-semibold text-[#C45B3E] tabular-nums">
                {pendingPayments}
              </span>
              <ArrowRight className="h-4 w-4 text-[#5C514E]" />
            </div>
          </Link>

          <Link
            href="/admin/events"
            className="rounded-xl border border-[#E5DDD0] bg-white p-5 hover:border-[#6B1D2F]"
          >
            <p className="text-xs text-[#5C514E]">Event Operations</p>
            <div className="mt-2 flex items-center justify-between">
              <span className="font-display text-base font-semibold text-[#1B1615]">Manage Events</span>
              <ArrowRight className="h-4 w-4 text-[#5C514E]" />
            </div>
          </Link>

          {role === 'super_admin' && (
            <Link
              href="/admin/users"
              className="rounded-xl border border-[#E5DDD0] bg-white p-5 hover:border-[#6B1D2F]"
            >
              <p className="text-xs text-[#5C514E]">Access Control</p>
              <div className="mt-2 flex items-center justify-between">
                <span className="font-display text-base font-semibold text-[#1B1615]">Users &amp; Roles</span>
                <Shield className="h-4 w-4 text-[#6B1D2F]" />
              </div>
            </Link>
          )}
        </div>

        {/* Publish Announcement */}
        <form
          onSubmit={handlePublishAnnouncement}
          className="max-w-2xl rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Megaphone className="h-4 w-4 text-[#6B1D2F]" />
            <h2 className="font-display text-base font-semibold text-[#1B1615]">
              Publish Organizational Announcement
            </h2>
          </div>
          {msg && (
            <p className="rounded-lg border border-[#166534]/30 bg-[#ECFDF5] px-3 py-2 text-xs text-[#166534]">
              {msg}
            </p>
          )}
          <input
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Announcement title"
            className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
          />
          <textarea
            rows={3}
            required
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Official message for ORIVA members..."
            className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
          />
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as typeof priority)}
                className="rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-1.5 text-xs"
              >
                <option value="normal">Normal</option>
                <option value="important">Important</option>
                <option value="urgent">Urgent</option>
              </select>
              <label className="flex items-center gap-2 text-xs text-[#1B1615]">
                <input
                  type="checkbox"
                  checked={isPinned}
                  onChange={(e) => setIsPinned(e.target.checked)}
                />
                Pin to top
              </label>
            </div>
            <button
              type="submit"
              className="rounded-lg bg-[#6B1D2F] px-4 py-2 text-xs font-medium text-[#FAF7F2] hover:bg-[#541524]"
            >
              Publish Notice
            </button>
          </div>
        </form>
      </div>
    </WorkspaceShell>
  );
}
