'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Building2,
  Check,
  Clock,
  Edit3,
  Eye,
  History,
  KeyRound,
  Lock,
  Plus,
  RotateCcw,
  Search,
  Shield,
  ShieldBan,
  ShieldCheck,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { StatusText } from '@/components/ui/status-text';
import {
  computePermissionDiff,
  getAllPermissionCodes,
  type PermissionAction,
  type PermissionMatrixSection,
  type TabAccessEntry,
} from '@/lib/permissions';
import {
  ROLE_LABELS,
  type CustomRoleRecord,
  type Department,
  type PermissionChangeHistoryRecord,
  type TemporaryPermissionGrantRecord,
  type UserPermissionExceptionRecord,
  type UserRoleType,
} from '@/lib/types';

type ActiveTab =
  | 'departments'
  | 'roles'
  | 'exceptions_temp'
  | 'compare'
  | 'history'
  | 'simulator';

interface GovernanceUserItem {
  id: string;
  full_name: string;
  email: string;
  account_status: string;
  organization_title: string;
  role: UserRoleType;
  departmentIds: string[];
}

interface SimulationResponse {
  readOnlySimulation: boolean;
  mode: 'user' | 'role_department';
  subject: {
    userId?: string;
    fullName?: string;
    email?: string;
    accountStatus?: string;
    membershipStatus?: string | null;
    role: UserRoleType;
    departments: { id: string; name: string; slug: string; roleTitle?: string }[];
    assignedRoles: { id: string; name: string; status: string }[];
  };
  effectivePermissions: string[];
  deniedPermissions: string[];
  sourcesByPermission: Record<string, string[]>;
  activeTemporaryGrants: TemporaryPermissionGrantRecord[];
  tabAccess: TabAccessEntry[];
  fieldVisibility: {
    memberDetailDropdown: boolean;
    guestDirectoryRead: boolean;
    guestDirectoryEdit: boolean;
  };
}

const ALL_GRANULAR_ACTIONS: { key: PermissionAction; label: string }[] = [
  { key: 'view', label: 'View' },
  { key: 'create', label: 'Create' },
  { key: 'edit', label: 'Edit' },
  { key: 'update', label: 'Update' },
  { key: 'delete', label: 'Delete' },
  { key: 'approve', label: 'Approve' },
  { key: 'reject', label: 'Reject' },
  { key: 'assign', label: 'Assign' },
  { key: 'verify', label: 'Verify' },
  { key: 'publish', label: 'Publish' },
  { key: 'export', label: 'Export' },
  { key: 'details', label: 'Details' },
  { key: 'manage', label: 'Manage' },
  { key: 'archive', label: 'Archive' },
  { key: 'restore', label: 'Restore' },
  { key: 'configure', label: 'Configure' },
];

