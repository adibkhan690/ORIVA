'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  History,
  Lock,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { AutoResizeTextarea } from '@/components/ui/auto-resize-textarea';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { StatusText } from '@/components/ui/status-text';
import { reauthenticateCurrentUserWithPassword } from '@/lib/firebase/client';
import {
  ROLE_LABELS,
  type AccountDeletionImpact,
  type AccountDeletionOutcomeReport,
  type AccountRestrictionStatus,
  type AccountStateSnapshot,
  type CustomRoleRecord,
  type UserRoleType,
} from '@/lib/types';

interface AdminUserRow {
  id: string;
  email: string;
  full_name: string;
  account_status: 'active' | 'suspended' | 'pending_verification';
  restriction_status?: AccountRestrictionStatus;
  restriction_reason?: string;
  restriction_expires_at?: string | null;
  is_guest_customer?: boolean;
  role: UserRoleType;
  granted_permissions: string[];
  assigned_roles?: {
    id: string;
    name: string;
    slug: string;
    status: string;
    assignment_status?: string;
    expires_at?: string | null;
  }[];
  membership?: {
    member_code: string;
    status: string;
    digital_id_status?: string;
  } | null;
  department_ids?: string[];
  department_names?: string[];
  accountState?: AccountStateSnapshot;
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
  const [departments, setDepartments] = useState<{ id: string; name: string; slug: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Filters & Pagination
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(1);

  // Editing user
  const [editingUser, setEditingUser] = useState<AdminUserRow | null>(null);
  const [editRole, setEditRole] = useState<UserRoleType>('member');
  const [editPerms, setEditPerms] = useState<string[]>([]);
  const [editCustomRoleIds, setEditCustomRoleIds] = useState<string[]>([]);
  const [editRoleExpiries, setEditRoleExpiries] = useState<Record<string, string>>({});
  const [editStatus, setEditStatus] = useState<'active' | 'suspended' | 'pending_verification'>('active');
  const [editRestriction, setEditRestriction] = useState<AccountRestrictionStatus>('normal');
  const [editRestrictionReason, setEditRestrictionReason] = useState('');
  const [editRestrictionExpiry, setEditRestrictionExpiry] = useState('');
  const [restoreMembershipOnUnban, setRestoreMembershipOnUnban] = useState(true);
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);

  // Permanent account deletion workflow state
  const [deleteTargetUser, setDeleteTargetUser] = useState<AdminUserRow | null>(null);
  const [deleteImpact, setDeleteImpact] = useState<AccountDeletionImpact | null>(null);
  const [deleteImpactLoading, setDeleteImpactLoading] = useState(false);
  const [deleteImpactError, setDeleteImpactError] = useState('');
  const [deleteReason, setDeleteReason] = useState('');
  const [deletePhrase, setDeletePhrase] = useState('');
  const [requiresReauth, setRequiresReauth] = useState(false);
  const [reauthPassword, setReauthPassword] = useState('');
  const [deleteExecuting, setDeleteExecuting] = useState(false);
  const [deleteReport, setDeleteReport] = useState<AccountDeletionOutcomeReport | null>(null);

  const isSuperAdmin = role === 'super_admin';

