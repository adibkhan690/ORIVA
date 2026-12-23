'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Building2,
  Calendar,
  CheckCircle2,
  Download,
  RefreshCw,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';

interface AnalyticsResponse {
  range: string;
  departmentId: string;
  departmentsList: { id: string; name: string }[];
  overview: {
    totalUsers: number;
    verifiedUsersCount: number;
    verificationCompletionPct: number;
    activeMembers: number;
    onLeaveMembers: number;
    resignationPendingMembers: number;
    formerMembers: number;
    rejoiningPendingMembers: number;
    suspendedMembers: number;
    rejectedMembers: number;
    inactiveMembers: number;
    pendingApplications: number;
    approvedApplications: number;
    rejectedApplications: number;
    approvalRatePct: number;
    phoneCompletenessPct: number;
    instagramCompletenessPct: number;
    totalDepartments: number;
    uniqueActiveMembers?: number;
    totalDepartmentHeadcounts?: number;
    onHoldDigitalIds?: number;
    retiredDigitalIds?: number;
    restrictedAccountsCount?: number;
  };
  automationMetrics?: {
    totalRuns: number;
    liveRuns: number;
    dryRuns: number;
    successfulRuns: number;
    lastRunAt: string | null;
  };
  aiMetrics?: {
    totalCalls: number;
    successCalls: number;
    failedCalls: number;
    deniedCalls: number;
    reliabilityPct: number;
    avgLatencyMs: number;
    executedActionsCount: number;
  };
  attendance?: {
    totalRecords: number;
    attendedCount: number;
    excusedLeaveCount: number;
    absentCount: number;
    attendanceRatePct: number;
  };
  monthlyTrends: {
    month: string;
    applications: number;
    newMembers: number;
    confirmedRevenue: number;
  }[];
  departmentBreakdown: {
    departmentId: string;
    name: string;
    status: string;
    headName: string;
    activeMemberCount: number;
    pendingAssignmentsCount: number;
    totalTasks: number;
    completedTasks: number;
    overdueTasks: number;
    completionPct: number;
  }[];
  tasks: {
    total: number;
    byStatus: { todo: number; in_progress: number; in_review: number; completed: number };
    overdueCount: number;
    completionPct: number;
    onTimeCompletedCount: number;
    lateCompletedCount: number;
    onTimeRatePct: number;
  };
  eventsAndFinance: {
    totalEvents: number;
    upcomingEventsCount: number;
    completedEventsCount: number;
    totalCapacity: number;
    totalTicketsSold: number;
    remainingCapacity: number;
    confirmedRevenue: number;
    pendingRevenue: number;
    verifiedPaymentCount: number;
    pendingPaymentCount: number;
    rejectedPaymentCount: number;
    eventBreakdown: {
      eventId: string;
      title: string;
      startAt: string;
      capacity: number;
      ticketsSold: number;
      confirmedRevenue: number;
      pendingAmount: number;
      verifiedPaymentsCount: number;
      pendingPaymentsCount: number;
    }[];
  };
  comparison: {
    applicationsDelta: number | null;
    revenueDelta: number | null;
  };
}

