'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  History,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  UserDetailsPanel,
  type MemberDetailsResponse,
} from '@/components/admin/user-details-panel';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { AutoResizeTextarea } from '@/components/ui/auto-resize-textarea';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { StatusText } from '@/components/ui/status-text';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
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
  avatar_url?: string;
  organization_title?: string;
  email_verified?: boolean;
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
    id?: string;
    member_code: string;
    status: string;
    digital_id_status?: string;
    tier?: string;
    joined_at?: string;
  } | null;
  department_ids?: string[];
  department_names?: string[];
  accountState?: AccountStateSnapshot;
}

interface PermissionDef {
  code: string;
  name: string;
}

interface ViewerAccess {
  isSuperAdmin: boolean;
  isHrHead: boolean;
  canEditMembers: boolean;
  canChangeDepartments: boolean;
  canSuspendMembers: boolean;
  scopedToDepartments: boolean;
}

interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

const PAGE_SIZE = 10;

const REALTIME_TABLES = [
  'profiles',
  'user_roles',
  'user_role_assignments',
  'memberships',
  'department_members',
  'user_permission_exceptions',
  'temporary_permission_grants',
];

export default function AdminUsersPage() {
  const {
    authFetch,
    role,
    firebaseUser,
    isHrHead,
    headedDepartments,
    hasPermission,
    loading: authLoading,
    integrationsReady,
  } = useAuth();
  const notify = useNotify();

  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    pageSize: PAGE_SIZE,
    total: 0,
    totalPages: 1,
  });
  const [permDefs, setPermDefs] = useState<PermissionDef[]>([]);
  const [availableRoles, setAvailableRoles] = useState<CustomRoleRecord[]>([]);
  const [departments, setDepartments] = useState<{ id: string; name: string; slug: string }[]>([]);
  const [viewerAccess, setViewerAccess] = useState<ViewerAccess>({
    isSuperAdmin: false,
    isHrHead: false,
    canEditMembers: false,
    canChangeDepartments: false,
    canSuspendMembers: false,
    scopedToDepartments: false,
  });
  const [accessDeniedMessage, setAccessDeniedMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Server-side filters & pagination
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [membershipStatusFilter, setMembershipStatusFilter] = useState('all');
  const [accountStatusFilter, setAccountStatusFilter] = useState('all');
  const [restrictionStatusFilter, setRestrictionStatusFilter] = useState('all');
  const [page, setPage] = useState(1);

  // Expandable row state (lazy per-user details cache)
  const [expandedUserIds, setExpandedUserIds] = useState<Record<string, boolean>>({});
  const [detailsByUserId, setDetailsByUserId] = useState<Record<string, MemberDetailsResponse>>({});
  const [detailsLoading, setDetailsLoading] = useState<Record<string, boolean>>({});
  const [detailsError, setDetailsError] = useState<Record<string, string>>({});
  const expandedUserIdsRef = useRef<Record<string, boolean>>({});
  const loadSeqRef = useRef(0);

  useEffect(() => {
    expandedUserIdsRef.current = expandedUserIds;
  }, [expandedUserIds]);

  // Editing user (Super Admin Configure Access)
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

  // Scoped suspend / reinstate modal (HR Head & Super Admin)
  const [suspendTarget, setSuspendTarget] = useState<AdminUserRow | null>(null);
  const [suspendAction, setSuspendAction] = useState<'suspend' | 'reinstate'>('suspend');
  const [suspendReason, setSuspendReason] = useState('');
  const [suspendIndefinite, setSuspendIndefinite] = useState(false);
  const [suspendEndDate, setSuspendEndDate] = useState('');
  const [suspendNote, setSuspendNote] = useState('');
  const [suspendSubmitting, setSuspendSubmitting] = useState(false);
  const [suspendError, setSuspendError] = useState('');

  // Permanent account deletion workflow state (Super Admin only)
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

  const clientCanAttemptDirectory =
    role === 'super_admin' ||
    role === 'administrator' ||
    isHrHead ||
    hasPermission('roles.view') ||
    hasPermission('members.view') ||
    (role === 'department_head' && headedDepartments.length > 0);

  // Debounce search input
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadUserDetails = useCallback(
    async (userId: string) => {
      setDetailsLoading((prev) => ({ ...prev, [userId]: true }));
      setDetailsError((prev) => {
        const next = { ...prev };
        delete next[userId];
        return next;
      });

      try {
        const res = await authFetch(`/api/admin/users/${encodeURIComponent(userId)}/details`);
        const data = await res.json();
        if (!res.ok) {
          setDetailsError((prev) => ({
            ...prev,
            [userId]: data.error || 'Unable to load authorized member details.',
          }));
          return;
        }
        setDetailsByUserId((prev) => ({
          ...prev,
          [userId]: data as MemberDetailsResponse,
        }));
      } catch {
        setDetailsError((prev) => ({
          ...prev,
          [userId]: 'Connection error while loading member details.',
        }));
      } finally {
        setDetailsLoading((prev) => ({ ...prev, [userId]: false }));
      }
    },
    [authFetch]
  );

  const loadUsers = useCallback(
    async (opts?: { silent?: boolean }) => {
      const seq = ++loadSeqRef.current;
      if (opts?.silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      try {
        const params = new URLSearchParams();
        params.set('page', String(page));
        params.set('pageSize', String(PAGE_SIZE));
        if (debouncedSearch) params.set('search', debouncedSearch);
        if (roleFilter !== 'all') params.set('role', roleFilter);
        if (departmentFilter !== 'all') params.set('departmentId', departmentFilter);
        if (membershipStatusFilter !== 'all') {
          params.set('membershipStatus', membershipStatusFilter);
        }
        if (accountStatusFilter !== 'all') params.set('accountStatus', accountStatusFilter);
        if (restrictionStatusFilter !== 'all') {
          params.set('restrictionStatus', restrictionStatusFilter);
        }

        const res = await authFetch(`/api/admin/users?${params.toString()}`);
        const data = await res.json();
        if (seq !== loadSeqRef.current) return;

        if (res.status === 403) {
          setAccessDeniedMessage(
            data.error ||
              'Authorized Super Admin, HR, or Department Head privileges are required to view the User & Role Assignment directory.'
          );
          setUsers([]);
          return;
        }

        if (res.ok) {
          setAccessDeniedMessage(null);
          setUsers(data.users || []);
          setPagination(
            data.pagination || {
              page,
              pageSize: PAGE_SIZE,
              total: (data.users || []).length,
              totalPages: 1,
            }
          );
          setDepartments(data.departments || []);
          setPermDefs(data.permissions || []);
          setAvailableRoles(data.availableRoles || []);
          if (data.viewerAccess) {
            setViewerAccess(data.viewerAccess);
          }
        } else {
          notify.error('Access error', data.error || 'Unable to load users.');
        }
      } catch {
        if (seq === loadSeqRef.current) {
          notify.error('Connection error', 'Could not load user directory.');
        }
      } finally {
        if (seq === loadSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [
      authFetch,
      notify,
      page,
      debouncedSearch,
      roleFilter,
      departmentFilter,
      membershipStatusFilter,
      accountStatusFilter,
      restrictionStatusFilter,
    ]
  );

  useEffect(() => {
    if (!authLoading && firebaseUser?.emailVerified && clientCanAttemptDirectory) {
      void Promise.resolve().then(() => loadUsers());
    } else if (!authLoading && (!firebaseUser || !clientCanAttemptDirectory)) {
      void Promise.resolve().then(() => setLoading(false));
    }
  }, [authLoading, firebaseUser, clientCanAttemptDirectory, loadUsers]);

  const refreshDirectoryAndExpanded = useCallback(async () => {
    await loadUsers({ silent: true });
    const openIds = Object.entries(expandedUserIdsRef.current)
      .filter(([, isOpen]) => isOpen)
      .map(([uid]) => uid);
    if (openIds.length > 0) {
      await Promise.all(openIds.map((uid) => loadUserDetails(uid)));
    }
  }, [loadUsers, loadUserDetails]);

  useOrivaRealtime(
    REALTIME_TABLES,
    () => {
      if (firebaseUser?.emailVerified && clientCanAttemptDirectory && !accessDeniedMessage) {
        void refreshDirectoryAndExpanded();
      }
    },
    Boolean(
      firebaseUser?.emailVerified &&
        clientCanAttemptDirectory &&
        !accessDeniedMessage &&
        integrationsReady.supabase
    )
  );

  const toggleExpandRow = (userId: string) => {
    const currentlyOpen = Boolean(expandedUserIds[userId]);
    const nextOpen = !currentlyOpen;
    setExpandedUserIds((prev) => ({ ...prev, [userId]: nextOpen }));

    // Lazy-load ONLY when expanding and not already loaded
    if (nextOpen && !detailsByUserId[userId] && !detailsLoading[userId]) {
      void loadUserDetails(userId);
    }
  };

  const hasActiveFilters =
    searchInput.trim().length > 0 ||
    roleFilter !== 'all' ||
    departmentFilter !== 'all' ||
    membershipStatusFilter !== 'all' ||
    accountStatusFilter !== 'all' ||
    restrictionStatusFilter !== 'all';

  const clearAllFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setRoleFilter('all');
    setDepartmentFilter('all');
    setMembershipStatusFilter('all');
    setAccountStatusFilter('all');
    setRestrictionStatusFilter('all');
    setPage(1);
  };

  const startEdit = (u: AdminUserRow) => {
    if (!viewerAccess.isSuperAdmin) return;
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

      const targetId = editingUser.id;
      const res = await authFetch('/api/admin/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: targetId,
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
        await loadUsers({ silent: true });
        if (expandedUserIdsRef.current[targetId] || detailsByUserId[targetId]) {
          await loadUserDetails(targetId);
        }
      }
    } catch {
      notify.error('Network connection error', 'Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const openSuspendModal = (u: AdminUserRow) => {
    const restriction = u.accountState?.restrictionStatus || u.restriction_status || 'normal';
    const isCurrentlyRestricted = restriction !== 'normal' || u.account_status === 'suspended';
    setSuspendTarget(u);
    setSuspendAction(isCurrentlyRestricted ? 'reinstate' : 'suspend');
    setSuspendReason('');
    setSuspendIndefinite(false);
    setSuspendEndDate('');
    setSuspendNote('');
    setSuspendError('');
  };

  const executeSuspendAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!suspendTarget) return;
    if (suspendReason.trim().length < 5) {
      setSuspendError('Provide a clear reason (at least 5 characters).');
      return;
    }

    setSuspendSubmitting(true);
    setSuspendError('');
    try {
      const targetId = suspendTarget.id;
      const res = await authFetch('/api/admin/users/suspend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: targetId,
          action: suspendAction,
          reason: suspendReason.trim(),
          indefinite: suspendAction === 'suspend' ? suspendIndefinite : false,
          endDate:
            suspendAction === 'suspend' && !suspendIndefinite && suspendEndDate
              ? new Date(suspendEndDate).toISOString()
              : null,
          internalNote: suspendNote.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSuspendError(data.error || 'Could not update member standing.');
        return;
      }

      notify.success(
        suspendAction === 'suspend' ? 'Account suspended' : 'Account reinstated',
        `Standing updated for ${suspendTarget.full_name || suspendTarget.email}.`
      );
      setSuspendTarget(null);
      await loadUsers({ silent: true });
      if (expandedUserIdsRef.current[targetId] || detailsByUserId[targetId]) {
        await loadUserDetails(targetId);
      }
    } catch {
      setSuspendError('Network error while updating account standing.');
    } finally {
      setSuspendSubmitting(false);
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
      setExpandedUserIds((prev) => {
        const next = { ...prev };
        delete next[deleteTargetUser.id];
        return next;
      });
      setDetailsByUserId((prev) => {
        const next = { ...prev };
        delete next[deleteTargetUser.id];
        return next;
      });
      await loadUsers({ silent: true });
    } catch {
      setDeleteImpactError('Network error while executing permanent account deletion.');
    } finally {
      setDeleteExecuting(false);
    }
  };

  const canSuspendTarget = (u: AdminUserRow): boolean => {
    if (!viewerAccess.canSuspendMembers) return false;
    if (u.id === firebaseUser?.uid) return false;
    if (viewerAccess.isSuperAdmin) return true;
    return !['super_admin', 'administrator'].includes(u.role);
  };

  const showDenied =
    !authLoading && (!clientCanAttemptDirectory || Boolean(accessDeniedMessage));

  const startIndex = pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.pageSize + 1;
  const endIndex = Math.min(pagination.page * pagination.pageSize, pagination.total);

  return (
    <WorkspaceShell title="User & Role Assignments" breadcrumb="ORIVA / Admin / Users">
      {showDenied ? (
        <AccessDeniedPanel
          message={
            accessDeniedMessage ||
            'Super Admin, authorized HR, or Department Head privileges are required to view the User & Role Assignment directory.'
          }
        />
      ) : loading && users.length === 0 ? (
        <div className="h-64 oriva-skeleton rounded-xl border border-[#DDD4C6] bg-[#FFFCF7]" />
      ) : (
        <div className="space-y-6">
          {/* Edit Access Form (Super Admin only) */}
          {viewerAccess.isSuperAdmin && editingUser && (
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

          {/* Directory Scope & Summary Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#665E59]">
            <p>
              {viewerAccess.scopedToDepartments
                ? 'Showing members within your headed department(s). Expand any row to inspect authorized details.'
                : 'Select the arrow beside any member name to lazily load and inspect authorized account, organizational, permission, and administrative details.'}
            </p>
            <button
              type="button"
              onClick={() => void refreshDirectoryAndExpanded()}
              disabled={refreshing || loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-1.5 font-medium text-[#282321] hover:border-[#571C2C]/40 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          {/* Server-Side Search & Filter Toolbar */}
          <div className="space-y-3 rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="relative flex-1 max-w-md">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#665E59]" />
                <input
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search name, email, Digital ID, Membership ID, dept, or role..."
                  aria-label="Search users"
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] pl-8 pr-8 py-1.5 text-xs text-[#282321]"
                />
                {searchInput && (
                  <button
                    type="button"
                    onClick={() => setSearchInput('')}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-2 text-[#665E59] hover:text-[#282321]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="self-start text-xs font-medium text-[#571C2C] hover:underline lg:self-auto"
                >
                  Clear all filters
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
              <select
                value={departmentFilter}
                onChange={(e) => {
                  setDepartmentFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter users by department"
                className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs text-[#282321]"
              >
                <option value="all">All Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>

              <select
                value={roleFilter}
                onChange={(e) => {
                  setRoleFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter users by role"
                className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs text-[#282321]"
              >
                <option value="all">All Roles</option>
                {Object.entries(ROLE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>

              <select
                value={membershipStatusFilter}
                onChange={(e) => {
                  setMembershipStatusFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter users by membership status"
                className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs text-[#282321]"
              >
                <option value="all">All Membership Statuses</option>
                <option value="active">Active Member</option>
                <option value="on_leave">On Leave</option>
                <option value="pending_renewal">Pending Renewal</option>
                <option value="resignation_pending">Resignation Pending</option>
                <option value="suspended">Suspended Member</option>
                <option value="retired">Retired</option>
                <option value="none">No Membership</option>
              </select>

              <select
                value={accountStatusFilter}
                onChange={(e) => {
                  setAccountStatusFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter users by account status"
                className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs text-[#282321]"
              >
                <option value="all">All Account Statuses</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
                <option value="pending_verification">Pending Verification</option>
              </select>

              <select
                value={restrictionStatusFilter}
                onChange={(e) => {
                  setRestrictionStatusFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter users by restriction status"
                className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs text-[#282321]"
              >
                <option value="all">All Restriction States</option>
                <option value="normal">Normal (Unrestricted)</option>
                <option value="temporarily_restricted">Temporarily Restricted</option>
                <option value="access_restricted">Access Restricted</option>
                <option value="permanently_banned">Permanently Banned</option>
                <option value="email_blocked">Email Blocked</option>
              </select>
            </div>
          </div>

          {/* Users Table with Lazy Expandable Rows */}
          <div className="overflow-x-auto rounded-xl border border-[#DDD4C6] bg-[#FFFCF7]">
            <table className="w-full min-w-[760px] text-left text-sm">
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
                {loading ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-xs text-[#665E59]">
                      <span className="inline-flex items-center gap-2">
                        <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#571C2C]" />
                        Updating directory...
                      </span>
                    </td>
                  </tr>
                ) : users.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-xs text-[#665E59]">
                      No accounts match the selected filters.
                    </td>
                  </tr>
                ) : (
                  users.map((u) => {
                    const classification = u.accountState?.accountClassification || 'visitor';
                    const isGuest = Boolean(u.accountState?.isGuestCustomer || u.is_guest_customer);
                    const didStatus =
                      u.accountState?.digitalIdStatus || u.membership?.digital_id_status;
                    const restriction =
                      u.accountState?.restrictionStatus || u.restriction_status || 'normal';
                    const isExpanded = Boolean(expandedUserIds[u.id]);
                    const panelId = `member-details-panel-${u.id}`;

                    return (
                      <React.Fragment key={u.id}>
                        <tr
                          className={`transition-colors ${
                            isExpanded ? 'bg-[#F8F4ED]/80' : 'hover:bg-[#F8F4ED]/60'
                          }`}
                        >
                          <td className="px-4 py-3">
                            <div className="flex items-start gap-2.5">
                              <button
                                type="button"
                                onClick={() => toggleExpandRow(u.id)}
                                aria-expanded={isExpanded}
                                aria-controls={panelId}
                                aria-label={
                                  isExpanded
                                    ? `Collapse details for ${u.full_name || u.email}`
                                    : `Expand details for ${u.full_name || u.email}`
                                }
                                className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[#DDD4C6] bg-[#FFFCF7] text-[#571C2C] transition-colors hover:border-[#571C2C] hover:bg-[#571C2C]/5 focus:outline-none focus:ring-2 focus:ring-[#571C2C]/40"
                              >
                                <ChevronRight
                                  className={`h-3.5 w-3.5 transition-transform duration-200 ${
                                    isExpanded ? 'rotate-90' : ''
                                  }`}
                                />
                              </button>
                              <div className="min-w-0">
                                <button
                                  type="button"
                                  onClick={() => toggleExpandRow(u.id)}
                                  className="text-left font-medium text-[#282321] hover:text-[#571C2C] focus:outline-none focus:underline"
                                >
                                  {u.full_name || '—'}
                                </button>
                                <p className="text-xs text-[#665E59] break-all">{u.email}</p>
                                <div className="mt-1 flex flex-wrap items-center gap-2">
                                  <StatusText status={classification} />
                                  {isGuest && classification !== 'guest_customer' && (
                                    <span className="text-[11px] font-medium text-[#72283D]">
                                      · Guest Customer
                                    </span>
                                  )}
                                  {u.department_names && u.department_names.length > 0 && (
                                    <span className="text-[11px] text-[#665E59]">
                                      · {u.department_names.join(', ')}
                                    </span>
                                  )}
                                </div>
                              </div>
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
                            <StatusText
                              status={restriction !== 'normal' ? restriction : u.account_status}
                            />
                            {u.membership?.status && (
                              <div className="text-[11px] text-[#665E59]">
                                Mem:{' '}
                                <span className="capitalize">
                                  {u.membership.status.replace(/_/g, ' ')}
                                </span>
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-3">
                              {viewerAccess.isSuperAdmin && (
                                <button
                                  type="button"
                                  onClick={() => startEdit(u)}
                                  className="text-xs font-medium text-[#571C2C] hover:underline whitespace-nowrap shrink-0"
                                >
                                  Configure Access
                                </button>
                              )}
                              <Link
                                href={`/admin/audit-logs?search=${encodeURIComponent(u.email)}`}
                                className="inline-flex items-center gap-1 text-xs font-medium text-[#665E59] hover:text-[#282321] hover:underline whitespace-nowrap shrink-0"
                              >
                                <History className="h-3.5 w-3.5" />
                                Activity
                              </Link>
                              {canSuspendTarget(u) && (
                                <button
                                  type="button"
                                  onClick={() => openSuspendModal(u)}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-[#82612E] hover:underline whitespace-nowrap shrink-0"
                                >
                                  <Ban className="h-3.5 w-3.5" />
                                  {restriction !== 'normal' || u.account_status === 'suspended'
                                    ? 'Restore'
                                    : 'Suspend'}
                                </button>
                              )}
                              {viewerAccess.isSuperAdmin && u.id !== firebaseUser?.uid && (
                                <button
                                  type="button"
                                  onClick={() => void openPermanentDeleteModal(u)}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-[#9B2C2C] hover:underline whitespace-nowrap shrink-0"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  Delete
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>

                        <AnimatePresence initial={false}>
                          {isExpanded && (
                            <tr className="bg-[#F8F4ED]/60">
                              <td colSpan={5} id={panelId} className="p-0">
                                <motion.div
                                  initial={{ height: 0, opacity: 0 }}
                                  animate={{ height: 'auto', opacity: 1 }}
                                  exit={{ height: 0, opacity: 0 }}
                                  transition={{ duration: 0.22, ease: 'easeInOut' }}
                                  className="overflow-hidden"
                                >
                                  <UserDetailsPanel
                                    userId={u.id}
                                    details={detailsByUserId[u.id] || null}
                                    loading={Boolean(detailsLoading[u.id])}
                                    error={detailsError[u.id] || null}
                                    departments={departments}
                                    onRefresh={() => void loadUserDetails(u.id)}
                                    onEditAccess={() => startEdit(u)}
                                    onOpenSuspend={() => openSuspendModal(u)}
                                    onOpenDelete={() => void openPermanentDeleteModal(u)}
                                    onMutated={refreshDirectoryAndExpanded}
                                  />
                                </motion.div>
                              </td>
                            </tr>
                          )}
                        </AnimatePresence>
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Server-Side Pagination */}
          {pagination.total > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#665E59]">
              <span className="tabular-nums">
                Showing {startIndex}–{endIndex} of {pagination.total} users
              </span>
              {pagination.totalPages > 1 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={pagination.page <= 1 || loading}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-1.5 disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" /> Prev
                  </button>
                  <span className="tabular-nums">
                    Page {pagination.page} of {pagination.totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={pagination.page >= pagination.totalPages || loading}
                    onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-1.5 disabled:opacity-40"
                  >
                    Next <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Super Admin Configure Access Confirmation */}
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

      {/* Suspend / Reinstate Modal (Super Admin & HR Head) */}
      {suspendTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="suspend-member-title"
        >
          <form
            onSubmit={executeSuspendAction}
            className="w-full max-w-md rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4 my-8"
          >
            <div className="flex items-start justify-between gap-4 border-b border-[#DDD4C6] pb-3">
              <div>
                <h2
                  id="suspend-member-title"
                  className={`font-display text-base font-semibold flex items-center gap-2 ${
                    suspendAction === 'suspend' ? 'text-[#9B2C2C]' : 'text-[#245C3E]'
                  }`}
                >
                  <Ban className="h-4 w-4" />
                  {suspendAction === 'suspend' ? 'Suspend Account' : 'Restore / Reinstate Account'}
                </h2>
                <p className="text-xs text-[#665E59]">
                  {suspendTarget.full_name || 'Member'} · {suspendTarget.email}
                </p>
              </div>
              <button
                type="button"
                disabled={suspendSubmitting}
                onClick={() => setSuspendTarget(null)}
                className="rounded-lg border border-[#DDD4C6] p-1 text-[#665E59] hover:text-[#282321]"
                aria-label="Close standing modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {suspendError && (
              <div className="rounded-lg border border-[#9B2C2C]/30 bg-[#FBF2F1] px-3 py-2 text-xs text-[#9B2C2C]">
                {suspendError}
              </div>
            )}

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#282321]">
                  Reason (Recorded in Audit Log) *
                </label>
                <AutoResizeTextarea
                  required
                  minLength={5}
                  maxLength={500}
                  minRows={2}
                  value={suspendReason}
                  onChange={(e) => setSuspendReason(e.target.value)}
                  placeholder={
                    suspendAction === 'suspend'
                      ? 'Document the reason for suspending this account...'
                      : 'Document why this account is being reinstated...'
                  }
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs text-[#282321]"
                />
              </div>

              {suspendAction === 'suspend' && (
                <>
                  <label className="flex items-center gap-2 text-xs font-medium text-[#282321]">
                    <input
                      type="checkbox"
                      checked={suspendIndefinite}
                      onChange={(e) => setSuspendIndefinite(e.target.checked)}
                      className="accent-[#571C2C]"
                    />
                    <span>Indefinite suspension (until manually reinstated)</span>
                  </label>

                  {!suspendIndefinite && (
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-[#282321]">
                        Scheduled End Date/Time (Optional)
                      </label>
                      <input
                        type="datetime-local"
                        value={suspendEndDate}
                        onChange={(e) => setSuspendEndDate(e.target.value)}
                        className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 font-mono text-xs text-[#282321]"
                      />
                    </div>
                  )}
                </>
              )}

              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#282321]">
                  Internal Administrative Note (Optional)
                </label>
                <input
                  maxLength={1000}
                  value={suspendNote}
                  onChange={(e) => setSuspendNote(e.target.value)}
                  placeholder="Optional reference for HR / governance review"
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs text-[#282321]"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-[#DDD4C6] pt-3">
              <button
                type="button"
                disabled={suspendSubmitting}
                onClick={() => setSuspendTarget(null)}
                className="rounded-lg border border-[#DDD4C6] px-4 py-2 text-xs font-medium text-[#665E59]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={suspendSubmitting || suspendReason.trim().length < 5}
                className={`rounded-lg px-4 py-2 text-xs font-medium text-white disabled:opacity-60 ${
                  suspendAction === 'suspend'
                    ? 'bg-[#9B2C2C] hover:bg-[#7D2020]'
                    : 'bg-[#245C3E] hover:opacity-90'
                }`}
              >
                {suspendSubmitting
                  ? 'Saving...'
                  : suspendAction === 'suspend'
                    ? 'Confirm Suspension'
                    : 'Reinstate Account'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Permanent Account Deletion Modal (Super Admin only) */}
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
