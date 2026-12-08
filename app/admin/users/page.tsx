'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { StatusText } from '@/components/ui/status-text';
import { useAuth } from '@/components/providers/auth-provider';
import { ROLE_LABELS, type UserRoleType } from '@/lib/types';

interface AdminUserRow {
  id: string;
  email: string;
  full_name: string;
  account_status: 'active' | 'suspended' | 'pending_verification';
  role: UserRoleType;
  granted_permissions: string[];
  membership?: { member_code: string; status: string } | null;
}

interface PermissionDef {
  code: string;
  name: string;
}

export default function AdminUsersPage() {
  const { authFetch, role, firebaseUser } = useAuth();
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [permDefs, setPermDefs] = useState<PermissionDef[]>([]);
  const [editingUser, setEditingUser] = useState<AdminUserRow | null>(null);
  const [editRole, setEditRole] = useState<UserRoleType>('member');
  const [editPerms, setEditPerms] = useState<string[]>([]);
  const [editStatus, setEditStatus] = useState<'active' | 'suspended' | 'pending_verification'>('active');
  const [error, setError] = useState('');
  const [savedMsg, setSavedMsg] = useState('');

  const loadUsers = useCallback(async () => {
    const res = await authFetch('/api/admin/users');
    const data = await res.json();
    if (res.ok) {
      setUsers(data.users || []);
      setPermDefs(data.permissions || []);
    } else {
      setError(data.error || 'Unable to load users.');
    }
  }, [authFetch]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && role === 'super_admin') {
      void Promise.resolve().then(() => loadUsers());
    }
  }, [firebaseUser, role, loadUsers]);

  if (role !== 'super_admin') {
    return (
      <WorkspaceShell title="Users & Roles" breadcrumb="ORIVA / Admin / Users">
        <div className="rounded-xl border border-[#E5DDD0] bg-white p-8 text-sm text-[#5C514E]">
          Super Admin privileges are required to manage organizational roles and permissions.
        </div>
      </WorkspaceShell>
    );
  }

  const startEdit = (u: AdminUserRow) => {
    setEditingUser(u);
    setEditRole(u.role);
    setEditPerms(u.granted_permissions || []);
    setEditStatus(u.account_status);
    setSavedMsg('');
    setError('');
  };

  const togglePerm = (code: string) => {
    setEditPerms((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setError('');
    const res = await authFetch('/api/admin/users', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: editingUser.id,
        role: editRole,
        grantedPermissions: editPerms,
        accountStatus: editStatus,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || 'Could not update role.');
    } else {
      setSavedMsg(`Updated role and permissions for ${editingUser.email}.`);
      setEditingUser(null);
      await loadUsers();
    }
  };

  return (
    <WorkspaceShell title="User & Role Management" breadcrumb="ORIVA / Admin / Users">
      <div className="space-y-6">
        {error && (
          <div className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]">
            {error}
          </div>
        )}
        {savedMsg && (
          <div className="rounded-lg border border-[#166534]/30 bg-[#ECFDF5] px-4 py-3 text-xs text-[#166534]">
            {savedMsg}
          </div>
        )}

        {editingUser && (
          <form
            onSubmit={saveEdit}
            className="rounded-xl border border-[#6B1D2F]/30 bg-white p-6 space-y-4"
          >
            <h2 className="font-display text-base font-semibold text-[#1B1615]">
              Edit Access: {editingUser.full_name} ({editingUser.email})
            </h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#1B1615]">Role</label>
                <select
                  value={editRole}
                  onChange={(e) => setEditRole(e.target.value as UserRoleType)}
                  className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
                >
                  {Object.entries(ROLE_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#1B1615]">Account Status</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as typeof editStatus)}
                  className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
                >
                  <option value="active">Active</option>
                  <option value="suspended">Suspended</option>
                  <option value="pending_verification">Pending Verification</option>
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-[#1B1615]">Granular Permissions</p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {permDefs.map((p) => (
                  <label key={p.code} className="flex items-center gap-2 text-xs text-[#1B1615]">
                    <input
                      type="checkbox"
                      checked={editPerms.includes(p.code)}
                      onChange={() => togglePerm(p.code)}
                    />
                    <span>{p.name}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex gap-3">
              <button
                type="submit"
                className="rounded-lg bg-[#6B1D2F] px-4 py-2 text-xs font-medium text-[#FAF7F2]"
              >
                Save Access Changes
              </button>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="rounded-lg border border-[#E5DDD0] px-4 py-2 text-xs font-medium text-[#5C514E]"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        <div className="overflow-x-auto rounded-xl border border-[#E5DDD0] bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[#E5DDD0] bg-[#FAF7F2] text-xs font-medium text-[#5C514E]">
              <tr>
                <th className="px-4 py-3">User</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Member ID</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5DDD0]">
              {users.map((u) => (
                <tr key={u.id} className="hover:bg-[#FAF7F2]/60">
                  <td className="px-4 py-3">
                    <p className="font-medium text-[#1B1615]">{u.full_name || '—'}</p>
                    <p className="text-xs text-[#5C514E]">{u.email}</p>
                  </td>
                  <td className="px-4 py-3 text-xs font-medium text-[#6B1D2F]">
                    {ROLE_LABELS[u.role]}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-[#5C514E]">
                    {u.membership?.member_code || '—'}
                  </td>
                  <td className="px-4 py-3">
                    <StatusText status={u.account_status} />
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => startEdit(u)}
                      className="text-xs font-medium text-[#6B1D2F] hover:underline"
                    >
                      Configure Access
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </WorkspaceShell>
  );
}
