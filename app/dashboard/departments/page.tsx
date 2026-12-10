'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Building2, Calendar, CheckSquare, ShieldCheck, Users } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { StatusText } from '@/components/ui/status-text';
import { useAuth } from '@/components/providers/auth-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type { Department, TaskRecord } from '@/lib/types';

interface DeptMemberRow {
  id: string;
  department_id: string;
  user_id: string;
  role_title: string;
  is_counted_active?: boolean;
  profile?: { id: string; full_name: string; email: string; organization_title: string };
}

export default function DashboardDepartmentsPage() {
  const { authFetch, firebaseUser, role } = useAuth();
  const [departments, setDepartments] = useState<Department[]>([]);
  const [members, setMembers] = useState<DeptMemberRow[]>([]);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [selectedDeptId, setSelectedDeptId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDepts = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/departments');
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Member access required to view departmental workspaces.');
      } else {
        setDepartments(data.departments || []);
        setMembers(data.departmentMembers || []);
        setTasks(data.tasks || []);
        setSelectedDeptId((prev) => prev || data.departments?.[0]?.id || '');
      }
    } catch {
      setError('Unable to load departmental workspace.');
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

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

  const visibleDepartments = departments.filter((d) => d.status !== 'archived' || role === 'super_admin');
  const activeDept = visibleDepartments.find((d) => d.id === selectedDeptId) || visibleDepartments[0];
  const deptMembers = activeDept ? members.filter((m) => m.department_id === activeDept.id) : [];
  const deptTasks = activeDept ? tasks.filter((t) => t.department_id === activeDept.id) : [];
  const completedTasks = deptTasks.filter((t) => t.status === 'completed').length;

  return (
    <WorkspaceShell title="Departments" breadcrumb="ORIVA / Workspace / Departments">
      {error ? (
        <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-8 text-sm text-[#5E514F]">
          {error}
        </div>
      ) : loading ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#E3D4B7] bg-[#FFFDF8]" />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              {visibleDepartments.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setSelectedDeptId(d.id)}
                  className={`rounded-lg px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    activeDept?.id === d.id
                      ? 'bg-[#8A112C] text-[#FAF1DF]'
                      : 'border border-[#E3D4B7] bg-[#FFFDF8] text-[#5E514F] hover:text-[#1E1617]'
                  }`}
                >
                  {d.name} ({d.member_count ?? 0})
                </button>
              ))}
            </div>
            {role === 'super_admin' && (
              <Link
                href="/admin/departments"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#8A112C]/40 bg-[#FFFDF8] px-3 py-2 text-xs font-medium text-[#8A112C] hover:bg-[#FAF1DF]"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Manage Departments
              </Link>
            )}
          </div>

          {activeDept && (
            <div className="space-y-6">
              <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5 max-w-2xl">
                    <div className="flex flex-wrap items-center gap-2.5 text-xs font-medium text-[#D05D48]">
                      <Building2 className="h-4 w-4" />
                      <span>Department Profile</span>
                      <StatusText status={activeDept.status || 'active'} />
                    </div>
                    <h2 className="font-display text-2xl font-bold text-[#1E1617]">
                      {activeDept.name}
                    </h2>
                    <p className="text-sm text-[#5E514F]">{activeDept.description}</p>
                  </div>
                  <div className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-4 py-3 text-xs space-y-1">
                    <p className="text-[#5E514F]">Department Head</p>
                    <p className="font-semibold text-[#1E1617]">
                      {activeDept.head_profile?.full_name || 'Unassigned'}
                    </p>
                    <p className="flex items-center gap-1 text-[11px] text-[#5E514F] pt-0.5">
                      <Calendar className="h-3 w-3 text-[#D29F58]" />
                      Created {new Date(activeDept.created_at).toLocaleDateString()}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 border-t border-[#E3D4B7] pt-4 sm:grid-cols-4">
                  <div className="sm:col-span-2">
                    <p className="text-xs text-[#5E514F]">Chartered Mandate & Objectives</p>
                    <p className="mt-1 text-sm text-[#1E1617]">{activeDept.mandate}</p>
                  </div>
                  <div>
                    <p className="text-xs text-[#5E514F]">Active Verified Members</p>
                    <p className="mt-1 font-mono text-xl font-semibold text-[#8A112C] tabular-nums">
                      {activeDept.member_count ?? 0}
                    </p>
                    {(activeDept.pending_assignments_count ?? 0) > 0 && (
                      <p className="text-[11px] text-[#5E514F]">
                        {activeDept.pending_assignments_count} pending applications
                      </p>
                    )}
                  </div>
                  <div>
                    <p className="text-xs text-[#5E514F]">Task Completion</p>
                    <p className="mt-1 font-mono text-xl font-semibold text-[#1E1617] tabular-nums">
                      {completedTasks} / {deptTasks.length}
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-4 lg:col-span-5">
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-[#8A112C]" />
                    <h3 className="font-display text-base font-semibold text-[#1E1617]">
                      Department Members ({deptMembers.length})
                    </h3>
                  </div>
                  {deptMembers.length === 0 ? (
                    <p className="text-sm text-[#5E514F]">No members assigned yet.</p>
                  ) : (
                    <div className="divide-y divide-[#E3D4B7]">
                      {deptMembers.map((m) => (
                        <div key={m.id} className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-[#1E1617]">
                              {m.profile?.full_name || m.user_id}
                            </p>
                            <p className="truncate text-xs text-[#5E514F]">{m.profile?.email}</p>
                          </div>
                          <span className="text-xs font-medium text-[#D05D48] shrink-0">
                            {m.role_title}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-4 lg:col-span-7">
                  <div className="flex items-center gap-2">
                    <CheckSquare className="h-4 w-4 text-[#8A112C]" />
                    <h3 className="font-display text-base font-semibold text-[#1E1617]">
                      Department Tasks
                    </h3>
                  </div>
                  {deptTasks.length === 0 ? (
                    <p className="text-sm text-[#5E514F]">No tasks logged for this department yet.</p>
                  ) : (
                    <div className="divide-y divide-[#E3D4B7]">
                      {deptTasks.map((t) => (
                        <div key={t.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-sm font-medium text-[#1E1617]">{t.title}</p>
                            <StatusText status={t.status} />
                          </div>
                          <p className="text-xs text-[#5E514F]">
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
