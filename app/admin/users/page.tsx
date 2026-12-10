'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search, ShieldCheck } from 'lucide-react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { StatusText } from '@/components/ui/status-text';
import { ROLE_LABELS, type CustomRoleRecord, type UserRoleType } from '@/lib/types';

interface AdminUserRow {
  id: string;
  email: string;
  full_name: string;
  account_status: 'active' | 'suspended' | 'pending_verification';
  role: UserRoleType;
  granted_permissions: string[];
  assigned_roles?: { id: string; name: string; slug: string; status: string }[];
  membership?: { member_code: string; status: string } | null;
}

interface PermissionDef {
  code: string;
  name: string;
}

const PAGE_SIZE = 10;

export default function AdminUsersPage() {
  const { authFetch, role, firebaseUser, loading: authLoading } = useAuth();
  const notify = useNotify();

  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [permDefs, setPermDefs] = useState<PermissionDef[]>([]);
  const [availableRoles, setAvailableRoles] = useState<CustomRoleRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Filters & Pagination
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(1);

  // Editing user
  const [editingUser, setEditingUser] = useState<AdminUserRow | null>(null);
  const [editRole, setEditRole] = useState<UserRoleType>('member');
  const [editPerms, setEditPerms] = useState<string[]>([]);
  const [editCustomRoleIds, setEditCustomRoleIds] = useState<string[]>([]);
  const [editStatus, setEditStatus] = useState<'active' | 'suspended' | 'pending_verification'>('active');
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);

  const isSuperAdmin = role === 'super_admin';

  const loadUsers = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/users');
      const data = await res.json();
      if (res.ok) {
        setUsers(data.users || []);
        setPermDefs(data.permissions || []);
        setAvailableRoles(data.availableRoles || []);
      } else {
        notify.error('Access error', data.error || 'Unable to load users.');
      }
    } catch {
      notify.error('Connection error', 'Could not load user directory.');
    } finally {
      setLoading(false);
    }
  }, [authFetch, notify]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && isSuperAdmin) {
      void Promise.resolve().then(() => loadUsers());
    }
  }, [firebaseUser, isSuperAdmin, loadUsers]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (statusFilter !== 'all' && u.account_status !== statusFilter) return false;
      if (!q) return true;
      return (
        (u.full_name || '').toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.membership?.member_code || '').toLowerCase().includes(q) ||
        (u.assigned_roles || []).some((ar) => ar.name.toLowerCase().includes(q))
      );
    });
  }, [users, search, roleFilter, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE));
  const pagedUsers = filteredUsers.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const startEdit = (u: AdminUserRow) => {
    setEditingUser(u);
    setEditRole(u.role);
    setEditPerms(u.granted_permissions || []);
    setEditCustomRoleIds((u.assigned_roles || []).map((r) => r.id));
    setEditStatus(u.account_status);
  };

  const togglePerm = (code: string) => {
    setEditPerms((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const toggleCustomRole = (roleId: string) => {
    setEditCustomRoleIds((prev) =>
      prev.includes(roleId) ? prev.filter((id) => id !== roleId) : [...prev, roleId]
    );
  };

  const executeSave = async () => {
    if (!editingUser) return;
    setSubmitting(true);
    try {
      const res = await authFetch('/api/admin/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: editingUser.id,
          role: editRole,
          grantedPermissions: editPerms,
          customRoleIds: editCustomRoleIds,
          accountStatus: editStatus,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Could not update access', data.error || 'Role update failed.');
      } else {
        notify.success(
          'Role permissions updated',
          `Access profile saved for ${editingUser.full_name || editingUser.email}.`
        );
        setEditingUser(null);
        await loadUsers();
      }
    } catch {
      notify.error('Network connection error', 'Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <WorkspaceShell title="User & Role Assignments" breadcrumb="ORIVA / Admin / Users">
      {!authLoading && !isSuperAdmin ? (
        <AccessDeniedPanel message="Super Admin privileges are required to assign user roles, permissions, and account status." />
      ) : loading && isSuperAdmin ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#E3D4B7] bg-[#FFFDF8]" />
      ) : (
        <div className="space-y-6">
          {/* Edit Access Form */}
          {editingUser && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setConfirmSaveOpen(true);
              }}
              className="rounded-xl border border-[#8A112C]/30 bg-[#FFFDF8] p-6 space-y-5"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold text-[#1E1617] flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-[#8A112C]" />
                  Configure Access: {editingUser.full_name || 'User'} ({editingUser.email})
                </h2>
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="text-xs font-medium text-[#5E514F] hover:text-[#1E1617]"
                >
                  Close
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#1E1617]">Primary Role</label>
                  <select
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value as UserRoleType)}
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                  >
                    {Object.entries(ROLE_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#1E1617]">Account Status</label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as typeof editStatus)}
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                  >
                    <option value="active">Active</option>
                    <option value="suspended">Suspended</option>
                    <option value="pending_verification">Pending Verification</option>
                  </select>
                </div>
              </div>

              {/* Multi-role custom assignments */}
              {availableRoles.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-[#1E1617]">
                    Assigned Organizational Roles (Multiple Allowed)
                  </p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {availableRoles
                      .filter((r) => !r.is_protected && r.status === 'active')
                      .map((r) => (
                        <label
                          key={r.id}
                          className="flex items-start gap-2 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF]/70 p-2.5 text-xs text-[#1E1617] cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={editCustomRoleIds.includes(r.id)}
                            onChange={() => toggleCustomRole(r.id)}
                            className="mt-0.5"
                          />
                          <span>
                            <strong className="block">{r.name}</strong>
                            <span className="text-[11px] text-[#5E514F]">
                              {r.department_id ? 'Department Role' : 'Org-Wide Role'}
                            </span>
                          </span>
                        </label>
                      ))}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <p className="text-xs font-medium text-[#1E1617]">Additional Direct Permissions</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {permDefs.map((p) => (
                    <label key={p.code} className="flex items-center gap-2 text-xs text-[#1E1617]">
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
                  disabled={submitting}
                  className="rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
                >
                  {submitting ? 'Saving...' : 'Review & Save Changes'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="rounded-lg border border-[#E3D4B7] px-4 py-2 text-xs font-medium text-[#5E514F]"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Filter Toolbar */}
          <div className="flex flex-col gap-3 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#5E514F]" />
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search name, email, Digital ID, or role..."
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] pl-8 pr-3 py-1.5 text-xs"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <select
                value={roleFilter}
                onChange={(e) => {
                  setRoleFilter(e.target.value);
                  setPage(1);
                }}
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
              >
                <option value="all">All Roles</option>
                {Object.entries(ROLE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
              >
                <option value="all">All Statuses</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
                <option value="pending_verification">Pending Verification</option>
              </select>
            </div>
          </div>

          {/* Users Table */}
          <div className="overflow-x-auto rounded-xl border border-[#E3D4B7] bg-[#FFFDF8]">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#E3D4B7] bg-[#FAF1DF] text-xs font-medium text-[#5E514F]">
                <tr>
                  <th className="px-4 py-3">User</th>
                  <th className="px-4 py-3">Primary & Assigned Roles</th>
                  <th className="px-4 py-3">Digital ORIVA ID</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3D4B7]">
                {pagedUsers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-xs text-[#5E514F]">
                      No accounts match the selected filters.
                    </td>
                  </tr>
                ) : (
                  pagedUsers.map((u) => (
                    <tr key={u.id} className="hover:bg-[#FAF1DF]/60">
                      <td className="px-4 py-3">
                        <p className="font-medium text-[#1E1617]">{u.full_name || '—'}</p>
                        <p className="text-xs text-[#5E514F]">{u.email}</p>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <span className="font-semibold text-[#8A112C]">
                          {ROLE_LABELS[u.role]}
                        </span>
                        {u.assigned_roles && u.assigned_roles.length > 0 && (
                          <p className="mt-0.5 text-[11px] text-[#5E514F]">
                            + {u.assigned_roles.map((r) => r.name).join(', ')}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[#5E514F] tabular-nums">
                        {u.membership?.member_code || '—'}
                      </td>
                      <td className="px-4 py-3">
                        <StatusText status={u.account_status} />
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => startEdit(u)}
                          className="text-xs font-medium text-[#8A112C] hover:underline"
                        >
                          Configure Access
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-[#5E514F]">
              <span className="tabular-nums">
                Showing {(page - 1) * PAGE_SIZE + 1}–
                {Math.min(page * PAGE_SIZE, filteredUsers.length)} of {filteredUsers.length} users
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </button>
                <span className="tabular-nums">
                  Page {page} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 disabled:opacity-40"
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {editingUser && (
        <ConfirmDialog
          open={confirmSaveOpen}
          title="Confirm Access Profile Change"
          description={`Apply updated role (${ROLE_LABELS[editRole]}), ${editCustomRoleIds.length} organizational role assignments, and account status (${editStatus}) for ${editingUser.full_name || editingUser.email}?`}
          impactNote={
            editStatus === 'suspended'
              ? 'Suspending this account will immediately revoke workspace access and remove them from active department member counts.'
              : 'All changes take effect immediately and are recorded in the immutable audit log.'
          }
          confirmLabel="Apply Access Update"
          variant={editStatus === 'suspended' ? 'danger' : 'warning'}
          onConfirm={executeSave}
          onClose={() => setConfirmSaveOpen(false)}
        />
      )}
    </WorkspaceShell>
  );
}
