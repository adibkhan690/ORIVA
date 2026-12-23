'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Building2, Calendar, CheckSquare, ShieldCheck } from 'lucide-react';
import {
  MemberRosterPanel,
  type DirectoryDataPayload,
} from '@/components/departments/member-roster-panel';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { StatusText } from '@/components/ui/status-text';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type { DirectorySortMode, DirectoryStatusFilter } from '@/lib/department-directory';
import type { Department, TaskRecord } from '@/lib/types';

export default function DashboardDepartmentsPage() {
  const { authFetch, firebaseUser, role, hasPermission } = useAuth();
  const [departments, setDepartments] = useState<Department[]>([]);
  const [directoryData, setDirectoryData] = useState<DirectoryDataPayload | null>(null);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [selectedDeptId, setSelectedDeptId] = useState<string>('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<DirectoryStatusFilter>('active');
  const [sortBy, setSortBy] = useState<DirectorySortMode>('hierarchy_name');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDepts = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (selectedDeptId) qs.set('departmentId', selectedDeptId);
      if (search.trim()) qs.set('search', search.trim());
      qs.set('statusFilter', statusFilter);
      qs.set('sortBy', sortBy);
      qs.set('page', String(page));
      qs.set('pageSize', '20');

      const res = await authFetch(`/api/admin/departments?${qs.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Authorized member access required to view departmental workspaces.');
      } else {
        setError('');
        setDepartments(data.departments || []);
        setDirectoryData(data.directoryData || null);
        setTasks(data.tasks || []);
        setSelectedDeptId((prev) => prev || data.departments?.[0]?.id || '');
      }
    } catch {
      setError('Unable to load departmental workspace.');
    } finally {
      setLoading(false);
    }
  }, [authFetch, selectedDeptId, search, statusFilter, sortBy, page]);

  useEffect(() => {
    if (firebaseUser?.emailVerified) {
      void Promise.resolve().then(() => loadDepts());
    }
  }, [firebaseUser, loadDepts]);

  useOrivaRealtime(
    ['departments', 'department_members', 'memberships', 'tasks'],
    loadDepts,
    Boolean(firebaseUser?.emailVerified)
  );

  const visibleDepartments = departments.filter(
    (d) => d.status !== 'archived' || role === 'super_admin'
  );
  const activeDept =
    visibleDepartments.find((d) => d.id === selectedDeptId) || visibleDepartments[0];
  const deptTasks = activeDept ? tasks.filter((t) => t.department_id === activeDept.id) : [];
  const completedTasks = deptTasks.filter((t) => t.status === 'completed').length;

  const canOpenDeptControl =
    role === 'super_admin' ||
    (hasPermission('departments.view') &&
      (hasPermission('members.details') || hasPermission('members.edit')));

  return (
    <WorkspaceShell title="Departments" breadcrumb="ORIVA / Workspace / Departments">
      {error ? (
        <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-8 text-sm text-[#665E59]">
          {error}
        </div>
      ) : loading ? (
        <div className="h-64 oriva-skeleton rounded-xl border border-[#DDD4C6] bg-[#FFFCF7]" />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              {visibleDepartments.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => {
                    setSelectedDeptId(d.id);
                    setPage(1);
                  }}
                  className={`rounded-lg px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    activeDept?.id === d.id
                      ? 'bg-[#571C2C] text-[#F8F4ED]'
                      : 'border border-[#DDD4C6] bg-[#FFFCF7] text-[#665E59] hover:text-[#282321]'
                  }`}
                >
                  {d.name} ({d.member_count ?? 0})
                </button>
              ))}
            </div>
            {canOpenDeptControl && (
              <Link
                href="/admin/departments"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#571C2C]/40 bg-[#FFFCF7] px-3 py-2 text-xs font-medium text-[#571C2C] hover:bg-[#F8F4ED]"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {role === 'super_admin' ? 'Manage Departments' : 'Open Dept Directory'}
              </Link>
            )}
          </div>

          {activeDept && (
            <div className="space-y-6">
              <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5 max-w-2xl">
                    <div className="flex flex-wrap items-center gap-2.5 text-xs font-medium text-[#9C4E39]">
                      <Building2 className="h-4 w-4" />
                      <span>Department Profile</span>
                      <StatusText status={activeDept.status || 'active'} />
                    </div>
                    <h2 className="font-display text-2xl font-bold text-[#282321]">
                      {activeDept.name}
                    </h2>
                    <p className="text-sm text-[#665E59]">{activeDept.description}</p>
                  </div>
                  <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-4 py-3 text-xs space-y-1">
                    <p className="text-[#665E59]">Department Head</p>
                    <p className="font-semibold text-[#282321]">
                      {activeDept.head_profile?.full_name || 'Unassigned'}
                    </p>
                    <p className="flex items-center gap-1 text-[11px] text-[#665E59] pt-0.5">
                      <Calendar className="h-3 w-3 text-[#C5A36B]" />
                      Created {new Date(activeDept.created_at).toLocaleDateString()}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 border-t border-[#DDD4C6] pt-4 sm:grid-cols-4">
                  <div className="sm:col-span-2">
                    <p className="text-xs text-[#665E59]">Chartered Mandate &amp; Objectives</p>
                    <p className="mt-1 text-sm text-[#282321]">{activeDept.mandate}</p>
                  </div>
                  <div>
                    <p className="text-xs text-[#665E59]">Active Verified Members</p>
                    <p className="mt-1 font-mono text-xl font-semibold text-[#571C2C] tabular-nums">
                      {activeDept.member_count ?? 0}
                    </p>
                    {(activeDept.pending_assignments_count ?? 0) > 0 && (
                      <p className="text-[11px] text-[#665E59]">
                        {activeDept.pending_assignments_count} pending applications
                      </p>
                    )}
                  </div>
                  <div>
                    <p className="text-xs text-[#665E59]">Task Completion</p>
                    <p className="mt-1 font-mono text-xl font-semibold text-[#282321] tabular-nums">
                      {completedTasks} / {deptTasks.length}
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="lg:col-span-7">
                  <MemberRosterPanel
                    departmentName={activeDept.name}
                    activeCount={activeDept.member_count ?? 0}
                    pendingAppsCount={activeDept.pending_assignments_count ?? 0}
                    completedTasksCount={completedTasks}
                    totalTasksCount={deptTasks.length}
                    directoryData={directoryData}
                    search={search}
                    onSearchChange={(val) => {
                      setSearch(val);
                      setPage(1);
                    }}
                    statusFilter={statusFilter}
                    onStatusFilterChange={(val) => {
                      setStatusFilter(val);
                      setPage(1);
                    }}
                    sortBy={sortBy}
                    onSortByChange={(val) => {
                      setSortBy(val);
                      setPage(1);
                    }}
                    onPageChange={(nextPage) => setPage(nextPage)}
                  />
                </div>

                <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4 lg:col-span-5">
                  <div className="flex items-center gap-2">
                    <CheckSquare className="h-4 w-4 text-[#571C2C]" />
                    <h3 className="font-display text-base font-semibold text-[#282321]">
                      Department Tasks
                    </h3>
                  </div>
                  {deptTasks.length === 0 ? (
                    <p className="text-sm text-[#665E59]">No tasks logged for this department yet.</p>
                  ) : (
                    <div className="divide-y divide-[#DDD4C6]">
                      {deptTasks.map((t) => (
                        <div key={t.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-sm font-medium text-[#282321]">{t.title}</p>
                            <StatusText status={t.status} />
                          </div>
                          <p className="text-xs text-[#665E59]">
                            Assignee: {t.assignee?.full_name || 'Unassigned'} · Priority: {t.priority}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </WorkspaceShell>
  );
}