export default function AnalyticsPage() {
  const { authFetch, firebaseUser, hasPermission, loading: authLoading } = useAuth();
  const notify = useNotify();

  const [range, setRange] = useState<'7d' | '30d' | '90d' | 'all'>('30d');
  const [departmentId, setDepartmentId] = useState<string>('all');
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const canView = hasPermission('analytics.view');

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await authFetch(
        `/api/analytics?range=${encodeURIComponent(range)}&departmentId=${encodeURIComponent(departmentId)}`
      );
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'Could not load performance analytics.');
      } else {
        setData(json);
      }
    } catch {
      setError('Network connection error loading analytics.');
    } finally {
      setLoading(false);
    }
  }, [authFetch, range, departmentId]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && canView) {
      void Promise.resolve().then(() => loadAnalytics());
    }
  }, [firebaseUser, canView, loadAnalytics]);

  const exportCsv = () => {
    if (!data) return;
    const rows = [
      ['Metric', 'Value'],
      ['Total Users', String(data.overview.totalUsers)],
      ['Verified Users (%)', `${data.overview.verificationCompletionPct}%`],
      ['Active Members', String(data.overview.activeMembers)],
      ['On Temporary Leave', String(data.overview.onLeaveMembers)],
      ['Resignation Pending', String(data.overview.resignationPendingMembers)],
      ['Former Members', String(data.overview.formerMembers)],
      ['Rejoining Pending', String(data.overview.rejoiningPendingMembers)],
      ['Suspended Members', String(data.overview.suspendedMembers)],
      ['Rejected Members', String(data.overview.rejectedMembers)],
      ['Pending Applications', String(data.overview.pendingApplications)],
      ['Approval Rate (%)', `${data.overview.approvalRatePct}%`],
      ['Contact Phone Completeness (%)', `${data.overview.phoneCompletenessPct}%`],
      ['Instagram Contact Completeness (%)', `${data.overview.instagramCompletenessPct}%`],
      ['Attendance Rate (Excl. Approved Leave)', `${data.attendance?.attendanceRatePct ?? 0}%`],
      ['Total Tasks', String(data.tasks.total)],
      ['Task Completion (%)', `${data.tasks.completionPct}%`],
      ['Overdue Tasks', String(data.tasks.overdueCount)],
      ['Confirmed Revenue (Verified Only)', data.eventsAndFinance.confirmedRevenue.toFixed(2)],
      ['Pending Review Revenue', data.eventsAndFinance.pendingRevenue.toFixed(2)],
      ['Tickets Sold', String(data.eventsAndFinance.totalTicketsSold)],
      [],
      ['Department', 'Status', 'Active Members', 'Pending Apps', 'Completed Tasks', 'Total Tasks', 'Completion %'],
      ...data.departmentBreakdown.map((d) => [
        d.name,
        d.status,
        String(d.activeMemberCount),
        String(d.pendingAssignmentsCount),
        String(d.completedTasks),
        String(d.totalTasks),
        `${d.completionPct}%`,
      ]),
    ];

    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `oriva-analytics-${range}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    notify.success('Analytics exported', 'CSV summary report downloaded.');
  };

  const maxDeptMembers = Math.max(
    1,
    ...(data?.departmentBreakdown.map((d) => d.activeMemberCount) || [1])
  );
  const maxMonthlyVal = Math.max(
    1,
    ...(data?.monthlyTrends.flatMap((m) => [m.applications, m.newMembers]) || [1])
  );

  return (
    <WorkspaceShell
      title="Performance Analytics"
      breadcrumb="ORIVA / Workspace / Analytics"
      actions={
        canView && data ? (
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-1.5 text-xs font-medium text-[#282321] hover:bg-[#F8F4ED]"
          >
            <Download className="h-3.5 w-3.5 text-[#571C2C]" />
            <span>Export CSV</span>
          </button>
        ) : undefined
      }
    >
      {!authLoading && !canView ? (
        <AccessDeniedPanel message="Performance Analytics access requires authorized member or departmental analytics permissions." />
      ) : (
        <div className="space-y-6">
          {/* Filter Controls */}
          <div className="flex flex-col gap-3 rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['7d', 'Last 7 Days'],
                  ['30d', 'Last 30 Days'],
                  ['90d', 'Last 90 Days'],
                  ['all', 'All Time'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setRange(key)}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors ${
                    range === key
                      ? 'bg-[#571C2C] text-[#F8F4ED]'
                      : 'border border-[#DDD4C6] bg-[#F8F4ED]/70 text-[#665E59]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <select
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
                className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs text-[#282321]"
              >
                <option value="all">All Departments</option>
                {(data?.departmentsList || []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={loadAnalytics}
                className="inline-flex items-center gap-1 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-2.5 py-1.5 text-xs text-[#665E59] hover:text-[#282321]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </button>
            </div>
          </div>

          {error ? (
            <div className="rounded-xl border border-[#9B2C2C]/30 bg-[#FBF2F1] p-6 text-center space-y-3">
              <p className="text-sm font-medium text-[#9B2C2C]">{error}</p>
              <button
                type="button"
                onClick={loadAnalytics}
                className="rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED]"
              >
                Retry Loading Analytics
              </button>
            </div>
          ) : loading || !data ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-28 oriva-skeleton rounded-xl border border-[#DDD4C6] bg-[#FFFCF7]" />
              ))}
            </div>
          ) : (
            <div className="space-y-8">
              {/* 1. Executive KPI Strip */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-1">
                  <div className="flex items-center justify-between text-xs text-[#665E59]">
                    <span>Active Verified Members</span>
                    <Users className="h-4 w-4 text-[#571C2C]" />
                  </div>
                  <p className="font-mono text-2xl font-bold text-[#282321] tabular-nums">
                    {data.overview.activeMembers}
                  </p>
                  <p className="text-[11px] text-[#665E59] tabular-nums">
                    {data.overview.totalUsers} total users · {data.overview.verificationCompletionPct}% verified ·{' '}
                    {data.overview.onHoldDigitalIds ?? 0} ID on hold · {data.overview.retiredDigitalIds ?? 0} retired
                  </p>
                </div>

                <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-1">
                  <div className="flex items-center justify-between text-xs text-[#665E59]">
                    <span>Membership Applications</span>
                    <CheckCircle2 className="h-4 w-4 text-[#245C3E]" />
                  </div>
                  <p className="font-mono text-2xl font-bold text-[#282321] tabular-nums">
                    {data.overview.approvalRatePct}% <span className="text-xs font-normal text-[#665E59]">approval rate</span>
                  </p>
                  <p className="text-[11px] text-[#665E59] tabular-nums">
                    {data.overview.pendingApplications} pending · {data.overview.rejectedApplications} rejected
                    {data.comparison.applicationsDelta !== null &&
                      ` (${data.comparison.applicationsDelta >= 0 ? '+' : ''}${data.comparison.applicationsDelta} vs prior period)`}
                  </p>
                </div>

                <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-1">
                  <div className="flex items-center justify-between text-xs text-[#665E59]">
                    <span>Task Execution</span>
                    <ShieldAlert className="h-4 w-4 text-[#9C4E39]" />
                  </div>
                  <p className="font-mono text-2xl font-bold text-[#282321] tabular-nums">
                    {data.tasks.completionPct}% <span className="text-xs font-normal text-[#665E59]">completed</span>
                  </p>
                  <p className="text-[11px] text-[#665E59] tabular-nums">
                    {data.tasks.byStatus.completed}/{data.tasks.total} tasks · {data.tasks.overdueCount} overdue · {data.tasks.onTimeRatePct}% on-time
                  </p>
                </div>

                <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-1">
                  <div className="flex items-center justify-between text-xs text-[#665E59]">
                    <span>Confirmed Revenue</span>
                    <BarChart3 className="h-4 w-4 text-[#571C2C]" />
                  </div>
                  <p className="font-mono text-2xl font-bold text-[#571C2C] tabular-nums">
                    ${data.eventsAndFinance.confirmedRevenue.toFixed(2)}
                  </p>
                  <p className="text-[11px] text-[#665E59] tabular-nums">
                    {data.eventsAndFinance.verifiedPaymentCount} verified · {data.eventsAndFinance.pendingPaymentCount} pending (${data.eventsAndFinance.pendingRevenue.toFixed(2)})
                  </p>
                </div>
              </div>

              {/* 1B. Lifecycle Standing, Attendance Rate & Contact Completeness */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4 lg:col-span-7">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="font-display text-base font-semibold text-[#282321]">
                        Membership Lifecycle Standing Breakdown
                      </h2>
                      <p className="text-xs text-[#665E59]">
                        Live membership counts across active, temporary leave, transition, and former standings.
                      </p>
                    </div>
                    <span className="font-mono text-xs text-[#665E59] tabular-nums">
                      Phone {data.overview.phoneCompletenessPct}% · Instagram {data.overview.instagramCompletenessPct}%
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {(
                      [
                        ['Active', data.overview.activeMembers, 'text-[#245C3E]'],
                        ['On Leave', data.overview.onLeaveMembers, 'text-[#8A5618]'],
                        ['Resignation Pending', data.overview.resignationPendingMembers, 'text-[#8A5618]'],
                        ['Former Members', data.overview.formerMembers, 'text-[#665E59]'],
                        ['Rejoining Pending', data.overview.rejoiningPendingMembers, 'text-[#72283D]'],
                        ['Suspended / Rejected', data.overview.suspendedMembers + data.overview.rejectedMembers, 'text-[#9B2C2C]'],
                      ] as const
                    ).map(([label, count, tone]) => (
                      <div key={label} className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/60 p-3">
                        <p className="text-[11px] text-[#665E59]">{label}</p>
                        <p className={`mt-1 font-mono text-xl font-bold tabular-nums ${tone}`}>
                          {count}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4 lg:col-span-5">
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#282321]">
                      Organizational Attendance Summary
                    </h2>
                    <p className="text-xs text-[#665E59]">
                      Attendance rate strictly excludes approved temporary leave periods.
                    </p>
                  </div>
                  <div className="flex items-baseline justify-between border-b border-[#DDD4C6] pb-3">
                    <span className="text-xs text-[#665E59]">Verified Attendance Rate</span>
                    <span className="font-mono text-2xl font-bold text-[#571C2C] tabular-nums">
                      {data.attendance?.attendanceRatePct ?? 0}%
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div className="rounded-lg bg-[#F8F4ED]/70 p-2.5">
                      <p className="text-[#665E59]">Attended</p>
                      <p className="font-mono font-semibold text-[#245C3E] tabular-nums">
                        {data.attendance?.attendedCount ?? 0}
                      </p>
                    </div>
                    <div className="rounded-lg bg-[#F8F4ED]/70 p-2.5">
                      <p className="text-[#665E59]">Approved Leave</p>
                      <p className="font-mono font-semibold text-[#8A5618] tabular-nums">
                        {data.attendance?.excusedLeaveCount ?? 0}
                      </p>
                    </div>
                    <div className="rounded-lg bg-[#F8F4ED]/70 p-2.5">
                      <p className="text-[#665E59]">Absent</p>
                      <p className="font-mono font-semibold text-[#9B2C2C] tabular-nums">
                        {data.attendance?.absentCount ?? 0}
                      </p>
                    </div>
                  </div>
                </section>
              </div>

              {/* 2. Monthly Trends & Task Breakdown */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4 lg:col-span-7">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="font-display text-base font-semibold text-[#282321]">
                        6-Month Application &amp; Member Onboarding Trend
                      </h2>
                      <p className="text-xs text-[#665E59]">
                        Monthly counts derived from submitted applications and approved memberships.
                      </p>
                    </div>
                    <div className="flex items-center gap-3 text-[11px] text-[#665E59]">
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2.5 w-2.5 rounded-xs bg-[#571C2C]" /> Applications
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2.5 w-2.5 rounded-xs bg-[#C5A36B]" /> New Members
                      </span>
                    </div>
                  </div>

                  {data.monthlyTrends.every((m) => m.applications === 0 && m.newMembers === 0) ? (
                    <div className="flex h-44 items-center justify-center rounded-lg border border-dashed border-[#DDD4C6] text-xs text-[#665E59]">
                      No membership applications or new memberships recorded in the last 6 months.
                    </div>
                  ) : (
                    <div className="grid grid-cols-6 gap-3 pt-4">
                      {data.monthlyTrends.map((m) => {
                        const appH = Math.round((m.applications / maxMonthlyVal) * 100);
                        const memH = Math.round((m.newMembers / maxMonthlyVal) * 100);
                        return (
                          <div key={m.month} className="flex flex-col items-center gap-2">
                            <div className="flex h-36 w-full items-end justify-center gap-1.5 rounded-lg bg-[#F8F4ED]/50 p-2">
                              <div
                                title={`${m.applications} applications`}
                                className="w-4 rounded-t bg-[#571C2C] transition-[height] duration-300 ease-out"
                                style={{ height: `${Math.max(m.applications > 0 ? 10 : 2, appH)}%` }}
                              />
                              <div
                                title={`${m.newMembers} new members`}
                                className="w-4 rounded-t bg-[#C5A36B] transition-[height] duration-300 ease-out"
                                style={{ height: `${Math.max(m.newMembers > 0 ? 10 : 2, memH)}%` }}
                              />
                            </div>
                            <span className="text-[11px] font-medium text-[#665E59]">{m.month}</span>
                            <span className="font-mono text-[10px] text-[#282321] tabular-nums">
                              {m.applications} / {m.newMembers}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-5 lg:col-span-5">
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#282321]">
                      Task Pipeline &amp; Delivery Health
                    </h2>
                    <p className="text-xs text-[#665E59]">
                      Current task status distribution across selected filters.
                    </p>
                  </div>

                  {data.tasks.total === 0 ? (
                    <div className="flex h-40 items-center justify-center rounded-lg border border-dashed border-[#DDD4C6] text-xs text-[#665E59]">
                      No tasks recorded for this period and filter.
                    </div>
                  ) : (
                    <div className="space-y-3.5">
                      {(
                        [
                          ['To Do', data.tasks.byStatus.todo, '#665E59'],
                          ['In Progress', data.tasks.byStatus.in_progress, '#C5A36B'],
                          ['In Review', data.tasks.byStatus.in_review, '#72283D'],
                          ['Completed', data.tasks.byStatus.completed, '#245C3E'],
                        ] as const
                      ).map(([label, count, color]) => {
                        const pct = Math.round((count / data.tasks.total) * 100);
                        return (
                          <div key={label} className="space-y-1">
                            <div className="flex justify-between text-xs">
                              <span className="font-medium text-[#282321]">{label}</span>
                              <span className="font-mono text-[#665E59] tabular-nums">
                                {count} ({pct}%)
                              </span>
                            </div>
                            <div className="h-2 w-full overflow-hidden rounded-full bg-[#EEE7DD]">
                              <div
                                className="h-full transition-[width] duration-300 ease-out"
                                style={{ width: `${pct}%`, backgroundColor: color }}
                              />
                            </div>
                          </div>
                        );
                      })}
                      <div className="grid grid-cols-2 gap-3 border-t border-[#DDD4C6] pt-3 text-xs">
                        <div>
                          <p className="text-[#665E59]">Completed On Time</p>
                          <p className="font-mono font-semibold text-[#245C3E] tabular-nums">
                            {data.tasks.onTimeCompletedCount} ({data.tasks.onTimeRatePct}%)
                          </p>
                        </div>
                        <div>
                          <p className="text-[#665E59]">Overdue Open Tasks</p>
                          <p className="font-mono font-semibold text-[#9B2C2C] tabular-nums">
                            {data.tasks.overdueCount}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}
                </section>
              </div>

              {/* 3. Department Analytics */}
              <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-[#282321] flex items-center gap-2">
                      <Building2 className="h-4 w-4 text-[#571C2C]" />
                      Department Distribution &amp; Workload
                    </h2>
                    <p className="text-xs text-[#665E59]">
                      Verified active members are counted automatically with zero duplication across departments.
                    </p>
                  </div>
                </div>

                {data.departmentBreakdown.length === 0 ? (
                  <p className="text-xs text-[#665E59]">No department records available.</p>
                ) : (
                  <div className="space-y-4">
                    {data.departmentBreakdown.map((dept) => {
                      const staffWidth = Math.round((dept.activeMemberCount / maxDeptMembers) * 100);
                      return (
                        <div
                          key={dept.departmentId}
                          className="space-y-2 border-b border-[#DDD4C6] pb-4 last:border-b-0 last:pb-0"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                            <div>
                              <span className="font-semibold text-[#282321]">{dept.name}</span>
                              <span className="ml-2 text-xs text-[#665E59]">
                                · Head: {dept.headName} · Status: {dept.status}
                              </span>
                            </div>
                            <span className="font-mono text-xs text-[#665E59] tabular-nums">
                              {dept.activeMemberCount} active · {dept.pendingAssignmentsCount} pending apps ·{' '}
                              {dept.completedTasks}/{dept.totalTasks} tasks ({dept.completionPct}%)
                            </span>
                          </div>
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div>
                              <div className="h-2 w-full overflow-hidden rounded-full bg-[#EEE7DD]">
                                <div
                                  className="h-full bg-[#571C2C]"
                                  style={{ width: `${dept.activeMemberCount > 0 ? Math.max(4, staffWidth) : 0}%` }}
                                />
                              </div>
                              <p className="mt-1 text-[11px] text-[#665E59]">Active verified member share</p>
                            </div>
                            <div>
                              <div className="h-2 w-full overflow-hidden rounded-full bg-[#EEE7DD]">
                                <div
                                  className="h-full bg-[#9C4E39]"
                                  style={{ width: `${dept.completionPct}%` }}
                                />
                              </div>
                              <p className="mt-1 text-[11px] text-[#665E59]">Department task completion</p>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* 4. Events & Finance Table */}
              <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-[#282321] flex items-center gap-2">
                      <Calendar className="h-4 w-4 text-[#571C2C]" />
                      Events &amp; Finance Verification Breakdown
                    </h2>
                    <p className="text-xs text-[#665E59]">
                      Confirmed revenue counts verified payments only. Pending and rejected payments are never counted as confirmed revenue.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-4 text-xs text-[#665E59] font-mono tabular-nums">
                    <span>Upcoming: {data.eventsAndFinance.upcomingEventsCount}</span>
                    <span>Completed: {data.eventsAndFinance.completedEventsCount}</span>
                    <span>
                      Tickets Sold: {data.eventsAndFinance.totalTicketsSold}/
                      {data.eventsAndFinance.totalCapacity}
                    </span>
                    <span className="text-[#9B2C2C]">
                      Rejected Payments: {data.eventsAndFinance.rejectedPaymentCount}
                    </span>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-lg border border-[#DDD4C6]">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#DDD4C6] bg-[#F8F4ED] text-[#665E59]">
                      <tr>
                        <th className="px-4 py-3 font-medium">Event</th>
                        <th className="px-4 py-3 font-medium">Date</th>
                        <th className="px-4 py-3 font-medium">Tickets Sold / Capacity</th>
                        <th className="px-4 py-3 font-medium">Confirmed Revenue</th>
                        <th className="px-4 py-3 font-medium">Pending Review</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DDD4C6]">
                      {data.eventsAndFinance.eventBreakdown.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-6 text-center text-[#665E59]">
                            No events recorded under the selected filter.
                          </td>
                        </tr>
                      ) : (
                        data.eventsAndFinance.eventBreakdown.map((ev) => (
                          <tr key={ev.eventId} className="hover:bg-[#F8F4ED]/50">
                            <td className="px-4 py-3 font-medium text-[#282321]">{ev.title}</td>
                            <td className="px-4 py-3 font-mono text-[#665E59] tabular-nums">
                              {new Date(ev.startAt).toLocaleDateString()}
                            </td>
                            <td className="px-4 py-3 font-mono text-[#282321] tabular-nums">
                              {ev.ticketsSold} / {ev.capacity}
                            </td>
                            <td className="px-4 py-3 font-mono font-semibold text-[#245C3E] tabular-nums">
                              ${ev.confirmedRevenue.toFixed(2)} ({ev.verifiedPaymentsCount})
                            </td>
                            <td className="px-4 py-3 font-mono text-[#8A5618] tabular-nums">
                              ${ev.pendingAmount.toFixed(2)} ({ev.pendingPaymentsCount})
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* 5. Scheduled Lifecycle Automation Overview */}
              <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-[#282321]">
                    Scheduled Lifecycle Automation
                  </h2>
                  <p className="text-xs text-[#665E59]">
                    Daily automated lifecycle job execution history and restricted account counts.
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
                  <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/60 p-3">
                    <p className="text-[#665E59]">Successful Runs</p>
                    <p className="mt-1 font-mono text-lg font-bold text-[#282321] tabular-nums">
                      {data.automationMetrics?.successfulRuns ?? 0}/{data.automationMetrics?.totalRuns ?? 0}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/60 p-3">
                    <p className="text-[#665E59]">Dry-Run Checks</p>
                    <p className="mt-1 font-mono text-lg font-bold text-[#571C2C] tabular-nums">
                      {data.automationMetrics?.dryRuns ?? 0}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/60 p-3">
                    <p className="text-[#665E59]">Restricted Accounts</p>
                    <p className="mt-1 font-mono text-lg font-bold text-[#9B2C2C] tabular-nums">
                      {data.overview.restrictedAccountsCount ?? 0}
                    </p>
                  </div>
                </div>
              </section>
            </div>
          )}
        </div>
      )}
    </WorkspaceShell>
  );
}