export default function AdminRolesPage() {
  const { authFetch, firebaseUser, role, loading: authLoading } = useAuth();
  const notify = useNotify();

  const [activeTab, setActiveTab] = useState<ActiveTab>('departments');
  const [roles, setRoles] = useState<CustomRoleRecord[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [sections, setSections] = useState<PermissionMatrixSection[]>([]);
  const [protectedPerms, setProtectedPerms] = useState<Set<string>>(new Set());
  const [deptPermsMap, setDeptPermsMap] = useState<Record<string, string[]>>({});
  const [userExceptions, setUserExceptions] = useState<UserPermissionExceptionRecord[]>([]);
  const [temporaryGrants, setTemporaryGrants] = useState<TemporaryPermissionGrantRecord[]>([]);
  const [permissionHistory, setPermissionHistory] = useState<PermissionChangeHistoryRecord[]>([]);
  const [users, setUsers] = useState<GovernanceUserItem[]>([]);
  const [rolesMigrationRequired, setRolesMigrationRequired] = useState(false);
  const [govMigrationPending, setGovMigrationPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Department matrix editor state
  const [selectedDeptId, setSelectedDeptId] = useState('');
  const [draftDeptPerms, setDraftDeptPerms] = useState<string[]>([]);
  const [deptReason, setDeptReason] = useState('');
  const [matrixSearch, setMatrixSearch] = useState('');
  const [confirmResetDept, setConfirmResetDept] = useState(false);

  // Role editor state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<CustomRoleRecord | null>(null);
  const [roleName, setRoleName] = useState('');
  const [roleDesc, setRoleDesc] = useState('');
  const [roleDeptId, setRoleDeptId] = useState('');
  const [roleStatus, setRoleStatus] = useState<'active' | 'inactive'>('active');
  const [selectedPerms, setSelectedPerms] = useState<string[]>([]);
  const [confirmDeleteRole, setConfirmDeleteRole] = useState<CustomRoleRecord | null>(null);

  // User exception form state
  const [excUserId, setExcUserId] = useState('');
  const [excDeptId, setExcDeptId] = useState('');
  const [excPermCode, setExcPermCode] = useState('tasks.create');
  const [excEffect, setExcEffect] = useState<'allow' | 'deny'>('allow');
  const [excReason, setExcReason] = useState('');

  // Temporary grant form state
  const [tempUserId, setTempUserId] = useState('');
  const [tempDeptId, setTempDeptId] = useState('');
  const [tempPerms, setTempPerms] = useState<string[]>(['events.verify']);
  const [tempStartsAt, setTempStartsAt] = useState(() => new Date().toISOString().slice(0, 16));
  const [tempExpiresAt, setTempExpiresAt] = useState(() => {
    const dt = new Date(Date.now() + 72 * 60 * 60 * 1000);
    return dt.toISOString().slice(0, 16);
  });
  const [tempReason, setTempReason] = useState('');

  // Comparison state
  const [compareDeptA, setCompareDeptA] = useState('');
  const [compareDeptB, setCompareDeptB] = useState('');

  // Access Simulator state (strictly read-only)
  const [simMode, setSimMode] = useState<'user' | 'role_department'>('role_department');
  const [simUserId, setSimUserId] = useState('');
  const [simRole, setSimRole] = useState<UserRoleType>('member');
  const [simDeptIds, setSimDeptIds] = useState<string[]>([]);
  const [simCustomRoleIds, setSimCustomRoleIds] = useState<string[]>([]);
  const [simResult, setSimResult] = useState<SimulationResponse | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [renderNowMs, setRenderNowMs] = useState(() => Date.now());

  const isSuperAdmin = role === 'super_admin';

  const loadGovernance = useCallback(async () => {
    setRenderNowMs(Date.now());
    try {
      const [rolesRes, govRes] = await Promise.all([
        authFetch('/api/roles'),
        authFetch('/api/admin/permissions'),
      ]);
      const rolesJson = await rolesRes.json();
      const govJson = await govRes.json();

      if (rolesRes.ok) {
        setRoles(rolesJson.roles || []);
        setRolesMigrationRequired(Boolean(rolesJson.migrationRequired));
      }

      if (govRes.ok) {
        const depts: Department[] = govJson.departments || [];
        const map: Record<string, string[]> = govJson.departmentPermissionsByDeptId || {};
        setDepartments(depts);
        setDeptPermsMap(map);
        setSections(govJson.sections || []);
        setProtectedPerms(new Set(govJson.superAdminOnlyPermissions || []));
        setUserExceptions(govJson.userExceptions || []);
        setTemporaryGrants(govJson.temporaryGrants || []);
        setPermissionHistory(govJson.permissionHistory || []);
        setUsers(govJson.users || []);
        setGovMigrationPending(Boolean(govJson.migrationPending));

        if (depts.length > 0) {
          setSelectedDeptId((prev) => {
            const target = prev && depts.some((d) => d.id === prev) ? prev : depts[0].id;
            setDraftDeptPerms(map[target] || []);
            return target;
          });
          setCompareDeptA((prev) => {
            if (prev) return prev;
            const hr = depts.find((d) => d.slug === 'hr-and-administration');
            return hr?.id || depts[0].id;
          });
          setCompareDeptB((prev) => {
            if (prev) return prev;
            const rd = depts.find((d) => d.slug === 'research-and-development');
            return rd?.id || depts[1]?.id || depts[0].id;
          });
          setSimDeptIds((prev) => (prev.length > 0 ? prev : [depts[0].id]));
        }
        if ((govJson.users || []).length > 0) {
          setExcUserId((prev) => prev || govJson.users[0].id);
          setTempUserId((prev) => prev || govJson.users[0].id);
          setSimUserId((prev) => prev || govJson.users[0].id);
        }
      } else {
        notify.error('Could not load governance matrix', govJson.error || 'Please try again.');
      }
    } catch {
      notify.error('Connection error', 'Unable to load centralized permissions.');
    } finally {
      setLoading(false);
    }
  }, [authFetch, notify]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && isSuperAdmin) {
      void Promise.resolve().then(() => loadGovernance());
    }
  }, [firebaseUser, isSuperAdmin, loadGovernance]);

  const handleSelectDept = (deptId: string) => {
    setSelectedDeptId(deptId);
    setDraftDeptPerms(deptPermsMap[deptId] || []);
    setDeptReason('');
  };

  const savedDeptPerms = useMemo(
    () => deptPermsMap[selectedDeptId] || [],
    [deptPermsMap, selectedDeptId]
  );

  const deptDiff = useMemo(
    () => computePermissionDiff(savedDeptPerms, draftDeptPerms),
    [savedDeptPerms, draftDeptPerms]
  );
  const hasUnsavedDeptChanges = deptDiff.added.length > 0 || deptDiff.removed.length > 0;

  const filteredSections = useMemo(() => {
    const q = matrixSearch.trim().toLowerCase();
    if (!q) return sections;
    return sections.filter(
      (s) =>
        s.label.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.key.toLowerCase().includes(q)
    );
  }, [sections, matrixSearch]);

  const allAssignableCodes = useMemo(() => {
    return getAllPermissionCodes().filter((c) => !protectedPerms.has(c));
  }, [protectedPerms]);

  const toggleDeptPerm = (code: string) => {
    if (protectedPerms.has(code)) return;
    setDraftDeptPerms((prev) =>
      prev.includes(code) ? prev.filter((p) => p !== code) : [...prev, code]
    );
  };

  const handleSaveDeptPermissions = async () => {
    if (!selectedDeptId) return;
    setSubmitting(true);
    try {
      const res = await authFetch('/api/admin/permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_department_permissions',
          departmentId: selectedDeptId,
          permissions: draftDeptPerms,
          reason: deptReason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        notify.error('Save failed', json.error || 'Could not update department permissions.');
        return;
      }
      notify.success(
        'Department permissions saved',
        `Updated (+${deptDiff.added.length} / -${deptDiff.removed.length} changes recorded).`
      );
      setDeptReason('');
      await loadGovernance();
    } catch {
      notify.error('Network error', 'Failed to persist department permissions.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetDeptDefaults = async () => {
    if (!selectedDeptId) return;
    setSubmitting(true);
    try {
      const res = await authFetch('/api/admin/permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reset_department_defaults',
          departmentId: selectedDeptId,
          reason: 'Restored official ORIVA department defaults',
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        notify.error('Reset failed', json.error || 'Could not restore defaults.');
        return;
      }
      notify.success('Department defaults restored', 'Baseline permissions reapplied cleanly.');
      setConfirmResetDept(false);
      await loadGovernance();
    } catch {
      notify.error('Network error', 'Failed to reset department defaults.');
    } finally {
      setSubmitting(false);
    }
  };

  // Custom Roles Handlers
  const openCreateRole = () => {
    setEditingRole(null);
    setRoleName('');
    setRoleDesc('');
    setRoleDeptId('');
    setRoleStatus('active');
    setSelectedPerms(['command_centre.view']);
    setEditorOpen(true);
  };

  const openEditRole = (r: CustomRoleRecord) => {
    setEditingRole(r);
    setRoleName(r.name);
    setRoleDesc(r.description || '');
    setRoleDeptId(r.department_id || '');
    setRoleStatus(r.status || 'active');
    setSelectedPerms(r.permissions || []);
    setEditorOpen(true);
  };

  const toggleRolePerm = (code: string) => {
    if (protectedPerms.has(code)) return;
    setSelectedPerms((prev) =>
      prev.includes(code) ? prev.filter((p) => p !== code) : [...prev, code]
    );
  };

  const handleSaveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await authFetch('/api/roles', {
        method: editingRole ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(editingRole ? { id: editingRole.id } : {}),
          name: roleName,
          description: roleDesc,
          departmentId: roleDeptId || null,
          status: roleStatus,
          permissions: selectedPerms,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Role update failed', data.error || 'Could not save role.');
        return;
      }
      notify.success(
        'Role permissions updated',
        `${roleName} has been ${editingRole ? 'updated' : 'created'} successfully.`
      );
      setEditorOpen(false);
      await loadGovernance();
    } catch {
      notify.error('Network connection error', 'Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteRole = async () => {
    if (!confirmDeleteRole) return;
    const res = await authFetch(`/api/roles?id=${encodeURIComponent(confirmDeleteRole.id)}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (res.ok) {
      notify.success('Role removed', `${confirmDeleteRole.name} was deleted.`);
      await loadGovernance();
    } else {
      notify.warning('Cannot delete role', data.error || 'Deactivate this role instead.');
    }
  };

  // User Exceptions & Temporary Grants Handlers
  const handleCreateException = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!excUserId || excReason.trim().length < 3) {
      notify.warning('Reason required', 'Provide a reason (minimum 3 characters) for individual overrides.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await authFetch('/api/admin/permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'set_user_exception',
          userId: excUserId,
          departmentId: excDeptId || null,
          permissionCode: excPermCode,
          effect: excEffect,
          reason: excReason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        notify.error('Failed to save exception', json.error || 'Please check fields.');
        return;
      }
      notify.success('User exception recorded', `${excPermCode} set to ${excEffect.toUpperCase()}.`);
      setExcReason('');
      await loadGovernance();
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemoveException = async (exceptionId: string) => {
    const res = await authFetch('/api/admin/permissions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'remove_user_exception', exceptionId }),
    });
    if (res.ok) {
      notify.success('Exception removed', 'User now follows standard hierarchy rules.');
      await loadGovernance();
    } else {
      const json = await res.json().catch(() => ({}));
      notify.error('Remove failed', json.error || 'Unable to remove exception.');
    }
  };

  const handleCreateTempGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tempUserId || tempPerms.length === 0 || tempReason.trim().length < 3) {
      notify.warning('Incomplete grant', 'Select a user, at least one permission, and a justification.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await authFetch('/api/admin/permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'grant_temporary_permission',
          userId: tempUserId,
          departmentId: tempDeptId || null,
          permissions: tempPerms,
          startsAt: new Date(tempStartsAt).toISOString(),
          expiresAt: new Date(tempExpiresAt).toISOString(),
          reason: tempReason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        notify.error('Temporary grant failed', json.error || 'Invalid schedule or permissions.');
        return;
      }
      notify.success('Temporary access granted', 'User notified and automatic expiry scheduled.');
      setTempReason('');
      await loadGovernance();
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevokeTempGrant = async (grantId: string) => {
    const res = await authFetch('/api/admin/permissions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'revoke_temporary_permission',
        grantId,
        reason: 'Immediately revoked by Super Admin',
      }),
    });
    if (res.ok) {
      notify.success('Grant revoked immediately', 'Temporary access has been terminated.');
      await loadGovernance();
    } else {
      notify.error('Revoke failed', 'Unable to revoke temporary grant.');
    }
  };

  // Read-Only Simulator Handler
  const handleRunSimulation = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSimulating(true);
    try {
      const res = await authFetch('/api/admin/permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'simulate_access',
          mode: simMode,
          userId: simMode === 'user' ? simUserId : undefined,
          role: simMode === 'role_department' ? simRole : undefined,
          departmentIds: simMode === 'role_department' ? simDeptIds : [],
          customRoleIds: simMode === 'role_department' ? simCustomRoleIds : [],
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        notify.error('Simulation failed', json.error || 'Could not compute access preview.');
        return;
      }
      setSimResult(json as SimulationResponse);
    } finally {
      setSimulating(false);
    }
  };

  const currentDept = departments.find((d) => d.id === selectedDeptId);
  const compA = departments.find((d) => d.id === compareDeptA);
  const compB = departments.find((d) => d.id === compareDeptB);
  const compAPerms = new Set(deptPermsMap[compareDeptA] || []);
  const compBPerms = new Set(deptPermsMap[compareDeptB] || []);

  return (
    <WorkspaceShell
      title="Permissions, Roles & Access Simulator"
      breadcrumb="ORIVA / Admin / Governance & RBAC"
    >
      {!authLoading && !isSuperAdmin ? (
        <AccessDeniedPanel message="Centralized permission governance, department matrices, exceptions, temporary grants, and access simulation are reserved strictly for the Super Admin." />
      ) : loading && isSuperAdmin ? (
        <div className="h-72 animate-pulse rounded-xl border border-[#E3D4B7] bg-[#FFFDF8]" />
      ) : (
        <div className="space-y-6">
          {(rolesMigrationRequired || govMigrationPending) && (
            <div className="rounded-xl border border-[#B45309]/40 bg-[#FFFBEB] px-5 py-4 text-xs text-[#92400E]">
              <strong>Database migration 0005 pending:</strong> The interface is showing
              built-in defaults. Run{' '}
              <code className="font-mono font-semibold">
                supabase/migrations/0005_oriva_rbac_directory_audit.sql
              </code>{' '}
              in Supabase SQL Editor to persist custom department matrices, user exceptions,
              temporary grants, and permission change history.
            </div>
          )}

          {/* Header Summary + Sub-Navigation */}
          <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-[#8A112C]">
                  <Shield className="h-4 w-4" />
                  <span>Centralized Hierarchical Permission Engine</span>
                </div>
                <p className="mt-1 text-xs text-[#5E514F]">
                  Hierarchy: 1. Super Admin Lock → 2. Department Config → 3. Department/Custom Roles
                  → 4. Explicit User Exceptions (Deny overrides all) → 5. Temporary Time-Bounded Grants.
                </p>
              </div>
              <button
                type="button"
                onClick={openCreateRole}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                Create Custom Role
              </button>
            </div>

            <div className="flex flex-wrap gap-2 border-t border-[#E3D4B7] pt-3">
              {(
                [
                  { id: 'departments', label: 'Department Matrix', icon: Building2 },
                  { id: 'roles', label: 'Organizational Roles', icon: KeyRound },
                  { id: 'exceptions_temp', label: 'User Exceptions & Temp Grants', icon: Clock },
                  { id: 'compare', label: 'Compare Departments', icon: ArrowLeftRight },
                  { id: 'history', label: 'Change History', icon: History },
                  { id: 'simulator', label: 'Access Simulator (Read-Only)', icon: Eye },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                      active
                        ? 'bg-[#8A112C] text-[#FAF1DF]'
                        : 'border border-[#E3D4B7] bg-[#FAF1DF] text-[#1E1617] hover:bg-[#F3E7CE]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* TAB 1: DEPARTMENT PERMISSION MATRIX */}
          {activeTab === 'departments' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-4">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex flex-wrap gap-2">
                    {departments.map((d) => {
                      const active = d.id === selectedDeptId;
                      return (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => handleSelectDept(d.id)}
                          className={`rounded-lg px-3.5 py-2 text-xs font-medium transition-colors ${
                            active
                              ? 'bg-[#633056] text-[#FAF1DF]'
                              : 'border border-[#E3D4B7] bg-[#FAF1DF] text-[#1E1617] hover:bg-[#F3E7CE]'
                          }`}
                        >
                          {d.name}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#5E514F]" />
                      <input
                        value={matrixSearch}
                        onChange={(e) => setMatrixSearch(e.target.value)}
                        placeholder="Filter modules..."
                        className="w-48 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] pl-8 pr-3 py-1.5 text-xs text-[#1E1617]"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setConfirmResetDept(true)}
                      disabled={!selectedDeptId || submitting}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs font-medium text-[#1E1617] hover:bg-[#F3E7CE]"
                    >
                      <RotateCcw className="h-3.5 w-3.5 text-[#8A112C]" />
                      Restore Defaults
                    </button>
                  </div>
                </div>

                {currentDept && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E3D4B7] pt-3 text-xs">
                    <div>
                      <span className="font-semibold text-[#1E1617]">{currentDept.name}</span>
                      <span className="ml-2 text-[#5E514F] tabular-nums">
                        {draftDeptPerms.length} active department permissions
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11px] text-[#5E514F]">
                      <Lock className="h-3 w-3 text-[#8A112C]" />
                      Protected Super Admin controls cannot be delegated to departments
                    </span>
                  </div>
                )}

                {hasUnsavedDeptChanges && (
                  <div className="flex flex-col gap-3 rounded-xl border border-[#8A112C]/35 bg-[#FAF1DF] p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1">
                      <p className="text-xs font-semibold text-[#8A112C] flex items-center gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        Unsaved Department Permission Changes
                      </p>
                      <p className="text-[11px] text-[#5E514F] tabular-nums">
                        Preview: +{deptDiff.added.length} added ({deptDiff.added.slice(0, 4).join(', ')}
                        {deptDiff.added.length > 4 ? '...' : ''}) · -{deptDiff.removed.length} removed (
                        {deptDiff.removed.slice(0, 4).join(', ')}
                        {deptDiff.removed.length > 4 ? '...' : ''})
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        value={deptReason}
                        onChange={(e) => setDeptReason(e.target.value)}
                        placeholder="Reason (optional)..."
                        className="rounded-lg border border-[#E3D4B7] bg-white px-3 py-1.5 text-xs text-[#1E1617]"
                      />
                      <button
                        type="button"
                        onClick={() => setDraftDeptPerms(savedDeptPerms)}
                        className="rounded-lg border border-[#E3D4B7] bg-white px-3 py-1.5 text-xs font-medium text-[#5E514F]"
                      >
                        Discard
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={handleSaveDeptPermissions}
                        className="rounded-lg bg-[#8A112C] px-4 py-1.5 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
                      >
                        {submitting ? 'Saving...' : 'Save Department Matrix'}
                      </button>
                    </div>
                  </div>
                )}

                <div className="overflow-x-auto rounded-xl border border-[#E3D4B7]">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E3D4B7] bg-[#FAF1DF] text-[#5E514F]">
                      <tr>
                        <th className="sticky left-0 z-10 bg-[#FAF1DF] px-4 py-3 font-medium min-w-[240px]">
                          Module & Scope
                        </th>
                        {ALL_GRANULAR_ACTIONS.map((act) => (
                          <th key={act.key} className="px-2 py-3 text-center font-medium whitespace-nowrap">
                            {act.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E3D4B7] bg-[#FFFDF8]">
                      {filteredSections.map((sec) => (
                        <tr key={sec.key} className="hover:bg-[#FAF1DF]/50">
                          <td className="sticky left-0 z-10 bg-[#FFFDF8] px-4 py-3 border-r border-[#E3D4B7]/60">
                            <p className="font-medium text-[#1E1617]">{sec.label}</p>
                            <p className="text-[11px] text-[#5E514F] line-clamp-2">{sec.description}</p>
                          </td>
                          {ALL_GRANULAR_ACTIONS.map((act) => {
                            const supported = sec.actions.includes(act.key);
                            const permCode = `${sec.key}.${act.key}`;
                            const isLocked = protectedPerms.has(permCode);
                            const checked = draftDeptPerms.includes(permCode);

                            return (
                              <td key={act.key} className="px-2 py-3 text-center">
                                {!supported ? (
                                  <span className="text-[#E3D4B7]">—</span>
                                ) : isLocked ? (
                                  <span
                                    title="Locked to Super Admin"
                                    className="inline-flex items-center justify-center text-[#8A112C]/45"
                                  >
                                    <Lock className="h-3.5 w-3.5" />
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => toggleDeptPerm(permCode)}
                                    aria-label={`${currentDept?.name || 'Department'} ${sec.label} ${act.label}`}
                                    aria-pressed={checked}
                                    className={`inline-flex h-5 w-5 items-center justify-center rounded border transition-colors ${
                                      checked
                                        ? 'border-[#8A112C] bg-[#8A112C] text-[#FAF1DF]'
                                        : 'border-[#E3D4B7] bg-[#FAF1DF] text-transparent hover:border-[#8A112C]'
                                    }`}
                                  >
                                    <Check className="h-3 w-3" />
                                  </button>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: ORGANIZATIONAL ROLES & EDITOR */}
          {activeTab === 'roles' && (
            <div className="space-y-4">
              {editorOpen && (
                <form
                  onSubmit={handleSaveRole}
                  className="rounded-xl border border-[#8A112C]/30 bg-[#FFFDF8] p-6 space-y-6"
                >
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-lg font-semibold text-[#1E1617]">
                      {editingRole ? `Edit Role: ${editingRole.name}` : 'Create Organizational Role'}
                    </h2>
                    <button
                      type="button"
                      onClick={() => setEditorOpen(false)}
                      className="text-xs font-medium text-[#5E514F] hover:text-[#1E1617]"
                    >
                      Close
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium text-[#1E1617] mb-1">
                        Role Name *
                      </label>
                      <input
                        required
                        value={roleName}
                        onChange={(e) => setRoleName(e.target.value)}
                        placeholder="e.g. Regional Program Lead"
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm text-[#1E1617]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#1E1617] mb-1">
                        Department Association (Optional)
                      </label>
                      <select
                        value={roleDeptId}
                        onChange={(e) => setRoleDeptId(e.target.value)}
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                      >
                        <option value="">Organization-Wide</option>
                        {departments.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#1E1617] mb-1">Status</label>
                      <select
                        value={roleStatus}
                        onChange={(e) => setRoleStatus(e.target.value as 'active' | 'inactive')}
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                      >
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#1E1617] mb-1">
                      Description
                    </label>
                    <input
                      value={roleDesc}
                      onChange={(e) => setRoleDesc(e.target.value)}
                      placeholder="Describe the responsibilities and authority scope of this role..."
                      className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm text-[#1E1617]"
                    />
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-[#E3D4B7]">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#E3D4B7] bg-[#FAF1DF] text-[#5E514F]">
                        <tr>
                          <th className="px-4 py-3 font-medium min-w-[220px]">Workspace Module</th>
                          {ALL_GRANULAR_ACTIONS.map((act) => (
                            <th key={act.key} className="px-2 py-3 text-center font-medium">
                              {act.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E3D4B7] bg-[#FFFDF8]">
                        {sections.map((sec) => (
                          <tr key={sec.key} className="hover:bg-[#FAF1DF]/50">
                            <td className="px-4 py-3">
                              <p className="font-medium text-[#1E1617]">{sec.label}</p>
                            </td>
                            {ALL_GRANULAR_ACTIONS.map((act) => {
                              const supported = sec.actions.includes(act.key);
                              const permCode = `${sec.key}.${act.key}`;
                              const isLocked = protectedPerms.has(permCode);
                              const checked = selectedPerms.includes(permCode);
                              return (
                                <td key={act.key} className="px-2 py-3 text-center">
                                  {!supported ? (
                                    <span className="text-[#E3D4B7]">—</span>
                                  ) : isLocked ? (
                                    <Lock className="mx-auto h-3.5 w-3.5 text-[#8A112C]/45" />
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => toggleRolePerm(permCode)}
                                      className={`inline-flex h-5 w-5 items-center justify-center rounded border ${
                                        checked
                                          ? 'border-[#8A112C] bg-[#8A112C] text-[#FAF1DF]'
                                          : 'border-[#E3D4B7] bg-[#FAF1DF] text-transparent hover:border-[#8A112C]'
                                      }`}
                                    >
                                      <Check className="h-3 w-3" />
                                    </button>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditorOpen(false)}
                      className="rounded-lg border border-[#E3D4B7] px-4 py-2 text-xs font-medium text-[#5E514F]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="rounded-lg bg-[#8A112C] px-5 py-2 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
                    >
                      {submitting ? 'Saving...' : editingRole ? 'Save Role Permissions' : 'Create Role'}
                    </button>
                  </div>
                </form>
              )}

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {roles.map((r) => (
                  <div
                    key={r.id}
                    className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="font-display text-base font-semibold text-[#1E1617]">
                              {r.name}
                            </h3>
                            {r.is_protected && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#8A112C]">
                                <Lock className="h-3 w-3" /> Protected
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#5E514F]">
                            {r.department?.name ? `${r.department.name} · ` : 'Organization-Wide · '}
                            <span className="tabular-nums">{r.member_count ?? 0} assigned</span>
                          </p>
                        </div>
                        <StatusText status={r.status} />
                      </div>
                      <p className="text-xs text-[#5E514F] leading-relaxed">{r.description}</p>
                    </div>

                    <div className="flex items-center justify-between border-t border-[#E3D4B7] pt-3">
                      <span className="text-[11px] text-[#5E514F] tabular-nums">
                        {r.permissions?.includes('*')
                          ? 'Unrestricted Super Admin Authority'
                          : `${r.permissions?.length || 0} permission scopes`}
                      </span>
                      {!r.is_protected && (
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => openEditRole(r)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#8A112C] hover:underline"
                          >
                            <Edit3 className="h-3 w-3" />
                            Configure
                          </button>
                          {!r.is_system && (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRole(r)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[#B91C1C] hover:underline"
                            >
                              <Trash2 className="h-3 w-3" />
                              Delete
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 3: INDIVIDUAL USER EXCEPTIONS & TEMPORARY GRANTS */}
          {activeTab === 'exceptions_temp' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              {/* Individual User Exceptions */}
              <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-5">
                <div className="space-y-1">
                  <h2 className="font-display text-base font-semibold text-[#1E1617] flex items-center gap-2">
                    <UserCheck className="h-4 w-4 text-[#8A112C]" />
                    Individual User Permission Exceptions
                  </h2>
                  <p className="text-xs text-[#5E514F]">
                    Grant or explicitly deny specific permissions for an individual user. Explicit
                    Denial takes precedence over department defaults, roles, and temporary grants.
                  </p>
                </div>

                <form onSubmit={handleCreateException} className="space-y-3 border-b border-[#E3D4B7] pb-5">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-[#1E1617] mb-1">Member / User</label>
                      <select
                        value={excUserId}
                        onChange={(e) => setExcUserId(e.target.value)}
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                      >
                        {users.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.full_name} ({u.email})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#1E1617] mb-1">Scope</label>
                      <select
                        value={excDeptId}
                        onChange={(e) => setExcDeptId(e.target.value)}
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                      >
                        <option value="">Global (All User Departments)</option>
                        {departments.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-[#1E1617] mb-1">Permission Code</label>
                      <select
                        value={excPermCode}
                        onChange={(e) => setExcPermCode(e.target.value)}
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs font-mono"
                      >
                        {allAssignableCodes.map((code) => (
                          <option key={code} value={code}>
                            {code}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#1E1617] mb-1">Decision Effect</label>
                      <select
                        value={excEffect}
                        onChange={(e) => setExcEffect(e.target.value as 'allow' | 'deny')}
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                      >
                        <option value="allow">Allow (Explicit Exception Grant)</option>
                        <option value="deny">Deny (Explicit Override Block)</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#1E1617] mb-1">Reason *</label>
                    <input
                      required
                      minLength={3}
                      value={excReason}
                      onChange={(e) => setExcReason(e.target.value)}
                      placeholder="Explain why this individual override is required..."
                      className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
                  >
                    Save Exception
                  </button>
                </form>

                <div className="space-y-2 max-h-96 overflow-y-auto">
                  {userExceptions.length === 0 ? (
                    <p className="text-xs text-[#5E514F]">No individual user exceptions configured.</p>
                  ) : (
                    userExceptions.map((exc) => (
                      <div
                        key={exc.id}
                        className="flex items-start justify-between gap-3 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF]/60 p-3 text-xs"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <p className="font-medium text-[#1E1617] truncate">
                            {exc.user_profile?.full_name || exc.user_id}{' '}
                            <span className="font-mono text-[11px] text-[#8A112C]">
                              [{exc.effect.toUpperCase()}] {exc.permission_code}
                            </span>
                          </p>
                          <p className="text-[11px] text-[#5E514F]">
                            {exc.department?.name || 'Global'} · {exc.reason}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveException(exc.id)}
                          aria-label="Remove exception"
                          className="text-[#B91C1C] hover:underline shrink-0"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Temporary Permission Grants */}
              <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-5">
                <div className="space-y-1">
                  <h2 className="font-display text-base font-semibold text-[#1E1617] flex items-center gap-2">
                    <Clock className="h-4 w-4 text-[#8A112C]" />
                    Temporary Time-Bounded Grants
                  </h2>
                  <p className="text-xs text-[#5E514F]">
                    Delegate scoped privileges for a specific window (e.g. an event weekend). Access
                    automatically expires or can be revoked immediately.
                  </p>
                </div>

                <form onSubmit={handleCreateTempGrant} className="space-y-3 border-b border-[#E3D4B7] pb-5">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-[#1E1617] mb-1">Recipient</label>
                      <select
                        value={tempUserId}
                        onChange={(e) => setTempUserId(e.target.value)}
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                      >
                        {users.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.full_name} ({u.email})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#1E1617] mb-1">Department Scope</label>
                      <select
                        value={tempDeptId}
                        onChange={(e) => setTempDeptId(e.target.value)}
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                      >
                        <option value="">Any Department</option>
                        {departments.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-[#1E1617] mb-1">Starts At</label>
                      <input
                        type="datetime-local"
                        value={tempStartsAt}
                        onChange={(e) => setTempStartsAt(e.target.value)}
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#1E1617] mb-1">Expires At *</label>
                      <input
                        type="datetime-local"
                        required
                        value={tempExpiresAt}
                        onChange={(e) => setTempExpiresAt(e.target.value)}
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#1E1617] mb-1">
                      Permissions ({tempPerms.length} selected)
                    </label>
                    <select
                      multiple
                      value={tempPerms}
                      onChange={(e) =>
                        setTempPerms(Array.from(e.target.selectedOptions).map((o) => o.value))
                      }
                      className="h-28 w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs font-mono"
                    >
                      {allAssignableCodes.map((code) => (
                        <option key={code} value={code}>
                          {code}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1 text-[11px] text-[#5E514F]">
                      Hold Ctrl/Cmd to select multiple permissions.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#1E1617] mb-1">Reason *</label>
                    <input
                      required
                      minLength={3}
                      value={tempReason}
                      onChange={(e) => setTempReason(e.target.value)}
                      placeholder="e.g. Summit QR check-in support coverage..."
                      className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="rounded-lg bg-[#633056] px-4 py-2 text-xs font-medium text-[#FAF1DF] hover:opacity-90 disabled:opacity-60"
                  >
                    Issue Temporary Grant
                  </button>
                </form>

                <div className="space-y-2 max-h-96 overflow-y-auto">
                  {temporaryGrants.length === 0 ? (
                    <p className="text-xs text-[#5E514F]">No temporary permission grants issued.</p>
                  ) : (
                    temporaryGrants.map((g) => {
                      const expired = new Date(g.expires_at).getTime() < renderNowMs;
                      const active = !g.revoked_at && !expired;
                      return (
                        <div
                          key={g.id}
                          className="flex items-start justify-between gap-3 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF]/60 p-3 text-xs"
                        >
                          <div className="space-y-1 min-w-0">
                            <p className="font-medium text-[#1E1617]">
                              {g.user_profile?.full_name || g.user_id}{' '}
                              <span
                                className={`ml-1 font-mono text-[11px] ${
                                  g.revoked_at
                                    ? 'text-[#B91C1C]'
                                    : expired
                                      ? 'text-[#5E514F]'
                                      : 'text-[#15803D]'
                                }`}
                              >
                                {g.revoked_at ? 'REVOKED' : expired ? 'EXPIRED' : 'ACTIVE'}
                              </span>
                            </p>
                            <p className="font-mono text-[11px] text-[#8A112C]">
                              {(g.permissions || []).join(', ')}
                            </p>
                            <p className="text-[11px] text-[#5E514F] tabular-nums">
                              Expires: {new Date(g.expires_at).toLocaleString()} · {g.reason}
                            </p>
                          </div>
                          {active && (
                            <button
                              type="button"
                              onClick={() => handleRevokeTempGrant(g.id)}
                              className="rounded border border-[#B91C1C]/40 bg-white px-2.5 py-1 text-[11px] font-medium text-[#B91C1C] hover:bg-[#FEF2F2] shrink-0"
                            >
                              Revoke Now
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: SIDE-BY-SIDE DEPARTMENT COMPARISON */}
          {activeTab === 'compare' && (
            <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#1E1617] mb-1">Department A</label>
                  <select
                    value={compareDeptA}
                    onChange={(e) => setCompareDeptA(e.target.value)}
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs font-medium"
                  >
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#1E1617] mb-1">Department B</label>
                  <select
                    value={compareDeptB}
                    onChange={(e) => setCompareDeptB(e.target.value)}
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs font-medium"
                  >
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-[#E3D4B7]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E3D4B7] bg-[#FAF1DF] text-[#5E514F]">
                    <tr>
                      <th className="px-4 py-3 font-medium">Module</th>
                      <th className="px-4 py-3 font-medium">{compA?.name || 'Department A'}</th>
                      <th className="px-4 py-3 font-medium">{compB?.name || 'Department B'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E3D4B7]">
                    {sections.map((sec) => {
                      const aActions = sec.actions.filter((a) => compAPerms.has(`${sec.key}.${a}`));
                      const bActions = sec.actions.filter((a) => compBPerms.has(`${sec.key}.${a}`));
                      const differs = aActions.join(',') !== bActions.join(',');
                      return (
                        <tr key={sec.key} className={differs ? 'bg-[#FAF1DF]/45' : 'bg-[#FFFDF8]'}>
                          <td className="px-4 py-3 font-medium text-[#1E1617]">{sec.label}</td>
                          <td className="px-4 py-3 font-mono text-[11px] text-[#1E1617]">
                            {aActions.length > 0 ? aActions.join(', ') : <span className="text-[#5E514F]">None</span>}
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-[#1E1617]">
                            {bActions.length > 0 ? bActions.join(', ') : <span className="text-[#5E514F]">None</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 5: PERMISSION CHANGE HISTORY */}
          {activeTab === 'history' && (
            <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-4">
              <div className="space-y-1">
                <h2 className="font-display text-base font-semibold text-[#1E1617]">
                  Permission & Governance Change History
                </h2>
                <p className="text-xs text-[#5E514F]">
                  Immutable ledger of department matrix updates, role modifications, exceptions, and
                  temporary permission grants.
                </p>
              </div>
              <div className="divide-y divide-[#E3D4B7] rounded-xl border border-[#E3D4B7]">
                {permissionHistory.length === 0 ? (
                  <p className="p-6 text-center text-xs text-[#5E514F]">
                    No permission change history recorded yet.
                  </p>
                ) : (
                  permissionHistory.map((item) => (
                    <div key={item.id} className="p-4 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-[#1E1617]">
                          <span className="font-mono uppercase text-[11px] text-[#8A112C] mr-2">
                            {item.target_type.replace('_', ' ')}
                          </span>
                          {item.target_label || item.target_id}
                        </span>
                        <span className="font-mono text-[11px] text-[#5E514F] tabular-nums">
                          {new Date(item.created_at).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-[#5E514F]">
                        By <span className="font-medium text-[#1E1617]">{item.actor_email}</span> —{' '}
                        {item.reason || 'Configuration updated'}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 6: READ-ONLY ACCESS CONTROL SIMULATOR */}
          {activeTab === 'simulator' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-[#8A112C]/30 bg-[#FFFDF8] p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#1E1617] flex items-center gap-2">
                      <Eye className="h-4 w-4 text-[#8A112C]" />
                      Read-Only Access Control Simulator
                    </h2>
                    <p className="mt-1 text-xs text-[#5E514F]">
                      Inspect exact tabs, granular actions, field-level member/guest visibility, and
                      hierarchy sources for any user, role, or department without altering database
                      state or leaving your Super Admin session.
                    </p>
                  </div>
                  <span className="font-mono text-[11px] font-semibold text-[#15803D]">
                    READ-ONLY SANDBOX
                  </span>
                </div>

                <form onSubmit={handleRunSimulation} className="space-y-4 border-t border-[#E3D4B7] pt-4">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setSimMode('role_department')}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                        simMode === 'role_department'
                          ? 'bg-[#633056] text-[#FAF1DF]'
                          : 'border border-[#E3D4B7] bg-[#FAF1DF] text-[#1E1617]'
                      }`}
                    >
                      Simulate Role + Department
                    </button>
                    <button
                      type="button"
                      onClick={() => setSimMode('user')}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                        simMode === 'user'
                          ? 'bg-[#633056] text-[#FAF1DF]'
                          : 'border border-[#E3D4B7] bg-[#FAF1DF] text-[#1E1617]'
                      }`}
                    >
                      Simulate Specific User Account
                    </button>
                  </div>

                  {simMode === 'user' ? (
                    <div className="max-w-md">
                      <label className="block text-xs font-medium text-[#1E1617] mb-1">
                        Select User Account
                      </label>
                      <select
                        value={simUserId}
                        onChange={(e) => setSimUserId(e.target.value)}
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                      >
                        {users.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.full_name} ({u.email}) — {ROLE_LABELS[u.role]}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                      <div>
                        <label className="block text-xs font-medium text-[#1E1617] mb-1">
                          Base System Role
                        </label>
                        <select
                          value={simRole}
                          onChange={(e) => setSimRole(e.target.value as UserRoleType)}
                          className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                        >
                          {(
                            [
                              'member',
                              'department_head',
                              'administrator',
                              'guest_customer',
                              'applicant',
                              'super_admin',
                            ] as UserRoleType[]
                          ).map((rKey) => (
                            <option key={rKey} value={rKey}>
                              {ROLE_LABELS[rKey]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#1E1617] mb-1">
                          Department(s)
                        </label>
                        <select
                          multiple
                          value={simDeptIds}
                          onChange={(e) =>
                            setSimDeptIds(Array.from(e.target.selectedOptions).map((o) => o.value))
                          }
                          className="h-24 w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
                        >
                          {departments.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#1E1617] mb-1">
                          Custom Role(s)
                        </label>
                        <select
                          multiple
                          value={simCustomRoleIds}
                          onChange={(e) =>
                            setSimCustomRoleIds(
                              Array.from(e.target.selectedOptions).map((o) => o.value)
                            )
                          }
                          className="h-24 w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
                        >
                          {roles
                            .filter((r) => !r.is_protected && r.status === 'active')
                            .map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name}
                              </option>
                            ))}
                        </select>
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={simulating}
                    className="rounded-lg bg-[#8A112C] px-5 py-2 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
                  >
                    {simulating ? 'Calculating Hierarchy...' : 'Run Read-Only Simulation'}
                  </button>
                </form>
              </div>

              {simResult && (
                <div className="space-y-4">
                  {/* Field-level & Subject Overview */}
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                    <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4 space-y-1">
                      <p className="text-[11px] font-medium text-[#5E514F]">Simulated Subject</p>
                      <p className="text-sm font-semibold text-[#1E1617]">
                        {simResult.subject.fullName || ROLE_LABELS[simResult.subject.role]}
                      </p>
                      <p className="text-xs text-[#5E514F]">
                        Role: {ROLE_LABELS[simResult.subject.role]} ·{' '}
                        {simResult.subject.departments.map((d) => d.name).join(', ') || 'No department'}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4 space-y-1">
                      <p className="text-[11px] font-medium text-[#5E514F]">
                        Member Detail Dropdown Access
                      </p>
                      <p
                        className={`text-sm font-semibold flex items-center gap-1.5 ${
                          simResult.fieldVisibility.memberDetailDropdown
                            ? 'text-[#15803D]'
                            : 'text-[#B91C1C]'
                        }`}
                      >
                        {simResult.fieldVisibility.memberDetailDropdown ? (
                          <>
                            <ShieldCheck className="h-4 w-4" /> Authorized (Full Profile & History)
                          </>
                        ) : (
                          <>
                            <ShieldBan className="h-4 w-4" /> Masked & Blocked
                          </>
                        )}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4 space-y-1">
                      <p className="text-[11px] font-medium text-[#5E514F]">
                        Guest / Customer Directory Scope
                      </p>
                      <p className="text-sm font-semibold text-[#1E1617]">
                        {simResult.fieldVisibility.guestDirectoryEdit
                          ? 'Full View + Edit'
                          : simResult.fieldVisibility.guestDirectoryRead
                            ? 'Read-Only Guest Access'
                            : 'Denied (No Guest Access)'}
                      </p>
                    </div>
                  </div>

                  {/* Tab Visibility Table */}
                  <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-3">
                    <h3 className="font-display text-sm font-semibold text-[#1E1617]">
                      Workspace Tab Access ({simResult.tabAccess.filter((t) => t.allowed).length} of{' '}
                      {simResult.tabAccess.length} accessible)
                    </h3>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {simResult.tabAccess.map((tab) => (
                        <div
                          key={tab.key}
                          className={`rounded-lg border p-3 text-xs ${
                            tab.allowed
                              ? 'border-[#15803D]/30 bg-[#F0FDF4]/60'
                              : 'border-[#E3D4B7] bg-[#FAF1DF]/50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-[#1E1617]">{tab.label}</span>
                            <span
                              className={`font-mono text-[10px] font-semibold ${
                                tab.allowed ? 'text-[#15803D]' : 'text-[#B91C1C]'
                              }`}
                            >
                              {tab.allowed ? 'ALLOWED' : 'BLOCKED'}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-[#5E514F]">{tab.reason}</p>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Effective Permissions & Hierarchy Sources */}
                  <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-3">
                    <h3 className="font-display text-sm font-semibold text-[#1E1617]">
                      Resolved Action Permissions & Hierarchy Sources (
                      {simResult.effectivePermissions.length})
                    </h3>
                    {simResult.deniedPermissions.length > 0 && (
                      <p className="text-xs text-[#B91C1C] font-medium">
                        Explicitly Denied: {simResult.deniedPermissions.join(', ')}
                      </p>
                    )}
                    <div className="max-h-72 overflow-y-auto divide-y divide-[#E3D4B7] rounded-lg border border-[#E3D4B7]">
                      {simResult.effectivePermissions
                        .filter((p) => p !== '*')
                        .sort()
                        .map((code) => (
                          <div
                            key={code}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                          >
                            <span className="font-mono font-medium text-[#1E1617]">{code}</span>
                            <span className="text-[11px] text-[#5E514F]">
                              {(simResult.sourcesByPermission[code] || []).join(' + ')}
                            </span>
                          </div>
                        ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {confirmResetDept && currentDept && (
        <ConfirmDialog
          open={confirmResetDept}
          title={`Restore Defaults: ${currentDept.name}`}
          description="This will reset this department's permission matrix back to its official ORIVA baseline template. Individual user exceptions and temporary grants remain separate."
          confirmLabel="Restore Defaults"
          variant="danger"
          onConfirm={handleResetDeptDefaults}
          onClose={() => setConfirmResetDept(false)}
        />
      )}

      {confirmDeleteRole && (
        <ConfirmDialog
          open={Boolean(confirmDeleteRole)}
          title={`Delete Role: ${confirmDeleteRole.name}`}
          description="Are you sure you want to delete this custom role? Roles with active user assignments must be unassigned or set to Inactive first."
          confirmLabel="Delete Role"
          variant="danger"
          onConfirm={handleDeleteRole}
          onClose={() => setConfirmDeleteRole(null)}
        />
      )}
    </WorkspaceShell>
  );
}
