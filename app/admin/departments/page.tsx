'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowRightLeft,
  Building2,
  Calendar,
  Edit3,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { StatusText } from '@/components/ui/status-text';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type { Department, DepartmentStatus } from '@/lib/types';

interface DeptMember {
  id: string;
  department_id: string;
  user_id: string;
  role_title: string;
  membership_status?: string;
  member_code?: string | null;
  is_counted_active?: boolean;
  profile?: {
    id: string;
    full_name: string;
    email: string;
    email_verified?: boolean;
    account_status?: string;
  };
}

interface DirectoryProfile {
  id: string;
  full_name: string;
  email: string;
  membership_status?: string;
  member_code?: string | null;
}

export default function AdminDepartmentsPage() {
  const { authFetch, firebaseUser, role, loading: authLoading } = useAuth();
  const notify = useNotify();

  const [departments, setDepartments] = useState<Department[]>([]);
  const [members, setMembers] = useState<DeptMember[]>([]);
  const [profiles, setProfiles] = useState<DirectoryProfile[]>([]);
  const [selectedDeptId, setSelectedDeptId] = useState('');
  const selectedDeptIdRef = useRef('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Filters
  const [statusFilter, setStatusFilter] = useState<'all' | DepartmentStatus>('all');
  const [rosterSearch, setRosterSearch] = useState('');

  // Create Department form
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newMandate, setNewMandate] = useState('');
  const [newHeadId, setNewHeadId] = useState('');
  const [newStatus, setNewStatus] = useState<'active' | 'inactive'>('active');

  // Edit Department form
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editMandate, setEditMandate] = useState('');
  const [editHeadId, setEditHeadId] = useState('');
  const [editStatus, setEditStatus] = useState<DepartmentStatus>('active');

  // Add Member form
  const [addUserId, setAddUserId] = useState('');
  const [roleTitle, setRoleTitle] = useState('Member');

  // Transfer Member modal
  const [transferTarget, setTransferTarget] = useState<DeptMember | null>(null);
  const [transferToDeptId, setTransferToDeptId] = useState('');
  const [transferRoleTitle, setTransferRoleTitle] = useState('Member');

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

  const applyEditFields = useCallback((d: Department | null) => {
    if (!d) return;
    setEditName(d.name);
    setEditDesc(d.description);
    setEditMandate(d.mandate || '');
    setEditHeadId(d.head_user_id || '');
    setEditStatus(d.status || 'active');
  }, []);

  const loadData = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/departments');
      if (res.ok) {
        const data = await res.json();
        const depts: Department[] = data.departments || [];
        setDepartments(depts);
        setMembers(data.departmentMembers || []);
        setProfiles(data.directoryProfiles || []);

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
  }, [authFetch, notify, applyEditFields]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && isSuperAdmin) {
      void Promise.resolve().then(() => loadData());
    }
  }, [firebaseUser, isSuperAdmin, loadData]);

  useOrivaRealtime(
    ['departments', 'department_members', 'memberships', 'membership_applications', 'profiles'],
    loadData,
    Boolean(firebaseUser?.emailVerified && isSuperAdmin)
  );

  const activeDept = useMemo(
    () => departments.find((d) => d.id === selectedDeptId) || null,
    [departments, selectedDeptId]
  );

  const selectDepartment = (d: Department) => {
    selectedDeptIdRef.current = d.id;
    setSelectedDeptId(d.id);
    applyEditFields(d);
  };

  const filteredDepartments = useMemo(() => {
    if (statusFilter === 'all') return departments;
    return departments.filter((d) => (d.status || 'active') === statusFilter);
  }, [departments, statusFilter]);

  const deptRoster = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    return members
      .filter((m) => m.department_id === selectedDeptId)
      .filter((m) => {
        if (!q) return true;
        return (
          (m.profile?.full_name || '').toLowerCase().includes(q) ||
          (m.profile?.email || '').toLowerCase().includes(q) ||
          m.role_title.toLowerCase().includes(q) ||
          (m.member_code || '').toLowerCase().includes(q)
        );
      });
  }, [members, selectedDeptId, rosterSearch]);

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
          status: newStatus,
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
      setNewStatus('active');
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
          status: editStatus,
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
      await loadData();
    } catch {
      notify.error('Network connection error', 'Unable to transfer member.');
    } finally {
      setSubmitting(false);
    }
  };

  const promptRemoveMember = (member: DeptMember) => {
    setConfirmState({
      open: true,
      title: 'Remove Member from Department',
      description: `Remove ${member.profile?.full_name || member.user_id} from ${activeDept?.name}?`,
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
      {!authLoading && !isSuperAdmin ? (
        <AccessDeniedPanel message="Department creation, structural editing, archiving, and head assignments are restricted exclusively to the Super Admin." />
      ) : loading && isSuperAdmin ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#E3D4B7] bg-[#FFFDF8]" />
      ) : (
        <div className="space-y-6">
          {/* Header Toolbar */}
          <div className="flex flex-col gap-4 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-[#8A112C]">
                <ShieldCheck className="h-4 w-4" />
                <span>Super Admin Departmental Control</span>
              </div>
              <p className="mt-1 text-xs text-[#5E514F]">
                Active member counts calculate verified, active members automatically with zero duplicate counting.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | DepartmentStatus)}
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs text-[#1E1617]"
              >
                <option value="all">All Statuses ({departments.length})</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
                <option value="archived">Archived</option>
              </select>
              <button
                type="button"
                onClick={() => setShowCreate((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21]"
              >
                <Plus className="h-3.5 w-3.5" />
                {showCreate ? 'Close Form' : 'New Department'}
              </button>
            </div>
          </div>

          {/* Create Department Form */}
          {showCreate && (
            <form
              onSubmit={handleCreateDepartment}
              className="rounded-xl border border-[#8A112C]/30 bg-[#FFFDF8] p-6 space-y-4"
            >
              <h2 className="font-display text-lg font-semibold text-[#1E1617]">
                Create New Department
              </h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#1E1617] mb-1">
                    Department Name *
                  </label>
                  <input
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="e.g. Institutional Strategy & Policy"
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm text-[#1E1617]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#1E1617] mb-1">
                      Initial Status
                    </label>
                    <select
                      value={newStatus}
                      onChange={(e) => setNewStatus(e.target.value as 'active' | 'inactive')}
                      className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                    >
                      <option value="active">Active</option>
                      <option value="inactive">Inactive</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#1E1617] mb-1">
                      Department Head
                    </label>
                    <select
                      value={newHeadId}
                      onChange={(e) => setNewHeadId(e.target.value)}
                      className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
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
              </div>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#1E1617] mb-1">
                    Description *
                  </label>
                  <textarea
                    required
                    rows={3}
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    placeholder="Describe the department's scope and responsibilities..."
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm text-[#1E1617]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#1E1617] mb-1">
                    Objectives & Mandate
                  </label>
                  <textarea
                    rows={3}
                    value={newMandate}
                    onChange={(e) => setNewMandate(e.target.value)}
                    placeholder="Key institutional objectives and deliverables..."
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm text-[#1E1617]"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="rounded-lg border border-[#E3D4B7] px-4 py-2 text-xs font-medium text-[#5E514F]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-[#8A112C] px-5 py-2 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
                >
                  {submitting ? 'Creating...' : 'Create Department'}
                </button>
              </div>
            </form>
          )}

          {/* Department Overview Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {filteredDepartments.map((d) => {
              const isSelected = d.id === selectedDeptId;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => selectDepartment(d)}
                  className={`text-left rounded-xl border p-4 transition-all space-y-3 ${
                    isSelected
                      ? 'border-[#8A112C] bg-[#FFFDF8] ring-1 ring-[#8A112C]/40 shadow-sm'
                      : 'border-[#E3D4B7] bg-[#FFFDF8] hover:border-[#8A112C]/50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-display text-sm font-semibold text-[#1E1617] truncate">
                        {d.name}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#5E514F]">
                        {d.is_core ? 'Core Founding Dept' : 'Custom Dept'}
                      </p>
                    </div>
                    <StatusText status={d.status || 'active'} />
                  </div>

                  <div className="grid grid-cols-2 gap-2 border-t border-[#E3D4B7] pt-3">
                    <div>
                      <p className="text-[11px] text-[#5E514F]">Active Members</p>
                      <p className="font-mono text-lg font-bold text-[#8A112C] tabular-nums">
                        {d.member_count ?? 0}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#5E514F]">Pending Apps</p>
                      <p className="font-mono text-lg font-semibold text-[#1E1617] tabular-nums">
                        {d.pending_assignments_count ?? 0}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-1 text-[11px] text-[#5E514F] border-t border-[#E3D4B7] pt-2.5">
                    <p className="flex items-center gap-1.5 truncate">
                      <UserCheck className="h-3 w-3 shrink-0 text-[#D05D48]" />
                      <span className="truncate">
                        Head: {d.head_profile?.full_name || 'Unassigned'}
                      </span>
                    </p>
                    <p className="flex items-center gap-1.5">
                      <Calendar className="h-3 w-3 shrink-0 text-[#D29F58]" />
                      <span>Created {new Date(d.created_at).toLocaleDateString()}</span>
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {activeDept && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Left column: Edit Department & Add Member */}
              <div className="space-y-6 lg:col-span-5">
                <form
                  onSubmit={handleUpdateDepartment}
                  className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Edit3 className="h-4 w-4 text-[#8A112C]" />
                      <h2 className="font-display text-base font-semibold text-[#1E1617]">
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
                            className="inline-flex items-center gap-1 rounded-md border border-[#E3D4B7] px-2.5 py-1 text-[11px] font-medium text-[#5E514F] hover:text-[#1E1617]"
                          >
                            <Archive className="h-3 w-3" />
                            Archive
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => promptDeleteDept(activeDept)}
                          title="Delete department"
                          className="inline-flex items-center gap-1 rounded-md border border-[#B91C1C]/30 px-2.5 py-1 text-[11px] font-medium text-[#B91C1C] hover:bg-[#FEF2F2]"
                        >
                          <Trash2 className="h-3 w-3" />
                          Delete
                        </button>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#1E1617] mb-1">
                      Department Name
                    </label>
                    <input
                      required
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm text-[#1E1617]"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-[#1E1617] mb-1">
                        Status
                      </label>
                      <select
                        value={editStatus}
                        onChange={(e) => setEditStatus(e.target.value as DepartmentStatus)}
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                      >
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                        {!activeDept.is_core && <option value="archived">Archived</option>}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#1E1617] mb-1">
                        Department Head
                      </label>
                      <select
                        value={editHeadId}
                        onChange={(e) => setEditHeadId(e.target.value)}
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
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

                  <div>
                    <label className="block text-xs font-medium text-[#1E1617] mb-1">
                      Description
                    </label>
                    <textarea
                      required
                      rows={3}
                      value={editDesc}
                      onChange={(e) => setEditDesc(e.target.value)}
                      className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm text-[#1E1617]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#1E1617] mb-1">
                      Objectives & Mandate
                    </label>
                    <textarea
                      rows={3}
                      value={editMandate}
                      onChange={(e) => setEditMandate(e.target.value)}
                      className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm text-[#1E1617]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full rounded-lg bg-[#8A112C] px-4 py-2.5 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
                  >
                    {submitting ? 'Saving Changes...' : 'Save Department Updates'}
                  </button>
                </form>

                <form
                  onSubmit={handleAddMember}
                  className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-4"
                >
                  <div className="flex items-center gap-2">
                    <Building2 className="h-4 w-4 text-[#8A112C]" />
                    <h2 className="font-display text-base font-semibold text-[#1E1617]">
                      Assign Verified User to {activeDept.name}
                    </h2>
                  </div>
                  <select
                    required
                    value={addUserId}
                    onChange={(e) => setAddUserId(e.target.value)}
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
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
                    placeholder="Role title (e.g. Analyst, Coordinator)"
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                  />
                  <button
                    type="submit"
                    disabled={submitting}
                    className="rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
                  >
                    Assign to Department
                  </button>
                </form>
              </div>

              {/* Right column: Automatic Roster & Stats */}
              <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-5 lg:col-span-7">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#1E1617] flex items-center gap-2">
                      <Users className="h-4 w-4 text-[#8A112C]" />
                      {activeDept.name} Roster
                    </h2>
                    <p className="mt-0.5 text-xs text-[#5E514F]">
                      Counted Active Verified Members:{' '}
                      <strong className="text-[#8A112C] tabular-nums">
                        {activeDept.member_count ?? 0}
                      </strong>{' '}
                      · Total Placed Records:{' '}
                      <span className="tabular-nums">{deptRoster.length}</span>
                    </p>
                  </div>
                  <div className="relative w-full sm:w-56">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#5E514F]" />
                    <input
                      value={rosterSearch}
                      onChange={(e) => setRosterSearch(e.target.value)}
                      placeholder="Filter roster..."
                      className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] pl-8 pr-3 py-1.5 text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-3 text-center">
                  <div>
                    <p className="text-[11px] text-[#5E514F]">Active Verified</p>
                    <p className="font-mono text-base font-bold text-[#8A112C] tabular-nums">
                      {activeDept.member_count ?? 0}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#5E514F]">Pending Apps</p>
                    <p className="font-mono text-base font-semibold text-[#1E1617] tabular-nums">
                      {activeDept.pending_assignments_count ?? 0}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#5E514F]">Dept Tasks Done</p>
                    <p className="font-mono text-base font-semibold text-[#1E1617] tabular-nums">
                      {activeDept.completed_tasks_count ?? 0}/{activeDept.total_tasks_count ?? 0}
                    </p>
                  </div>
                </div>

                {deptRoster.length === 0 ? (
                  <p className="text-sm text-[#5E514F] py-6 text-center">
                    No members match the current filter in this department.
                  </p>
                ) : (
                  <div className="divide-y divide-[#E3D4B7]">
                    {deptRoster.map((m) => (
                      <div
                        key={m.id}
                        className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-medium text-[#1E1617]">
                              {m.profile?.full_name || m.user_id}
                            </p>
                            {m.is_counted_active ? (
                              <span className="text-[10px] font-medium text-[#166534]">
                                · Counted Active
                              </span>
                            ) : (
                              <span className="text-[10px] font-medium text-[#B45309]">
                                · Not Counted ({m.membership_status || 'inactive'})
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#5E514F] truncate">
                            {m.profile?.email} · {m.role_title}
                            {m.member_code ? ` · ${m.member_code}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setTransferTarget(m);
                              const alt = departments.find((d) => d.id !== m.department_id);
                              setTransferToDeptId(alt?.id || '');
                              setTransferRoleTitle(m.role_title);
                            }}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#8A112C] hover:underline"
                          >
                            <ArrowRightLeft className="h-3 w-3" />
                            Transfer
                          </button>
                          <button
                            type="button"
                            onClick={() => promptRemoveMember(m)}
                            className="text-xs font-medium text-[#B91C1C] hover:underline"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Transfer Member Modal */}
      {transferTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1E1617]/55 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleTransferMember}
            className="w-full max-w-md rounded-2xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 shadow-2xl space-y-4"
          >
            <h3 className="font-display text-lg font-semibold text-[#1E1617]">
              Transfer Department Member
            </h3>
            <p className="text-xs text-[#5E514F]">
              Moving <strong>{transferTarget.profile?.full_name || transferTarget.user_id}</strong> out
              of <strong>{activeDept?.name}</strong> automatically updates member counts for both departments.
            </p>
            <div>
              <label className="block text-xs font-medium text-[#1E1617] mb-1">
                Destination Department
              </label>
              <select
                required
                value={transferToDeptId}
                onChange={(e) => setTransferToDeptId(e.target.value)}
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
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
              <label className="block text-xs font-medium text-[#1E1617] mb-1">
                Role Title in New Department
              </label>
              <input
                required
                value={transferRoleTitle}
                onChange={(e) => setTransferRoleTitle(e.target.value)}
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setTransferTarget(null)}
                className="rounded-lg border border-[#E3D4B7] px-4 py-2 text-xs font-medium text-[#5E514F]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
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
