'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Clock,
  FileText,
  History,
  Paperclip,
  Plus,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { StatusText } from '@/components/ui/status-text';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type {
  CustomRoleRecord,
  Department,
  TaskHistoryRecord,
  TaskPriority,
  TaskRecord,
  TaskStatus,
} from '@/lib/types';

export default function DashboardTasksPage() {
  const { authFetch, role, firebaseUser, hasPermission } = useAuth();
  const notify = useNotify();

  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [profiles, setProfiles] = useState<{ id: string; full_name: string; email: string }[]>([]);
  const [roles, setRoles] = useState<CustomRoleRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Filters
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [filterDept, setFilterDept] = useState<string>('all');
  const [filterRole, setFilterRole] = useState<string>('all');
  const [filterPriority, setFilterPriority] = useState<string>('all');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Create / Reassign Form
  const [showForm, setShowForm] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [status, setStatus] = useState<TaskStatus>('todo');
  const [startDate, setStartDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [selectedDeptIds, setSelectedDeptIds] = useState<string[]>([]);
  const [selectedRoleIds, setSelectedRoleIds] = useState<string[]>([]);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [includeDeptMembers, setIncludeDeptMembers] = useState(false);
  const [instructions, setInstructions] = useState('');
  const [attachmentPaths, setAttachmentPaths] = useState<string[]>([]);
  const [userSearch, setUserSearch] = useState('');

  // Detail & History modal
  const [detailTask, setDetailTask] = useState<TaskRecord | null>(null);
  const [detailHistory, setDetailHistory] = useState<TaskHistoryRecord[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<TaskRecord | null>(null);

  const deadlineNotifiedRef = useRef(false);

  const canCreate =
    role === 'super_admin' ||
    role === 'administrator' ||
    role === 'department_head' ||
    hasPermission('tasks.create');
  const canDelete = role === 'super_admin' || role === 'administrator' || hasPermission('tasks.delete');
  const currentUserId = firebaseUser?.uid ?? null;
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const loadTasks = useCallback(async () => {
    try {
      const [tasksRes, rolesRes] = await Promise.all([
        authFetch('/api/tasks'),
        authFetch('/api/roles'),
      ]);
      const data = await tasksRes.json();
      if (tasksRes.ok) {
        const list: TaskRecord[] = data.tasks || [];
        setTasks(list);
        const depts: Department[] = data.departments || [];
        setDepartments(depts);
        setProfiles(data.directoryProfiles || []);
        setSelectedDeptIds((prev) => (prev.length > 0 ? prev : depts[0] ? [depts[0].id] : []));

        // One-time deadline reminder toast per page visit
        if (!deadlineNotifiedRef.current && currentUserId) {
          deadlineNotifiedRef.current = true;
          const now = Date.now();
          const in24h = now + 24 * 60 * 60 * 1000;
          const myActive = list.filter(
            (t) =>
              t.status !== 'completed' &&
              (t.assigned_to === currentUserId ||
                t.assignments?.some((a) => a.user_id === currentUserId))
          );
          const overdueCount = myActive.filter(
            (t) => t.due_date && new Date(t.due_date).getTime() < now
          ).length;
          const dueSoonCount = myActive.filter(
            (t) =>
              t.due_date &&
              new Date(t.due_date).getTime() >= now &&
              new Date(t.due_date).getTime() <= in24h
          ).length;

          if (overdueCount > 0) {
            notify.warning(
              'Overdue tasks require attention',
              `You have ${overdueCount} overdue task(s) assigned to you.`
            );
          } else if (dueSoonCount > 0) {
            notify.info(
              'Upcoming task deadlines',
              `You have ${dueSoonCount} task(s) due within the next 24 hours.`
            );
          }
        }
      }
      if (rolesRes.ok) {
        const rData = await rolesRes.json();
        setRoles(rData.roles || []);
      }
    } catch {
      notify.error('Connection error', 'Could not load departmental tasks.');
    } finally {
      setNowMs(Date.now());
      setLoading(false);
    }
  }, [authFetch, currentUserId, notify]);

  useEffect(() => {
    if (firebaseUser?.emailVerified) {
      void Promise.resolve().then(() => loadTasks());
    }
  }, [firebaseUser, loadTasks]);

  useOrivaRealtime(
    ['tasks', 'task_assignments', 'task_history'],
    loadTasks,
    Boolean(firebaseUser?.emailVerified)
  );

  const resetForm = () => {
    setEditingTaskId(null);
    setTitle('');
    setDescription('');
    setPriority('medium');
    setStatus('todo');
    setStartDate('');
    setDueDate('');
    setSelectedDeptIds(departments[0] ? [departments[0].id] : []);
    setSelectedRoleIds([]);
    setSelectedUserIds([]);
    setIncludeDeptMembers(false);
    setInstructions('');
    setAttachmentPaths([]);
    setShowForm(false);
  };

  const openEditTask = (t: TaskRecord) => {
    setEditingTaskId(t.id);
    setTitle(t.title);
    setDescription(t.description || '');
    setPriority(t.priority);
    setStatus(t.status);
    setStartDate(t.start_date ? t.start_date.slice(0, 10) : '');
    setDueDate(t.due_date ? t.due_date.slice(0, 10) : '');
    setSelectedDeptIds(
      t.target_department_ids && t.target_department_ids.length > 0
        ? t.target_department_ids
        : [t.department_id]
    );
    setSelectedRoleIds(t.target_role_ids || []);
    setSelectedUserIds(
      (t.assignments || [])
        .filter((a) => a.assigned_via_type === 'direct')
        .map((a) => a.user_id)
    );
    setInstructions(t.additional_instructions || '');
    setAttachmentPaths(t.attachment_paths || []);
    setShowForm(true);
    setDetailTask(null);
  };

  const openTaskDetail = async (t: TaskRecord) => {
    setDetailTask(t);
    setDetailHistory([]);
    const res = await authFetch(`/api/tasks?taskId=${encodeURIComponent(t.id)}`);
    if (res.ok) {
      const data = await res.json();
      if (data.task) setDetailTask(data.task);
      setDetailHistory(data.history || []);
    }
  };

  const handleAttachmentUpload = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('bucket', 'documents');
    const res = await authFetch('/api/storage/upload', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok) {
      notify.error('Upload failed', data.error || 'Could not upload attachment.');
      return;
    }
    setAttachmentPaths((prev) => [...prev, data.path]);
    notify.success('Attachment added', file.name);
  };

  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedDeptIds.length === 0) {
      notify.warning('Select a department', 'Please assign at least one department.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await authFetch('/api/tasks', {
        method: editingTaskId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(editingTaskId ? { taskId: editingTaskId } : {}),
          title,
          description,
          priority,
          status,
          startDate: startDate || null,
          dueDate: dueDate || null,
          departmentIds: selectedDeptIds,
          assignedUserIds: selectedUserIds,
          roleIds: selectedRoleIds,
          includeDepartmentMembers: includeDeptMembers,
          additionalInstructions: instructions,
          attachmentPaths,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Task save failed', data.error || 'Could not save task.');
        return;
      }
      notify.success(
        editingTaskId ? 'Task updated' : 'Task assigned successfully',
        editingTaskId
          ? 'Task details and recipients have been updated.'
          : `Assigned to ${data.recipientCount || 0} unique recipient(s).`
      );
      resetForm();
      await loadTasks();
    } catch {
      notify.error('Network connection error', 'Unable to save task.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (taskId: string, nextStatus: TaskStatus) => {
    const res = await authFetch('/api/tasks', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId, status: nextStatus }),
    });
    if (res.ok) {
      notify.success('Task status updated', `Marked as ${nextStatus.replace('_', ' ')}.`);
      await loadTasks();
    } else {
      const data = await res.json();
      notify.error('Update denied', data.error || 'Unable to update task status.');
    }
  };

  const handleDeleteTask = async () => {
    if (!deleteTarget) return;
    const res = await authFetch(`/api/tasks?id=${encodeURIComponent(deleteTarget.id)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      notify.success('Task deleted', `${deleteTarget.title} was removed.`);
      setDetailTask(null);
      await loadTasks();
    } else {
      const data = await res.json();
      notify.error('Delete failed', data.error || 'Could not delete task.');
    }
  };

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tasks.filter((t) => {
      if (filterStatus !== 'all' && t.status !== filterStatus) return false;
      if (filterPriority !== 'all' && t.priority !== filterPriority) return false;
      if (
        filterDept !== 'all' &&
        t.department_id !== filterDept &&
        !(t.target_department_ids || []).includes(filterDept)
      ) {
        return false;
      }
      if (filterRole !== 'all' && !(t.target_role_ids || []).includes(filterRole)) {
        return false;
      }
      if (overdueOnly) {
        if (t.status === 'completed' || !t.due_date || new Date(t.due_date).getTime() >= nowMs) {
          return false;
        }
      }
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        (t.description || '').toLowerCase().includes(q) ||
        (t.assignee?.full_name || '').toLowerCase().includes(q)
      );
    });
  }, [tasks, filterStatus, filterPriority, filterDept, filterRole, overdueOnly, searchQuery, nowMs]);

  const activeRoles = roles.filter((r) => r.status === 'active');
  const filteredProfiles = profiles.filter((p) => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return true;
    return (p.full_name || '').toLowerCase().includes(q) || p.email.toLowerCase().includes(q);
  });

  const toggleId = (list: string[], id: string, setter: (v: string[]) => void) => {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  return (
    <WorkspaceShell
      title="Task Management"
      breadcrumb="ORIVA / Workspace / Tasks"
      actions={
        canCreate && (
          <button
            type="button"
            onClick={() => {
              if (showForm) resetForm();
              else setShowForm(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#8A112C] px-3.5 py-1.5 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{showForm ? 'Close Form' : 'Create Task'}</span>
          </button>
        )
      }
    >
      <div className="space-y-6">
        {/* Create / Edit Task Form */}
        {showForm && canCreate && (
          <form
            onSubmit={handleSaveTask}
            className="rounded-xl border border-[#8A112C]/30 bg-[#FFFDF8] p-6 space-y-5"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-[#1E1617]">
                {editingTaskId ? 'Edit & Reassign Task' : 'Create Multi-Role Organizational Task'}
              </h2>
              <button
                type="button"
                onClick={resetForm}
                className="text-xs font-medium text-[#5E514F] hover:text-[#1E1617]"
              >
                Cancel
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-[#1E1617] mb-1">
                  Task Title *
                </label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Finalize Q3 Governance Charter Review"
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm text-[#1E1617]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#1E1617] mb-1">Priority</label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as TaskPriority)}
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#1E1617] mb-1">Status</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as TaskStatus)}
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                  >
                    <option value="todo">To Do</option>
                    <option value="in_progress">In Progress</option>
                    <option value="in_review">In Review</option>
                    <option value="completed">Completed</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-[#1E1617] mb-1">
                  Description & Deliverables
                </label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Outline task objectives, deliverables, and quality expectations..."
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                />
              </div>
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#1E1617] mb-1">
                      Start Date
                    </label>
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#1E1617] mb-1">
                      Deadline
                    </label>
                    <input
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                      className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#1E1617] mb-1">
                    Additional Instructions
                  </label>
                  <input
                    value={instructions}
                    onChange={(e) => setInstructions(e.target.value)}
                    placeholder="Submission checklist, format notes, or escalation contact..."
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                  />
                </div>
              </div>
            </div>

            {/* Departments & Roles Multi-Checkbox */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
              <div className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF]/60 p-4 space-y-2.5">
                <p className="text-xs font-semibold text-[#1E1617]">Assigned Department(s) *</p>
                <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                  {departments
                    .filter((d) => d.status !== 'archived')
                    .map((d) => (
                      <label key={d.id} className="flex items-center gap-2 text-xs text-[#1E1617] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedDeptIds.includes(d.id)}
                          onChange={() => toggleId(selectedDeptIds, d.id, setSelectedDeptIds)}
                        />
                        <span>{d.name}</span>
                      </label>
                    ))}
                </div>
                <label className="flex items-start gap-2 border-t border-[#E3D4B7] pt-2 text-[11px] text-[#5E514F] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeDeptMembers}
                    onChange={(e) => setIncludeDeptMembers(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>Include all active verified members in selected departments</span>
                </label>
              </div>

              {/* Multi-Role Checkboxes */}
              <div className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF]/60 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-[#1E1617]">
                    Target Roles (Multi-Select)
                  </p>
                  <span className="text-[11px] text-[#8A112C] tabular-nums">
                    {selectedRoleIds.length} selected
                  </span>
                </div>
                <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                  {activeRoles.map((r) => (
                    <label key={r.id} className="flex items-center gap-2 text-xs text-[#1E1617] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedRoleIds.includes(r.id)}
                        onChange={() => toggleId(selectedRoleIds, r.id, setSelectedRoleIds)}
                      />
                      <span>{r.name}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Individual Members */}
              <div className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF]/60 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-[#1E1617]">Individual Members</p>
                  <span className="text-[11px] text-[#8A112C] tabular-nums">
                    {selectedUserIds.length} selected
                  </span>
                </div>
                <input
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Filter members..."
                  className="w-full rounded border border-[#E3D4B7] bg-[#FFFDF8] px-2.5 py-1 text-xs"
                />
                <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                  {filteredProfiles.map((p) => (
                    <label key={p.id} className="flex items-center gap-2 text-xs text-[#1E1617] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedUserIds.includes(p.id)}
                        onChange={() => toggleId(selectedUserIds, p.id, setSelectedUserIds)}
                      />
                      <span className="truncate">{p.full_name || p.email}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            {/* Optional Attachment */}
            <div className="flex flex-col gap-3 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF]/40 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2 text-xs text-[#5E514F]">
                <Paperclip className="h-4 w-4 text-[#8A112C]" />
                <span>
                  Supporting Attachments ({attachmentPaths.length} attached) — recipients are
                  automatically deduplicated across overlapping roles and departments.
                </span>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 text-xs font-medium text-[#1E1617] hover:bg-[#FAF1DF]">
                Attach File
                <input
                  type="file"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleAttachmentUpload(f);
                  }}
                />
              </label>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={resetForm}
                className="rounded-lg border border-[#E3D4B7] px-4 py-2 text-xs font-medium text-[#5E514F]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-[#8A112C] px-5 py-2 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
              >
                {submitting
                  ? 'Saving Task...'
                  : editingTaskId
                  ? 'Save & Reassign Task'
                  : 'Create & Assign Task'}
              </button>
            </div>
          </form>
        )}

        {/* Filter Bar */}
        <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4 space-y-3">
          <div className="flex flex-wrap gap-2">
            {['all', 'todo', 'in_progress', 'in_review', 'completed'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setFilterStatus(st)}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-medium capitalize transition-colors ${
                  filterStatus === st
                    ? 'bg-[#8A112C] text-[#FAF1DF]'
                    : 'border border-[#E3D4B7] bg-[#FAF1DF]/60 text-[#5E514F]'
                }`}
              >
                {st === 'all' ? 'All Statuses' : st.replace('_', ' ')}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="relative lg:col-span-2">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#5E514F]" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search tasks, instructions, or assignees..."
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] pl-8 pr-3 py-1.5 text-xs"
              />
            </div>
            <select
              value={filterDept}
              onChange={(e) => setFilterDept(e.target.value)}
              className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
            >
              <option value="all">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <select
              value={filterRole}
              onChange={(e) => setFilterRole(e.target.value)}
              className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
            >
              <option value="all">All Target Roles</option>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-2">
              <select
                value={filterPriority}
                onChange={(e) => setFilterPriority(e.target.value)}
                className="flex-1 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-2.5 py-1.5 text-xs"
              >
                <option value="all">Any Priority</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
              <button
                type="button"
                onClick={() => setOverdueOnly((v) => !v)}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                  overdueOnly
                    ? 'border-[#B91C1C] bg-[#FEF2F2] text-[#B91C1C]'
                    : 'border-[#E3D4B7] bg-[#FAF1DF] text-[#5E514F]'
                }`}
              >
                Overdue
              </button>
            </div>
          </div>
        </div>

        {/* Tasks Table */}
        <div className="overflow-x-auto rounded-xl border border-[#E3D4B7] bg-[#FFFDF8]">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[#E3D4B7] bg-[#FAF1DF] text-xs font-medium text-[#5E514F]">
              <tr>
                <th className="px-4 py-3">Task & Deadline</th>
                <th className="px-4 py-3">Departments</th>
                <th className="px-4 py-3">Recipients / Roles</th>
                <th className="px-4 py-3">Priority</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E3D4B7]">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[#5E514F]">
                    Loading organizational tasks...
                  </td>
                </tr>
              ) : filteredTasks.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-[#5E514F]">
                    No tasks match your active filters.
                  </td>
                </tr>
              ) : (
                filteredTasks.map((t) => {
                  const deptNames = (t.target_department_ids || [t.department_id])
                    .map((id) => departments.find((d) => d.id === id)?.name)
                    .filter(Boolean)
                    .join(', ');
                  const roleNames = (t.target_role_ids || [])
                    .map((rid) => roles.find((r) => r.id === rid)?.name)
                    .filter(Boolean);
                  const recipientCount = t.assignments?.length || (t.assignee ? 1 : 0);
                  const isOverdue =
                    t.status !== 'completed' &&
                    Boolean(t.due_date) &&
                    new Date(t.due_date!).getTime() < nowMs;

                  return (
                    <tr key={t.id} className="hover:bg-[#FAF1DF]/60">
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => openTaskDetail(t)}
                          className="text-left font-medium text-[#1E1617] hover:text-[#8A112C]"
                        >
                          {t.title}
                        </button>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#5E514F]">
                          {t.due_date && (
                            <span
                              className={`inline-flex items-center gap-1 ${
                                isOverdue ? 'font-semibold text-[#B91C1C]' : ''
                              }`}
                            >
                              {isOverdue ? (
                                <AlertTriangle className="h-3 w-3" />
                              ) : (
                                <Clock className="h-3 w-3" />
                              )}
                              Due {new Date(t.due_date).toLocaleDateString()}
                            </span>
                          )}
                          {isOverdue && (
                            <span className="font-semibold text-[#B91C1C]">· OVERDUE</span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#5E514F]">{deptNames || '—'}</td>
                      <td className="px-4 py-3 text-xs">
                        <p className="text-[#1E1617] font-medium tabular-nums">
                          {recipientCount > 0
                            ? `${recipientCount} assigned`
                            : t.assignee?.full_name || 'Unassigned'}
                        </p>
                        {roleNames.length > 0 && (
                          <p className="text-[11px] text-[#8A112C]">
                            Roles: {roleNames.join(', ')}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs capitalize text-[#5E514F]">{t.priority}</td>
                      <td className="px-4 py-3">
                        <StatusText status={t.status} />
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <select
                            aria-label={`Change status for ${t.title}`}
                            value={t.status}
                            onChange={(e) => handleStatusChange(t.id, e.target.value as TaskStatus)}
                            className="rounded border border-[#E3D4B7] bg-[#FAF1DF] px-2 py-1 text-xs"
                          >
                            <option value="todo">To Do</option>
                            <option value="in_progress">In Progress</option>
                            <option value="in_review">In Review</option>
                            <option value="completed">Completed</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => openTaskDetail(t)}
                            title="Inspect task history"
                            className="rounded border border-[#E3D4B7] px-2 py-1 text-xs text-[#5E514F] hover:text-[#1E1617]"
                          >
                            Details
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Task Detail & History Modal */}
      {detailTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1E1617]/55 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-xs text-[#8A112C]">
                  <FileText className="h-3.5 w-3.5" />
                  <span>Task Record & Activity History</span>
                </div>
                <h3 className="mt-1 font-display text-xl font-semibold text-[#1E1617]">
                  {detailTask.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailTask(null)}
                className="rounded-lg p-1.5 text-[#5E514F] hover:bg-[#FAF1DF]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#E3D4B7] bg-[#FAF1DF] p-4 text-xs sm:grid-cols-4">
              <div>
                <p className="text-[#5E514F]">Status</p>
                <StatusText status={detailTask.status} />
              </div>
              <div>
                <p className="text-[#5E514F]">Priority</p>
                <p className="font-semibold capitalize text-[#1E1617]">{detailTask.priority}</p>
              </div>
              <div>
                <p className="text-[#5E514F]">Start Date</p>
                <p className="font-medium text-[#1E1617]">
                  {detailTask.start_date
                    ? new Date(detailTask.start_date).toLocaleDateString()
                    : '—'}
                </p>
              </div>
              <div>
                <p className="text-[#5E514F]">Deadline</p>
                <p className="font-medium text-[#1E1617]">
                  {detailTask.due_date ? new Date(detailTask.due_date).toLocaleDateString() : '—'}
                </p>
              </div>
            </div>

            {detailTask.description && (
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[#1E1617]">Description</p>
                <p className="text-xs leading-relaxed text-[#5E514F]">{detailTask.description}</p>
              </div>
            )}

            {detailTask.additional_instructions && (
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[#1E1617]">Additional Instructions</p>
                <p className="text-xs leading-relaxed text-[#5E514F]">
                  {detailTask.additional_instructions}
                </p>
              </div>
            )}

            {/* Recipients */}
            <div className="space-y-2">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-[#1E1617]">
                <Users className="h-3.5 w-3.5 text-[#8A112C]" />
                Deduplicated Recipients ({detailTask.assignments?.length || 0})
              </p>
              {detailTask.assignments && detailTask.assignments.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {detailTask.assignments.map((a) => (
                    <span
                      key={a.id}
                      className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-2.5 py-1 text-[11px] text-[#1E1617]"
                    >
                      {a.profile?.full_name || a.profile?.email || a.user_id} (
                      {a.assigned_via_type})
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[#5E514F]">
                  Primary Assignee: {detailTask.assignee?.full_name || 'Unassigned'}
                </p>
              )}
            </div>

            {/* Activity History */}
            <div className="space-y-2 border-t border-[#E3D4B7] pt-4">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-[#1E1617]">
                <History className="h-3.5 w-3.5 text-[#8A112C]" />
                Task Activity & Reassignment History
              </p>
              {detailHistory.length === 0 ? (
                <p className="text-xs text-[#5E514F]">No activity logged yet.</p>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {detailHistory.map((h) => (
                    <div
                      key={h.id}
                      className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF]/50 p-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold capitalize text-[#8A112C]">
                          {h.event_type.replace('_', ' ')}
                        </span>
                        <span className="flex items-center gap-1 text-[11px] text-[#5E514F]">
                          <Calendar className="h-3 w-3" />
                          {new Date(h.created_at).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-1 text-[#1E1617]">{h.note}</p>
                      <p className="mt-0.5 text-[11px] text-[#5E514F]">Actor: {h.actor_email}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E3D4B7] pt-4">
              {canDelete ? (
                <button
                  type="button"
                  onClick={() => setDeleteTarget(detailTask)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#B91C1C] hover:underline"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete Task
                </button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                {canCreate && (
                  <button
                    type="button"
                    onClick={() => openEditTask(detailTask)}
                    className="rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21]"
                  >
                    Edit / Reassign Task
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDetailTask(null)}
                  className="rounded-lg border border-[#E3D4B7] px-4 py-2 text-xs font-medium text-[#5E514F]"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <ConfirmDialog
          open={Boolean(deleteTarget)}
          title="Delete Task"
          description={`Permanently delete "${deleteTarget.title}" and its assignment history?`}
          confirmLabel="Delete Task"
          variant="danger"
          onConfirm={handleDeleteTask}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </WorkspaceShell>
  );
}
