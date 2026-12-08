'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Calendar, CheckSquare, FileText, Megaphone } from 'lucide-react';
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
  const { authFetch, role, membership, firebaseUser } = useAuth();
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
      setError('Network error while loading Command Centre.');
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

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
  const isAdmin = role === 'administrator' || role === 'super_admin';

  return (
    <WorkspaceShell
      title="Organizational Command Centre"
      breadcrumb="ORIVA / Workspace"
    >
      {error && (
        <div className="mb-6 rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl border border-[#E5DDD0] bg-white" />
          ))}
        </div>
      ) : (
        <div className="space-y-8">
          {/* Top KPI Strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-[#E5DDD0] bg-white p-5">
              <p className="text-xs font-medium text-[#5C514E]">Membership Standing</p>
              <div className="mt-2">
                {membership ? (
                  <div className="space-y-1">
                    <p className="font-mono text-lg font-semibold text-[#6B1D2F]">
                      {membership.member_code}
                    </p>
                    <StatusText status={membership.status} />
                  </div>
                ) : (
                  <p className="text-sm font-medium text-[#1B1615]">
                    {data?.myApplications?.[0] ? 'Application in progress' : 'Not yet a member'}
                  </p>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-[#E5DDD0] bg-white p-5">
              <p className="text-xs font-medium text-[#5C514E]">
                {isMemberOrAbove ? 'Active Organization Members' : 'My Applications'}
              </p>
              <p className="mt-2 font-mono text-2xl font-semibold text-[#1B1615] tabular-nums">
                {isMemberOrAbove
                  ? data?.analytics.activeMembersCount ?? 0
                  : data?.myApplications.length ?? 0}
              </p>
            </div>

            <div className="rounded-xl border border-[#E5DDD0] bg-white p-5">
              <p className="text-xs font-medium text-[#5C514E]">Upcoming Events</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-[#1B1615] tabular-nums">
                {data?.upcomingEvents.length ?? 0}
              </p>
            </div>

            <div className="rounded-xl border border-[#E5DDD0] bg-white p-5">
              <p className="text-xs font-medium text-[#5C514E]">
                {isAdmin ? 'Pending Approvals Queue' : 'Assigned Tasks'}
              </p>
              <p className="mt-2 font-mono text-2xl font-semibold text-[#C45B3E] tabular-nums">
                {isAdmin
                  ? (data?.pendingApprovals.applications.length ?? 0) +
                    (data?.pendingApprovals.payments.length ?? 0)
                  : (data?.tasks.filter((t) => t.status !== 'completed').length ?? 0)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            {/* Left 7 columns */}
            <div className="space-y-6 lg:col-span-7">
              {isMemberOrAbove && (
                <section className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Megaphone className="h-4 w-4 text-[#6B1D2F]" />
                      <h2 className="font-display text-base font-semibold text-[#1B1615]">
                        Organizational Announcements
                      </h2>
                    </div>
                  </div>
                  {data?.announcements.length === 0 ? (
                    <p className="text-sm text-[#5C514E]">
                      No organizational announcements published yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#E5DDD0]">
                      {data?.announcements.map((a) => (
                        <div key={a.id} className="py-3.5 first:pt-0 last:pb-0 space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs text-[#5C514E]">
                            <span className="font-medium text-[#C45B3E] capitalize">
                              {a.priority} Notice
                            </span>
                            <span className="font-mono tabular-nums">
                              {new Date(a.published_at).toLocaleDateString()}
                            </span>
                          </div>
                          <p className="text-sm font-semibold text-[#1B1615]">{a.title}</p>
                          <p className="text-sm text-[#5C514E]">{a.body}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* Upcoming Events */}
              <section className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Calendar className="h-4 w-4 text-[#6B1D2F]" />
                    <h2 className="font-display text-base font-semibold text-[#1B1615]">
                      Upcoming Published Events
                    </h2>
                  </div>
                  <Link href="/events" className="text-xs font-medium text-[#6B1D2F] hover:underline">
                    View all
                  </Link>
                </div>

                {data?.upcomingEvents.length === 0 ? (
                  <p className="text-sm text-[#5C514E]">No upcoming events scheduled.</p>
                ) : (
                  <div className="divide-y divide-[#E5DDD0]">
                    {data?.upcomingEvents.map((ev) => (
                      <div key={ev.id} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                        <div className="min-w-0">
                          <Link
                            href={`/events/${ev.slug}`}
                            className="block truncate text-sm font-medium text-[#1B1615] hover:text-[#6B1D2F]"
                          >
                            {ev.title}
                          </Link>
                          <p className="text-xs text-[#5C514E] font-mono tabular-nums">
                            {new Date(ev.start_at).toLocaleDateString()} · {ev.venue_name}
                          </p>
                        </div>
                        <Link
                          href={`/events/${ev.slug}`}
                          className="shrink-0 text-xs font-medium text-[#6B1D2F] hover:underline"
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
                <section className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <FileText className="h-4 w-4 text-[#C45B3E]" />
                      <h2 className="font-display text-base font-semibold text-[#1B1615]">
                        Pending Approvals
                      </h2>
                    </div>
                  </div>
                  <div className="space-y-3 text-sm">
                    <div className="flex items-center justify-between rounded-lg bg-[#FAF7F2] px-3.5 py-2.5">
                      <span className="text-[#5C514E]">Membership Applications</span>
                      <Link
                        href="/admin/applications"
                        className="inline-flex items-center gap-1 font-mono font-semibold text-[#6B1D2F] tabular-nums hover:underline"
                      >
                        <span>{data?.pendingApprovals.applications.length ?? 0}</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                    <div className="flex items-center justify-between rounded-lg bg-[#FAF7F2] px-3.5 py-2.5">
                      <span className="text-[#5C514E]">Manual Payment Reviews</span>
                      <Link
                        href="/admin/payments"
                        className="inline-flex items-center gap-1 font-mono font-semibold text-[#6B1D2F] tabular-nums hover:underline"
                      >
                        <span>{data?.pendingApprovals.payments.length ?? 0}</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>
                </section>
              )}

              {isMemberOrAbove ? (
                <section className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <CheckSquare className="h-4 w-4 text-[#6B1D2F]" />
                      <h2 className="font-display text-base font-semibold text-[#1B1615]">
                        Recent Department Tasks
                      </h2>
                    </div>
                    <Link href="/dashboard/tasks" className="text-xs font-medium text-[#6B1D2F] hover:underline">
                      Open board
                    </Link>
                  </div>
                  {data?.tasks.length === 0 ? (
                    <p className="text-sm text-[#5C514E]">No tasks assigned yet.</p>
                  ) : (
                    <div className="divide-y divide-[#E5DDD0]">
                      {data?.tasks.slice(0, 5).map((t) => (
                        <div key={t.id} className="py-2.5 first:pt-0 last:pb-0 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="truncate text-sm font-medium text-[#1B1615]">{t.title}</p>
                            <StatusText status={t.status} />
                          </div>
                          <p className="text-xs text-[#5C514E]">
                            {t.department?.name || 'Department'}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              ) : (
                <section className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-4">
                  <h2 className="font-display text-base font-semibold text-[#1B1615]">
                    Your Membership Journey
                  </h2>
                  {data?.myApplications.length === 0 ? (
                    <div className="space-y-3">
                      <p className="text-sm text-[#5C514E]">
                        You have not submitted an ORIVA membership application yet.
                      </p>
                      <Link
                        href="/dashboard/membership"
                        className="inline-block rounded-lg bg-[#6B1D2F] px-4 py-2 text-xs font-medium text-[#FAF7F2] hover:bg-[#541524]"
                      >
                        Start Application
                      </Link>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {data?.myApplications.map((app) => (
                        <div key={app.id} className="rounded-lg bg-[#FAF7F2] p-3.5 space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-medium text-[#1B1615]">
                              {app.department?.name || 'General Membership'}
                            </span>
                            <StatusText status={app.status} />
                          </div>
                          {app.review_notes && (
                            <p className="text-xs text-[#5C514E]">Note: {app.review_notes}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </div>
          </div>
        </div>
      )}
    </WorkspaceShell>
  );
}
