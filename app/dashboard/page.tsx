'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Award,
  Calendar,
  CheckSquare,
  CreditCard,
  FileText,
  HeartPulse,
  Megaphone,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { StatusText } from '@/components/ui/status-text';
import { useAuth } from '@/components/providers/auth-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type {
  AnnouncementRecord,
  AuditLogRecord,
  Department,
  MembershipApplication,
  OrivaEvent,
  TaskRecord,
} from '@/lib/types';

interface OverviewPayload {
  departments: Department[];
  upcomingEvents: OrivaEvent[];
  announcements: AnnouncementRecord[];
  tasks: TaskRecord[];
  myApplications: MembershipApplication[];
  pendingApprovals: {
    applications: { id: string; full_name: string; email: string; status: string }[];
    payments: {
      id: string;
      method: string;
      transaction_reference: string;
      order?: { order_number: string; buyer_name: string; total_amount: number; currency: string };
    }[];
  };
  recentAudit: AuditLogRecord[];
  analytics: {
    activeMembersCount: number;
    totalRevenue: number;
    totalTicketsSold: number;
    pendingOrdersCount: number;
  };
}

export default function DashboardCommandCentrePage() {
  const { authFetch, role, membership, firebaseUser, hasPermission } = useAuth();
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadOverview = useCallback(async () => {
    try {
      const res = await authFetch('/api/dashboard/overview');
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'Could not load Command Centre.');
      } else {
        setData(json);
        setError('');
      }
    } catch {
      setError('Connection error while loading Command Centre.');
    } finally {
      setNowMs(Date.now());
      setLoading(false);
    }
  }, [authFetch]);

  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (firebaseUser?.emailVerified) {
      void Promise.resolve().then(() => loadOverview());
    }
  }, [firebaseUser, loadOverview]);

  useOrivaRealtime(
    ['announcements', 'tasks', 'membership_applications', 'orders', 'payments', 'events'],
    loadOverview,
    Boolean(firebaseUser?.emailVerified)
  );

  const isMemberOrAbove = ['member', 'department_head', 'administrator', 'super_admin'].includes(role);
  const isAdmin =
    role === 'administrator' ||
    role === 'super_admin' ||
    hasPermission('members.edit') ||
    hasPermission('finance.edit');

  const overdueTaskCount = (data?.tasks || []).filter(
    (t) =>
      t.status !== 'completed' &&
      Boolean(t.due_date) &&
      new Date(t.due_date!).getTime() < nowMs
  ).length;

  return (
    <WorkspaceShell title="Organizational Command Centre" breadcrumb="ORIVA / Workspace">
      {error && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#9B2C2C]/30 bg-[#FBF2F1] px-4 py-3 text-sm text-[#9B2C2C]">
          <span>{error}</span>
          <button
            type="button"
            onClick={loadOverview}
            className="rounded-md bg-[#571C2C] px-3 py-1 text-xs font-medium text-[#F8F4ED]"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-3">
                <div className="oriva-skeleton h-3 w-1/2 rounded" />
                <div className="oriva-skeleton h-7 w-2/3 rounded" />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            <div className="oriva-skeleton h-56 rounded-xl border border-[#DDD4C6] lg:col-span-7" />
            <div className="oriva-skeleton h-56 rounded-xl border border-[#DDD4C6] lg:col-span-5" />
          </div>
        </div>
      ) : (
        <div className="space-y-8">
          {/* Super Admin Digital ORIVA ID Banner */}
          {role === 'super_admin' && membership?.member_code && (
            <div className="flex flex-col gap-3 rounded-xl border border-[#571C2C]/30 bg-[#FFFCF7] p-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="rounded-xl bg-[#571C2C] p-2.5 text-[#F8F4ED]">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-xs font-medium text-[#571C2C]">
                    Super Admin Verified Identity
                  </p>
                  <p className="mt-0.5 font-mono text-lg font-bold text-[#282321] tabular-nums">
                    {membership.member_code}
                  </p>
                  <p className="text-xs text-[#665E59]">
                    Active Super Admin standing · Full institutional governance authority
                  </p>
                </div>
              </div>
              <Link
                href="/dashboard/profile"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3.5 py-2 text-xs font-medium text-[#282321] hover:border-[#571C2C]"
              >
                <Award className="h-3.5 w-3.5 text-[#571C2C]" />
                View Digital ID Card
              </Link>
            </div>
          )}

          {/* Top KPI Strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="oriva-card-surface rounded-xl p-5 sm:p-6">
              <p className="text-xs font-medium text-[#665E59]">Digital ORIVA ID</p>
              <div className="mt-2.5">
                {membership ? (
                  <div className="space-y-1">
                    <p className="font-mono text-lg font-semibold text-[#571C2C] tabular-nums">
                      {membership.member_code}
                    </p>
                    <StatusText status={membership.status} />
                  </div>
                ) : (
                  <p className="text-sm font-medium text-[#282321]">
                    {data?.myApplications?.[0] ? 'Application in progress' : 'Not yet a member'}
                  </p>
                )}
              </div>
            </div>

            <div className="oriva-card-surface rounded-xl p-5 sm:p-6">
              <p className="text-xs font-medium text-[#665E59]">
                {isMemberOrAbove ? 'Active Organization Members' : 'My Applications'}
              </p>
              <p className="mt-2.5 font-mono text-2xl font-semibold text-[#282321] tabular-nums">
                {isMemberOrAbove
                  ? data?.analytics.activeMembersCount ?? 0
                  : data?.myApplications.length ?? 0}
              </p>
            </div>

            <div className="oriva-card-surface rounded-xl p-5 sm:p-6">
              <p className="text-xs font-medium text-[#665E59]">Upcoming Events</p>
              <p className="mt-2.5 font-mono text-2xl font-semibold text-[#282321] tabular-nums">
                {data?.upcomingEvents.length ?? 0}
              </p>
            </div>

            <div className="oriva-card-surface rounded-xl p-5 sm:p-6">
              <p className="text-xs font-medium text-[#665E59]">
                {isAdmin ? 'Pending Approvals Queue' : 'Open Tasks'}
              </p>
              <p className="mt-2.5 font-mono text-2xl font-semibold text-[#9C4E39] tabular-nums">
                {isAdmin
                  ? (data?.pendingApprovals.applications.length ?? 0) +
                    (data?.pendingApprovals.payments.length ?? 0)
                  : (data?.tasks.filter((t) => t.status !== 'completed').length ?? 0)}
              </p>
              {overdueTaskCount > 0 && (
                <p className="mt-1 text-[11px] font-medium text-[#9B2C2C] tabular-nums">
                  {overdueTaskCount} overdue task(s)
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            {/* Left 7 columns */}
            <div className="space-y-6 lg:col-span-7">
              {isMemberOrAbove && (
                <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Megaphone className="h-4 w-4 text-[#571C2C]" />
                      <h2 className="font-display text-base font-semibold text-[#282321]">
                        Organizational Announcements
                      </h2>
                    </div>
                  </div>
                  {data?.announcements.length === 0 ? (
                    <p className="text-sm text-[#665E59]">
                      No organizational announcements published yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#DDD4C6]">
                      {data?.announcements.map((a) => (
                        <div key={a.id} className="py-3.5 first:pt-0 last:pb-0 space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs text-[#665E59]">
                            <span className="font-medium text-[#9C4E39] capitalize">
                              {a.priority} Notice
                            </span>
                            <span className="font-mono tabular-nums">
                              {new Date(a.published_at).toLocaleDateString()}
                            </span>
                          </div>
                          <p className="text-sm font-semibold text-[#282321]">{a.title}</p>
                          <p className="text-sm text-[#665E59]">{a.body}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* Upcoming Events */}
              <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Calendar className="h-4 w-4 text-[#571C2C]" />
                    <h2 className="font-display text-base font-semibold text-[#282321]">
                      Upcoming Published Events
                    </h2>
                  </div>
                  <Link href="/events" className="text-xs font-medium text-[#571C2C] hover:underline">
                    View all
                  </Link>
                </div>

                {data?.upcomingEvents.length === 0 ? (
                  <p className="text-sm text-[#665E59]">No upcoming events scheduled.</p>
                ) : (
                  <div className="divide-y divide-[#DDD4C6]">
                    {data?.upcomingEvents.map((ev) => (
                      <div key={ev.id} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                        <div className="min-w-0">
                          <Link
                            href={`/events/${ev.slug}`}
                            className="block truncate text-sm font-medium text-[#282321] hover:text-[#571C2C]"
                          >
                            {ev.title}
                          </Link>
                          <p className="text-xs text-[#665E59] font-mono tabular-nums">
                            {new Date(ev.start_at).toLocaleDateString()} · {ev.venue_name}
                          </p>
                        </div>
                        <Link
                          href={`/events/${ev.slug}`}
                          className="shrink-0 text-xs font-medium text-[#571C2C] hover:underline"
                        >
                          Register
                        </Link>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            {/* Right 5 columns */}
            <div className="space-y-6 lg:col-span-5">
              {isAdmin && (
                <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <FileText className="h-4 w-4 text-[#9C4E39]" />
                      <h2 className="font-display text-base font-semibold text-[#282321]">
                        Pending Approvals
                      </h2>
                    </div>
                  </div>
                  <div className="space-y-3 text-sm">
                    <div className="flex items-center justify-between rounded-lg bg-[#F8F4ED] px-3.5 py-2.5">
                      <span className="text-[#665E59]">Membership Applications</span>
                      <Link
                        href="/admin/applications"
                        className="inline-flex items-center gap-1 font-mono font-semibold text-[#571C2C] tabular-nums hover:underline"
                      >
                        <span>{data?.pendingApprovals.applications.length ?? 0}</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                    <div className="flex items-center justify-between rounded-lg bg-[#F8F4ED] px-3.5 py-2.5">
                      <span className="text-[#665E59]">Manual Payment Reviews</span>
                      <Link
                        href="/admin/payments"
                        className="inline-flex items-center gap-1 font-mono font-semibold text-[#571C2C] tabular-nums hover:underline"
                      >
                        <span>{data?.pendingApprovals.payments.length ?? 0}</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>
                </section>
              )}

              {isMemberOrAbove ? (
                <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <CheckSquare className="h-4 w-4 text-[#571C2C]" />
                      <h2 className="font-display text-base font-semibold text-[#282321]">
                        Recent Department Tasks
                      </h2>
                    </div>
                    <Link href="/dashboard/tasks" className="text-xs font-medium text-[#571C2C] hover:underline">
                      Open board
                    </Link>
                  </div>
                  {data?.tasks.length === 0 ? (
                    <p className="text-sm text-[#665E59]">No tasks assigned yet.</p>
                  ) : (
                    <div className="divide-y divide-[#DDD4C6]">
                      {data?.tasks.slice(0, 5).map((t) => (
                        <div key={t.id} className="py-2.5 first:pt-0 last:pb-0 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="truncate text-sm font-medium text-[#282321]">{t.title}</p>
                            <StatusText status={t.status} />
                          </div>
                          <p className="text-xs text-[#665E59]">
                            {t.department?.name || 'Department'}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              ) : (
                <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4">
                  <h2 className="font-display text-base font-semibold text-[#282321]">
                    Your Membership Journey
                  </h2>
                  {data?.myApplications.length === 0 ? (
                    <div className="space-y-3">
                      <p className="text-sm text-[#665E59]">
                        You have not submitted an ORIVA membership application yet.
                      </p>
                      <Link
                        href="/dashboard/membership"
                        className="inline-block rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F]"
                      >
                        Start Application
                      </Link>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {data?.myApplications.map((app) => (
                        <div key={app.id} className="rounded-lg bg-[#F8F4ED] p-3.5 space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-medium text-[#282321]">
                              {app.department?.name || 'General Membership'}
                            </span>
                            <StatusText status={app.status} />
                          </div>
                          {app.review_notes && (
                            <p className="text-xs text-[#665E59]">Note: {app.review_notes}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </div>
          </div>

          {role === 'super_admin' && (
            <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-semibold text-[#282321]">
                    Super Admin Command Shortcuts
                  </h2>
                  <p className="text-xs text-[#665E59]">
                    Direct access to live system health, platform configuration, and payment reconciliation.
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                <Link
                  href="/admin/health"
                  className="oriva-card-interactive flex items-center justify-between rounded-xl p-4"
                >
                  <div className="space-y-0.5">
                    <p className="text-sm font-semibold text-[#282321]">System Health</p>
                    <p className="text-xs text-[#665E59]">Services, queues &amp; checks</p>
                  </div>
                  <HeartPulse className="h-5 w-5 text-[#571C2C]" />
                </Link>
                <Link
                  href="/admin/settings"
                  className="oriva-card-interactive flex items-center justify-between rounded-xl p-4"
                >
                  <div className="space-y-0.5">
                    <p className="text-sm font-semibold text-[#282321]">Platform Controls</p>
                    <p className="text-xs text-[#665E59]">Payment methods &amp; CMS</p>
                  </div>
                  <Settings className="h-5 w-5 text-[#571C2C]" />
                </Link>
                <Link
                  href="/admin/payments"
                  className="oriva-card-interactive flex items-center justify-between rounded-xl p-4"
                >
                  <div className="space-y-0.5">
                    <p className="text-sm font-semibold text-[#282321]">Financial Ledger</p>
                    <p className="text-xs text-[#665E59] tabular-nums">
                      ${(data?.analytics.totalRevenue ?? 0).toFixed(2)} verified
                    </p>
                  </div>
                  <CreditCard className="h-5 w-5 text-[#571C2C]" />
                </Link>
              </div>
            </section>
          )}
        </div>
      )}
    </WorkspaceShell>
  );
}
