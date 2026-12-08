'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Building2, CheckSquare, Users } from 'lucide-react';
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
  profile?: { id: string; full_name: string; email: string; organization_title: string };
}

export default function DashboardDepartmentsPage() {
  const { authFetch, firebaseUser } = useAuth();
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
        if (!selectedDeptId && data.departments?.length > 0) {
          setSelectedDeptId(data.departments[0].id);
        }
      }
    } catch {
      setError('Unable to load departmental workspace.');
    } finally {
      setLoading(false);
    }
  }, [authFetch, selectedDeptId]);

  useEffect(() => {
    if (firebaseUser?.emailVerified) {
      void Promise.resolve().then(() => loadDepts());
    }
  }, [firebaseUser, loadDepts]);

  useOrivaRealtime(['departments', 'department_members', 'tasks'], loadDepts, Boolean(firebaseUser?.emailVerified));

  const activeDept = departments.find((d) => d.id === selectedDeptId) || departments[0];
  const deptMembers = activeDept ? members.filter((m) => m.department_id === activeDept.id) : [];
  const deptTasks = activeDept ? tasks.filter((t) => t.department_id === activeDept.id) : [];
  const completedTasks = deptTasks.filter((t) => t.status === 'completed').length;

  return (
    <WorkspaceShell title="Departments" breadcrumb="ORIVA / Workspace / Departments">
      {error ? (
        <div className="rounded-xl border border-[#E5DDD0] bg-white p-8 text-sm text-[#5C514E]">
          {error}
        </div>
      ) : loading ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#E5DDD0] bg-white" />
      ) : (
        <div className="space-y-6">
          {/* Department Tabs */}
          <div className="flex flex-wrap gap-2">
            {departments.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setSelectedDeptId(d.id)}
                className={`rounded-lg px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activeDept?.id === d.id
                    ? 'bg-[#6B1D2F] text-[#FAF7F2]'
                    : 'border border-[#E5DDD0] bg-white text-[#5C514E] hover:text-[#1B1615]'
                }`}
              >
                {d.name}
              </button>
            ))}
          </div>

          {activeDept && (
            <div className="space-y-6">
              {/* Department Overview Card */}
              <div className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5 max-w-2xl">
                    <div className="flex items-center gap-2 text-xs font-medium text-[#C45B3E]">
                      <Building2 className="h-4 w-4" />
                      <span>Department Profile</span>
                    </div>
                    <h2 className="font-display text-2xl font-bold text-[#1B1615]">
                      {activeDept.name}
                    </h2>
                    <p className="text-sm text-[#5C514E]">{activeDept.description}</p>
                  </div>
                  <div className="rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-4 py-3 text-xs space-y-1">
                    <p className="text-[#5C514E]">Department Head</p>
                    <p className="font-semibold text-[#1B1615]">
                      {activeDept.head_profile?.full_name || 'Unassigned'}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 border-t border-[#E5DDD0] pt-4 sm:grid-cols-3">
                  <div>
                    <p className="text-xs text-[#5C514E]">Chartered Mandate</p>
                    <p className="mt-1 text-sm text-[#1B1615]">{activeDept.mandate}</p>
                  </div>
                  <div>
                    <p className="text-xs text-[#5C514E]">Assigned Roster</p>
                    <p className="mt-1 font-mono text-xl font-semibold text-[#1B1615] tabular-nums">
                      {deptMembers.length}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-[#5C514E]">Task Completion</p>
                    <p className="mt-1 font-mono text-xl font-semibold text-[#6B1D2F] tabular-nums">
                      {completedTasks} / {deptTasks.length}
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                {/* Roster */}
                <div className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-4 lg:col-span-5">
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-[#6B1D2F]" />
                    <h3 className="font-display text-base font-semibold text-[#1B1615]">
                      Department Members
                    </h3>
                  </div>
                  {deptMembers.length === 0 ? (
                    <p className="text-sm text-[#5C514E]">No members assigned yet.</p>
                  ) : (
                    <div className="divide-y divide-[#E5DDD0]">
                      {deptMembers.map((m) => (
                        <div key={m.id} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-[#1B1615]">
                              {m.profile?.full_name || m.user_id}
                            </p>
                            <p className="truncate text-xs text-[#5C514E]">{m.profile?.email}</p>
                          </div>
                          <span className="text-xs font-medium text-[#C45B3E] shrink-0">
                            {m.role_title}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Department Tasks */}
                <div className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-4 lg:col-span-7">
                  <div className="flex items-center gap-2">
                    <CheckSquare className="h-4 w-4 text-[#6B1D2F]" />
                    <h3 className="font-display text-base font-semibold text-[#1B1615]">
                      Department Tasks
                    </h3>
                  </div>
                  {deptTasks.length === 0 ? (
                    <p className="text-sm text-[#5C514E]">No tasks logged for this department yet.</p>
                  ) : (
                    <div className="divide-y divide-[#E5DDD0]">
                      {deptTasks.map((t) => (
                        <div key={t.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-sm font-medium text-[#1B1615]">{t.title}</p>
                            <StatusText status={t.status} />
                          </div>
                          <p className="text-xs text-[#5C514E]">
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
