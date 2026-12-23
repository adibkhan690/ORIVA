'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Building2,
  Calendar,
  Edit3,
  Plus,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import {
  MemberRosterPanel,
  type DirectoryDataPayload,
} from '@/components/departments/member-roster-panel';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { AutoResizeTextarea } from '@/components/ui/auto-resize-textarea';
import { StatusText } from '@/components/ui/status-text';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type { DirectorySortMode, DirectoryStatusFilter } from '@/lib/department-directory';
import type { Department, DepartmentStatus, DeptMemberDetail } from '@/lib/types';

interface DirectoryProfile {
  id: string;
  full_name: string;
  email?: string;
  membership_status?: string;
  member_code?: string | null;
}

interface DefaultRoleOption {
  id: string;
  name: string;
  slug: string;
  department_id?: string | null;
}

interface TransferHistoryItem {
  id: string;
  user_id: string;
  from_department_id: string | null;
  to_department_id: string | null;
  transfer_reason?: string;
  actor_email?: string;
  created_at: string;
}

export default function AdminDepartmentsPage() {
  const { authFetch, firebaseUser, role, hasPermission, loading: authLoading } = useAuth();
  const notify = useNotify();

  const [departments, setDepartments] = useState<Department[]>([]);
  const [directoryData, setDirectoryData] = useState<DirectoryDataPayload | null>(null);
  const [profiles, setProfiles] = useState<DirectoryProfile[]>([]);
  const [availableDefaultRoles, setAvailableDefaultRoles] = useState<DefaultRoleOption[]>([]);
  const [allowMultiDepartment, setAllowMultiDepartment] = useState(false);
  const [transferHistory, setTransferHistory] = useState<TransferHistoryItem[]>([]);
  const [selectedDeptId, setSelectedDeptId] = useState('');
  const selectedDeptIdRef = useRef('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Filters
  const [deptStatusFilter, setDeptStatusFilter] = useState<'all' | DepartmentStatus>('all');
  const [rosterSearch, setRosterSearch] = useState('');
  const [memberStatusFilter, setMemberStatusFilter] = useState<DirectoryStatusFilter>('active');
  const [memberSortBy, setMemberSortBy] = useState<DirectorySortMode>('hierarchy_name');
  const [memberPage, setMemberPage] = useState(1);

  // Create Department form (Super Admin only)
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newMandate, setNewMandate] = useState('');
  const [newHeadId, setNewHeadId] = useState('');
  const [newDefaultRoleId, setNewDefaultRoleId] = useState('');
  const [newStatus, setNewStatus] = useState<'active' | 'inactive'>('active');
  const [newPublicVisible, setNewPublicVisible] = useState(true);
  const [newDisplayOrder, setNewDisplayOrder] = useState(10);

  // Edit Department form (Super Admin only)
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editMandate, setEditMandate] = useState('');
  const [editHeadId, setEditHeadId] = useState('');
  const [editDefaultRoleId, setEditDefaultRoleId] = useState('');
  const [editStatus, setEditStatus] = useState<DepartmentStatus>('active');
  const [editPublicVisible, setEditPublicVisible] = useState(true);
  const [editDisplayOrder, setEditDisplayOrder] = useState(10);

  // Add Member form
  const [addUserId, setAddUserId] = useState('');
  const [roleTitle, setRoleTitle] = useState('Member');

  // Transfer Member modal
  const [transferTarget, setTransferTarget] = useState<DeptMemberDetail | null>(null);
  const [transferToDeptId, setTransferToDeptId] = useState('');
  const [transferRoleTitle, setTransferRoleTitle] = useState('Member');
  const [transferReason, setTransferReason] = useState('Department reassignment');

  // Confirm Dialog
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    description: string;
    impactNote?: string;
    confirmLabel: string;
    variant: 'danger' | 'warning' | 'primary';
    onConfirm: () => Promise<void>;
  } | null>(null);

  const isSuperAdmin = role === 'super_admin';
  const canAccessDeptControl =
    isSuperAdmin ||
    (hasPermission('departments.view') &&
      (hasPermission('members.details') || hasPermission('members.edit') || hasPermission('members.view')));
  const canManageRoster = isSuperAdmin || hasPermission('members.edit');

  const applyEditFields = useCallback((d: Department | null) => {
    if (!d) return;
    setEditName(d.name);
    setEditDesc(d.description);
    setEditMandate(d.mandate || '');
    setEditHeadId(d.head_user_id || '');
    setEditDefaultRoleId(d.default_role_id || '');
    setEditStatus(d.status || 'active');
    setEditPublicVisible(d.is_publicly_visible !== false);
    setEditDisplayOrder(Number(d.display_order ?? 100));
  }, []);

  const loadData = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (selectedDeptIdRef.current) qs.set('departmentId', selectedDeptIdRef.current);
      if (rosterSearch.trim()) qs.set('search', rosterSearch.trim());
      qs.set('statusFilter', memberStatusFilter);
      qs.set('sortBy', memberSortBy);
      qs.set('page', String(memberPage));
      qs.set('pageSize', '20');

      const res = await authFetch(`/api/admin/departments?${qs.toString()}`);
      if (res.ok) {
        const data = await res.json();
        const depts: Department[] = data.departments || [];
        setDepartments(depts);
        setProfiles(data.directoryProfiles || []);
        setAvailableDefaultRoles(data.availableDefaultRoles || []);
        setAllowMultiDepartment(Boolean(data.allowMultiDepartment));
        setTransferHistory(data.transferHistory || []);
        setDirectoryData(data.directoryData || null);

        const nextDept = depts.find((d) => d.id === selectedDeptIdRef.current) || depts[0] || null;
        const nextId = nextDept?.id || '';
        selectedDeptIdRef.current = nextId;
        setSelectedDeptId(nextId);
        applyEditFields(nextDept);
      }
    } catch {
      notify.error('Connection error', 'Could not load department data.');
    } finally {
      setLoading(false);
    }
  }, [authFetch, notify, applyEditFields, rosterSearch, memberStatusFilter, memberSortBy, memberPage]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && canAccessDeptControl) {
      void Promise.resolve().then(() => loadData());
    }
  }, [firebaseUser, canAccessDeptControl, loadData]);

  useOrivaRealtime(
    ['departments', 'department_members', 'memberships', 'membership_applications', 'profiles'],
    loadData,
    Boolean(firebaseUser?.emailVerified && canAccessDeptControl)
  );

  const activeDept = useMemo(
    () => departments.find((d) => d.id === selectedDeptId) || null,
    [departments, selectedDeptId]
  );

  const selectDepartment = (d: Department) => {
    selectedDeptIdRef.current = d.id;
    setSelectedDeptId(d.id);
    setMemberPage(1);
    applyEditFields(d);
  };

  const filteredDepartments = useMemo(() => {
    if (deptStatusFilter === 'all') return departments;
    return departments.filter((d) => (d.status || 'active') === deptStatusFilter);
  }, [departments, deptStatusFilter]);

  const handleCreateDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await authFetch('/api/admin/departments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_department',
          name: newName,
          description: newDesc,
          mandate: newMandate,
          headUserId: newHeadId || null,
          defaultRoleId: newDefaultRoleId || null,
          status: newStatus,
          isPubliclyVisible: newPublicVisible,
          displayOrder: Number(newDisplayOrder) || 100,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Could not create department', data.error || 'Please check your input.');
        return;
      }
      notify.success('Department created successfully', `${newName} is now part of ORIVA.`);
      setNewName('');
      setNewDesc('');
      setNewMandate('');
      setNewHeadId('');
      setNewDefaultRoleId('');
      setNewStatus('active');
      setNewPublicVisible(true);
      setNewDisplayOrder(10);
      setShowCreate(false);
      if (data.department?.id) {
        selectedDeptIdRef.current = data.department.id;
      }
      await loadData();
    } catch {
      notify.error('Network connection error', 'Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDept) return;
    setSubmitting(true);
    try {
      const res = await authFetch('/api/admin/departments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_department',
          departmentId: activeDept.id,
          name: editName,
          description: editDesc,
          mandate: editMandate,
          headUserId: editHeadId || null,
          defaultRoleId: editDefaultRoleId || null,
          status: editStatus,
          isPubliclyVisible: editPublicVisible,
          displayOrder: Number(editDisplayOrder) || 100,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Update failed', data.error || 'Could not save department updates.');
        return;
      }
      notify.success('Department information updated', `Saved changes to ${editName}.`);
      await loadData();
    } catch {
      notify.error('Network connection error', 'Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addUserId || !selectedDeptId) return;
    setSubmitting(true);
    try {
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
      const data = await res.json();
      if (!res.ok) {
        notify.error('Assignment failed', data.error || 'Could not assign member.');
        return;
      }
      notify.success('Member assigned', 'Department roster and active counts updated automatically.');
      setAddUserId('');
      await loadData();
    } catch {
      notify.error('Network connection error', 'Unable to assign member.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTransferMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferTarget || !transferToDeptId) return;
    setSubmitting(true);
    try {
      const res = await authFetch('/api/admin/departments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'transfer_member',
          fromDepartmentId: transferTarget.department_id,
          toDepartmentId: transferToDeptId,
          userId: transferTarget.user_id,
          roleTitle: transferRoleTitle,
          transferReason: transferReason.trim() || 'Department transfer',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Transfer failed', data.error || 'Could not transfer member.');
        return;
      }
      notify.success(
        'Member transferred',
        'Both source and destination department member counts updated.'
      );
      setTransferTarget(null);
      setTransferReason('Department reassignment');
      await loadData();
    } catch {
      notify.error('Network connection error', 'Unable to transfer member.');
    } finally {
      setSubmitting(false);
    }
  };

  const promptRemoveMember = (member: DeptMemberDetail) => {
    setConfirmState({
      open: true,
      title: 'Remove Member from Department',
      description: `Remove ${member.profile.full_name || member.user_id} from ${activeDept?.name}?`,
      impactNote:
        'Removing this placement immediately updates the active verified member count for this department.',
      confirmLabel: 'Remove Member',
      variant: 'danger',
      onConfirm: async () => {
        const res = await authFetch('/api/admin/departments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'remove_member',
            departmentId: selectedDeptId,
            userId: member.user_id,
          }),
        });
        if (res.ok) {
          notify.success('Member removed', 'Department member count updated.');
          await loadData();
        } else {
          const data = await res.json();
          notify.error('Removal failed', data.error || 'Could not remove member.');
        }
      },
    });
  };

  const promptArchiveDept = (dept: Department) => {
    setConfirmState({
      open: true,
      title: `Archive ${dept.name}`,
      description: `Archive this department to preserve historical records while removing it from active operations?`,
      impactNote: 'Historical tasks, events, and audit trail records will remain intact.',
      confirmLabel: 'Archive Department',
      variant: 'warning',
      onConfirm: async () => {
        const res = await authFetch('/api/admin/departments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'archive_department', departmentId: dept.id }),
        });
        const data = await res.json();
        if (res.ok) {
          notify.success('Department archived', `${dept.name} has been archived.`);
          await loadData();
        } else {
          notify.error('Archive failed', data.error || 'Unable to archive department.');
        }
      },
    });
  };

  const promptDeleteDept = (dept: Department) => {
    setConfirmState({
      open: true,
      title: `Delete ${dept.name}`,
      description: `Permanently delete "${dept.name}"? Only departments without historical records can be deleted.`,
      impactNote: 'If members, tasks, or events exist, deletion is blocked and archiving is recommended.',
      confirmLabel: 'Delete Permanently',
      variant: 'danger',
      onConfirm: async () => {
        const res = await authFetch('/api/admin/departments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'delete_department', departmentId: dept.id }),
        });
        const data = await res.json();
        if (res.ok) {
          notify.success('Department deleted', `${dept.name} was removed.`);
          selectedDeptIdRef.current = '';
          setSelectedDeptId('');
          await loadData();
        } else {
          notify.warning('Deletion blocked', data.error || 'Archive instead to preserve history.');
        }
      },
    });
  };

  return (
    <WorkspaceShell title="Department Management" breadcrumb="ORIVA / Admin / Departments">
      {!authLoading && !canAccessDeptControl ? (
        <AccessDeniedPanel message="Department management and detailed member directories are restricted to the Super Admin and authorized HR administrators." />
      ) : loading && canAccessDeptControl ? (
        <div className="h-64 oriva-skeleton rounded-xl border border-[#DDD4C6] bg-[#FFFCF7]" />
      ) : (
        <div className="space-y-6">
          {/* Header Toolbar */}
          <div className="flex flex-col gap-4 rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-[#571C2C]">
                <ShieldCheck className="h-4 w-4" />
                <span>
                  {isSuperAdmin
                    ? 'Super Admin Departmental Control'
                    : 'Department Directory & Roster Control'}
                </span>
              </div>
              <p className="mt-1 text-xs text-[#665E59]">
                Members are ranked by department leadership hierarchy and verified membership status without duplicates.{' '}
                <span className="font-medium text-[#571C2C]">
                  Placement Policy: {allowMultiDepartment ? 'Multi-Department Enabled' : 'Single Primary Department'}
                </span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={deptStatusFilter}
                onChange={(e) => setDeptStatusFilter(e.target.value as 'all' | DepartmentStatus)}
                className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs text-[#282321]"
              >
                <option value="all">All Statuses ({departments.length})</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
                <option value="archived">Archived</option>
              </select>
              {isSuperAdmin && (
                <button
                  type="button"
                  onClick={() => setShowCreate((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {showCreate ? 'Close Form' : 'New Department'}
                </button>
              )}
            </div>
          </div>

          {/* Create Department Form (Super Admin Only) */}
          {showCreate && isSuperAdmin && (
            <form
              onSubmit={handleCreateDepartment}
              className="rounded-xl border border-[#571C2C]/30 bg-[#FFFCF7] p-6 space-y-4"
            >
              <h2 className="font-display text-lg font-semibold text-[#282321]">
                Create New Department
              </h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#282321] mb-1">
                    Department Name *
                  </label>
                  <input
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="e.g. Institutional Strategy & Policy"
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm text-[#282321]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#282321] mb-1">
                      Initial Status
                    </label>
                    <select
                      value={newStatus}
                      onChange={(e) => setNewStatus(e.target.value as 'active' | 'inactive')}
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                    >
                      <option value="active">Active</option>
                      <option value="inactive">Inactive</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#282321] mb-1">
                      Department Head
                    </label>
                    <select
                      value={newHeadId}
                      onChange={(e) => setNewHeadId(e.target.value)}
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                    >
                      <option value="">Unassigned</option>
                      {profiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.full_name || p.email}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-[#282321] mb-1">
                      Display Order
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={999}
                      value={newDisplayOrder}
                      onChange={(e) => setNewDisplayOrder(Number(e.target.value) || 1)}
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm tabular-nums"
                    />
                  </div>
                  <div className="flex items-end pb-1.5">
                    <label className="flex items-center gap-2 text-xs font-medium text-[#282321] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newPublicVisible}
                        onChange={(e) => setNewPublicVisible(e.target.checked)}
                        className="accent-[#571C2C]"
                      />
                      <span>Visible on Public Website &amp; Overview</span>
                    </label>
                  </div>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-[#282321] mb-1">
                    Default Entry Role (Assigned on Approval / Placement)
                  </label>
                  <select
                    value={newDefaultRoleId}
                    onChange={(e) => setNewDefaultRoleId(e.target.value)}
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                  >
                    <option value="">None (Standard Member Access Only)</option>
                    {availableDefaultRoles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#282321] mb-1">
                    Description *
                  </label>
                  <AutoResizeTextarea
                    required
                    minRows={3}
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    placeholder="Summarize the department's mandate, operational focus, and member responsibilities..."
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm text-[#282321] placeholder:text-[#665E59]/65"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#282321] mb-1">
                    Objectives &amp; Mandate
                  </label>
                  <AutoResizeTextarea
                    minRows={3}
                    value={newMandate}
                    onChange={(e) => setNewMandate(e.target.value)}
                    placeholder="List measurable deliverables, standards, or quarterly initiatives..."
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm text-[#282321] placeholder:text-[#665E59]/65"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="rounded-lg border border-[#DDD4C6] px-4 py-2 text-xs font-medium text-[#665E59]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-[#571C2C] px-5 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
                >
                  {submitting ? 'Creating...' : 'Create Department'}
                </button>
              </div>
            </form>
          )}

          {/* Preserved Department Overview Selection Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {filteredDepartments.map((d) => {
              const isSelected = d.id === selectedDeptId;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => selectDepartment(d)}
                  className={`text-left rounded-xl border p-4 transition-colors duration-150 space-y-3 ${
                    isSelected
                      ? 'border-[#571C2C] bg-[#FFFCF7] ring-1 ring-[#571C2C]/40 shadow-sm'
                      : 'border-[#DDD4C6] bg-[#FFFCF7] hover:border-[#571C2C]/50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-display text-sm font-semibold text-[#282321] truncate">
                        {d.name}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#665E59]">
                        {d.is_core ? 'Core Founding Dept' : 'Custom Dept'}
                        {d.is_publicly_visible === false ? ' · Hidden on public site' : ''}
                      </p>
                    </div>
                    <StatusText status={d.status || 'active'} />
                  </div>

                  <div className="grid grid-cols-2 gap-2 border-t border-[#DDD4C6] pt-3">
                    <div>
                      <p className="text-[11px] text-[#665E59]">Active Members</p>
                      <p className="font-mono text-lg font-bold text-[#571C2C] tabular-nums">
                        {d.member_count ?? 0}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#665E59]">Pending Apps</p>
                      <p className="font-mono text-lg font-semibold text-[#282321] tabular-nums">
                        {d.pending_assignments_count ?? 0}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-1 text-[11px] text-[#665E59] border-t border-[#DDD4C6] pt-2.5">
                    <p className="flex items-center gap-1.5 truncate">
                      <UserCheck className="h-3 w-3 shrink-0 text-[#9C4E39]" />
                      <span className="truncate">
                        Head: {d.head_profile?.full_name || 'Unassigned'}
                      </span>
                    </p>
                    <p className="flex items-center gap-1.5">
                      <Calendar className="h-3 w-3 shrink-0 text-[#C5A36B]" />
                      <span>Created {new Date(d.created_at).toLocaleDateString()}</span>
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {activeDept && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Left column: Structural edits (Super Admin only) & Roster Assignment */}
              {(isSuperAdmin || canManageRoster) && (
                <div className="space-y-6 lg:col-span-5">
                  {isSuperAdmin ? (
                    <form
                      onSubmit={handleUpdateDepartment}
                      className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Edit3 className="h-4 w-4 text-[#571C2C]" />
                          <h2 className="font-display text-base font-semibold text-[#282321]">
                            Edit Department Profile
                          </h2>
                        </div>
                        {!activeDept.is_core && (
                          <div className="flex items-center gap-1.5">
                            {activeDept.status !== 'archived' && (
                              <button
                                type="button"
                                onClick={() => promptArchiveDept(activeDept)}
                                title="Archive department"
                                className="inline-flex items-center gap-1 rounded-md border border-[#DDD4C6] px-2.5 py-1 text-[11px] font-medium text-[#665E59] hover:text-[#282321]"
                              >
                                <Archive className="h-3 w-3" />
                                Archive
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => promptDeleteDept(activeDept)}
                              title="Delete department"
                              className="inline-flex items-center gap-1 rounded-md border border-[#9B2C2C]/30 px-2.5 py-1 text-[11px] font-medium text-[#9B2C2C] hover:bg-[#FBF2F1]"
                            >
                              <Trash2 className="h-3 w-3" />
                              Delete
                            </button>
                          </div>
                        )}
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#282321] mb-1">
                          Department Name
                        </label>
                        <input
                          required
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm text-[#282321]"
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block text-xs font-medium text-[#282321] mb-1">
                            Status
                          </label>
                          <select
                            value={editStatus}
                            onChange={(e) => setEditStatus(e.target.value as DepartmentStatus)}
                            className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                          >
                            <option value="active">Active</option>
                            <option value="inactive">Inactive</option>
                            {!activeDept.is_core && <option value="archived">Archived</option>}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-[#282321] mb-1">
                            Department Head
                          </label>
                          <select
                            value={editHeadId}
                            onChange={(e) => setEditHeadId(e.target.value)}
                            className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                          >
                            <option value="">Unassigned</option>
                            {profiles.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.full_name || p.email}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="block text-xs font-medium text-[#282321] mb-1">
                            Display Order
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={999}
                            value={editDisplayOrder}
                            onChange={(e) => setEditDisplayOrder(Number(e.target.value) || 1)}
                            className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm tabular-nums"
                          />
                        </div>
                        <div className="flex items-end pb-1.5">
                          <label className="flex items-center gap-2 text-xs font-medium text-[#282321] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={editPublicVisible}
                              onChange={(e) => setEditPublicVisible(e.target.checked)}
                              className="accent-[#571C2C]"
                            />
                            <span>Show on Public Website</span>
                          </label>
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#282321] mb-1">
                          Default Entry Role
                        </label>
                        <select
                          value={editDefaultRoleId}
                          onChange={(e) => setEditDefaultRoleId(e.target.value)}
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                        >
                          <option value="">None (Standard Member Access Only)</option>
                          {availableDefaultRoles.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name}
                            </option>
                          ))}
                        </select>
                        <p className="mt-1 text-[11px] text-[#665E59]">
                          Automatically assigned when a candidate is approved or transferred into this department; never elevates to Super Admin.
                        </p>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#282321] mb-1">
                          Description
                        </label>
                        <AutoResizeTextarea
                          required
                          minRows={3}
                          value={editDesc}
                          onChange={(e) => setEditDesc(e.target.value)}
                          placeholder="Publicly displayed overview of this department's focus..."
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm text-[#282321]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#282321] mb-1">
                          Objectives &amp; Mandate
                        </label>
                        <AutoResizeTextarea
                          minRows={3}
                          value={editMandate}
                          onChange={(e) => setEditMandate(e.target.value)}
                          placeholder="Departmental charter, quarterly deliverables, and key metrics..."
                          className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm text-[#282321]"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={submitting}
                        className="w-full rounded-lg bg-[#571C2C] px-4 py-2.5 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
                      >
                        {submitting ? 'Saving Changes...' : 'Save Department Updates'}
                      </button>
                    </form>
                  ) : (
                    <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-2">
                      <h2 className="font-display text-base font-semibold text-[#282321]">
                        {activeDept.name} Profile
                      </h2>
                      <p className="text-xs text-[#665E59]">{activeDept.description}</p>
                      {activeDept.mandate && (
                        <p className="text-xs text-[#282321] border-t border-[#DDD4C6] pt-2">
                          <strong className="text-[#571C2C]">Mandate:</strong> {activeDept.mandate}
                        </p>
                      )}
                      <p className="text-[11px] text-[#665E59] pt-1">
                        Structural department edits and head assignments are reserved for Super Admin.
                      </p>
                    </div>
                  )}

                  {canManageRoster && (
                    <form
                      onSubmit={handleAddMember}
                      className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4"
                    >
                      <div className="flex items-center gap-2">
                        <Building2 className="h-4 w-4 text-[#571C2C]" />
                        <h2 className="font-display text-base font-semibold text-[#282321]">
                          Assign Verified User to {activeDept.name}
                        </h2>
                      </div>
                      <select
                        required
                        value={addUserId}
                        onChange={(e) => setAddUserId(e.target.value)}
                        className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                      >
                        <option value="">Select verified user...</option>
                        {profiles.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.full_name || p.email}{' '}
                            {p.membership_status === 'active'
                              ? `(${p.member_code || 'Active Member'})`
                              : '(Not yet active member)'}
                          </option>
                        ))}
                      </select>
                      <input
                        required
                        value={roleTitle}
                        onChange={(e) => setRoleTitle(e.target.value)}
                        placeholder="Role title (e.g. Deputy Head, Coordinator, Member)"
                        className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                      />
                      <button
                        type="submit"
                        disabled={submitting}
                        className="rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
                      >
                        Assign to Department
                      </button>
                    </form>
                  )}
                </div>
              )}

              {/* Right column: Ordered Roster + Authorized Member Detail Dropdown + Pagination */}
              <div className={isSuperAdmin || canManageRoster ? 'lg:col-span-7' : 'lg:col-span-12'}>
                <MemberRosterPanel
                  departmentName={activeDept.name}
                  activeCount={activeDept.member_count ?? 0}
                  pendingAppsCount={activeDept.pending_assignments_count ?? 0}
                  completedTasksCount={activeDept.completed_tasks_count ?? 0}
                  totalTasksCount={activeDept.total_tasks_count ?? 0}
                  directoryData={directoryData}
                  search={rosterSearch}
                  onSearchChange={(val) => {
                    setRosterSearch(val);
                    setMemberPage(1);
                  }}
                  statusFilter={memberStatusFilter}
                  onStatusFilterChange={(val) => {
                    setMemberStatusFilter(val);
                    setMemberPage(1);
                  }}
                  sortBy={memberSortBy}
                  onSortByChange={(val) => {
                    setMemberSortBy(val);
                    setMemberPage(1);
                  }}
                  onPageChange={(nextPage) => setMemberPage(nextPage)}
                  canManageRoster={canManageRoster}
                  onTransferMember={(m) => {
                    setTransferTarget(m);
                    const alt = departments.find((d) => d.id !== m.department_id && d.status !== 'archived');
                    setTransferToDeptId(alt?.id || '');
                    setTransferRoleTitle(m.role_title);
                    setTransferReason('Department reassignment');
                  }}
                  onRemoveMember={promptRemoveMember}
                />
              </div>
            </div>
          )}

          {transferHistory.length > 0 && (
            <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold text-[#282321]">
                  Recent Department Transfers
                </h2>
                <span className="text-xs text-[#665E59] tabular-nums">
                  Last {Math.min(10, transferHistory.length)} recorded transfers
                </span>
              </div>
              <div className="divide-y divide-[#DDD4C6]">
                {transferHistory.slice(0, 10).map((th) => {
                  const fromName =
                    departments.find((d) => d.id === th.from_department_id)?.name || 'Previous Dept';
                  const toName =
                    departments.find((d) => d.id === th.to_department_id)?.name || 'Target Dept';
                  const personName =
                    profiles.find((p) => p.id === th.user_id)?.full_name || th.user_id;
                  return (
                    <div key={th.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                      <div>
                        <p className="font-medium text-[#282321]">
                          {personName}: {fromName} &rarr; {toName}
                        </p>
                        {th.transfer_reason && (
                          <p className="text-[#665E59]">{th.transfer_reason}</p>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-[#665E59] tabular-nums">
                        {new Date(th.created_at).toLocaleString()} {th.actor_email ? `· ${th.actor_email}` : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Transfer Member Modal */}
      {transferTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#282321]/55 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleTransferMember}
            className="w-full max-w-md rounded-2xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 shadow-2xl space-y-4"
          >
            <h3 className="font-display text-lg font-semibold text-[#282321]">
              Transfer Department Member
            </h3>
            <p className="text-xs text-[#665E59]">
              Moving <strong>{transferTarget.profile.full_name || transferTarget.user_id}</strong> out
              of <strong>{activeDept?.name}</strong> automatically updates member counts for both departments.
            </p>
            <div>
              <label className="block text-xs font-medium text-[#282321] mb-1">
                Destination Department
              </label>
              <select
                required
                value={transferToDeptId}
                onChange={(e) => setTransferToDeptId(e.target.value)}
                className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
              >
                <option value="">Select department...</option>
                {departments
                  .filter((d) => d.id !== transferTarget.department_id && d.status !== 'archived')
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#282321] mb-1">
                Role Title in New Department
              </label>
              <input
                required
                value={transferRoleTitle}
                onChange={(e) => setTransferRoleTitle(e.target.value)}
                className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#282321] mb-1">
                Transfer Reason (Audit Trail)
              </label>
              <input
                required
                value={transferReason}
                onChange={(e) => setTransferReason(e.target.value)}
                placeholder="Reason for transferring member..."
                className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setTransferTarget(null)}
                className="rounded-lg border border-[#DDD4C6] px-4 py-2 text-xs font-medium text-[#665E59]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
              >
                {submitting ? 'Transferring...' : 'Confirm Transfer'}
              </button>
            </div>
          </form>
        </div>
      )}

      {confirmState && (
        <ConfirmDialog
          open={confirmState.open}
          title={confirmState.title}
          description={confirmState.description}
          impactNote={confirmState.impactNote}
          confirmLabel={confirmState.confirmLabel}
          variant={confirmState.variant}
          onConfirm={confirmState.onConfirm}
          onClose={() => setConfirmState(null)}
        />
      )}
    </WorkspaceShell>
  );
}
