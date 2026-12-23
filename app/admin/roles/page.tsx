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
  Layers,
  Lock,
  Plus,
  RotateCcw,
  Search,
  Shield,
  ShieldBan,
  ShieldCheck,
  SlidersHorizontal,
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
  computePermissionImpactPreview,
  getAllPermissionCodes,
  type PermissionAction,
  type PermissionMatrixSection,
  type TabAccessEntry,
} from '@/lib/permissions';
import {
  ROLE_LABELS,
  type CustomRoleRecord,
  type Department,
  type DepartmentRoleKey,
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

type MatrixLayerTarget =
  | { kind: 'dept_base' }
  | { kind: 'dept_role'; roleSlug: DepartmentRoleKey }
  | { kind: 'custom_role'; roleId: string };

type MatrixFilterMode = 'all' | 'enabled' | 'disabled' | 'inherited' | 'overridden';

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

const DEPT_ROLE_LABELS: Record<DepartmentRoleKey, string> = {
  member: 'Department Member',
  department_head: 'Department Head',
  hr_member: 'HR Member',
  hr_head: 'HR Head',
};

const ACTION_LABELS: Record<PermissionAction, string> = {
  view: 'View',
  create: 'Create',
  edit: 'Edit',
  update: 'Update',
  delete: 'Delete',
  approve: 'Approve',
  reject: 'Reject',
  assign: 'Assign',
  verify: 'Verify',
  publish: 'Publish',
  export: 'Export',
  details: 'Details',
  manage: 'Manage',
  archive: 'Archive',
  restore: 'Restore',
  configure: 'Configure',
  close: 'Close',
  cancel: 'Cancel',
  extend: 'Extend',
  excuse: 'Excuse',
  adjust: 'Adjust',
  reverse: 'Reverse',
  assign_roles: 'Assign Roles',
  transfer: 'Transfer',
  settings: 'Settings',
  permissions: 'Permissions',
  media: 'Media',
  activity: 'Activity',
  suspend: 'Suspend',
  ban: 'Ban',
  restrict: 'Restrict',
};

export default function AdminRolesPage() {
  const { authFetch, firebaseUser, role, loading: authLoading } = useAuth();
  const notify = useNotify();

  const [activeTab, setActiveTab] = useState<ActiveTab>('departments');
  const [roles, setRoles] = useState<CustomRoleRecord[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [sections, setSections] = useState<PermissionMatrixSection[]>([]);
  const [protectedPerms, setProtectedPerms] = useState<Set<string>>(new Set());
  const [deptPermsMap, setDeptPermsMap] = useState<Record<string, string[]>>({});
  const [deptRoleMatrix, setDeptRoleMatrix] = useState<
    Record<string, Partial<Record<DepartmentRoleKey, { allow: string[]; deny: string[] }>>>
  >({});
  const [activeDeptCounts, setActiveDeptCounts] = useState<
    Record<string, { total: number; heads: number; members: number }>
  >({});
  const [userExceptions, setUserExceptions] = useState<UserPermissionExceptionRecord[]>([]);
  const [temporaryGrants, setTemporaryGrants] = useState<TemporaryPermissionGrantRecord[]>([]);
  const [permissionHistory, setPermissionHistory] = useState<PermissionChangeHistoryRecord[]>([]);
  const [users, setUsers] = useState<GovernanceUserItem[]>([]);
  const [rolesMigrationRequired, setRolesMigrationRequired] = useState(false);
  const [govMigrationPending, setGovMigrationPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Hierarchical Department Matrix editor state
  const [selectedDeptId, setSelectedDeptId] = useState('');
  const [matrixTarget, setMatrixTarget] = useState<MatrixLayerTarget>({ kind: 'dept_base' });
  const [draftDeptPerms, setDraftDeptPerms] = useState<string[]>([]);
  const [draftRoleAllow, setDraftRoleAllow] = useState<string[]>([]);
  const [draftRoleDeny, setDraftRoleDeny] = useState<string[]>([]);
  const [draftCustomRolePerms, setDraftCustomRolePerms] = useState<string[]>([]);
  const [deptReason, setDeptReason] = useState('');
  const [matrixSearch, setMatrixSearch] = useState('');
  const [matrixFilter, setMatrixFilter] = useState<MatrixFilterMode>('all');
  const [confirmResetDept, setConfirmResetDept] = useState(false);
  const [impactModalOpen, setImpactModalOpen] = useState(false);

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
        const roleMatrix = govJson.departmentRoleMatrix || {};
        setDepartments(depts);
        setDeptPermsMap(map);
        setDeptRoleMatrix(roleMatrix);
        setActiveDeptCounts(govJson.activeDeptCounts || {});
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

  const currentDept = departments.find((d) => d.id === selectedDeptId) || null;
  const deptRoleKeys: DepartmentRoleKey[] = useMemo(() => {
    if (!currentDept) return ['member', 'department_head'];
    return currentDept.slug === 'hr-and-administration'
      ? ['hr_member', 'hr_head']
      : ['member', 'department_head'];
  }, [currentDept]);

  const deptLinkedCustomRoles = useMemo(
    () =>
      roles.filter(
        (r) => !r.is_protected && r.department_id === selectedDeptId
      ),
    [roles, selectedDeptId]
  );

  const syncLayerDraft = useCallback(
    (deptId: string, target: MatrixLayerTarget) => {
      setMatrixTarget(target);
      setDeptReason('');
      if (target.kind === 'dept_base') {
        setDraftDeptPerms(deptPermsMap[deptId] || []);
      } else if (target.kind === 'dept_role') {
        const entry = deptRoleMatrix[deptId]?.[target.roleSlug] || { allow: [], deny: [] };
        setDraftRoleAllow(entry.allow || []);
        setDraftRoleDeny(entry.deny || []);
      } else {
        const r = roles.find((item) => item.id === target.roleId);
        setDraftCustomRolePerms(r?.permissions || []);
      }
    },
    [deptPermsMap, deptRoleMatrix, roles]
  );

  const handleSelectDept = (deptId: string) => {
    setSelectedDeptId(deptId);
    syncLayerDraft(deptId, { kind: 'dept_base' });
  };

  const savedDeptPerms = useMemo(
    () => deptPermsMap[selectedDeptId] || [],
    [deptPermsMap, selectedDeptId]
  );

  const allAssignableCodes = useMemo(() => {
    return getAllPermissionCodes().filter((c) => !protectedPerms.has(c));
  }, [protectedPerms]);

  // Saved vs Draft Effective Sets for current target layer
  const savedEffectiveForLayer = useMemo(() => {
    const baseSet = new Set(savedDeptPerms);
    if (matrixTarget.kind === 'dept_base') {
      return savedDeptPerms;
    }
    if (matrixTarget.kind === 'dept_role') {
      const entry = deptRoleMatrix[selectedDeptId]?.[matrixTarget.roleSlug] || {
        allow: [],
        deny: [],
      };
      const out = new Set(baseSet);
      for (const a of entry.allow) out.add(a);
      for (const d of entry.deny) out.delete(d);
      return Array.from(out).filter((c) => !protectedPerms.has(c));
    }
    const r = roles.find((item) => item.id === matrixTarget.roleId);
    const out = new Set(baseSet);
    for (const p of r?.permissions || []) out.add(p);
    return Array.from(out).filter((c) => !protectedPerms.has(c));
  }, [savedDeptPerms, matrixTarget, deptRoleMatrix, selectedDeptId, roles, protectedPerms]);

  const draftEffectiveForLayer = useMemo(() => {
    const baseSet = new Set(savedDeptPerms);
    if (matrixTarget.kind === 'dept_base') {
      return draftDeptPerms.filter((c) => !protectedPerms.has(c));
    }
    if (matrixTarget.kind === 'dept_role') {
      const out = new Set(baseSet);
      for (const a of draftRoleAllow) out.add(a);
      for (const d of draftRoleDeny) out.delete(d);
      return Array.from(out).filter((c) => !protectedPerms.has(c));
    }
    const out = new Set(baseSet);
    for (const p of draftCustomRolePerms) out.add(p);
    return Array.from(out).filter((c) => !protectedPerms.has(c));
  }, [
    savedDeptPerms,
    matrixTarget,
    draftDeptPerms,
    draftRoleAllow,
    draftRoleDeny,
    draftCustomRolePerms,
    protectedPerms,
  ]);

  const layerDiff = useMemo(
    () => computePermissionDiff(savedEffectiveForLayer, draftEffectiveForLayer),
    [savedEffectiveForLayer, draftEffectiveForLayer]
  );

  const hasUnsavedChanges = useMemo(() => {
    if (matrixTarget.kind === 'dept_base') {
      return layerDiff.added.length > 0 || layerDiff.removed.length > 0;
    }
    if (matrixTarget.kind === 'dept_role') {
      const saved = deptRoleMatrix[selectedDeptId]?.[matrixTarget.roleSlug] || {
        allow: [],
        deny: [],
      };
      const allowDiff = computePermissionDiff(saved.allow || [], draftRoleAllow);
      const denyDiff = computePermissionDiff(saved.deny || [], draftRoleDeny);
      return (
        allowDiff.added.length > 0 ||
        allowDiff.removed.length > 0 ||
        denyDiff.added.length > 0 ||
        denyDiff.removed.length > 0
      );
    }
    const r = roles.find((item) => item.id === matrixTarget.roleId);
    const customDiff = computePermissionDiff(r?.permissions || [], draftCustomRolePerms);
    return customDiff.added.length > 0 || customDiff.removed.length > 0;
  }, [
    matrixTarget,
    layerDiff,
    deptRoleMatrix,
    selectedDeptId,
    draftRoleAllow,
    draftRoleDeny,
    roles,
    draftCustomRolePerms,
  ]);

  const visualCoveragePercent = useMemo(() => {
    if (allAssignableCodes.length === 0) return 0;
    const enabledCount = allAssignableCodes.filter((c) =>
      draftEffectiveForLayer.includes(c)
    ).length;
    return Math.round((enabledCount / allAssignableCodes.length) * 100);
  }, [allAssignableCodes, draftEffectiveForLayer]);

  const affectedMembersForLayer = useMemo(() => {
    const counts = activeDeptCounts[selectedDeptId] || { total: 0, heads: 0, members: 0 };
    if (matrixTarget.kind === 'dept_base') return counts.total;
    if (matrixTarget.kind === 'dept_role') {
      return matrixTarget.roleSlug === 'department_head' || matrixTarget.roleSlug === 'hr_head'
        ? counts.heads
        : counts.members;
    }
    const r = roles.find((item) => item.id === matrixTarget.roleId);
    return r?.member_count || 0;
  }, [activeDeptCounts, selectedDeptId, matrixTarget, roles]);

  const currentTargetLabel = useMemo(() => {
    const deptName = currentDept?.name || 'Department';
    if (matrixTarget.kind === 'dept_base') return `${deptName} — Department Base Defaults`;
    if (matrixTarget.kind === 'dept_role') {
      return `${deptName} — ${DEPT_ROLE_LABELS[matrixTarget.roleSlug]}`;
    }
    const r = roles.find((item) => item.id === matrixTarget.roleId);
    return `${deptName} — Custom Role: ${r?.name || 'Role'}`;
  }, [currentDept, matrixTarget, roles]);

  const impactPreview = useMemo(() => {
    const simRoleType: UserRoleType =
      matrixTarget.kind === 'dept_role' &&
      (matrixTarget.roleSlug === 'department_head' || matrixTarget.roleSlug === 'hr_head')
        ? 'department_head'
        : 'member';
    return computePermissionImpactPreview({
      role: simRoleType,
      beforePermissions: savedEffectiveForLayer,
      afterPermissions: draftEffectiveForLayer,
      affectedMemberCount: affectedMembersForLayer,
      targetLabel: currentTargetLabel,
    });
  }, [
    matrixTarget,
    savedEffectiveForLayer,
    draftEffectiveForLayer,
    affectedMembersForLayer,
    currentTargetLabel,
  ]);

  const getCellState = useCallback(
    (code: string) => {
      if (protectedPerms.has(code)) {
        return {
          locked: true,
          effective: false,
          source: 'locked' as const,
          label: 'Super Admin Lock',
        };
      }
      const inBase = savedDeptPerms.includes(code);
      if (matrixTarget.kind === 'dept_base') {
        const checked = draftDeptPerms.includes(code);
        return {
          locked: false,
          effective: checked,
          source: checked ? ('overridden_allow' as const) : ('disabled' as const),
          label: checked ? 'Base Enabled' : 'Disabled',
        };
      }
      if (matrixTarget.kind === 'dept_role') {
        const isDenied = draftRoleDeny.includes(code);
        const isAllowed = draftRoleAllow.includes(code);
        if (isDenied) {
          return {
            locked: false,
            effective: false,
            source: 'overridden_deny' as const,
            label: 'Role Override: Deny',
          };
        }
        if (isAllowed && !inBase) {
          return {
            locked: false,
            effective: true,
            source: 'overridden_allow' as const,
            label: 'Role Override: +Allow',
          };
        }
        if (inBase) {
          return {
            locked: false,
            effective: true,
            source: 'inherited' as const,
            label: 'Inherited from Base',
          };
        }
        return {
          locked: false,
          effective: false,
          source: 'disabled' as const,
          label: 'Not Enabled',
        };
      }
      // Custom Role layered on Department Base
      const inRole = draftCustomRolePerms.includes(code);
      if (inRole && !inBase) {
        return {
          locked: false,
          effective: true,
          source: 'overridden_allow' as const,
          label: 'Custom Role: +Allow',
        };
      }
      if (inBase) {
        return {
          locked: false,
          effective: true,
          source: 'inherited' as const,
          label: 'Inherited from Base',
        };
      }
      return {
        locked: false,
        effective: false,
        source: 'disabled' as const,
        label: 'Disabled',
      };
    },
    [
      protectedPerms,
      savedDeptPerms,
      matrixTarget,
      draftDeptPerms,
      draftRoleAllow,
      draftRoleDeny,
      draftCustomRolePerms,
    ]
  );

  const toggleMatrixPermission = (code: string) => {
    if (protectedPerms.has(code)) return;
    if (matrixTarget.kind === 'dept_base') {
      setDraftDeptPerms((prev) =>
        prev.includes(code) ? prev.filter((p) => p !== code) : [...prev, code]
      );
      return;
    }
    if (matrixTarget.kind === 'dept_role') {
      const inBase = savedDeptPerms.includes(code);
      const isDenied = draftRoleDeny.includes(code);
      const isAllowed = draftRoleAllow.includes(code);
      if (inBase) {
        // Toggle explicit Role Deny override on inherited permission
        if (isDenied) {
          setDraftRoleDeny((prev) => prev.filter((p) => p !== code));
        } else {
          setDraftRoleDeny((prev) => [...prev, code]);
          setDraftRoleAllow((prev) => prev.filter((p) => p !== code));
        }
      } else {
        // Toggle explicit Role Allow override
        setDraftRoleDeny((prev) => prev.filter((p) => p !== code));
        if (isAllowed) {
          setDraftRoleAllow((prev) => prev.filter((p) => p !== code));
        } else {
          setDraftRoleAllow((prev) => [...prev, code]);
        }
      }
      return;
    }
    // Custom Role direct list toggle
    setDraftCustomRolePerms((prev) =>
      prev.includes(code) ? prev.filter((p) => p !== code) : [...prev, code]
    );
  };

  const setBulkCodesState = (codes: string[], enable: boolean) => {
    const assignable = codes.filter((c) => !protectedPerms.has(c));
    if (matrixTarget.kind === 'dept_base') {
      if (enable) {
        setDraftDeptPerms((prev) => Array.from(new Set([...prev, ...assignable])));
      } else {
        const drop = new Set(assignable);
        setDraftDeptPerms((prev) => prev.filter((p) => !drop.has(p)));
      }
      return;
    }
    if (matrixTarget.kind === 'dept_role') {
      const baseSet = new Set(savedDeptPerms);
      if (enable) {
        const denyRemove = new Set(assignable);
        setDraftRoleDeny((prev) => prev.filter((p) => !denyRemove.has(p)));
        const needAllow = assignable.filter((c) => !baseSet.has(c));
        setDraftRoleAllow((prev) => Array.from(new Set([...prev, ...needAllow])));
      } else {
        const dropSet = new Set(assignable);
        setDraftRoleAllow((prev) => prev.filter((p) => !dropSet.has(p)));
        const needDeny = assignable.filter((c) => baseSet.has(c));
        setDraftRoleDeny((prev) => Array.from(new Set([...prev, ...needDeny])));
      }
      return;
    }
    if (enable) {
      setDraftCustomRolePerms((prev) => Array.from(new Set([...prev, ...assignable])));
    } else {
      const drop = new Set(assignable);
      setDraftCustomRolePerms((prev) => prev.filter((p) => !drop.has(p)));
    }
  };

  const filteredSections = useMemo(() => {
    const q = matrixSearch.trim().toLowerCase();
    return sections
      .map((sec) => {
        const sectionMatchesQuery =
          !q ||
          sec.label.toLowerCase().includes(q) ||
          sec.description.toLowerCase().includes(q) ||
          sec.key.toLowerCase().includes(q);

        const matchingActions = sec.actions.filter((act) => {
          const code = `${sec.key}.${act}`;
          const queryMatch =
            sectionMatchesQuery ||
            code.toLowerCase().includes(q) ||
            (ACTION_LABELS[act] || act).toLowerCase().includes(q);
          if (!queryMatch) return false;

          const state = getCellState(code);
          if (matrixFilter === 'enabled') return state.effective;
          if (matrixFilter === 'disabled') return !state.effective && !state.locked;
          if (matrixFilter === 'inherited') return state.source === 'inherited';
          if (matrixFilter === 'overridden') {
            return state.source === 'overridden_allow' || state.source === 'overridden_deny';
          }
          return true;
        });

        return { ...sec, visibleActions: matchingActions };
      })
      .filter((sec) => sec.visibleActions.length > 0);
  }, [sections, matrixSearch, matrixFilter, getCellState]);

  const handleConfirmSaveMatrix = async () => {
    if (!selectedDeptId) return;
    setSubmitting(true);
    try {
      if (matrixTarget.kind === 'dept_base') {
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
          notify.error('Save failed', json.error || 'Could not update department base matrix.');
          return;
        }
        notify.success(
          'Department base matrix saved',
          `+${layerDiff.added.length} / -${layerDiff.removed.length} permission changes logged.`
        );
      } else if (matrixTarget.kind === 'dept_role') {
        const res = await authFetch('/api/admin/permissions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'save_department_role_permissions',
            departmentId: selectedDeptId,
            roleSlug: matrixTarget.roleSlug,
            allowPermissions: draftRoleAllow,
            denyPermissions: draftRoleDeny,
            reason: deptReason.trim(),
          }),
        });
        const json = await res.json();
        if (!res.ok) {
          notify.error('Save failed', json.error || 'Could not update department role permissions.');
          return;
        }
        notify.success(
          `${DEPT_ROLE_LABELS[matrixTarget.roleSlug]} saved`,
          `Role overrides applied for ${currentDept?.name || 'department'}.`
        );
      } else {
        const targetRole = roles.find((r) => r.id === matrixTarget.roleId);
        if (!targetRole) return;
        const res = await authFetch('/api/roles', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: targetRole.id,
            name: targetRole.name,
            description: targetRole.description || '',
            departmentId: targetRole.department_id || null,
            status: targetRole.status,
            permissions: draftCustomRolePerms,
          }),
        });
        const json = await res.json();
        if (!res.ok) {
          notify.error('Save failed', json.error || 'Could not update custom department role.');
          return;
        }
        notify.success('Custom department role saved', `${targetRole.name} updated.`);
      }

      setImpactModalOpen(false);
      setDeptReason('');
      await loadGovernance();
    } catch {
      notify.error('Network error', 'Failed to persist permission matrix.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetDeptDefaults = async () => {
    if (!selectedDeptId) return;
    setSubmitting(true);
    try {
      const payload =
        matrixTarget.kind === 'dept_role'
          ? {
              action: 'reset_department_role_defaults',
              departmentId: selectedDeptId,
              roleSlug: matrixTarget.roleSlug,
              reason: `Restored official defaults for ${DEPT_ROLE_LABELS[matrixTarget.roleSlug]}`,
            }
          : {
              action: 'reset_department_defaults',
              departmentId: selectedDeptId,
              reason: 'Restored official ORIVA department defaults',
            };
      const res = await authFetch('/api/admin/permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        notify.error('Reset failed', json.error || 'Could not restore defaults.');
        return;
      }
      notify.success('Defaults restored', 'Baseline permissions reapplied cleanly.');
      setConfirmResetDept(false);
      await loadGovernance();
    } catch {
      notify.error('Network error', 'Failed to reset department defaults.');
    } finally {
      setSubmitting(false);
    }
  };

  // Custom Roles Handlers
  const openCreateRole = (preselectedDeptId = '') => {
    setEditingRole(null);
    setRoleName('');
    setRoleDesc('');
    setRoleDeptId(preselectedDeptId);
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
      if (matrixTarget.kind === 'custom_role' && matrixTarget.roleId === confirmDeleteRole.id) {
        syncLayerDraft(selectedDeptId, { kind: 'dept_base' });
      }
      setConfirmDeleteRole(null);
      await loadGovernance();
    } else {
      notify.warning('Cannot delete role', data.error || 'Deactivate this role instead.');
      setConfirmDeleteRole(null);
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
          headedDepartmentIds:
            simMode === 'role_department' && simRole === 'department_head' ? simDeptIds : [],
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
        <div className="h-72 oriva-skeleton rounded-xl border border-[#DDD4C6] bg-[#FFFCF7]" />
      ) : (
        <div className="space-y-6">
          {(rolesMigrationRequired || govMigrationPending) && (
            <div className="rounded-xl border border-[#8A5618]/40 bg-[#FAF4E8] px-5 py-4 text-xs text-[#6E4412]">
              <strong>Database migration 0008 pending:</strong> Built-in hierarchy defaults are active.
              Run{' '}
              <code className="font-mono font-semibold">
                supabase/migrations/0008_oriva_authority_matrix_deletion_cms.sql
              </code>{' '}
              in Supabase SQL Editor to persist department role overrides and full audit metadata.
            </div>
          )}

          {/* Header Summary + Sub-Navigation */}
          <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-[#571C2C]">
                  <Shield className="h-4 w-4" />
                  <span>Centralized Hierarchical Department & Role Permission Engine</span>
                </div>
                <p className="mt-1 text-xs text-[#665E59]">
                  Hierarchy: 1. Super Admin Lock → 2. Department Base → 3. Department Role (Member /
                  Head / HR) → 4. Custom Roles → 5. User Exceptions (Deny overrides all) → 6. Temp Grants.
                </p>
              </div>
              <button
                type="button"
                onClick={() => openCreateRole(activeTab === 'departments' ? selectedDeptId : '')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                Create Custom Role
              </button>
            </div>

            <div className="flex flex-wrap gap-2 border-t border-[#DDD4C6] pt-3">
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
                        ? 'bg-[#571C2C] text-[#F8F4ED]'
                        : 'border border-[#DDD4C6] bg-[#F8F4ED] text-[#282321] hover:bg-[#EEE7DD]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* TAB 1: HIERARCHICAL DEPARTMENT & ROLE PERMISSION MATRIX */}
          {activeTab === 'departments' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-5">
                {/* Step 1: Select Department */}
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex flex-wrap gap-2">
                    {departments.map((d) => {
                      const active = d.id === selectedDeptId;
                      const cnt = activeDeptCounts[d.id]?.total ?? 0;
                      return (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => handleSelectDept(d.id)}
                          className={`rounded-lg px-3.5 py-2 text-xs font-medium transition-colors ${
                            active
                              ? 'bg-[#72283D] text-[#F8F4ED]'
                              : 'border border-[#DDD4C6] bg-[#F8F4ED] text-[#282321] hover:bg-[#EEE7DD]'
                          }`}
                        >
                          {d.name}{' '}
                          <span className="ml-1 font-mono text-[10px] opacity-80 tabular-nums">
                            ({cnt})
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {matrixTarget.kind !== 'custom_role' && (
                    <button
                      type="button"
                      onClick={() => setConfirmResetDept(true)}
                      disabled={!selectedDeptId || submitting}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs font-medium text-[#282321] hover:bg-[#EEE7DD] self-start"
                    >
                      <RotateCcw className="h-3.5 w-3.5 text-[#571C2C]" />
                      Restore {matrixTarget.kind === 'dept_role' ? 'Role' : 'Dept'} Defaults
                    </button>
                  )}
                </div>

                {/* Step 2: Hierarchical Layer / Role Sub-Selector */}
                {currentDept && (
                  <div className="rounded-xl border border-[#DDD4C6] bg-[#F8F4ED]/60 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#282321]">
                        <Layers className="h-3.5 w-3.5 text-[#571C2C]" />
                        {currentDept.name} → Select Permission Layer or Department Role
                      </span>
                      <button
                        type="button"
                        onClick={() => openCreateRole(currentDept.id)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#571C2C] hover:underline"
                      >
                        <Plus className="h-3 w-3" />
                        Add Custom Role in {currentDept.name}
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => syncLayerDraft(currentDept.id, { kind: 'dept_base' })}
                        className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                          matrixTarget.kind === 'dept_base'
                            ? 'bg-[#571C2C] text-[#F8F4ED]'
                            : 'border border-[#DDD4C6] bg-[#FFFCF7] text-[#282321] hover:bg-[#EEE7DD]'
                        }`}
                      >
                        Department Base Defaults ({savedDeptPerms.length})
                      </button>

                      {deptRoleKeys.map((rk) => {
                        const active =
                          matrixTarget.kind === 'dept_role' && matrixTarget.roleSlug === rk;
                        return (
                          <button
                            key={rk}
                            type="button"
                            onClick={() =>
                              syncLayerDraft(currentDept.id, { kind: 'dept_role', roleSlug: rk })
                            }
                            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                              active
                                ? 'bg-[#571C2C] text-[#F8F4ED]'
                                : 'border border-[#DDD4C6] bg-[#FFFCF7] text-[#282321] hover:bg-[#EEE7DD]'
                            }`}
                          >
                            {DEPT_ROLE_LABELS[rk]}
                          </button>
                        );
                      })}

                      {deptLinkedCustomRoles.map((cr) => {
                        const active =
                          matrixTarget.kind === 'custom_role' && matrixTarget.roleId === cr.id;
                        return (
                          <div key={cr.id} className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                syncLayerDraft(currentDept.id, {
                                  kind: 'custom_role',
                                  roleId: cr.id,
                                })
                              }
                              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                                active
                                  ? 'bg-[#571C2C] text-[#F8F4ED]'
                                  : 'border border-[#DDD4C6] bg-[#FFFCF7] text-[#282321] hover:bg-[#EEE7DD]'
                              }`}
                            >
                              {cr.name} ({cr.member_count ?? 0})
                            </button>
                            <button
                              type="button"
                              aria-label={`Edit custom role ${cr.name}`}
                              onClick={() => openEditRole(cr)}
                              className="rounded border border-[#DDD4C6] bg-[#FFFCF7] p-1.5 text-[#665E59] hover:text-[#571C2C]"
                            >
                              <Edit3 className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete custom role ${cr.name}`}
                              onClick={() => setConfirmDeleteRole(cr)}
                              className="rounded border border-[#DDD4C6] bg-[#FFFCF7] p-1.5 text-[#665E59] hover:text-[#9B2C2C]"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Controls Bar: Search, Filter, Visual Coverage Progress, Role Enable/Disable All */}
                <div className="grid grid-cols-1 gap-4 rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 lg:grid-cols-12 lg:items-center">
                  <div className="flex flex-wrap items-center gap-2 lg:col-span-6">
                    <div className="relative flex-1 min-w-[200px]">
                      <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#665E59]" />
                      <input
                        value={matrixSearch}
                        onChange={(e) => setMatrixSearch(e.target.value)}
                        placeholder="Search modules or permission codes..."
                        className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] pl-8 pr-3 py-1.5 text-xs text-[#282321]"
                      />
                    </div>
                    <div className="inline-flex items-center gap-1.5">
                      <SlidersHorizontal className="h-3.5 w-3.5 text-[#665E59]" />
                      <select
                        value={matrixFilter}
                        onChange={(e) => setMatrixFilter(e.target.value as MatrixFilterMode)}
                        aria-label="Filter permissions by state"
                        className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-2.5 py-1.5 text-xs text-[#282321]"
                      >
                        <option value="all">All Permissions</option>
                        <option value="enabled">Enabled Only</option>
                        <option value="disabled">Disabled / Denied</option>
                        <option value="inherited">Inherited from Base</option>
                        <option value="overridden">Role Overrides</option>
                      </select>
                    </div>
                  </div>

                  {/* Visual-Only Coverage Indicator */}
                  <div className="space-y-1 lg:col-span-3">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-[#282321]">Visual Matrix Coverage</span>
                      <span className="font-mono font-semibold text-[#571C2C] tabular-nums">
                        {visualCoveragePercent}% ({draftEffectiveForLayer.length}/{allAssignableCodes.length})
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#F8F4ED] border border-[#DDD4C6]">
                      <div
                        className="h-full bg-[#571C2C] transition-[width] duration-300 ease-out"
                        style={{ width: `${visualCoveragePercent}%` }}
                      />
                    </div>
                    <p className="text-[10px] text-[#665E59]">
                      Display indicator only — runtime checks evaluate exact codes.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 lg:col-span-3">
                    <button
                      type="button"
                      onClick={() => setBulkCodesState(allAssignableCodes, true)}
                      className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-2.5 py-1.5 text-[11px] font-medium text-[#282321] hover:bg-[#EEE7DD]"
                    >
                      Enable All
                    </button>
                    <button
                      type="button"
                      onClick={() => setBulkCodesState(allAssignableCodes, false)}
                      className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-2.5 py-1.5 text-[11px] font-medium text-[#665E59] hover:text-[#9B2C2C]"
                    >
                      Disable All
                    </button>
                  </div>
                </div>

                {/* Unsaved Changes Bar with Live Impact Preview Trigger */}
                {hasUnsavedChanges && (
                  <div className="flex flex-col gap-3 rounded-xl border border-[#571C2C]/40 bg-[#F8F4ED] p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1">
                      <p className="text-xs font-semibold text-[#571C2C] flex items-center gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        Unsaved Changes on {currentTargetLabel}
                      </p>
                      <p className="text-[11px] text-[#665E59] font-mono tabular-nums">
                        +{layerDiff.added.length} added · -{layerDiff.removed.length} removed ·{' '}
                        {affectedMembersForLayer} active member(s) in scope
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => syncLayerDraft(selectedDeptId, matrixTarget)}
                        className="rounded-lg border border-[#DDD4C6] bg-white px-3 py-1.5 text-xs font-medium text-[#665E59]"
                      >
                        Discard Changes
                      </button>
                      <button
                        type="button"
                        onClick={() => setImpactModalOpen(true)}
                        className="rounded-lg bg-[#571C2C] px-4 py-1.5 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F]"
                      >
                        Review Impact &amp; Save
                      </button>
                    </div>
                  </div>
                )}

                {/* Legend */}
                <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#665E59]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-3 w-3 rounded border border-[#245C3E] bg-[#245C3E]" />
                    <span>Inherited from Department Base</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-3 w-3 rounded border border-[#571C2C] bg-[#571C2C]" />
                    <span>Role Override / Enabled</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-3 w-3 rounded border border-[#9B2C2C] bg-[#F5E2E0]" />
                    <span>Explicit Role Override: Denied</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Lock className="h-3 w-3 text-[#571C2C]/50" />
                    <span>Super Admin Only (Locked)</span>
                  </span>
                </div>

                {/* Granular Module Cards */}
                <div className="space-y-3">
                  {filteredSections.length === 0 ? (
                    <div className="rounded-xl border border-[#DDD4C6] p-8 text-center text-xs text-[#665E59]">
                      No permission codes match the active search or filter.
                    </div>
                  ) : (
                    filteredSections.map((sec) => {
                      const secCodes = sec.actions.map((a) => `${sec.key}.${a}`);
                      return (
                        <div
                          key={sec.key}
                          className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 space-y-3"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <h3 className="text-sm font-semibold text-[#282321]">{sec.label}</h3>
                              <p className="text-[11px] text-[#665E59]">{sec.description}</p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => setBulkCodesState(secCodes, true)}
                                className="rounded border border-[#DDD4C6] bg-[#F8F4ED] px-2 py-1 text-[11px] font-medium text-[#282321] hover:bg-[#EEE7DD]"
                              >
                                Enable Category
                              </button>
                              <button
                                type="button"
                                onClick={() => setBulkCodesState(secCodes, false)}
                                className="rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2 py-1 text-[11px] font-medium text-[#665E59] hover:text-[#9B2C2C]"
                              >
                                Clear Category
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                            {sec.visibleActions.map((act) => {
                              const code = `${sec.key}.${act}`;
                              const st = getCellState(code);
                              return (
                                <button
                                  key={code}
                                  type="button"
                                  disabled={st.locked}
                                  onClick={() => toggleMatrixPermission(code)}
                                  title={`${code} — ${st.label}`}
                                  aria-pressed={st.effective}
                                  className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors ${
                                    st.locked
                                      ? 'cursor-not-allowed border-[#DDD4C6]/70 bg-[#F8F4ED]/40 text-[#665E59]'
                                      : st.source === 'overridden_deny'
                                        ? 'border-[#9B2C2C]/45 bg-[#FBF2F1] text-[#9B2C2C]'
                                        : st.source === 'overridden_allow'
                                          ? 'border-[#571C2C] bg-[#571C2C]/10 text-[#282321]'
                                          : st.source === 'inherited'
                                            ? 'border-[#245C3E]/45 bg-[#F1F6F3] text-[#282321]'
                                            : 'border-[#DDD4C6] bg-[#F8F4ED]/50 text-[#665E59] hover:border-[#571C2C]'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <p className="font-medium truncate">
                                      {ACTION_LABELS[act] || act}
                                    </p>
                                    <p className="font-mono text-[10px] opacity-75 truncate">
                                      {st.source === 'inherited'
                                        ? 'Inherited'
                                        : st.source === 'overridden_allow'
                                          ? matrixTarget.kind === 'dept_base'
                                            ? 'Enabled'
                                            : 'Override +'
                                          : st.source === 'overridden_deny'
                                            ? 'Denied -'
                                            : st.locked
                                              ? 'Locked'
                                              : 'Off'}
                                    </p>
                                  </div>
                                  {st.locked ? (
                                    <Lock className="h-3.5 w-3.5 shrink-0 text-[#571C2C]/45" />
                                  ) : st.source === 'overridden_deny' ? (
                                    <X className="h-3.5 w-3.5 shrink-0 text-[#9B2C2C]" />
                                  ) : st.effective ? (
                                    <Check
                                      className={`h-3.5 w-3.5 shrink-0 ${
                                        st.source === 'inherited' ? 'text-[#245C3E]' : 'text-[#571C2C]'
                                      }`}
                                    />
                                  ) : (
                                    <span className="h-3.5 w-3.5 shrink-0 rounded border border-[#DDD4C6] bg-white" />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: ORGANIZATIONAL ROLES & EDITOR */}
          {activeTab === 'roles' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {roles.map((r) => (
                  <div
                    key={r.id}
                    className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="font-display text-base font-semibold text-[#282321]">
                              {r.name}
                            </h3>
                            {r.is_protected && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#571C2C]">
                                <Lock className="h-3 w-3" /> Protected
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#665E59]">
                            {r.department?.name ? `${r.department.name} · ` : 'Organization-Wide · '}
                            <span className="font-mono tabular-nums">{r.member_count ?? 0} assigned</span>
                          </p>
                        </div>
                        <StatusText status={r.status} />
                      </div>
                      <p className="text-xs text-[#665E59] leading-relaxed">{r.description}</p>
                    </div>

                    <div className="flex items-center justify-between border-t border-[#DDD4C6] pt-3">
                      <span className="text-[11px] text-[#665E59] font-mono tabular-nums">
                        {r.permissions?.includes('*')
                          ? 'Unrestricted Super Admin Authority'
                          : `${r.permissions?.length || 0} permission scopes`}
                      </span>
                      {!r.is_protected && (
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => openEditRole(r)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#571C2C] hover:underline"
                          >
                            <Edit3 className="h-3 w-3" />
                            Configure
                          </button>
                          {!r.is_system && (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRole(r)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[#9B2C2C] hover:underline"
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
              <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-5">
                <div className="space-y-1">
                  <h2 className="font-display text-base font-semibold text-[#282321] flex items-center gap-2">
                    <UserCheck className="h-4 w-4 text-[#571C2C]" />
                    Individual User Permission Exceptions
                  </h2>
                  <p className="text-xs text-[#665E59]">
                    Grant or explicitly deny specific permissions for an individual user. Explicit
                    Denial takes precedence over department defaults, roles, and temporary grants.
                  </p>
                </div>

                <form onSubmit={handleCreateException} className="space-y-3 border-b border-[#DDD4C6] pb-5">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-[#282321] mb-1">Member / User</label>
                      <select
                        value={excUserId}
                        onChange={(e) => setExcUserId(e.target.value)}
                        className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs"
                      >
                        {users.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.full_name} ({u.email})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#282321] mb-1">Scope</label>
                      <select
                        value={excDeptId}
                        onChange={(e) => setExcDeptId(e.target.value)}
                        className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs"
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
                      <label className="block text-xs font-medium text-[#282321] mb-1">Permission Code</label>
                      <select
                        value={excPermCode}
                        onChange={(e) => setExcPermCode(e.target.value)}
                        className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs font-mono"
                      >
                        {allAssignableCodes.map((code) => (
                          <option key={code} value={code}>
                            {code}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#282321] mb-1">Decision Effect</label>
                      <select
                        value={excEffect}
                        onChange={(e) => setExcEffect(e.target.value as 'allow' | 'deny')}
                        className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs"
                      >
                        <option value="allow">Allow (Explicit Exception Grant)</option>
                        <option value="deny">Deny (Explicit Override Block)</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#282321] mb-1">Reason *</label>
                    <input
                      required
                      minLength={3}
                      value={excReason}
                      onChange={(e) => setExcReason(e.target.value)}
                      placeholder="Explain why this individual override is required..."
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
                  >
                    Save Exception
                  </button>
                </form>

                <div className="space-y-2 max-h-96 overflow-y-auto">
                  {userExceptions.length === 0 ? (
                    <p className="text-xs text-[#665E59]">No individual user exceptions configured.</p>
                  ) : (
                    userExceptions.map((exc) => (
                      <div
                        key={exc.id}
                        className="flex items-start justify-between gap-3 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/60 p-3 text-xs"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <p className="font-medium text-[#282321] truncate">
                            {exc.user_profile?.full_name || exc.user_id}{' '}
                            <span className="font-mono text-[11px] text-[#571C2C]">
                              [{exc.effect.toUpperCase()}] {exc.permission_code}
                            </span>
                          </p>
                          <p className="text-[11px] text-[#665E59]">
                            {exc.department?.name || 'Global'} · {exc.reason}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveException(exc.id)}
                          aria-label="Remove exception"
                          className="text-[#9B2C2C] hover:underline shrink-0"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-5">
                <div className="space-y-1">
                  <h2 className="font-display text-base font-semibold text-[#282321] flex items-center gap-2">
                    <Clock className="h-4 w-4 text-[#571C2C]" />
                    Temporary Time-Bounded Grants
                  </h2>
                  <p className="text-xs text-[#665E59]">
                    Delegate scoped privileges for a specific window. Access automatically expires or
                    can be revoked immediately.
                  </p>
                </div>

                <form onSubmit={handleCreateTempGrant} className="space-y-3 border-b border-[#DDD4C6] pb-5">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-[#282321] mb-1">Recipient</label>
                      <select
                        value={tempUserId}
                        onChange={(e) => setTempUserId(e.target.value)}
                        className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs"
                      >
                        {users.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.full_name} ({u.email})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#282321] mb-1">Department Scope</label>
                      <select
                        value={tempDeptId}
                        onChange={(e) => setTempDeptId(e.target.value)}
                        className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs"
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
                      <label className="block text-xs font-medium text-[#282321] mb-1">Starts At</label>
                      <input
                        type="datetime-local"
                        value={tempStartsAt}
                        onChange={(e) => setTempStartsAt(e.target.value)}
                        className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#282321] mb-1">Expires At *</label>
                      <input
                        type="datetime-local"
                        required
                        value={tempExpiresAt}
                        onChange={(e) => setTempExpiresAt(e.target.value)}
                        className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#282321] mb-1">
                      Permissions ({tempPerms.length} selected)
                    </label>
                    <select
                      multiple
                      value={tempPerms}
                      onChange={(e) =>
                        setTempPerms(Array.from(e.target.selectedOptions).map((o) => o.value))
                      }
                      className="h-28 w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs font-mono"
                    >
                      {allAssignableCodes.map((code) => (
                        <option key={code} value={code}>
                          {code}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#282321] mb-1">Reason *</label>
                    <input
                      required
                      minLength={3}
                      value={tempReason}
                      onChange={(e) => setTempReason(e.target.value)}
                      placeholder="e.g. Summit QR check-in support coverage..."
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="rounded-lg bg-[#72283D] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:opacity-90 disabled:opacity-60"
                  >
                    Issue Temporary Grant
                  </button>
                </form>

                <div className="space-y-2 max-h-96 overflow-y-auto">
                  {temporaryGrants.length === 0 ? (
                    <p className="text-xs text-[#665E59]">No temporary permission grants issued.</p>
                  ) : (
                    temporaryGrants.map((g) => {
                      const expired = new Date(g.expires_at).getTime() < renderNowMs;
                      const active = !g.revoked_at && !expired;
                      return (
                        <div
                          key={g.id}
                          className="flex items-start justify-between gap-3 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/60 p-3 text-xs"
                        >
                          <div className="space-y-1 min-w-0">
                            <p className="font-medium text-[#282321]">
                              {g.user_profile?.full_name || g.user_id}{' '}
                              <span
                                className={`ml-1 font-mono text-[11px] ${
                                  g.revoked_at
                                    ? 'text-[#9B2C2C]'
                                    : expired
                                      ? 'text-[#665E59]'
                                      : 'text-[#245C3E]'
                                }`}
                              >
                                {g.revoked_at ? 'REVOKED' : expired ? 'EXPIRED' : 'ACTIVE'}
                              </span>
                            </p>
                            <p className="font-mono text-[11px] text-[#571C2C]">
                              {(g.permissions || []).join(', ')}
                            </p>
                            <p className="text-[11px] text-[#665E59] tabular-nums">
                              Expires: {new Date(g.expires_at).toLocaleString()} · {g.reason}
                            </p>
                          </div>
                          {active && (
                            <button
                              type="button"
                              onClick={() => handleRevokeTempGrant(g.id)}
                              className="rounded border border-[#9B2C2C]/40 bg-white px-2.5 py-1 text-[11px] font-medium text-[#9B2C2C] hover:bg-[#FBF2F1] shrink-0"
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
            <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#282321] mb-1">Department A</label>
                  <select
                    value={compareDeptA}
                    onChange={(e) => setCompareDeptA(e.target.value)}
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs font-medium"
                  >
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#282321] mb-1">Department B</label>
                  <select
                    value={compareDeptB}
                    onChange={(e) => setCompareDeptB(e.target.value)}
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs font-medium"
                  >
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-[#DDD4C6]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#DDD4C6] bg-[#F8F4ED] text-[#665E59]">
                    <tr>
                      <th className="px-4 py-3 font-medium">Module</th>
                      <th className="px-4 py-3 font-medium">{compA?.name || 'Department A'}</th>
                      <th className="px-4 py-3 font-medium">{compB?.name || 'Department B'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DDD4C6]">
                    {sections.map((sec) => {
                      const aActions = sec.actions.filter((a) => compAPerms.has(`${sec.key}.${a}`));
                      const bActions = sec.actions.filter((a) => compBPerms.has(`${sec.key}.${a}`));
                      const differs = aActions.join(',') !== bActions.join(',');
                      return (
                        <tr key={sec.key} className={differs ? 'bg-[#F8F4ED]/45' : 'bg-[#FFFCF7]'}>
                          <td className="px-4 py-3 font-medium text-[#282321]">{sec.label}</td>
                          <td className="px-4 py-3 font-mono text-[11px] text-[#282321]">
                            {aActions.length > 0 ? aActions.join(', ') : <span className="text-[#665E59]">None</span>}
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-[#282321]">
                            {bActions.length > 0 ? bActions.join(', ') : <span className="text-[#665E59]">None</span>}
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
            <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-4">
              <div className="space-y-1">
                <h2 className="font-display text-base font-semibold text-[#282321]">
                  Permission &amp; Governance Change History
                </h2>
                <p className="text-xs text-[#665E59]">
                  Immutable ledger of department matrix updates, department role overrides, custom
                  roles, exceptions, and temporary permission grants.
                </p>
              </div>
              <div className="divide-y divide-[#DDD4C6] rounded-xl border border-[#DDD4C6]">
                {permissionHistory.length === 0 ? (
                  <p className="p-6 text-center text-xs text-[#665E59]">
                    No permission change history recorded yet.
                  </p>
                ) : (
                  permissionHistory.map((item) => (
                    <div key={item.id} className="p-4 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-[#282321]">
                          <span className="font-mono uppercase text-[11px] text-[#571C2C] mr-2">
                            {item.target_type.replace('_', ' ')}
                          </span>
                          {item.target_label || item.target_id}
                        </span>
                        <span className="font-mono text-[11px] text-[#665E59] tabular-nums">
                          {new Date(item.created_at).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-[#665E59]">
                        By <span className="font-medium text-[#282321]">{item.actor_email}</span> —{' '}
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
              <div className="rounded-xl border border-[#571C2C]/30 bg-[#FFFCF7] p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#282321] flex items-center gap-2">
                      <Eye className="h-4 w-4 text-[#571C2C]" />
                      Read-Only Access Control Simulator
                    </h2>
                    <p className="mt-1 text-xs text-[#665E59]">
                      Inspect exact tabs, granular actions, field-level member/guest visibility, and
                      hierarchy sources for any user, role, or department without altering database
                      state.
                    </p>
                  </div>
                  <span className="font-mono text-[11px] font-semibold text-[#245C3E]">
                    READ-ONLY SANDBOX
                  </span>
                </div>

                <form onSubmit={handleRunSimulation} className="space-y-4 border-t border-[#DDD4C6] pt-4">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setSimMode('role_department')}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                        simMode === 'role_department'
                          ? 'bg-[#72283D] text-[#F8F4ED]'
                          : 'border border-[#DDD4C6] bg-[#F8F4ED] text-[#282321]'
                      }`}
                    >
                      Simulate Role + Department
                    </button>
                    <button
                      type="button"
                      onClick={() => setSimMode('user')}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                        simMode === 'user'
                          ? 'bg-[#72283D] text-[#F8F4ED]'
                          : 'border border-[#DDD4C6] bg-[#F8F4ED] text-[#282321]'
                      }`}
                    >
                      Simulate Specific User Account
                    </button>
                  </div>

                  {simMode === 'user' ? (
                    <div className="max-w-md">
                      <label className="block text-xs font-medium text-[#282321] mb-1">
                        Select User Account
                      </label>
                      <select
                        value={simUserId}
                        onChange={(e) => setSimUserId(e.target.value)}
                        className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs"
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
                        <label className="block text-xs font-medium text-[#282321] mb-1">
                          Base System Role
                        </label>
                        <select
                          value={simRole}
                          onChange={(e) => setSimRole(e.target.value as UserRoleType)}
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs"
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
                        <label className="block text-xs font-medium text-[#282321] mb-1">
                          Department(s)
                        </label>
                        <select
                          multiple
                          value={simDeptIds}
                          onChange={(e) =>
                            setSimDeptIds(Array.from(e.target.selectedOptions).map((o) => o.value))
                          }
                          className="h-24 w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs"
                        >
                          {departments.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#282321] mb-1">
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
                          className="h-24 w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs"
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
                    className="rounded-lg bg-[#571C2C] px-5 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
                  >
                    {simulating ? 'Calculating Hierarchy...' : 'Run Read-Only Simulation'}
                  </button>
                </form>
              </div>

              {simResult && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                    <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 space-y-1">
                      <p className="text-[11px] font-medium text-[#665E59]">Simulated Subject</p>
                      <p className="text-sm font-semibold text-[#282321]">
                        {simResult.subject.fullName || ROLE_LABELS[simResult.subject.role]}
                      </p>
                      <p className="text-xs text-[#665E59]">
                        Role: {ROLE_LABELS[simResult.subject.role]} ·{' '}
                        {simResult.subject.departments.map((d) => d.name).join(', ') || 'No department'}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 space-y-1">
                      <p className="text-[11px] font-medium text-[#665E59]">
                        Member Detail Dropdown Access
                      </p>
                      <p
                        className={`text-sm font-semibold flex items-center gap-1.5 ${
                          simResult.fieldVisibility.memberDetailDropdown
                            ? 'text-[#245C3E]'
                            : 'text-[#9B2C2C]'
                        }`}
                      >
                        {simResult.fieldVisibility.memberDetailDropdown ? (
                          <>
                            <ShieldCheck className="h-4 w-4" /> Authorized (Full Profile &amp; History)
                          </>
                        ) : (
                          <>
                            <ShieldBan className="h-4 w-4" /> Masked &amp; Blocked
                          </>
                        )}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 space-y-1">
                      <p className="text-[11px] font-medium text-[#665E59]">
                        Guest / Customer Directory Scope
                      </p>
                      <p className="text-sm font-semibold text-[#282321]">
                        {simResult.fieldVisibility.guestDirectoryEdit
                          ? 'Full View + Edit'
                          : simResult.fieldVisibility.guestDirectoryRead
                            ? 'Read-Only Guest Access'
                            : 'Denied (No Guest Access)'}
                      </p>
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-3">
                    <h3 className="font-display text-sm font-semibold text-[#282321]">
                      Workspace Tab Access ({simResult.tabAccess.filter((t) => t.allowed).length} of{' '}
                      {simResult.tabAccess.length} accessible)
                    </h3>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {simResult.tabAccess.map((tab) => (
                        <div
                          key={tab.key}
                          className={`rounded-lg border p-3 text-xs ${
                            tab.allowed
                              ? 'border-[#245C3E]/30 bg-[#F1F6F3]/60'
                              : 'border-[#DDD4C6] bg-[#F8F4ED]/50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-[#282321]">{tab.label}</span>
                            <span
                              className={`font-mono text-[10px] font-semibold ${
                                tab.allowed ? 'text-[#245C3E]' : 'text-[#9B2C2C]'
                              }`}
                            >
                              {tab.allowed ? 'ALLOWED' : 'BLOCKED'}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-[#665E59]">{tab.reason}</p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-3">
                    <h3 className="font-display text-sm font-semibold text-[#282321]">
                      Resolved Action Permissions &amp; Hierarchy Sources (
                      {simResult.effectivePermissions.length})
                    </h3>
                    {simResult.deniedPermissions.length > 0 && (
                      <p className="text-xs text-[#9B2C2C] font-medium">
                        Explicitly Denied: {simResult.deniedPermissions.join(', ')}
                      </p>
                    )}
                    <div className="max-h-72 overflow-y-auto divide-y divide-[#DDD4C6] rounded-lg border border-[#DDD4C6]">
                      {simResult.effectivePermissions
                        .filter((p) => p !== '*')
                        .sort()
                        .map((code) => (
                          <div
                            key={code}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                          >
                            <span className="font-mono font-medium text-[#282321]">{code}</span>
                            <span className="text-[11px] text-[#665E59]">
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

      {/* Custom Role Create/Edit Modal */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#282321]/55 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveRole}
            className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 shadow-2xl space-y-5"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-[#282321]">
                {editingRole ? `Edit Role: ${editingRole.name}` : 'Create Organizational / Department Role'}
              </h2>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="rounded-lg p-1.5 text-[#665E59] hover:bg-[#F8F4ED]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-[#282321] mb-1">Role Name *</label>
                <input
                  required
                  value={roleName}
                  onChange={(e) => setRoleName(e.target.value)}
                  placeholder="e.g. Regional Program Lead"
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm text-[#282321]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#282321] mb-1">
                  Department Association
                </label>
                <select
                  value={roleDeptId}
                  onChange={(e) => setRoleDeptId(e.target.value)}
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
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
                <label className="block text-xs font-medium text-[#282321] mb-1">Status</label>
                <select
                  value={roleStatus}
                  onChange={(e) => setRoleStatus(e.target.value as 'active' | 'inactive')}
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#282321] mb-1">Description</label>
              <input
                value={roleDesc}
                onChange={(e) => setRoleDesc(e.target.value)}
                placeholder="Describe responsibilities and authority scope..."
                className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm text-[#282321]"
              />
            </div>

            <div className="space-y-3 max-h-[45vh] overflow-y-auto pr-1">
              {sections.map((sec) => (
                <div key={sec.key} className="rounded-xl border border-[#DDD4C6] bg-[#F8F4ED]/40 p-3 space-y-2">
                  <p className="text-xs font-semibold text-[#282321]">{sec.label}</p>
                  <div className="flex flex-wrap gap-2">
                    {sec.actions.map((act) => {
                      const code = `${sec.key}.${act}`;
                      const locked = protectedPerms.has(code);
                      const checked = selectedPerms.includes(code);
                      return (
                        <button
                          key={code}
                          type="button"
                          disabled={locked}
                          onClick={() => toggleRolePerm(code)}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs ${
                            locked
                              ? 'cursor-not-allowed border-[#DDD4C6]/60 bg-white/50 text-[#665E59]'
                              : checked
                                ? 'border-[#571C2C] bg-[#571C2C] text-[#F8F4ED]'
                                : 'border-[#DDD4C6] bg-[#FFFCF7] text-[#282321]'
                          }`}
                        >
                          {locked ? <Lock className="h-3 w-3" /> : checked ? <Check className="h-3 w-3" /> : null}
                          <span>{ACTION_LABELS[act] || act}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 border-t border-[#DDD4C6] pt-3">
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="rounded-lg border border-[#DDD4C6] px-4 py-2 text-xs font-medium text-[#665E59]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-[#571C2C] px-5 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
              >
                {submitting ? 'Saving...' : editingRole ? 'Save Role Permissions' : 'Create Role'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Live Impact Preview Modal before committing Matrix Save */}
      {impactModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#282321]/60 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-[#571C2C]">Live Permission Impact Preview</p>
                <h3 className="mt-0.5 font-display text-lg font-semibold text-[#282321]">
                  {impactPreview.targetLabel}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setImpactModalOpen(false)}
                className="rounded-lg p-1.5 text-[#665E59] hover:bg-[#F8F4ED]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3 rounded-xl border border-[#DDD4C6] bg-[#F8F4ED] p-4 text-xs">
              <div>
                <p className="text-[#665E59]">Affected Members</p>
                <p className="mt-0.5 font-mono text-lg font-bold text-[#282321] tabular-nums">
                  {impactPreview.affectedMemberCount}
                </p>
              </div>
              <div>
                <p className="text-[#665E59]">Permissions Added</p>
                <p className="mt-0.5 font-mono text-lg font-bold text-[#245C3E] tabular-nums">
                  +{impactPreview.addedPermissions.length}
                </p>
              </div>
              <div>
                <p className="text-[#665E59]">Permissions Removed</p>
                <p className="mt-0.5 font-mono text-lg font-bold text-[#9B2C2C] tabular-nums">
                  -{impactPreview.removedPermissions.length}
                </p>
              </div>
            </div>

            {impactPreview.warnings.length > 0 && (
              <div className="space-y-1.5 rounded-xl border border-[#8A5618]/40 bg-[#FAF4E8] p-3.5 text-xs text-[#6E4412]">
                {impactPreview.warnings.map((w) => (
                  <p key={w} className="flex items-start gap-2">
                    <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                    <span>{w}</span>
                  </p>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
              <div className="rounded-xl border border-[#DDD4C6] bg-[#F8F4ED]/50 p-3 space-y-1.5">
                <p className="font-semibold text-[#245C3E]">
                  Added Scopes ({impactPreview.addedPermissions.length})
                </p>
                {impactPreview.addedPermissions.length === 0 ? (
                  <p className="text-[#665E59]">None</p>
                ) : (
                  <p className="font-mono text-[11px] text-[#282321] break-words">
                    {impactPreview.addedPermissions.join(', ')}
                  </p>
                )}
              </div>
              <div className="rounded-xl border border-[#DDD4C6] bg-[#F8F4ED]/50 p-3 space-y-1.5">
                <p className="font-semibold text-[#9B2C2C]">
                  Removed Scopes ({impactPreview.removedPermissions.length})
                </p>
                {impactPreview.removedPermissions.length === 0 ? (
                  <p className="text-[#665E59]">None</p>
                ) : (
                  <p className="font-mono text-[11px] text-[#282321] break-words">
                    {impactPreview.removedPermissions.join(', ')}
                  </p>
                )}
              </div>
            </div>

            {(impactPreview.tabsAdded.length > 0 || impactPreview.tabsRemoved.length > 0) && (
              <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-3.5 text-xs space-y-1">
                {impactPreview.tabsAdded.length > 0 && (
                  <p className="text-[#245C3E]">
                    <strong>Tabs Unlocked:</strong> {impactPreview.tabsAdded.join(', ')}
                  </p>
                )}
                {impactPreview.tabsRemoved.length > 0 && (
                  <p className="text-[#9B2C2C]">
                    <strong>Tabs Restricted:</strong> {impactPreview.tabsRemoved.join(', ')}
                  </p>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-[#282321] mb-1">
                Audit Log Reason (Optional)
              </label>
              <input
                value={deptReason}
                onChange={(e) => setDeptReason(e.target.value)}
                placeholder="Document why this permission matrix change is being applied..."
                className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs text-[#282321]"
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-[#DDD4C6] pt-3">
              <button
                type="button"
                onClick={() => setImpactModalOpen(false)}
                className="rounded-lg border border-[#DDD4C6] px-4 py-2 text-xs font-medium text-[#665E59]"
              >
                Keep Editing
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleConfirmSaveMatrix}
                className="rounded-lg bg-[#571C2C] px-5 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
              >
                {submitting ? 'Applying...' : 'Confirm & Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmResetDept && currentDept && (
        <ConfirmDialog
          open={confirmResetDept}
          title={`Restore Defaults: ${currentTargetLabel}`}
          description="This will reset this layer back to its official ORIVA baseline template. Individual user exceptions and temporary grants remain separate."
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