  const loadUsers = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/users');
      const data = await res.json();
      if (res.ok) {
        setUsers(data.users || []);
        setDepartments(data.departments || []);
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
      if (departmentFilter !== 'all') {
        const userDepts = u.department_ids || [];
        if (!userDepts.includes(departmentFilter)) return false;
      }
      if (statusFilter !== 'all' && u.account_status !== statusFilter) return false;
      if (!q) return true;
      return (
        (u.full_name || '').toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.membership?.member_code || '').toLowerCase().includes(q) ||
        (u.department_names || []).some((dn) => dn.toLowerCase().includes(q)) ||
        (u.assigned_roles || []).some((ar) => ar.name.toLowerCase().includes(q))
      );
    });
  }, [users, search, roleFilter, departmentFilter, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE));
  const pagedUsers = filteredUsers.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const startEdit = (u: AdminUserRow) => {
    setEditingUser(u);
    setEditRole(u.role);
    setEditPerms(u.granted_permissions || []);
    setEditCustomRoleIds((u.assigned_roles || []).map((r) => r.id));
    const expMap: Record<string, string> = {};
    for (const ar of u.assigned_roles || []) {
      if (ar.expires_at) {
        expMap[ar.id] = ar.expires_at.slice(0, 16);
      }
    }
    setEditRoleExpiries(expMap);
    setEditStatus(u.account_status);
    setEditRestriction(
      u.accountState?.restrictionStatus || u.restriction_status || 'normal'
    );
    setEditRestrictionReason(
      u.accountState?.restrictionReason || u.restriction_reason || ''
    );
    const rawRestExp = u.accountState?.restrictionExpiresAt || u.restriction_expires_at || '';
    setEditRestrictionExpiry(rawRestExp ? rawRestExp.slice(0, 16) : '');
    setRestoreMembershipOnUnban(true);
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
      const roleAssignmentExpiries: Record<string, string | null> = {};
      for (const rid of editCustomRoleIds) {
        roleAssignmentExpiries[rid] = editRoleExpiries[rid]
          ? new Date(editRoleExpiries[rid]).toISOString()
          : null;
      }

      const res = await authFetch('/api/admin/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: editingUser.id,
          role: editRole,
          grantedPermissions: editPerms,
          customRoleIds: editCustomRoleIds,
          roleAssignmentExpiries,
          accountStatus: editRestriction !== 'normal' ? 'suspended' : editStatus,
          restrictionStatus: editRestriction,
          restrictionReason: editRestrictionReason,
          restrictionExpiresAt:
            editRestriction === 'temporarily_restricted' && editRestrictionExpiry
              ? new Date(editRestrictionExpiry).toISOString()
              : null,
          restoreMembershipOnUnban,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Could not update access', data.error || 'Role update failed.');
      } else {
        notify.success(
          'Access & standing updated',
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

  const openSuspendModal = (u: AdminUserRow) => {
    startEdit(u);
    if ((u.accountState?.restrictionStatus || u.restriction_status || 'normal') === 'normal') {
      setEditRestriction('temporarily_restricted');
      setEditStatus('suspended');
    }
  };

  const openPermanentDeleteModal = async (u: AdminUserRow) => {
    setDeleteTargetUser(u);
    setDeleteImpact(null);
    setDeleteImpactError('');
    setDeleteReason('');
    setDeletePhrase('');
    setReauthPassword('');
    setRequiresReauth(false);
    setDeleteReport(null);
    setDeleteImpactLoading(true);
    try {
      const res = await authFetch(`/api/admin/users/delete?userId=${encodeURIComponent(u.id)}`);
      const data = await res.json();
      if (!res.ok) {
        setDeleteImpactError(data.error || 'Unable to inspect account deletion impact.');
      } else {
        setDeleteImpact(data.impact || null);
        setRequiresReauth(Boolean(data.requiresRecentReauth));
      }
    } catch {
      setDeleteImpactError('Connection error while inspecting account dependencies.');
    } finally {
      setDeleteImpactLoading(false);
    }
  };

  const executePermanentDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteTargetUser || !deleteImpact?.canDelete) return;
    if (deleteReason.trim().length < 5) {
      notify.error('Reason required', 'Enter a clear administrative reason (min. 5 characters).');
      return;
    }
    if (deletePhrase.trim() !== 'DELETE') {
      notify.error('Confirmation required', 'Type DELETE exactly to authorize permanent account deletion.');
      return;
    }

    setDeleteExecuting(true);
    setDeleteImpactError('');
    try {
      let overrideToken: string | null = null;
      if (requiresReauth) {
        if (!reauthPassword) {
          setDeleteImpactError('Enter your current Super Admin password to verify identity.');
          setDeleteExecuting(false);
          return;
        }
        try {
          overrideToken = await reauthenticateCurrentUserWithPassword(reauthPassword);
        } catch (reauthErr) {
          setDeleteImpactError(
            reauthErr instanceof Error
              ? reauthErr.message
              : 'Password verification failed. Check your password and retry.'
          );
          setDeleteExecuting(false);
          return;
        }
      }

      const payload = JSON.stringify({
        userId: deleteTargetUser.id,
        reason: deleteReason.trim(),
        confirmationPhrase: 'DELETE',
      });

      const res = overrideToken
        ? await fetch('/api/admin/users/delete', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${overrideToken}`,
            },
            body: payload,
          })
        : await authFetch('/api/admin/users/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
          });

      const data = await res.json();
      if (res.status === 428 && data.code === 'REAUTH_REQUIRED') {
        setRequiresReauth(true);
        setDeleteImpactError(
          data.error || 'Confirm your Super Admin password below to continue permanent deletion.'
        );
        return;
      }

      if (!res.ok) {
        setDeleteImpactError(data.error || 'Permanent account deletion failed.');
        notify.error('Deletion blocked', data.error || 'Could not delete account.');
        return;
      }

      setDeleteReport(data.report || null);
      notify.success(
        'Account permanently deleted',
        `${deleteTargetUser.full_name || deleteTargetUser.email} was purged and financial/audit records anonymized.`
      );
      if (editingUser?.id === deleteTargetUser.id) {
        setEditingUser(null);
      }
      await loadUsers();
    } catch {
      setDeleteImpactError('Network error while executing permanent account deletion.');
    } finally {
      setDeleteExecuting(false);
    }
  };

  return (
    <WorkspaceShell title="User & Role Assignments" breadcrumb="ORIVA / Admin / Users">
      {!authLoading && !isSuperAdmin ? (
        <AccessDeniedPanel message="Super Admin privileges are required to assign user roles, permissions, and account status." />
      ) : loading && isSuperAdmin ? (
        <div className="h-64 oriva-skeleton rounded-xl border border-[#DDD4C6] bg-[#FFFCF7]" />
      ) : (
        <div className="space-y-6">
          {/* Edit Access Form */}
          {editingUser && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setConfirmSaveOpen(true);
              }}
              className="rounded-xl border border-[#571C2C]/30 bg-[#FFFCF7] p-6 space-y-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-semibold text-[#282321] flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-[#571C2C]" />
                    <span>
                      Configure Access: {editingUser.full_name || 'User'} ({editingUser.email})
                    </span>
                  </h2>
                  {editingUser.accountState && (
                    <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-[#665E59]">
                      <span>Classification:</span>
                      <StatusText status={editingUser.accountState.accountClassification} />
                      {editingUser.accountState.isGuestCustomer && (
                        <span>· Guest Customer Entitlement Active</span>
                      )}
                      {editingUser.accountState.memberCode && (
                        <span className="font-mono">
                          · ID {editingUser.accountState.memberCode}
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="text-xs font-medium text-[#665E59] hover:text-[#282321]"
                >
                  Close
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#282321]">Primary Role</label>
                  <select
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value as UserRoleType)}
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                  >
                    {Object.entries(ROLE_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#282321]">Account Status</label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as typeof editStatus)}
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                  >
                    <option value="active">Active</option>
                    <option value="suspended">Suspended</option>
                    <option value="pending_verification">Pending Verification</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#282321]">Restriction Status</label>
                  <select
                    value={editRestriction}
                    onChange={(e) => {
                      const val = e.target.value as AccountRestrictionStatus;
                      setEditRestriction(val);
                      if (val === 'normal') setEditStatus('active');
                      else setEditStatus('suspended');
                    }}
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                  >
                    <option value="normal">Normal (Unrestricted)</option>
                    <option value="temporarily_restricted">Temporarily Restricted</option>
                    <option value="access_restricted">Access Restricted</option>
                    <option value="permanently_banned">Permanently Banned</option>
                    <option value="email_blocked">Email Blocked</option>
                  </select>
                </div>
              </div>

              {editRestriction !== 'normal' ? (
                <div className="grid grid-cols-1 gap-4 rounded-lg border border-[#9B2C2C]/25 bg-[#F8F4ED] p-4 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-[#282321]">
                      Restriction Reason (Recorded in Audit Trail)
                    </label>
                    <input
                      value={editRestrictionReason}
                      onChange={(e) => setEditRestrictionReason(e.target.value)}
                      placeholder="Policy violation, temporary hold reason..."
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-2 text-xs"
                    />
                  </div>
                  {editRestriction === 'temporarily_restricted' && (
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-[#282321]">
                        Automatic Lift Date/Time (Optional)
                      </label>
                      <input
                        type="datetime-local"
                        value={editRestrictionExpiry}
                        onChange={(e) => setEditRestrictionExpiry(e.target.value)}
                        className="w-full rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-2 text-xs font-mono"
                      />
                    </div>
                  )}
                </div>
              ) : (
                (editingUser.accountState?.restrictionStatus !== 'normal' ||
                  editingUser.account_status === 'suspended' ||
                  editingUser.membership?.status === 'suspended') && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#245C3E]/30 bg-[#F8F4ED] p-3 text-xs">
                    <label className="flex items-center gap-2 font-medium text-[#282321]">
                      <input
                        type="checkbox"
                        checked={restoreMembershipOnUnban}
                        onChange={(e) => setRestoreMembershipOnUnban(e.target.checked)}
                        className="accent-[#571C2C]"
                      />
                      <span>
                        Unban &amp; Restore Valid Standing (restores previous active/on-leave Digital ORIVA ID)
                      </span>
                    </label>
                  </div>
                )
              )}

              {/* Multi-role custom assignments with optional expiry */}
              {availableRoles.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-[#282321]">
                    Assigned Organizational Roles (Multiple Allowed, Optional Temporary Expiry)
                  </p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {availableRoles
                      .filter((r) => !r.is_protected && r.status === 'active')
                      .map((r) => {
                        const checked = editCustomRoleIds.includes(r.id);
                        return (
                          <div
                            key={r.id}
                            className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/70 p-2.5 text-xs text-[#282321] space-y-2"
                          >
                            <label className="flex items-start gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleCustomRole(r.id)}
                                className="mt-0.5"
                              />
                              <span>
                                <strong className="block">{r.name}</strong>
                                <span className="text-[11px] text-[#665E59]">
                                  {r.department_id ? 'Department Role' : 'Org-Wide Role'}
                                </span>
                              </span>
                            </label>
                            {checked && (
                              <input
                                type="datetime-local"
                                value={editRoleExpiries[r.id] || ''}
                                onChange={(e) =>
                                  setEditRoleExpiries((prev) => ({
                                    ...prev,
                                    [r.id]: e.target.value,
                                  }))
                                }
                                title="Optional role expiry"
                                className="w-full rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2 py-1 text-[11px] font-mono"
                              />
                            )}
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <p className="text-xs font-medium text-[#282321]">Additional Direct Permissions</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {permDefs.map((p) => (
                    <label key={p.code} className="flex items-center gap-2 text-xs text-[#282321]">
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

              <div className="flex flex-wrap gap-3">
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
                >
                  {submitting ? 'Saving...' : 'Review & Save Changes'}
                </button>
                {(editingUser.accountState?.restrictionStatus !== 'normal' ||
                  editingUser.account_status === 'suspended') && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setEditRestriction('normal');
                      setEditStatus('active');
                      setEditRestrictionReason('');
                      setEditRestrictionExpiry('');
                      setRestoreMembershipOnUnban(true);
                      setConfirmSaveOpen(true);
                    }}
                    className="rounded-lg bg-[#245C3E] px-4 py-2 text-xs font-medium text-white hover:opacity-90 disabled:opacity-60"
                  >
                    Unban &amp; Restore Standing
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="rounded-lg border border-[#DDD4C6] px-4 py-2 text-xs font-medium text-[#665E59]"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Filter Toolbar */}
          <div className="flex flex-col gap-3 rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#665E59]" />
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search name, email, Digital ID, or role..."
                className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] pl-8 pr-3 py-1.5 text-xs"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <select
                value={roleFilter}
                onChange={(e) => {
                  setRoleFilter(e.target.value);
                  setPage(1);
                }}
                className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs"
              >
                <option value="all">All Roles</option>
                {Object.entries(ROLE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                value={departmentFilter}
                onChange={(e) => {
                  setDepartmentFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter users by department"
                className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs"
              >
                <option value="all">All Members</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs"
              >
                <option value="all">All Statuses</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
                <option value="pending_verification">Pending Verification</option>
              </select>
            </div>
          </div>

          {/* Users Table */}
          <div className="overflow-x-auto rounded-xl border border-[#DDD4C6] bg-[#FFFCF7]">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#DDD4C6] bg-[#F8F4ED] text-xs font-medium text-[#665E59]">
                <tr>
                  <th className="px-4 py-3">User &amp; Classification</th>
                  <th className="px-4 py-3">Primary &amp; Assigned Roles</th>
                  <th className="px-4 py-3">Digital ORIVA ID</th>
                  <th className="px-4 py-3">Restriction &amp; Standing</th>
                  <th className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DDD4C6]">
                {pagedUsers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-xs text-[#665E59]">
                      No accounts match the selected filters.
                    </td>
                  </tr>
                ) : (
                  pagedUsers.map((u) => {
                    const classification = u.accountState?.accountClassification || 'visitor';
                    const isGuest = Boolean(u.accountState?.isGuestCustomer || u.is_guest_customer);
                    const didStatus = u.accountState?.digitalIdStatus || u.membership?.digital_id_status;
                    const restriction = u.accountState?.restrictionStatus || u.restriction_status || 'normal';
                    return (
                      <tr key={u.id} className="hover:bg-[#F8F4ED]/60">
                        <td className="px-4 py-3">
                          <p className="font-medium text-[#282321]">{u.full_name || '—'}</p>
                          <p className="text-xs text-[#665E59]">{u.email}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-2">
                            <StatusText status={classification} />
                            {isGuest && classification !== 'guest_customer' && (
                              <span className="text-[11px] font-medium text-[#72283D]">
                                · Guest Customer
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <span className="font-semibold text-[#571C2C]">
                            {ROLE_LABELS[u.role]}
                          </span>
                          {u.assigned_roles && u.assigned_roles.length > 0 && (
                            <p className="mt-0.5 text-[11px] text-[#665E59]">
                              + {u.assigned_roles.map((r) => r.name).join(', ')}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <p className="font-mono text-[#665E59] tabular-nums">
                            {u.membership?.member_code || '—'}
                          </p>
                          {didStatus && didStatus !== 'not_issued' && (
                            <StatusText status={didStatus} />
                          )}
                        </td>
                        <td className="px-4 py-3 space-y-1">
                          <StatusText status={restriction !== 'normal' ? restriction : u.account_status} />
                          {u.membership?.status && (
                            <div className="text-[11px] text-[#665E59]">
                              Mem: <span className="capitalize">{u.membership.status.replace(/_/g, ' ')}</span>
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-3">
                            <button
                              type="button"
                              onClick={() => startEdit(u)}
                              className="text-xs font-medium text-[#571C2C] hover:underline whitespace-nowrap shrink-0"
                            >
                              Configure Access
                            </button>
                            <Link
                              href={`/admin/audit-logs?search=${encodeURIComponent(u.email)}`}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[#665E59] hover:text-[#282321] hover:underline whitespace-nowrap shrink-0"
                            >
                              <History className="h-3.5 w-3.5" />
                              Activity
                            </Link>
                            {u.id !== firebaseUser?.uid && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openSuspendModal(u)}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-[#82612E] hover:underline whitespace-nowrap shrink-0"
                                >
                                  <Ban className="h-3.5 w-3.5" />
                                  {restriction !== 'normal' ? 'Standing' : 'Suspend'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void openPermanentDeleteModal(u)}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-[#9B2C2C] hover:underline whitespace-nowrap shrink-0"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  Delete
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-[#665E59]">
              <span className="tabular-nums">
                Showing {(page - 1) * PAGE_SIZE + 1}–
                {Math.min(page * PAGE_SIZE, filteredUsers.length)} of {filteredUsers.length} users
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-1.5 disabled:opacity-40"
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
                  className="inline-flex items-center gap-1 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-1.5 disabled:opacity-40"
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
          description={`Apply updated role (${ROLE_LABELS[editRole]}), ${editCustomRoleIds.length} organizational role assignments, and restriction standing (${editRestriction.replace(/_/g, ' ')}) for ${editingUser.full_name || editingUser.email}?`}
          impactNote={
            editRestriction !== 'normal' || editStatus === 'suspended'
              ? 'Restricting or suspending this account immediately revokes privileged workspace actions and removes them from active department member counts.'
              : 'All changes take effect immediately and are recorded in the immutable audit log.'
          }
          confirmLabel="Apply Access Update"
          variant={editRestriction !== 'normal' || editStatus === 'suspended' ? 'danger' : 'warning'}
          onConfirm={executeSave}
          onClose={() => setConfirmSaveOpen(false)}
        />
      )}

      {/* Permanent Account Deletion Modal */}
      {deleteTargetUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="perm-delete-title"
        >
          <div className="w-full max-w-2xl rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-5 my-8">
            <div className="flex items-start justify-between gap-4 border-b border-[#DDD4C6] pb-3">
              <div>
                <h2
                  id="perm-delete-title"
                  className="font-display text-lg font-semibold text-[#9B2C2C] flex items-center gap-2"
                >
                  <Trash2 className="h-4 w-4 shrink-0" />
                  <span>Permanent Account Deletion</span>
                </h2>
                <p className="mt-0.5 text-xs text-[#665E59]">
                  {deleteTargetUser.full_name || 'Unnamed User'} · {deleteTargetUser.email}
                </p>
              </div>
              <button
                type="button"
                disabled={deleteExecuting}
                onClick={() => setDeleteTargetUser(null)}
                className="rounded-lg border border-[#DDD4C6] p-1.5 text-[#665E59] hover:text-[#282321]"
                aria-label="Close permanent account deletion modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {deleteReport ? (
              <div className="space-y-4">
                <div className="rounded-lg border border-[#245C3E]/30 bg-[#F8F4ED] p-4 space-y-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#245C3E]">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>Permanent Account Deletion Completed</span>
                  </div>
                  <p className="text-xs text-[#282321]">
                    Anonymized Reference:{' '}
                    <span className="font-mono font-semibold">{deleteReport.anonymizedRef}</span> ·
                    Storage Files Removed:{' '}
                    <span className="font-mono tabular-nums font-semibold">
                      {deleteReport.storageObjectsDeleted}
                    </span>
                  </p>
                  <p className="text-xs text-[#665E59]">{deleteReport.firebaseStatusNote}</p>
                </div>

                <div className="overflow-x-auto rounded-lg border border-[#DDD4C6]">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#DDD4C6] bg-[#F8F4ED] text-[#665E59]">
                      <tr>
                        <th className="px-3 py-2 font-medium">Data Category</th>
                        <th className="px-3 py-2 font-medium">Outcome</th>
                        <th className="px-3 py-2 font-medium text-right">Records</th>
                        <th className="px-3 py-2 font-medium">Summary</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DDD4C6]">
                      {deleteReport.outcomes.map((item) => (
                        <tr key={item.category}>
                          <td className="px-3 py-2 font-medium text-[#282321]">{item.category}</td>
                          <td className="px-3 py-2">
                            <span
                              className={`font-medium capitalize ${
                                item.disposition === 'deleted'
                                  ? 'text-[#9B2C2C]'
                                  : item.disposition === 'anonymized'
                                    ? 'text-[#82612E]'
                                    : item.disposition === 'retained'
                                      ? 'text-[#245C3E]'
                                      : 'text-[#665E59]'
                              }`}
                            >
                              {item.disposition}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-[#282321]">
                            {item.count}
                          </td>
                          <td className="px-3 py-2 text-[#665E59]">{item.note}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setDeleteTargetUser(null)}
                    className="rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F]"
                  >
                    Done &amp; Return to Directory
                  </button>
                </div>
              </div>
            ) : deleteImpactLoading ? (
              <div className="space-y-3 py-4">
                <div className="h-16 oriva-skeleton rounded-lg bg-[#F8F4ED]" />
                <div className="h-24 oriva-skeleton rounded-lg bg-[#F8F4ED]" />
              </div>
            ) : (
              <form onSubmit={executePermanentDelete} className="space-y-4">
                {deleteImpactError && (
                  <div className="rounded-lg border border-[#9B2C2C]/30 bg-[#FBF2F1] px-3.5 py-2.5 text-xs text-[#9B2C2C]">
                    {deleteImpactError}
                  </div>
                )}

                {deleteImpact && (
                  <>
                    <div className="grid grid-cols-2 gap-3 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/70 p-4 text-xs sm:grid-cols-4">
                      <div>
                        <p className="text-[#665E59]">Role</p>
                        <p className="font-semibold text-[#282321]">
                          {ROLE_LABELS[deleteImpact.systemRole]}
                        </p>
                      </div>
                      <div>
                        <p className="text-[#665E59]">Digital ORIVA ID</p>
                        <p className="font-mono tabular-nums font-semibold text-[#282321]">
                          {deleteImpact.memberCode || 'None'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[#665E59]">Departments</p>
                        <p className="font-medium text-[#282321]">
                          {deleteImpact.departments.length > 0
                            ? deleteImpact.departments.join(', ')
                            : 'Unassigned'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[#665E59]">Standing</p>
                        <p className="font-medium capitalize text-[#282321]">
                          {deleteImpact.membershipStatus.replace(/_/g, ' ')}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-[#282321]">
                        Linked Records &amp; Deletion Impact
                      </p>
                      <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                        {[
                          ['Tasks Linked', deleteImpact.counts.tasksCreatedOrAssigned],
                          ['Task Proofs', deleteImpact.counts.taskSubmissions],
                          ['Attendance', deleteImpact.counts.attendanceRecords],
                          ['Applications', deleteImpact.counts.membershipApplications],
                          ['Payments (Anon.)', deleteImpact.counts.membershipPayments],
                          ['Orders (Anon.)', deleteImpact.counts.eventOrders],
                          ['Support (Anon.)', deleteImpact.counts.supportRequests],
                          ['Storage Files', deleteImpact.counts.storageFiles],
                        ].map(([label, val]) => (
                          <div
                            key={String(label)}
                            className="rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-2"
                          >
                            <p className="text-[11px] text-[#665E59]">{label}</p>
                            <p className="font-mono text-sm font-semibold tabular-nums text-[#282321]">
                              {val}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>

                    {deleteImpact.blockers.length > 0 && (
                      <div className="rounded-lg border border-[#9B2C2C]/40 bg-[#FBF2F1] p-3.5 space-y-1.5 text-xs text-[#9B2C2C]">
                        <p className="font-semibold flex items-center gap-1.5">
                          <AlertTriangle className="h-4 w-4 shrink-0" />
                          <span>Deletion Blocked by Governance Guardrails</span>
                        </p>
                        <ul className="list-disc pl-5 space-y-1">
                          {deleteImpact.blockers.map((b) => (
                            <li key={b}>{b}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {deleteImpact.pendingWorkflowWarnings.length > 0 && (
                      <div className="rounded-lg border border-[#C5A36B]/50 bg-[#F8F4ED] p-3.5 space-y-1.5 text-xs text-[#282321]">
                        <p className="font-semibold text-[#82612E]">
                          Lifecycle &amp; Compliance Notice
                        </p>
                        <ul className="list-disc pl-5 space-y-1 text-[#665E59]">
                          {deleteImpact.pendingWorkflowWarnings.map((w) => (
                            <li key={w}>{w}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {deleteImpact.canDelete && (
                      <div className="space-y-4 border-t border-[#DDD4C6] pt-4">
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-[#282321]">
                            Mandatory Deletion Reason (Recorded in Compliance Audit Trail)
                          </label>
                          <AutoResizeTextarea
                            required
                            minLength={5}
                            minRows={2}
                            value={deleteReason}
                            onChange={(e) => setDeleteReason(e.target.value)}
                            placeholder="Document the formal authorization reason for permanent account purge..."
                            className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs text-[#282321]"
                          />
                        </div>

                        {requiresReauth && (
                          <div className="rounded-lg border border-[#571C2C]/30 bg-[#F8F4ED] p-3.5 space-y-2">
                            <p className="text-xs font-semibold text-[#571C2C] flex items-center gap-1.5">
                              <Lock className="h-3.5 w-3.5 shrink-0" />
                              <span>Super Admin Password Confirmation Required</span>
                            </p>
                            <p className="text-[11px] text-[#665E59]">
                              Your authentication session is older than 15 minutes. Confirm your Super Admin password to authorize irreversible account deletion.
                            </p>
                            <input
                              type="password"
                              required
                              value={reauthPassword}
                              onChange={(e) => setReauthPassword(e.target.value)}
                              placeholder="Enter your Super Admin password"
                              className="w-full rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-2 text-xs text-[#282321]"
                            />
                          </div>
                        )}

                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-[#282321]">
                            Type <span className="font-mono font-bold text-[#9B2C2C]">DELETE</span> to confirm permanent purge
                          </label>
                          <input
                            required
                            value={deletePhrase}
                            onChange={(e) => setDeletePhrase(e.target.value)}
                            placeholder="DELETE"
                            className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 font-mono text-xs text-[#282321]"
                          />
                        </div>
                      </div>
                    )}
                  </>
                )}

                <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[#DDD4C6] pt-3">
                  <button
                    type="button"
                    disabled={deleteExecuting}
                    onClick={() => setDeleteTargetUser(null)}
                    className="rounded-lg border border-[#DDD4C6] px-4 py-2 text-xs font-medium text-[#665E59] hover:text-[#282321]"
                  >
                    Cancel
                  </button>
                  {deleteImpact?.canDelete && (
                    <button
                      type="submit"
                      disabled={
                        deleteExecuting ||
                        deleteReason.trim().length < 5 ||
                        deletePhrase.trim() !== 'DELETE' ||
                        (requiresReauth && !reauthPassword)
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#9B2C2C] px-4 py-2 text-xs font-medium text-white hover:bg-[#7D2020] disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>{deleteExecuting ? 'Purging Account...' : 'Permanently Delete Account'}</span>
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </WorkspaceShell>
  );
}
