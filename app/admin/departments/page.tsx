'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import type { Department } from '@/lib/types';

interface DeptMember {
  id: string;
  department_id: string;
  user_id: string;
  role_title: string;
  profile?: { id: string; full_name: string; email: string };
}

export default function AdminDepartmentsPage() {
  const { authFetch, firebaseUser } = useAuth();
  const [departments, setDepartments] = useState<Department[]>([]);
  const [members, setMembers] = useState<DeptMember[]>([]);
  const [profiles, setProfiles] = useState<{ id: string; full_name: string; email: string }[]>([]);
  const [selectedDeptId, setSelectedDeptId] = useState('');
  const [headUserId, setHeadUserId] = useState('');
  const [addUserId, setAddUserId] = useState('');
  const [roleTitle, setRoleTitle] = useState('Member');
  const [msg, setMsg] = useState('');

  const loadData = useCallback(async () => {
    const res = await authFetch('/api/admin/departments');
    if (res.ok) {
      const data = await res.json();
      setDepartments(data.departments || []);
      setMembers(data.departmentMembers || []);
      setProfiles(data.directoryProfiles || []);
      if (!selectedDeptId && data.departments?.length > 0) {
        setSelectedDeptId(data.departments[0].id);
        setHeadUserId(data.departments[0].head_user_id || '');
      }
    }
  }, [authFetch, selectedDeptId]);

  useEffect(() => {
    if (firebaseUser?.emailVerified) {
      void Promise.resolve().then(() => loadData());
    }
  }, [firebaseUser, loadData]);

  const activeDept = departments.find((d) => d.id === selectedDeptId);
  const deptRoster = members.filter((m) => m.department_id === selectedDeptId);

  const handleAssignHead = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    const res = await authFetch('/api/admin/departments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'assign_head',
        departmentId: selectedDeptId,
        headUserId: headUserId || null,
      }),
    });
    if (res.ok) {
      setMsg('Department head updated.');
      await loadData();
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addUserId) return;
    setMsg('');
    const res = await authFetch('/api/admin/departments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'add_member',
        departmentId: selectedDeptId,
        userId: addUserId,
        roleTitle,
      }),
    });
    if (res.ok) {
      setMsg('Member assigned to department.');
      await loadData();
    }
  };

  const handleRemoveMember = async (userId: string) => {
    await authFetch('/api/admin/departments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'remove_member',
        departmentId: selectedDeptId,
        userId,
      }),
    });
    await loadData();
  };

  return (
    <WorkspaceShell title="Department Management" breadcrumb="ORIVA / Admin / Departments">
      <div className="space-y-6">
        <div className="flex flex-wrap gap-2">
          {departments.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => {
                setSelectedDeptId(d.id);
                setHeadUserId(d.head_user_id || '');
              }}
              className={`rounded-lg px-4 py-2 text-xs font-medium ${
                selectedDeptId === d.id
                  ? 'bg-[#6B1D2F] text-[#FAF7F2]'
                  : 'border border-[#E5DDD0] bg-white text-[#5C514E]'
              }`}
            >
              {d.name}
            </button>
          ))}
        </div>

        {msg && (
          <div className="rounded-lg border border-[#166534]/30 bg-[#ECFDF5] px-4 py-2 text-xs text-[#166534]">
            {msg}
          </div>
        )}

        {activeDept && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-6 lg:col-span-5">
              <form
                onSubmit={handleAssignHead}
                className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-4"
              >
                <h2 className="font-display text-base font-semibold text-[#1B1615]">
                  Assign Department Head
                </h2>
                <select
                  value={headUserId}
                  onChange={(e) => setHeadUserId(e.target.value)}
                  className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
                >
                  <option value="">Unassigned</option>
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name || p.email}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="rounded-lg bg-[#6B1D2F] px-4 py-2 text-xs font-medium text-[#FAF7F2]"
                >
                  Update Department Head
                </button>
              </form>

              <form
                onSubmit={handleAddMember}
                className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-4"
              >
                <h2 className="font-display text-base font-semibold text-[#1B1615]">
                  Add Member to {activeDept.name}
                </h2>
                <select
                  required
                  value={addUserId}
                  onChange={(e) => setAddUserId(e.target.value)}
                  className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
                >
                  <option value="">Select verified user...</option>
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name || p.email}
                    </option>
                  ))}
                </select>
                <input
                  required
                  value={roleTitle}
                  onChange={(e) => setRoleTitle(e.target.value)}
                  placeholder="Role title (e.g. Analyst, Coordinator)"
                  className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-[#6B1D2F] px-4 py-2 text-xs font-medium text-[#FAF7F2]"
                >
                  Add to Department
                </button>
              </form>
            </div>

            <div className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-4 lg:col-span-7">
              <h2 className="font-display text-base font-semibold text-[#1B1615]">
                {activeDept.name} Roster ({deptRoster.length})
              </h2>
              {deptRoster.length === 0 ? (
                <p className="text-sm text-[#5C514E]">No members assigned yet.</p>
              ) : (
                <div className="divide-y divide-[#E5DDD0]">
                  {deptRoster.map((m) => (
                    <div key={m.id} className="flex items-center justify-between py-3">
                      <div>
                        <p className="text-sm font-medium text-[#1B1615]">
                          {m.profile?.full_name || m.user_id}
                        </p>
                        <p className="text-xs text-[#5C514E]">
                          {m.profile?.email} · {m.role_title}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveMember(m.user_id)}
                        className="text-xs font-medium text-[#B91C1C] hover:underline"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </WorkspaceShell>
  );
}
