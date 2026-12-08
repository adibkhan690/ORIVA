'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { StatusText } from '@/components/ui/status-text';
import { useAuth } from '@/components/providers/auth-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type { Department, TaskPriority, TaskRecord, TaskStatus } from '@/lib/types';

export default function DashboardTasksPage() {
  const { authFetch, role, firebaseUser } = useAuth();
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [profiles, setProfiles] = useState<{ id: string; full_name: string; email: string }[]>([]);
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [loading, setLoading] = useState(true);

  // Create task form (visible for department_head, administrator, super_admin)
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [deptId, setDeptId] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [dueDate, setDueDate] = useState('');
  const [error, setError] = useState('');

  const canCreate = ['department_head', 'administrator', 'super_admin'].includes(role);

  const loadTasks = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/departments');
      const data = await res.json();
      if (res.ok) {
        setTasks(data.tasks || []);
        setDepartments(data.departments || []);
        setProfiles(data.directoryProfiles || []);
        if (!deptId && data.departments?.length > 0) {
          setDeptId(data.departments[0].id);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch, deptId]);

  useEffect(() => {
    if (firebaseUser?.emailVerified) {
      void loadTasks();
    }
  }, [firebaseUser, loadTasks]);

  useOrivaRealtime(['tasks'], loadTasks, Boolean(firebaseUser?.emailVerified));

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const res = await authFetch('/api/admin/departments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create_task',
        departmentId: deptId,
        title,
        description,
        assignedTo: assignedTo || null,
        priority,
        dueDate: dueDate ? new Date(dueDate).toISOString() : null,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || 'Could not create task.');
    } else {
      setTitle('');
      setDescription('');
      setShowForm(false);
      await loadTasks();
    }
  };

  const handleStatusChange = async (taskId: string, status: TaskStatus) => {
    await authFetch('/api/admin/departments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'update_task',
        taskId,
        status,
      }),
    });
    await loadTasks();
  };

  const filtered =
    filterStatus === 'all' ? tasks : tasks.filter((t) => t.status === filterStatus);

  return (
    <WorkspaceShell
      title="Department Tasks"
      breadcrumb="ORIVA / Workspace / Tasks"
      actions={
        canCreate && (
          <button
            type="button"
            onClick={() => setShowForm((s) => !s)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#6B1D2F] px-3.5 py-1.5 text-xs font-medium text-[#FAF7F2] hover:bg-[#541524]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Task</span>
          </button>
        )
      }
    >
      <div className="space-y-6">
        {showForm && canCreate && (
          <form
            onSubmit={handleCreateTask}
            className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-4"
          >
            <h2 className="font-display text-base font-semibold text-[#1B1615]">
              Assign Departmental Task
            </h2>
            {error && (
              <div className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-4 py-2 text-xs text-[#B91C1C]">
                {error}
              </div>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Task title"
                className="rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
              />
              <select
                value={deptId}
                onChange={(e) => setDeptId(e.target.value)}
                className="rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <select
                value={assignedTo}
                onChange={(e) => setAssignedTo(e.target.value)}
                className="rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
              >
                <option value="">Unassigned</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.full_name || p.email}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as TaskPriority)}
                  className="rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
                >
                  <option value="low">Low Priority</option>
                  <option value="medium">Medium Priority</option>
                  <option value="high">High Priority</option>
                </select>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
                />
              </div>
            </div>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Deliverables and instructions..."
              className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
            />
            <div className="flex gap-2">
              <button
                type="submit"
                className="rounded-lg bg-[#6B1D2F] px-4 py-2 text-xs font-medium text-[#FAF7F2]"
              >
                Create Task
              </button>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-lg border border-[#E5DDD0] px-4 py-2 text-xs font-medium text-[#5C514E]"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {/* Filter bar */}
        <div className="flex flex-wrap gap-2">
          {['all', 'todo', 'in_progress', 'in_review', 'completed'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setFilterStatus(st)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-medium capitalize transition-colors ${
                filterStatus === st
                  ? 'bg-[#6B1D2F] text-[#FAF7F2]'
                  : 'border border-[#E5DDD0] bg-white text-[#5C514E]'
              }`}
            >
              {st === 'all' ? 'All Tasks' : st.replace('_', ' ')}
            </button>
          ))}
        </div>

        <div className="overflow-x-auto rounded-xl border border-[#E5DDD0] bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[#E5DDD0] bg-[#FAF7F2] text-xs font-medium text-[#5C514E]">
              <tr>
                <th className="px-4 py-3">Task</th>
                <th className="px-4 py-3">Department</th>
                <th className="px-4 py-3">Assignee</th>
                <th className="px-4 py-3">Priority</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Update</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5DDD0]">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[#5C514E]">
                    Loading tasks...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[#5C514E]">
                    No tasks match this filter.
                  </td>
                </tr>
              ) : (
                filtered.map((t) => {
                  const deptName = departments.find((d) => d.id === t.department_id)?.name || '—';
                  return (
                    <tr key={t.id} className="hover:bg-[#FAF7F2]/60">
                      <td className="px-4 py-3">
                        <p className="font-medium text-[#1B1615]">{t.title}</p>
                        {t.description && (
                          <p className="text-xs text-[#5C514E] line-clamp-1">{t.description}</p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-[#5C514E]">{deptName}</td>
                      <td className="px-4 py-3 text-xs text-[#1B1615]">
                        {t.assignee?.full_name || 'Unassigned'}
                      </td>
                      <td className="px-4 py-3 text-xs capitalize text-[#5C514E]">{t.priority}</td>
                      <td className="px-4 py-3">
                        <StatusText status={t.status} />
                      </td>
                      <td className="px-4 py-3">
                        <select
                          aria-label={`Change status for ${t.title}`}
                          value={t.status}
                          onChange={(e) => handleStatusChange(t.id, e.target.value as TaskStatus)}
                          className="rounded border border-[#E5DDD0] bg-[#FAF7F2] px-2 py-1 text-xs"
                        >
                          <option value="todo">To Do</option>
                          <option value="in_progress">In Progress</option>
                          <option value="in_review">In Review</option>
                          <option value="completed">Completed</option>
                        </select>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </WorkspaceShell>
  );
}
