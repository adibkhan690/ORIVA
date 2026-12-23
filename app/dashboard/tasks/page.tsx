'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  History,
  Paperclip,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { AutoResizeTextarea } from '@/components/ui/auto-resize-textarea';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ScopedCategorySelect } from '@/components/ui/scoped-category-select';
import { StatusText } from '@/components/ui/status-text';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import {
  TASK_PRESET_CATEGORIES,
  validateScopedCategoryInput,
} from '@/lib/validation/scoped-category';
import type {
  CustomRoleRecord,
  Department,
  TaskHistoryRecord,
  TaskPriority,
  TaskRecord,
  TaskStatus,
  TaskSubmissionRecord,
} from '@/lib/types';

export default function DashboardTasksPage() {
  const { authFetch, role, firebaseUser, hasPermission } = useAuth();
  const notify = useNotify();

  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [allowedDepartments, setAllowedDepartments] = useState<Department[]>([]);
  const [profiles, setProfiles] = useState<
    { id: string; full_name: string; email: string; department_ids?: string[] }[]
  >([]);
  const [roles, setRoles] = useState<CustomRoleRecord[]>([]);
  const [canCreateTasksServer, setCanCreateTasksServer] = useState(false);
  const [canVerifyProofsServer, setCanVerifyProofsServer] = useState(false);
  const [canDeleteTasksServer, setCanDeleteTasksServer] = useState(false);
  const [canExtendTasksServer, setCanExtendTasksServer] = useState(false);
  const [canExcuseTasksServer, setCanExcuseTasksServer] = useState(false);
  const [isGlobalAuthority, setIsGlobalAuthority] = useState(false);
  const [isDepartmentScopedHead, setIsDepartmentScopedHead] = useState(false);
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
  const [presetCategory, setPresetCategory] = useState('');
  const [useCustomCategory, setUseCustomCategory] = useState(false);
  const [customCategory, setCustomCategory] = useState('');
  const [startDate, setStartDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [gracePeriodHours, setGracePeriodHours] = useState('24');
  const [selectedDeptIds, setSelectedDeptIds] = useState<string[]>([]);
  const [selectedRoleIds, setSelectedRoleIds] = useState<string[]>([]);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [includeDeptMembers, setIncludeDeptMembers] = useState(false);
  const [instructions, setInstructions] = useState('');
  const [attachmentPaths, setAttachmentPaths] = useState<string[]>([]);
  const [userSearch, setUserSearch] = useState('');

  // Detail, Proof Submission & History modal
  const [detailTask, setDetailTask] = useState<TaskRecord | null>(null);
  const [detailHistory, setDetailHistory] = useState<TaskHistoryRecord[]>([]);
  const [proofPaths, setProofPaths] = useState<string[]>([]);
  const [proofNote, setProofNote] = useState('');
  const [uploadingProof, setUploadingProof] = useState(false);
  const [submittingProof, setSubmittingProof] = useState(false);
  const [reviewNotesByUser, setReviewNotesByUser] = useState<Record<string, string>>({});
  const [extendDateByUser, setExtendDateByUser] = useState<Record<string, string>>({});
  const [reviewingUserId, setReviewingUserId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TaskRecord | null>(null);

  const deadlineNotifiedRef = useRef(false);

  const canCreate = role === 'super_admin' || canCreateTasksServer || hasPermission('tasks.create');
  const canVerifyProofs = role === 'super_admin' || canVerifyProofsServer || hasPermission('tasks.verify');
  const canDelete = role === 'super_admin' || canDeleteTasksServer || hasPermission('tasks.delete');
  const canExtendTasks = role === 'super_admin' || canExtendTasksServer || hasPermission('tasks.extend');
  const canExcuseTasks = role === 'super_admin' || canExcuseTasksServer || hasPermission('tasks.excuse');
  const canReverseDeduction =
    role === 'super_admin' || isGlobalAuthority || hasPermission('leaderboard.reverse');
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
        const allowedDepts: Department[] = data.allowedDepartments || depts;
        setDepartments(depts);
        setAllowedDepartments(allowedDepts);
        setProfiles(data.directoryProfiles || []);
        setCanCreateTasksServer(Boolean(data.canCreateTasks));
        setCanVerifyProofsServer(Boolean(data.canVerifyProofs));
        setCanDeleteTasksServer(Boolean(data.canDeleteTasks));
        setCanExtendTasksServer(Boolean(data.canExtendTasks));
        setCanExcuseTasksServer(Boolean(data.canExcuseTasks));
        setIsGlobalAuthority(Boolean(data.isGlobalAuthority));
        setIsDepartmentScopedHead(Boolean(data.isDepartmentScopedHead));
        setSelectedDeptIds((prev) =>
          prev.length > 0 && prev.every((id) => allowedDepts.some((d) => d.id === id))
            ? prev
            : allowedDepts[0]
              ? [allowedDepts[0].id]
              : []
        );

        // One-time deadline reminder toast per page visit
        if (!deadlineNotifiedRef.current && currentUserId) {
          deadlineNotifiedRef.current = true;
          const now = Date.now();
          const in24h = now + 24 * 60 * 60 * 1000;
          const myActive = list.filter(
            (t) =>
              !['completed', 'cancelled'].includes(t.status) &&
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
      const timer = window.setTimeout(() => {
        void loadTasks();
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [firebaseUser, loadTasks]);

  useOrivaRealtime(
    ['tasks', 'task_assignments', 'task_history', 'task_submissions'],
    loadTasks,
    Boolean(firebaseUser?.emailVerified)
  );

  const resetForm = () => {
    setEditingTaskId(null);
    setTitle('');
    setDescription('');
    setPriority('medium');
    setStatus('todo');
    setPresetCategory('');
    setUseCustomCategory(false);
    setCustomCategory('');
    setStartDate('');
    setDueDate('');
    setGracePeriodHours('24');
    const sourceDepts = allowedDepartments.length > 0 ? allowedDepartments : departments;
    setSelectedDeptIds(sourceDepts[0] ? [sourceDepts[0].id] : []);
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
    const existingCat = (t.custom_category || '').trim();
    const matchedPreset = TASK_PRESET_CATEGORIES.find(
      (c) => c.label.toLowerCase() === existingCat.toLowerCase()
    );
    if (matchedPreset) {
      setPresetCategory(matchedPreset.value);
      setUseCustomCategory(false);
      setCustomCategory('');
    } else if (existingCat) {
      setPresetCategory('');
      setUseCustomCategory(true);
      setCustomCategory(existingCat);
    } else {
      setPresetCategory('');
      setUseCustomCategory(false);
      setCustomCategory('');
    }
    setStartDate(t.start_date ? t.start_date.slice(0, 10) : '');
    setDueDate(t.due_date ? t.due_date.slice(0, 10) : '');
    setGracePeriodHours(String(t.grace_period_hours ?? 24));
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
    const mine = (t.submissions || []).find((s) => s.user_id === currentUserId);
    setProofPaths(mine?.proof_paths || []);
    setProofNote(mine?.submission_note || '');
    const res = await authFetch(`/api/tasks?taskId=${encodeURIComponent(t.id)}`);
    if (res.ok) {
      const data = await res.json();
      if (data.task) {
        setDetailTask(data.task);
        const refreshedMine = ((data.task.submissions || []) as TaskSubmissionRecord[]).find(
          (s) => s.user_id === currentUserId
        );
        if (refreshedMine) {
          setProofPaths(refreshedMine.proof_paths || []);
          setProofNote(refreshedMine.submission_note || '');
        }
      }
      setDetailHistory(data.history || []);
    }
  };

  const handleAttachmentUpload = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('bucket', 'application-documents');
    const res = await authFetch('/api/storage/upload', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok) {
      notify.error('Upload failed', data.error || 'Could not upload attachment.');
      return;
    }
    setAttachmentPaths((prev) => [...prev, data.path]);
    notify.success('Attachment added', file.name);
  };

  const handleProofUpload = async (file: File) => {
    if (proofPaths.length >= 6) {
      notify.warning('Limit reached', 'Maximum 6 proof images per task submission.');
      return;
    }
    setUploadingProof(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('bucket', 'task-proofs');
      const res = await authFetch('/api/storage/upload', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Upload failed', data.error || 'Could not upload proof image.');
        return;
      }
      setProofPaths((prev) => [...prev, data.path]);
      notify.success('Proof image attached', file.name);
    } finally {
      setUploadingProof(false);
    }
  };

  const openTaskProofUrl = async (path: string) => {
    const res = await authFetch('/api/storage/signed-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bucket: 'task-proofs', path }),
    });
    const data = await res.json();
    if (res.ok && data.signedUrl) {
      const a = document.createElement('a');
      a.href = data.signedUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
    } else {
      notify.error('Preview unavailable', data.error || 'Could not generate signed preview link.');
    }
  };

  const handleSubmitProof = async () => {
    if (!detailTask) return;
    if (proofPaths.length === 0) {
      notify.warning('Proof required', 'Upload at least 1 completion proof image before submitting.');
      return;
    }
    setSubmittingProof(true);
    try {
      const res = await authFetch('/api/tasks/submissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskId: detailTask.id,
          proofPaths,
          submissionNote: proofNote.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Submission failed', data.error || 'Unable to submit completion proof.');
      } else {
        notify.success(
          'Proof submitted for verification',
          'HR Head or Super Admin will review your proof and award +1 task credit upon approval.'
        );
        await Promise.all([loadTasks(), openTaskDetail(detailTask)]);
      }
    } finally {
      setSubmittingProof(false);
    }
  };

  const handleVerifySubmission = async (
    taskId: string,
    targetUserId: string,
    action: 'approve' | 'reject' | 'extend' | 'excuse' | 'reverse_deduction'
  ) => {
    setReviewingUserId(targetUserId);
    try {
      const res = await authFetch('/api/tasks/submissions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskId,
          targetUserId,
          action,
          reviewNote: reviewNotesByUser[targetUserId] || '',
          extendedUntil:
            action === 'extend' && extendDateByUser[targetUserId]
              ? new Date(extendDateByUser[targetUserId]).toISOString()
              : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Verification action failed', data.error || 'Could not update proof submission.');
      } else {
        notify.success(
          action === 'approve'
            ? 'Proof approved (+1 credit)'
            : action === 'reject'
              ? 'Proof rejected'
              : action === 'extend'
                ? 'Deadline extended'
                : 'Submission excused / adjusted',
          data.duplicateCreditPrevented
            ? 'Approval recorded (credit already awarded previously).'
            : 'Task submission and credit ledger updated.'
        );
        if (detailTask) {
          await Promise.all([loadTasks(), openTaskDetail(detailTask)]);
        } else {
          await loadTasks();
        }
      }
    } finally {
      setReviewingUserId(null);
    }
  };

  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedDeptIds.length === 0) {
      notify.warning('Select a department', 'Please assign at least one department.');
      return;
    }
    if (useCustomCategory) {
      const catCheck = validateScopedCategoryInput({
        customCategory,
        presetLabels: TASK_PRESET_CATEGORIES.map((c) => c.label),
        required: true,
      });
      if (!catCheck.valid) {
        notify.warning('Invalid category', catCheck.error || 'Enter a valid scoped task category.');
        return;
      }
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
          presetCategory: useCustomCategory ? null : presetCategory || null,
          customCategory: useCustomCategory ? customCategory.trim() : null,
          startDate: startDate || null,
          dueDate: dueDate || null,
          gracePeriodHours: Math.max(0, Number(gracePeriodHours || 24)),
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
        if (
          ['completed', 'cancelled'].includes(t.status) ||
          !t.due_date ||
          new Date(t.due_date).getTime() >= nowMs
        ) {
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

  const activeRoles = roles.filter(
    (r) =>
      r.status === 'active' &&
      (!r.department_id ||
        selectedDeptIds.length === 0 ||
        selectedDeptIds.includes(r.department_id))
  );
  const filteredProfiles = profiles.filter((p) => {
    if (
      !isGlobalAuthority &&
      selectedDeptIds.length > 0 &&
      Array.isArray(p.department_ids) &&
      !p.department_ids.some((did) => selectedDeptIds.includes(did))
    ) {
      return false;
    }
    const q = userSearch.trim().toLowerCase();
    if (!q) return true;
    return (p.full_name || '').toLowerCase().includes(q) || p.email.toLowerCase().includes(q);
  });

  const toggleId = (list: string[], id: string, setter: (v: string[]) => void) => {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const formSelectableDepts = (
    allowedDepartments.length > 0 ? allowedDepartments : departments
  ).filter((d) => d.status !== 'archived');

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
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#571C2C] px-3.5 py-1.5 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F]"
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
            className="rounded-xl border border-[#571C2C]/30 bg-[#FFFCF7] p-6 space-y-5"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-[#282321]">
                {editingTaskId ? 'Edit & Reassign Task' : 'Create Multi-Role Organizational Task'}
              </h2>
              <button
                type="button"
                onClick={resetForm}
                className="text-xs font-medium text-[#665E59] hover:text-[#282321]"
              >
                Cancel
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-[#282321] mb-1">
                  Task Title *
                </label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Finalize Q3 Governance Charter Review"
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm text-[#282321] focus:border-[#571C2C] focus:outline-none"
                />
              </div>
              <ScopedCategorySelect
                label="Task Category"
                options={[...TASK_PRESET_CATEGORIES]}
                selectedPreset={presetCategory}
                customCategory={customCategory}
                useCustom={useCustomCategory}
                canAddNew={canCreate}
                onSelectPreset={setPresetCategory}
                onToggleCustom={setUseCustomCategory}
                onCustomChange={setCustomCategory}
                emptyOptionLabel="General / Uncategorized"
                placeholder="e.g., Summit Media Logistics"
              />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#282321] mb-1">Priority</label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as TaskPriority)}
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#282321] mb-1">Status</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as TaskStatus)}
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                  >
                    <option value="todo">To Do</option>
                    <option value="in_progress">In Progress</option>
                    <option value="in_review">In Review</option>
                    <option value="completed">Completed</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-[#282321] mb-1">
                  Description &amp; Deliverables
                </label>
                <AutoResizeTextarea
                  minRows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Outline task objectives, deliverables, and quality expectations..."
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm focus:border-[#571C2C] focus:outline-none"
                />
              </div>
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#282321] mb-1">
                      Start Date
                    </label>
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#282321] mb-1">
                      Deadline
                    </label>
                    <input
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="sm:col-span-1">
                    <label className="block text-xs font-medium text-[#282321] mb-1">
                      Grace Period (Hours)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={720}
                      value={gracePeriodHours}
                      onChange={(e) => setGracePeriodHours(e.target.value)}
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm font-mono tabular-nums"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-[#282321] mb-1">
                      Additional Instructions
                    </label>
                    <input
                      value={instructions}
                      onChange={(e) => setInstructions(e.target.value)}
                      placeholder="Submission checklist, format notes, or escalation contact..."
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                    />
                  </div>
                </div>
              </div>
            </div>

            {isDepartmentScopedHead && (
              <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/70 px-3.5 py-2.5 text-xs text-[#665E59]">
                Department Head Task Authority: tasks and eligible member/role targets are scoped to{' '}
                <strong className="text-[#282321]">
                  {formSelectableDepts.map((d) => d.name).join(', ') || 'your assigned department'}
                </strong>
                .
              </div>
            )}

            {/* Departments & Roles Multi-Checkbox */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
              <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/60 p-4 space-y-2.5">
                <p className="text-xs font-semibold text-[#282321]">Assigned Department(s) *</p>
                <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                  {formSelectableDepts.map((d) => {
                    const lockedSingle = isDepartmentScopedHead && formSelectableDepts.length === 1;
                    return (
                      <label key={d.id} className="flex items-center gap-2 text-xs text-[#282321] cursor-pointer">
                        <input
                          type="checkbox"
                          disabled={lockedSingle}
                          checked={selectedDeptIds.includes(d.id)}
                          onChange={() => {
                            if (lockedSingle) return;
                            toggleId(selectedDeptIds, d.id, setSelectedDeptIds);
                          }}
                        />
                        <span>{d.name}</span>
                      </label>
                    );
                  })}
                </div>
                <label className="flex items-start gap-2 border-t border-[#DDD4C6] pt-2 text-[11px] text-[#665E59] cursor-pointer">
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
              <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/60 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-[#282321]">
                    Target Roles (Multi-Select)
                  </p>
                  <span className="text-[11px] text-[#571C2C] tabular-nums">
                    {selectedRoleIds.length} selected
                  </span>
                </div>
                <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                  {activeRoles.map((r) => (
                    <label key={r.id} className="flex items-center gap-2 text-xs text-[#282321] cursor-pointer">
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
              <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/60 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-[#282321]">Individual Members</p>
                  <span className="text-[11px] text-[#571C2C] tabular-nums">
                    {selectedUserIds.length} selected
                  </span>
                </div>
                <input
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Filter members..."
                  className="w-full rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1 text-xs"
                />
                <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                  {filteredProfiles.map((p) => (
                    <label key={p.id} className="flex items-center gap-2 text-xs text-[#282321] cursor-pointer">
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
            <div className="flex flex-col gap-3 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/40 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2 text-xs text-[#665E59]">
                <Paperclip className="h-4 w-4 text-[#571C2C]" />
                <span>
                  Supporting Attachments ({attachmentPaths.length} attached) — recipients are
                  automatically deduplicated across overlapping roles and departments.
                </span>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-1.5 text-xs font-medium text-[#282321] hover:bg-[#F8F4ED]">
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
                className="rounded-lg border border-[#DDD4C6] px-4 py-2 text-xs font-medium text-[#665E59]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-[#571C2C] px-5 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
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
        <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 space-y-3">
          <div className="flex flex-wrap gap-2">
            {['all', 'todo', 'in_progress', 'in_review', 'completed', 'cancelled'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setFilterStatus(st)}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-medium capitalize transition-colors ${
                  filterStatus === st
                    ? 'bg-[#571C2C] text-[#F8F4ED]'
                    : 'border border-[#DDD4C6] bg-[#F8F4ED]/60 text-[#665E59]'
                }`}
              >
                {st === 'all' ? 'All Statuses' : st.replace('_', ' ')}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="relative lg:col-span-2">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#665E59]" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search tasks, instructions, or assignees..."
                className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] pl-8 pr-3 py-1.5 text-xs"
              />
            </div>
            <select
              value={filterDept}
              onChange={(e) => setFilterDept(e.target.value)}
              className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs"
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
              className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs"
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
                className="flex-1 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-2.5 py-1.5 text-xs"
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
                    ? 'border-[#9B2C2C] bg-[#FBF2F1] text-[#9B2C2C]'
                    : 'border-[#DDD4C6] bg-[#F8F4ED] text-[#665E59]'
                }`}
              >
                Overdue
              </button>
            </div>
          </div>
        </div>

        {/* Tasks Table */}
        <div className="overflow-x-auto rounded-xl border border-[#DDD4C6] bg-[#FFFCF7]">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[#DDD4C6] bg-[#F8F4ED] text-xs font-medium text-[#665E59]">
              <tr>
                <th className="px-4 py-3">Task & Deadline</th>
                <th className="px-4 py-3">Departments</th>
                <th className="px-4 py-3">Recipients / Roles</th>
                <th className="px-4 py-3">Priority</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DDD4C6]">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[#665E59]">
                    Loading organizational tasks...
                  </td>
                </tr>
              ) : filteredTasks.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-[#665E59]">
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
                    !['completed', 'cancelled'].includes(t.status) &&
                    Boolean(t.due_date) &&
                    new Date(t.due_date!).getTime() < nowMs;

                  return (
                    <tr key={t.id} className="hover:bg-[#F8F4ED]/60">
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => openTaskDetail(t)}
                          className="text-left font-medium text-[#282321] hover:text-[#571C2C]"
                        >
                          {t.title}
                        </button>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#665E59]">
                          {t.custom_category && (
                            <span className="font-medium text-[#72283D]">{t.custom_category}</span>
                          )}
                          {t.custom_category && t.due_date && <span aria-hidden="true">·</span>}
                          {t.due_date && (
                            <span
                              className={`inline-flex items-center gap-1 ${
                                isOverdue ? 'font-semibold text-[#9B2C2C]' : ''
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
                            <span className="font-semibold text-[#9B2C2C]">· OVERDUE</span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#665E59]">{deptNames || '—'}</td>
                      <td className="px-4 py-3 text-xs">
                        <p className="text-[#282321] font-medium tabular-nums">
                          {recipientCount > 0
                            ? `${recipientCount} assigned`
                            : t.assignee?.full_name || 'Unassigned'}
                        </p>
                        {roleNames.length > 0 && (
                          <p className="text-[11px] text-[#571C2C]">
                            Roles: {roleNames.join(', ')}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs capitalize text-[#665E59]">{t.priority}</td>
                      <td className="px-4 py-3">
                        <StatusText status={t.status} />
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <select
                            aria-label={`Change status for ${t.title}`}
                            value={t.status}
                            onChange={(e) => handleStatusChange(t.id, e.target.value as TaskStatus)}
                            className="rounded border border-[#DDD4C6] bg-[#F8F4ED] px-2 py-1 text-xs"
                          >
                            <option value="todo">To Do</option>
                            <option value="in_progress">In Progress</option>
                            <option value="in_review">In Review</option>
                            <option value="completed">Completed</option>
                            <option value="cancelled">Cancelled</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => openTaskDetail(t)}
                            title="Inspect task history"
                            className="rounded border border-[#DDD4C6] px-2 py-1 text-xs text-[#665E59] hover:text-[#282321]"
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#282321]/55 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-xs text-[#571C2C]">
                  <FileText className="h-3.5 w-3.5" />
                  <span>
                    Task Record &amp; Activity History
                    {detailTask.custom_category ? ` · ${detailTask.custom_category}` : ''}
                  </span>
                </div>
                <h3 className="mt-1 font-display text-xl font-semibold text-[#282321]">
                  {detailTask.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailTask(null)}
                className="rounded-lg p-1.5 text-[#665E59] hover:bg-[#F8F4ED]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#DDD4C6] bg-[#F8F4ED] p-4 text-xs sm:grid-cols-5">
              <div>
                <p className="text-[#665E59]">Status</p>
                <StatusText status={detailTask.status} />
              </div>
              <div>
                <p className="text-[#665E59]">Priority</p>
                <p className="font-semibold capitalize text-[#282321]">{detailTask.priority}</p>
              </div>
              <div>
                <p className="text-[#665E59]">Start Date</p>
                <p className="font-medium text-[#282321] tabular-nums">
                  {detailTask.start_date
                    ? new Date(detailTask.start_date).toLocaleDateString()
                    : '—'}
                </p>
              </div>
              <div>
                <p className="text-[#665E59]">Deadline</p>
                <p className="font-medium text-[#282321] tabular-nums">
                  {detailTask.due_date ? new Date(detailTask.due_date).toLocaleDateString() : '—'}
                </p>
              </div>
              <div>
                <p className="text-[#665E59]">Grace Period</p>
                <p className="font-mono font-medium text-[#282321] tabular-nums">
                  {detailTask.grace_period_hours ?? 24}h
                </p>
              </div>
            </div>

            {detailTask.description && (
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[#282321]">Description</p>
                <p className="text-xs leading-relaxed text-[#665E59]">{detailTask.description}</p>
              </div>
            )}

            {detailTask.additional_instructions && (
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[#282321]">Additional Instructions</p>
                <p className="text-xs leading-relaxed text-[#665E59]">
                  {detailTask.additional_instructions}
                </p>
              </div>
            )}

            {/* Recipients */}
            <div className="space-y-2">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-[#282321]">
                <Users className="h-3.5 w-3.5 text-[#571C2C]" />
                Deduplicated Recipients ({detailTask.assignments?.length || 0})
              </p>
              {detailTask.assignments && detailTask.assignments.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {detailTask.assignments.map((a) => (
                    <span
                      key={a.id}
                      className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-2.5 py-1 text-[11px] text-[#282321]"
                    >
                      {a.profile?.full_name || a.profile?.email || a.user_id} (
                      {a.assigned_via_type})
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[#665E59]">
                  Primary Assignee: {detailTask.assignee?.full_name || 'Unassigned'}
                </p>
              )}
            </div>

            {/* Assignee Completion Proof Submission */}
            {(() => {
              const isAssignedToMe = Boolean(
                currentUserId &&
                  (detailTask.assigned_to === currentUserId ||
                    (detailTask.assignments || []).some((a) => a.user_id === currentUserId))
              );
              const mySubmission = (detailTask.submissions || []).find(
                (s) => s.user_id === currentUserId
              );
              if (!isAssignedToMe || detailTask.status === 'cancelled') return null;

              return (
                <div className="space-y-3 rounded-xl border border-[#DDD4C6] bg-[#F8F4ED]/70 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="flex items-center gap-1.5 text-xs font-semibold text-[#282321]">
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#571C2C]" />
                      <span>My Completion Proof Submission</span>
                    </p>
                    {mySubmission && <StatusText status={mySubmission.submission_state} />}
                  </div>
                  {mySubmission?.review_note && (
                    <p className="rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-2 text-xs text-[#665E59]">
                      <strong className="text-[#282321]">Reviewer Note:</strong>{' '}
                      {mySubmission.review_note}
                    </p>
                  )}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-[#665E59]">
                        Proof Images ({proofPaths.length}/6 uploaded) — JPG, PNG, or WEBP
                      </span>
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-1.5 text-xs font-medium text-[#282321] hover:bg-[#EEE7DD]">
                        <Upload className="h-3.5 w-3.5 text-[#571C2C]" />
                        <span>{uploadingProof ? 'Uploading...' : 'Upload Proof Image'}</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="hidden"
                          disabled={uploadingProof}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleProofUpload(f);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                    {proofPaths.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {proofPaths.map((p, idx) => (
                          <div
                            key={p}
                            className="inline-flex items-center gap-2 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1 text-[11px]"
                          >
                            <button
                              type="button"
                              onClick={() => openTaskProofUrl(p)}
                              className="inline-flex items-center gap-1 font-medium text-[#571C2C] hover:underline"
                            >
                              <ExternalLink className="h-3 w-3" />
                              Proof #{idx + 1}
                            </button>
                            <button
                              type="button"
                              aria-label={`Remove proof ${idx + 1}`}
                              onClick={() =>
                                setProofPaths((prev) => prev.filter((item) => item !== p))
                              }
                              className="text-[#665E59] hover:text-[#9B2C2C]"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    <AutoResizeTextarea
                      minRows={2}
                      value={proofNote}
                      onChange={(e) => setProofNote(e.target.value)}
                      placeholder="Summarize completed deliverables or notes for verification..."
                      className="w-full rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-2 text-xs text-[#282321] focus:border-[#571C2C] focus:outline-none"
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={submittingProof || uploadingProof || proofPaths.length === 0}
                        onClick={handleSubmitProof}
                        className="rounded-lg bg-[#571C2C] px-4 py-1.5 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
                      >
                        {submittingProof ? 'Submitting Proof...' : 'Submit Completion Proof'}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Proof Verification Queue (Global or Department-Scoped when granted tasks.verify) */}
            {(detailTask.can_verify_task ?? canVerifyProofs) && (() => {
              const existingSubs = detailTask.submissions || [];
              const assigneeIds = new Set<string>();
              if (detailTask.assigned_to) assigneeIds.add(detailTask.assigned_to);
              for (const a of detailTask.assignments || []) assigneeIds.add(a.user_id);

              const rows: {
                userId: string;
                label: string;
                state: string;
                proofPaths: string[];
                submissionNote: string;
                reviewNote: string;
                extendedUntil: string | null;
              }[] = existingSubs.map((s) => ({
                userId: s.user_id,
                label: s.profile?.full_name || s.profile?.email || s.user_id,
                state: s.submission_state,
                proofPaths: s.proof_paths || [],
                submissionNote: s.submission_note || '',
                reviewNote: s.review_note || '',
                extendedUntil: s.extended_until || null,
              }));

              for (const uid of assigneeIds) {
                if (!rows.some((r) => r.userId === uid)) {
                  const assignment = (detailTask.assignments || []).find((a) => a.user_id === uid);
                  const prof = assignment?.profile || (detailTask.assigned_to === uid ? detailTask.assignee : null);
                  rows.push({
                    userId: uid,
                    label: prof?.full_name || prof?.email || uid,
                    state: 'pending',
                    proofPaths: [],
                    submissionNote: '',
                    reviewNote: '',
                    extendedUntil: null,
                  });
                }
              }

              return (
                <div className="space-y-3 border-t border-[#DDD4C6] pt-4">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-[#282321]">
                    <ShieldCheck className="h-3.5 w-3.5 text-[#571C2C]" />
                    <span>Proof Verification &amp; Credit Review ({rows.length})</span>
                  </p>
                  {rows.length === 0 ? (
                    <p className="text-xs text-[#665E59]">No assignees attached to this task yet.</p>
                  ) : (
                    <div className="space-y-3">
                      {rows.map((row) => (
                        <div
                          key={row.userId}
                          className="rounded-xl border border-[#DDD4C6] bg-[#F8F4ED]/60 p-3.5 text-xs space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[#282321]">{row.label}</span>
                            <StatusText status={row.state} />
                          </div>
                          {row.submissionNote && (
                            <p className="text-[#665E59]">
                              <strong className="text-[#282321]">Member Note:</strong>{' '}
                              {row.submissionNote}
                            </p>
                          )}
                          {row.extendedUntil && (
                            <p className="text-[11px] font-mono text-[#72283D] tabular-nums">
                              Extended Until: {new Date(row.extendedUntil).toLocaleString()}
                            </p>
                          )}
                          {row.proofPaths.length > 0 ? (
                            <div className="flex flex-wrap gap-2">
                              {row.proofPaths.map((p, i) => (
                                <button
                                  key={p}
                                  type="button"
                                  onClick={() => openTaskProofUrl(p)}
                                  className="inline-flex items-center gap-1 rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1 text-[11px] font-medium text-[#571C2C] hover:bg-[#EEE7DD]"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  View Proof #{i + 1}
                                </button>
                              ))}
                            </div>
                          ) : (
                            <p className="text-[11px] text-[#665E59]">
                              No proof images uploaded yet.
                            </p>
                          )}

                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <input
                              value={reviewNotesByUser[row.userId] ?? row.reviewNote}
                              onChange={(e) =>
                                setReviewNotesByUser((prev) => ({
                                  ...prev,
                                  [row.userId]: e.target.value,
                                }))
                              }
                              placeholder="Verification note / rejection reason..."
                              className="rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5 text-xs"
                            />
                            <input
                              type="datetime-local"
                              aria-label={`Extend deadline for ${row.label}`}
                              value={extendDateByUser[row.userId] || ''}
                              onChange={(e) =>
                                setExtendDateByUser((prev) => ({
                                  ...prev,
                                  [row.userId]: e.target.value,
                                }))
                              }
                              className="rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5 text-xs font-mono"
                            />
                          </div>

                          <div className="flex flex-wrap gap-2 pt-1">
                            {row.proofPaths.length > 0 && (
                              <button
                                type="button"
                                disabled={reviewingUserId === row.userId}
                                onClick={() =>
                                  handleVerifySubmission(detailTask.id, row.userId, 'approve')
                                }
                                className="rounded bg-[#245C3E] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#1B452E] disabled:opacity-50"
                              >
                                Approve (+1 Credit)
                              </button>
                            )}
                            {row.proofPaths.length > 0 && (
                              <button
                                type="button"
                                disabled={reviewingUserId === row.userId}
                                onClick={() =>
                                  handleVerifySubmission(detailTask.id, row.userId, 'reject')
                                }
                                className="rounded border border-[#9B2C2C]/40 bg-[#FBF2F1] px-2.5 py-1 text-[11px] font-medium text-[#9B2C2C] hover:bg-[#F5E2E0] disabled:opacity-50"
                              >
                                Reject Proof
                              </button>
                            )}
                            {canExtendTasks && (
                              <button
                                type="button"
                                disabled={reviewingUserId === row.userId || !extendDateByUser[row.userId]}
                                onClick={() =>
                                  handleVerifySubmission(detailTask.id, row.userId, 'extend')
                                }
                                className="rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1 text-[11px] font-medium text-[#282321] hover:bg-[#EEE7DD] disabled:opacity-50"
                              >
                                Extend Deadline
                              </button>
                            )}
                            {canExcuseTasks && (
                              <button
                                type="button"
                                disabled={reviewingUserId === row.userId}
                                onClick={() =>
                                  handleVerifySubmission(detailTask.id, row.userId, 'excuse')
                                }
                                className="rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1 text-[11px] font-medium text-[#72283D] hover:bg-[#EEE7DD] disabled:opacity-50"
                              >
                                Excuse
                              </button>
                            )}
                            {canReverseDeduction && (
                              <button
                                type="button"
                                disabled={reviewingUserId === row.userId}
                                onClick={() =>
                                  handleVerifySubmission(detailTask.id, row.userId, 'reverse_deduction')
                                }
                                className="rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1 text-[11px] font-medium text-[#571C2C] hover:bg-[#EEE7DD] disabled:opacity-50"
                              >
                                Reverse Deduction (+1)
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Activity History */}
            <div className="space-y-2 border-t border-[#DDD4C6] pt-4">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-[#282321]">
                <History className="h-3.5 w-3.5 text-[#571C2C]" />
                Task Activity & Reassignment History
              </p>
              {detailHistory.length === 0 ? (
                <p className="text-xs text-[#665E59]">No activity logged yet.</p>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {detailHistory.map((h) => (
                    <div
                      key={h.id}
                      className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/50 p-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold capitalize text-[#571C2C]">
                          {h.event_type.replace('_', ' ')}
                        </span>
                        <span className="flex items-center gap-1 text-[11px] text-[#665E59]">
                          <Calendar className="h-3 w-3" />
                          {new Date(h.created_at).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-1 text-[#282321]">{h.note}</p>
                      <p className="mt-0.5 text-[11px] text-[#665E59]">Actor: {h.actor_email}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#DDD4C6] pt-4">
              {(detailTask.can_delete_task ?? canDelete) ? (
                <button
                  type="button"
                  onClick={() => setDeleteTarget(detailTask)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#9B2C2C] hover:underline"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete Task
                </button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                {(detailTask.can_edit_task ?? canCreate) && (
                  <button
                    type="button"
                    onClick={() => openEditTask(detailTask)}
                    className="rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F]"
                  >
                    Edit / Reassign Task
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDetailTask(null)}
                  className="rounded-lg border border-[#DDD4C6] px-4 py-2 text-xs font-medium text-[#665E59]"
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
