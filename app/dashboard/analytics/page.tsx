'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';

interface AnalyticsPayload {
  analytics: {
    activeMembersCount: number;
    totalMembershipsCount: number;
    totalRevenue: number;
    totalTicketsSold: number;
    pendingOrdersCount: number;
    verifiedOrdersCount: number;
    departmentStats: {
      departmentId: string;
      departmentName: string;
      memberCount: number;
      totalTasks: number;
      completedTasks: number;
    }[];
  };
}

export default function AnalyticsPage() {
  const { authFetch, firebaseUser } = useAuth();
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);

  const loadAnalytics = useCallback(async () => {
    try {
      const res = await authFetch('/api/dashboard/overview');
      if (res.ok) {
        const json = await res.json();
        setData(json);
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    if (firebaseUser?.emailVerified) {
      void loadAnalytics();
    }
  }, [firebaseUser, loadAnalytics]);

  const a = data?.analytics;
  const maxMembers = Math.max(
    1,
    ...(a?.departmentStats.map((d) => d.memberCount) || [1])
  );

  return (
    <WorkspaceShell title="Performance Analytics" breadcrumb="ORIVA / Workspace / Analytics">
      {loading ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#E5DDD0] bg-white" />
      ) : (
        <div className="space-y-8">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-[#E5DDD0] bg-white p-5">
              <p className="text-xs text-[#5C514E]">Active Members</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-[#1B1615] tabular-nums">
                {a?.activeMembersCount ?? 0}
              </p>
              <p className="mt-1 text-xs text-[#5C514E] font-mono tabular-nums">
                of {a?.totalMembershipsCount ?? 0} total records
              </p>
            </div>
            <div className="rounded-xl border border-[#E5DDD0] bg-white p-5">
              <p className="text-xs text-[#5C514E]">Verified Ticket Revenue</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-[#6B1D2F] tabular-nums">
                ${(a?.totalRevenue ?? 0).toFixed(2)}
              </p>
              <p className="mt-1 text-xs text-[#5C514E] font-mono tabular-nums">
                {a?.verifiedOrdersCount ?? 0} verified orders
              </p>
            </div>
            <div className="rounded-xl border border-[#E5DDD0] bg-white p-5">
              <p className="text-xs text-[#5C514E]">Issued Event Tickets</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-[#1B1615] tabular-nums">
                {a?.totalTicketsSold ?? 0}
              </p>
            </div>
            <div className="rounded-xl border border-[#E5DDD0] bg-white p-5">
              <p className="text-xs text-[#5C514E]">Pending Payment Reviews</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-[#C45B3E] tabular-nums">
                {a?.pendingOrdersCount ?? 0}
              </p>
            </div>
          </div>

          <section className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-6">
            <div className="space-y-1">
              <h2 className="font-display text-lg font-semibold text-[#1B1615]">
                Department Staffing &amp; Task Completion
              </h2>
              <p className="text-xs text-[#5C514E]">
                Live quantitative metrics computed directly from Supabase PostgreSQL records.
              </p>
            </div>

            <div className="space-y-5">
              {a?.departmentStats.map((dept) => {
                const pct =
                  dept.totalTasks > 0
                    ? Math.round((dept.completedTasks / dept.totalTasks) * 100)
                    : 0;
                const staffWidth = Math.round((dept.memberCount / maxMembers) * 100);

                return (
                  <div key={dept.departmentId} className="space-y-2 border-b border-[#E5DDD0] pb-4 last:border-b-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="font-medium text-[#1B1615]">{dept.departmentName}</span>
                      <span className="font-mono text-xs text-[#5C514E] tabular-nums">
                        {dept.memberCount} members · {dept.completedTasks}/{dept.totalTasks} tasks ({pct}%)
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-[#F3EDE4]">
                          <div
                            className="h-full bg-[#6B1D2F]"
                            style={{ width: `${Math.max(4, staffWidth)}%` }}
                          />
                        </div>
                        <p className="mt-1 text-[11px] text-[#5C514E]">Relative department headcount</p>
                      </div>
                      <div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-[#F3EDE4]">
                          <div
                            className="h-full bg-[#C45B3E]"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <p className="mt-1 text-[11px] text-[#5C514E]">Task completion rate</p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}
    </WorkspaceShell>
  );
}
