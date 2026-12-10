'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Bell, CheckCheck, ExternalLink } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type { NotificationCategory, NotificationRecord } from '@/lib/types';

const CATEGORIES: { key: 'all' | NotificationCategory; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'membership', label: 'Membership' },
  { key: 'approval', label: 'Approvals' },
  { key: 'leave', label: 'Leave' },
  { key: 'task', label: 'Tasks' },
  { key: 'event', label: 'Events' },
  { key: 'policy', label: 'Policies' },
  { key: 'system', label: 'System' },
];

export default function NotificationsCentrePage() {
  const { authFetch, firebaseUser } = useAuth();
  const notify = useNotify();

  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [category, setCategory] = useState<'all' | NotificationCategory>('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadNotifications = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (category !== 'all') qs.set('category', category);
      if (unreadOnly) qs.set('unreadOnly', 'true');
      const res = await authFetch(`/api/notifications?${qs.toString()}`);
      const data = await res.json();
      if (res.ok) {
        setNotifications(data.notifications || []);
        setUnreadCount(Number(data.unreadCount || 0));
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch, category, unreadOnly]);

  useEffect(() => {
    if (firebaseUser?.emailVerified) {
      void Promise.resolve().then(() => loadNotifications());
    }
  }, [firebaseUser, loadNotifications]);

  useOrivaRealtime(
    ['notifications'],
    () => {
      void loadNotifications();
    },
    Boolean(firebaseUser?.emailVerified)
  );

  const markRead = async (id: string) => {
    await authFetch('/api/notifications', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notificationId: id }),
    });
    await loadNotifications();
  };

  const markAllRead = async () => {
    const res = await authFetch('/api/notifications', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markAllRead: true }),
    });
    if (res.ok) {
      notify.success('All caught up', 'All notifications marked as read.');
      await loadNotifications();
    }
  };

  return (
    <WorkspaceShell
      title="Notification Centre"
      breadcrumb="ORIVA / Workspace / Notifications"
      actions={
        unreadCount > 0 && (
          <button
            type="button"
            onClick={markAllRead}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 text-xs font-medium text-[#8A112C] hover:bg-[#F3E7CE]"
          >
            <CheckCheck className="h-3.5 w-3.5" />
            <span>Mark All Read ({unreadCount})</span>
          </button>
        )
      }
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
          <div className="flex flex-wrap gap-1.5">
            {CATEGORIES.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => setCategory(c.key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                  category === c.key
                    ? 'bg-[#8A112C] text-[#FAF1DF]'
                    : 'bg-[#FAF1DF] text-[#1E1617] hover:bg-[#F3E7CE]'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-[#1E1617]">
            <input
              type="checkbox"
              checked={unreadOnly}
              onChange={(e) => setUnreadOnly(e.target.checked)}
              className="accent-[#8A112C]"
            />
            <span>Unread only</span>
          </label>
        </div>

        {loading ? (
          <p className="text-sm text-[#5E514F]">Loading notifications...</p>
        ) : notifications.length === 0 ? (
          <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-10 text-center space-y-2">
            <Bell className="mx-auto h-6 w-6 text-[#D05D48]" />
            <p className="font-display text-base font-semibold text-[#1E1617]">
              No notifications in this view
            </p>
            <p className="text-xs text-[#5E514F]">
              Workflow decisions, task assignments, policy updates, and reminders appear here automatically.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#E3D4B7] rounded-xl border border-[#E3D4B7] bg-[#FFFDF8]">
            {notifications.map((n) => (
              <div
                key={n.id}
                className={`flex flex-wrap items-start justify-between gap-4 p-5 ${
                  n.is_read ? '' : 'bg-[#FAF1DF]/70'
                }`}
              >
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="capitalize font-medium text-[#D05D48]">{n.category}</span>
                    {!n.is_read && (
                      <span className="font-semibold text-[#8A112C]">· Unread</span>
                    )}
                    <span className="font-mono text-[#5E514F]">
                      · {new Date(n.created_at).toLocaleString()}
                    </span>
                  </div>
                  <p className="font-display text-base font-semibold text-[#1E1617]">{n.title}</p>
                  <p className="text-xs text-[#5E514F]">{n.body}</p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {n.action_href && (
                    <Link
                      href={n.action_href}
                      onClick={() => {
                        if (!n.is_read) void markRead(n.id);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 text-xs font-medium text-[#8A112C] hover:bg-[#F3E7CE]"
                    >
                      <span>Open</span>
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  )}
                  {!n.is_read && (
                    <button
                      type="button"
                      onClick={() => markRead(n.id)}
                      className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-2.5 py-1.5 text-xs font-medium text-[#1E1617]"
                    >
                      Mark Read
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </WorkspaceShell>
  );
}
