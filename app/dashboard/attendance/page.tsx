'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  CalendarCheck2,
  CheckCircle2,
  Download,
  Edit3,
  Plus,
  Save,
  Shield,
  StopCircle,
  Trash2,
  Users,
} from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { StatusText } from '@/components/ui/status-text';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type {
  AttendanceActivityType,
  AttendanceSessionRecord,
  AttendanceStatus,
  Department,
} from '@/lib/types';

function previewPointDelta(status: AttendanceStatus, isOnApprovedLeave = false): number {
  if (isOnApprovedLeave) return 0;
  switch (status) {
    case 'present':
      return 1;
    case 'late':
      return 0.5;
    case 'absent':
      return -1;
    default:
      return 0;
  }
}

function formatPointText(val: number): string {
  const rounded = Math.round(val * 100) / 100;
  if (rounded > 0) return `+${rounded} pt`;
  if (rounded < 0) return `${rounded} pt`;
  return '0 pt';
}

interface AttendanceSummary {
  totalSessions: number;
  presentCount: number;
  lateCount: number;
  absentCount: number;
  excusedLeaveCount: number;
  attendanceRate: number | null;
  attendancePointsNet?: number;
}

interface RosterMember {
  user_id: string;
  member_code: string;
  status: string;
  full_name: string;
  email: string;
  department_ids?: string[];
}

const ACTIVITY_LABELS: Record<AttendanceActivityType, string> = {
  org_meeting: 'Organization Meeting',
  dept_meeting: 'Department Meeting',
  event: 'Official Event',
  workshop: 'Workshop',
  training: 'Training Session',
  other: 'Other Activity',
};

export default function DashboardAttendancePage() {
  const { authFetch, firebaseUser, hasPermission, role } = useAuth();
  const notify = useNotify();

  const [sessions, setSessions] = useState<AttendanceSessionRecord[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [allowedDepartments, setAllowedDepartments] = useState<Department[]>([]);
  const [roster, setRoster] = useState<RosterMember[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [canDelete, setCanDelete] = useState(false);
  const [isGlobalAuthority, setIsGlobalAuthority] = useState(false);
  const [isDepartmentScopedHead, setIsDepartmentScopedHead] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AttendanceSessionRecord | null>(null);
  const [pointsMigrationPending, setPointsMigrationPending] = useState(false);
  const [summary, setSummary] = useState<AttendanceSummary>({
    totalSessions: 0,
    presentCount: 0,
    lateCount: 0,
    absentCount: 0,
    excusedLeaveCount: 0,
    attendanceRate: null,
    attendancePointsNet: 0,
  });
  const [loading, setLoading] = useState(true);

  const [filterDeptId, setFilterDeptId] = useState('');
  const [filterType, setFilterType] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // Create session drawer
  const [showCreate, setShowCreate] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newType, setNewType] = useState<AttendanceActivityType>('dept_meeting');
  const [newDeptId, setNewDeptId] = useState('');
  const [newDate, setNewDate] = useState('');
  const [newEndDate, setNewEndDate] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [selectedRosterUserIds, setSelectedRosterUserIds] = useState<string[]>([]);
  const [useAllEligibleMembers, setUseAllEligibleMembers] = useState(true);
  const [creating, setCreating] = useState(false);

  // Selected session marking + metadata editing
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draftStatuses, setDraftStatuses] = useState<
    Record<string, { status: AttendanceStatus; note: string }>
  >({});
  const [savingMarks, setSavingMarks] = useState(false);
  const [processingLifecycleAction, setProcessingLifecycleAction] = useState(false);
  const [editingDetails, setEditingDetails] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editType, setEditType] = useState<AttendanceActivityType>('dept_meeting');
  const [editDate, setEditDate] = useState('');
  const [editEndDate, setEditEndDate] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [savingDetails, setSavingDetails] = useState(false);

  const canExport =
    role === 'super_admin' ||
    role === 'administrator' ||
    role === 'department_head' ||
    hasPermission('attendance.export');

  const loadAttendance = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (filterDeptId) qs.set('departmentId', filterDeptId);
      if (filterType) qs.set('activityType', filterType);
      if (startDate) qs.set('startDate', startDate);
      if (endDate) qs.set('endDate', endDate);
      const res = await authFetch(`/api/attendance?${qs.toString()}`);
      const data = await res.json();
      if (res.ok) {
        setSessions(data.sessions || []);
        const allDepts: Department[] = data.departments || [];
        const allowedDepts: Department[] = data.allowedDepartments || allDepts;
        setDepartments(allDepts);
        setAllowedDepartments(allowedDepts);
        setRoster(data.roster || []);
        setCanManage(Boolean(data.canManage));
        setCanDelete(Boolean(data.canDelete));
        setIsGlobalAuthority(Boolean(data.isGlobalAuthority));
        setIsDepartmentScopedHead(Boolean(data.isDepartmentScopedHead));
        setPointsMigrationPending(Boolean(data.pointsMigrationPending));
        if (!data.isGlobalAuthority && allowedDepts.length > 0) {
          setNewDeptId((prev) =>
            prev && allowedDepts.some((d) => d.id === prev) ? prev : allowedDepts[0].id
          );
        }
        if (data.summary) setSummary(data.summary);
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch, filterDeptId, filterType, startDate, endDate]);

  useEffect(() => {
    if (firebaseUser?.emailVerified) {
      void Promise.resolve().then(() => loadAttendance());
    }
  }, [firebaseUser, loadAttendance]);

  useOrivaRealtime(
    ['attendance_sessions', 'attendance_records', 'attendance_point_ledger'],
    () => {
      void loadAttendance();
    },
    Boolean(firebaseUser?.emailVerified)
  );

  const selectedSession = sessions.find((s) => s.id === selectedId) || null;

  const eligibleCreateRoster = useMemo(() => {
    if (!newDeptId) return roster;
    return roster.filter(
      (m) => !Array.isArray(m.department_ids) || m.department_ids.includes(newDeptId)
    );
  }, [roster, newDeptId]);

  const activeSessionRoster = useMemo(() => {
    if (!selectedSession) return [];
    if (!selectedSession.department_id) return roster;
    return roster.filter(
      (m) =>
        !Array.isArray(m.department_ids) ||
        m.department_ids.includes(selectedSession.department_id!)
    );
  }, [roster, selectedSession]);

  const selectSessionForMarking = (session: AttendanceSessionRecord) => {
    setSelectedId(session.id);
    setEditingDetails(false);
    setEditTitle(session.title);
    setEditType(session.activity_type);
    setEditDate(session.session_date ? session.session_date.slice(0, 16) : '');
    setEditEndDate(session.end_date ? session.end_date.slice(0, 16) : '');
    setEditLocation(session.location || '');
    setEditNotes(session.notes || '');

    const scopedRoster = session.department_id
      ? roster.filter(
          (m) =>
            !Array.isArray(m.department_ids) || m.department_ids.includes(session.department_id!)
        )
      : roster;

    const nextMap: Record<string, { status: AttendanceStatus; note: string }> = {};
    for (const r of session.records || []) {
      nextMap[r.user_id] = { status: r.status, note: r.note || '' };
    }
    for (const member of scopedRoster) {
      if (!nextMap[member.user_id]) {
        nextMap[member.user_id] = {
          status: member.status === 'on_leave' ? 'excused' : 'not_recorded',
          note: member.status === 'on_leave' ? 'Approved leave period' : '',
        };
      }
    }
    setDraftStatuses(nextMap);
  };

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isGlobalAuthority && !newDeptId) {
      notify.warning('Department required', 'Select your headed department for this session.');
      return;
    }
    if (!useAllEligibleMembers && selectedRosterUserIds.length === 0) {
      notify.warning('Select members', 'Choose at least one eligible member or enable full department roster.');
      return;
    }
    if (newEndDate && newDate && new Date(newEndDate).getTime() < new Date(newDate).getTime()) {
      notify.warning('Invalid schedule', 'Session end date/time cannot be earlier than start date/time.');
      return;
    }
    setCreating(true);
    try {
      const res = await authFetch('/api/attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newTitle,
          activityType: newType,
          departmentId: newDeptId || null,
          sessionDate: newDate ? new Date(newDate).toISOString() : new Date().toISOString(),
          endDate: newEndDate ? new Date(newEndDate).toISOString() : null,
          location: newLocation,
          notes: newNotes,
          ...(useAllEligibleMembers ? {} : { targetUserIds: selectedRosterUserIds }),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Could not create session', data.error || 'Check session inputs.');
      } else {
        notify.success('Attendance session created', newTitle);
        setNewTitle('');
        setNewEndDate('');
        setNewLocation('');
        setNewNotes('');
        setSelectedRosterUserIds([]);
        setUseAllEligibleMembers(true);
        setShowCreate(false);
        await loadAttendance();
      }
    } catch {
      notify.error('Network connection error', 'Failed to create session.');
    } finally {
      setCreating(false);
    }
  };

  const handleSaveSessionDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSession) return;
    setSavingDetails(true);
    try {
      const res = await authFetch('/api/attendance', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: selectedSession.id,
          title: editTitle,
          activityType: editType,
          sessionDate: editDate ? new Date(editDate).toISOString() : undefined,
          endDate: editEndDate ? new Date(editEndDate).toISOString() : null,
          location: editLocation,
          notes: editNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Update failed', data.error || 'Could not update session details.');
      } else {
        notify.success('Session details updated', editTitle);
        setEditingDetails(false);
        await loadAttendance();
      }
    } catch {
      notify.error('Network connection error', 'Failed to update session details.');
    } finally {
      setSavingDetails(false);
    }
  };

  const buildScopedEntries = () => {
    const allowedSet = new Set(activeSessionRoster.map((m) => m.user_id));
    return Object.entries(draftStatuses)
      .filter(([userId]) => allowedSet.size === 0 || allowedSet.has(userId))
      .map(([userId, val]) => ({
        userId,
        status: val.status,
        note: val.note,
      }));
  };

  const handleSaveAttendance = async () => {
    if (!selectedSession) return;
    setSavingMarks(true);
    try {
      const entries = buildScopedEntries();
      const res = await authFetch('/api/attendance', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: selectedSession.id, action: 'save_records', entries }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Save failed', data.error || 'Could not update attendance.');
      } else {
        const extra =
          data.pointsResult?.insertedCount > 0
            ? ` ${data.pointsResult.insertedCount} point ledger adjustment(s) recorded.`
            : '';
        notify.success('Attendance saved', `${data.updatedCount} record(s) updated.${extra}`);
        await loadAttendance();
      }
    } catch {
      notify.error('Network connection error', 'Unable to save attendance.');
    } finally {
      setSavingMarks(false);
    }
  };

  const handleLifecycleAction = async (
    action: 'end_now' | 'finalize_and_process' | 'process_points'
  ) => {
    if (!selectedSession) return;
    setProcessingLifecycleAction(true);
    try {
      const includeEntries = action !== 'end_now' ? buildScopedEntries() : undefined;
      const res = await authFetch('/api/attendance', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: selectedSession.id,
          action,
          ...(includeEntries && includeEntries.length > 0 ? { entries: includeEntries } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Action blocked', data.error || 'Could not complete session lifecycle action.');
      } else if (action === 'end_now') {
        notify.success('Session marked as ended', 'You may now finalize attendance and process points.');
      } else {
        const inserted = data.pointsResult?.insertedCount ?? 0;
        notify.success(
          'Attendance points processed',
          `${inserted} member point ledger entry(ies) recorded and leaderboard updated.`
        );
      }
      await loadAttendance();
    } catch {
      notify.error('Network connection error', 'Unable to run attendance action.');
    } finally {
      setProcessingLifecycleAction(false);
    }
  };

  const handleDeleteSession = async () => {
    if (!deleteTarget) return;
    const res = await authFetch(`/api/attendance?id=${encodeURIComponent(deleteTarget.id)}`, {
      method: 'DELETE',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify.error('Delete denied', data.error || 'Unable to delete attendance session.');
    } else {
      notify.info('Session deleted', `${deleteTarget.title} removed.`);
      if (selectedId === deleteTarget.id) setSelectedId(null);
      setDeleteTarget(null);
      await loadAttendance();
    }
  };

  const handleExportCsv = async () => {
    const qs = new URLSearchParams({ format: 'csv' });
    if (filterDeptId) qs.set('departmentId', filterDeptId);
    if (filterType) qs.set('activityType', filterType);
    if (startDate) qs.set('startDate', startDate);
    if (endDate) qs.set('endDate', endDate);

    const res = await authFetch(`/api/attendance?${qs.toString()}`);
    if (!res.ok) {
      notify.error('Export failed', 'Unable to download attendance CSV.');
      return;
    }
    const csvText = await res.text();
    const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'oriva-attendance-report.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const canManageSelected = Boolean(
    selectedSession && (selectedSession.can_manage_session ?? (isGlobalAuthority && canManage))
  );
  const canDeleteSelected = Boolean(
    selectedSession && (selectedSession.can_delete_session ?? (isGlobalAuthority && canDelete))
  );

  return (
    <WorkspaceShell
      title="Attendance & Participation"
      breadcrumb="ORIVA / Workspace / Attendance"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {canExport && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 text-xs font-medium text-[#1E1617] hover:bg-[#F3E7CE]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </button>
          )}
          {canManage && (
            <button
              type="button"
              onClick={() => setShowCreate((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#8A112C] px-3.5 py-1.5 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Session</span>
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-6">
        {isDepartmentScopedHead && (
          <div className="flex items-center gap-2 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] px-4 py-3 text-xs text-[#5E514F]">
            <Shield className="h-4 w-4 text-[#8A112C] shrink-0" />
            <span>
              Department Head Attendance Scope: you can create, edit, and mark sessions exclusively
              for{' '}
              <strong className="text-[#1E1617]">
                {allowedDepartments.map((d) => d.name).join(', ') || 'your assigned department'}
              </strong>
              . Organization-wide sessions remain read-only for your personal attendance record.
            </span>
          </div>
        )}

        {pointsMigrationPending && (
          <div className="rounded-xl border border-[#D29F58]/60 bg-[#FAF1DF] px-4 py-3 text-xs text-[#5E514F]">
            Database migration <code className="font-mono text-[#1E1617]">0009_oriva_master_enhancements.sql</code> is required to persist finalized attendance points to the leaderboard ledger.
          </div>
        )}

        {/* Metrics Summary */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
            <p className="text-xs text-[#5E514F]">Attendance Rate</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#8A112C] font-mono tabular-nums">
              {summary.attendanceRate !== null ? `${summary.attendanceRate}%` : '—'}
            </p>
            <p className="text-[11px] text-[#5E514F]">Excludes approved leave</p>
          </div>
          <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
            <p className="text-xs text-[#5E514F]">My Net Points</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#633056] font-mono tabular-nums">
              {Math.round((summary.attendancePointsNet ?? 0) * 100) / 100}
            </p>
            <p className="text-[11px] text-[#5E514F]">Processed sessions only</p>
          </div>
          <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
            <p className="text-xs text-[#5E514F]">Sessions</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#1E1617] font-mono tabular-nums">
              {summary.totalSessions}
            </p>
          </div>
          <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
            <p className="text-xs text-[#5E514F]">Present / Late</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#166534] font-mono tabular-nums">
              {summary.presentCount + summary.lateCount}
            </p>
          </div>
          <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
            <p className="text-xs text-[#5E514F]">Absent</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#B91C1C] font-mono tabular-nums">
              {summary.absentCount}
            </p>
          </div>
          <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
            <p className="text-xs text-[#5E514F]">Excused / Leave</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#D05D48] font-mono tabular-nums">
              {summary.excusedLeaveCount}
            </p>
          </div>
        </div>

        {/* Create Session Form */}
        {showCreate && canManage && (
          <form
            onSubmit={handleCreateSession}
            className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-[#1E1617]">
                Create Attendance Session
              </h2>
              <span className="text-[11px] font-medium text-[#8A112C]">
                {isGlobalAuthority
                  ? 'Scope: Global / Any Department'
                  : `Scope: ${allowedDepartments.map((d) => d.name).join(', ')}`}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] text-[#5E514F]">Session Title</label>
                <input
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Monthly Department Sync"
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-[#5E514F]">Activity Type</label>
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as AttendanceActivityType)}
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                >
                  {Object.entries(ACTIVITY_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-[#5E514F]">Department Scope</label>
                <select
                  required={!isGlobalAuthority}
                  value={newDeptId}
                  onChange={(e) => {
                    setNewDeptId(e.target.value);
                    setSelectedRosterUserIds([]);
                  }}
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                >
                  {isGlobalAuthority && <option value="">Organization-wide</option>}
                  {(isGlobalAuthority ? departments : allowedDepartments).map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-[#5E514F]">Start Date &amp; Time</label>
                <input
                  required
                  type="datetime-local"
                  value={newDate}
                  onChange={(e) => setNewDate(e.target.value)}
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-[#5E514F]">
                  End Date &amp; Time (defaults to +2h)
                </label>
                <input
                  type="datetime-local"
                  value={newEndDate}
                  onChange={(e) => setNewEndDate(e.target.value)}
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-[#5E514F]">Location / Room</label>
                <input
                  value={newLocation}
                  onChange={(e) => setNewLocation(e.target.value)}
                  placeholder="Location or video call room"
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[#5E514F]">Agenda / Notes</label>
              <input
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder="Session agenda / notes"
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
              />
            </div>

            {/* Eligible Member Scope Selector */}
            <div className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF]/55 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-[#1E1617]">
                  <Users className="h-3.5 w-3.5 text-[#8A112C]" />
                  Eligible Roster ({eligibleCreateRoster.length} active verified members)
                </span>
                <label className="inline-flex items-center gap-2 text-xs text-[#1E1617] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useAllEligibleMembers}
                    onChange={(e) => setUseAllEligibleMembers(e.target.checked)}
                  />
                  <span>Include all eligible members in scope</span>
                </label>
              </div>
              {!useAllEligibleMembers && (
                <div className="max-h-36 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-1.5 pt-1">
                  {eligibleCreateRoster.map((m) => (
                    <label
                      key={m.user_id}
                      className="flex items-center gap-2 text-xs text-[#1E1617] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={selectedRosterUserIds.includes(m.user_id)}
                        onChange={() =>
                          setSelectedRosterUserIds((prev) =>
                            prev.includes(m.user_id)
                              ? prev.filter((x) => x !== m.user_id)
                              : [...prev, m.user_id]
                          )
                        }
                      />
                      <span className="truncate">
                        {m.full_name} ({m.member_code})
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            <div className="flex gap-2">
              <button
                type="submit"
                disabled={creating}
                className="rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF] disabled:opacity-60"
              >
                {creating ? 'Creating...' : 'Save Session'}
              </button>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-4 py-2 text-xs font-medium"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {/* Filters */}
        <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4 sm:grid-cols-4">
          <select
            value={filterDeptId}
            onChange={(e) => setFilterDeptId(e.target.value)}
            className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
          >
            <option value="">All Accessible Departments</option>
            {(isGlobalAuthority ? departments : allowedDepartments).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
          >
            <option value="">All Activity Types</option>
            {Object.entries(ACTIVITY_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            aria-label="Start date"
            className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
          />
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            aria-label="End date"
            className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
          />
        </div>

        {/* Sessions + Marking Grid */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] divide-y divide-[#E3D4B7] lg:col-span-5">
            {loading ? (
              <p className="p-6 text-sm text-[#5E514F]">Loading sessions...</p>
            ) : sessions.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <CalendarCheck2 className="mx-auto h-6 w-6 text-[#D05D48]" />
                <p className="text-sm text-[#5E514F]">
                  No attendance sessions recorded for the selected filters.
                </p>
              </div>
            ) : (
              sessions.map((s) => {
                const ownRec = (s.records || []).find((r) => r.user_id === firebaseUser?.uid);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => selectSessionForMarking(s)}
                    className={`w-full p-4 text-left transition-colors hover:bg-[#FAF1DF] space-y-1.5 ${
                      selectedId === s.id ? 'bg-[#FAF1DF]' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-medium text-sm text-[#1E1617]">{s.title}</p>
                      {ownRec ? (
                        <StatusText status={ownRec.status} />
                      ) : s.lifecycle_status ? (
                        <StatusText status={s.lifecycle_status} />
                      ) : null}
                    </div>
                    <p className="text-xs text-[#5E514F]">
                      {ACTIVITY_LABELS[s.activity_type]} · {s.department?.name || 'Organization-wide'}
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <p className="font-mono text-[11px] text-[#5E514F]">
                        {new Date(s.session_date).toLocaleString()} {s.location ? `· ${s.location}` : ''}
                      </p>
                      {s.lifecycle_status && <StatusText status={s.lifecycle_status} />}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 lg:col-span-7">
            {!selectedSession ? (
              <p className="text-sm text-[#5E514F]">
                Select a session on the left to view attendance records
                {canManage ? ' or mark member attendance' : ''}.
              </p>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E3D4B7] pb-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-display text-lg font-semibold text-[#1E1617]">
                        {selectedSession.title}
                      </h2>
                      {selectedSession.lifecycle_status && (
                        <StatusText status={selectedSession.lifecycle_status} />
                      )}
                    </div>
                    <p className="text-xs text-[#5E514F]">
                      {new Date(selectedSession.session_date).toLocaleString()}
                      {selectedSession.end_date
                        ? ` – ${new Date(selectedSession.end_date).toLocaleString()}`
                        : ''}{' '}
                      · {selectedSession.department?.name || 'Organization-wide'}
                      {selectedSession.editing_scope ? ` · ${selectedSession.editing_scope} scope` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {canManageSelected && (
                      <button
                        type="button"
                        onClick={() => setEditingDetails((v) => !v)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-2 text-xs font-medium text-[#1E1617] hover:bg-[#FAF1DF]"
                      >
                        <Edit3 className="h-3.5 w-3.5 text-[#8A112C]" />
                        <span>{editingDetails ? 'Close Edit' : 'Edit Details'}</span>
                      </button>
                    )}
                    {canDeleteSelected && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(selectedSession)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#B91C1C]/35 bg-[#FFFDF8] px-3 py-2 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Delete</span>
                      </button>
                    )}
                    {canManageSelected && (
                      <button
                        type="button"
                        disabled={savingMarks}
                        onClick={handleSaveAttendance}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF] disabled:opacity-60"
                      >
                        <Save className="h-3.5 w-3.5" />
                        <span>{savingMarks ? 'Saving...' : 'Save Roster'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Attendance Lifecycle & Point Processing Controls */}
                {canManageSelected && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E3D4B7] bg-[#FAF1DF]/75 px-4 py-3 text-xs">
                    <div className="space-y-0.5 text-[#5E514F]">
                      <p className="font-medium text-[#1E1617] inline-flex items-center gap-1.5">
                        <Award className="h-3.5 w-3.5 text-[#8A112C]" />
                        <span>
                          Attendance Scoring: Present +1 · Late +0.5 · Absent -1 · Excused / Leave 0
                        </span>
                      </p>
                      <p className="text-[11px]">
                        {selectedSession.lifecycle_status === 'scheduled' &&
                          'Session has not started yet. Points cannot be processed until the session ends.'}
                        {selectedSession.lifecycle_status === 'in_progress' &&
                          'Session is currently in progress. Wait for the end time or click "End Session Now" before finalizing points.'}
                        {selectedSession.lifecycle_status === 'ended_pending_finalization' &&
                          'Session has ended. Review statuses and click "Finalize & Process Points" to award leaderboard points.'}
                        {selectedSession.lifecycle_status === 'finalized' &&
                          'Session attendance is finalized. Process points now to apply scores to the combined leaderboard.'}
                        {selectedSession.lifecycle_status === 'points_processed' &&
                          'Points processed into the permanent ledger. Saving future record changes automatically creates adjustment/reversal entries.'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {selectedSession.lifecycle_status === 'in_progress' && (
                        <button
                          type="button"
                          disabled={processingLifecycleAction}
                          onClick={() => handleLifecycleAction('end_now')}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#D05D48] bg-[#FFFDF8] px-3 py-1.5 text-xs font-medium text-[#8A112C] hover:bg-[#FAF1DF] disabled:opacity-60"
                        >
                          <StopCircle className="h-3.5 w-3.5" />
                          <span>End Session Now</span>
                        </button>
                      )}
                      {selectedSession.lifecycle_status === 'ended_pending_finalization' && (
                        <button
                          type="button"
                          disabled={processingLifecycleAction}
                          onClick={() => handleLifecycleAction('finalize_and_process')}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#633056] px-3.5 py-1.5 text-xs font-medium text-[#FAF1DF] hover:bg-[#4e2444] disabled:opacity-60"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>
                            {processingLifecycleAction
                              ? 'Processing...'
                              : 'Finalize & Process Points'}
                          </span>
                        </button>
                      )}
                      {selectedSession.lifecycle_status === 'finalized' && (
                        <button
                          type="button"
                          disabled={processingLifecycleAction}
                          onClick={() => handleLifecycleAction('process_points')}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#166534] px-3.5 py-1.5 text-xs font-medium text-[#FAF1DF] disabled:opacity-60"
                        >
                          <Award className="h-3.5 w-3.5" />
                          <span>
                            {processingLifecycleAction ? 'Processing...' : 'Process Attendance Points'}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {editingDetails && canManageSelected && (
                  <form
                    onSubmit={handleSaveSessionDetails}
                    className="rounded-xl border border-[#E3D4B7] bg-[#FAF1DF]/70 p-4 space-y-3"
                  >
                    <p className="text-xs font-semibold text-[#1E1617]">Edit Session Metadata</p>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <input
                        required
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        placeholder="Session title"
                        className="rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 text-xs"
                      />
                      <select
                        value={editType}
                        onChange={(e) => setEditType(e.target.value as AttendanceActivityType)}
                        className="rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 text-xs"
                      >
                        {Object.entries(ACTIVITY_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                      <div>
                        <label className="mb-0.5 block text-[10px] text-[#5E514F]">Start Date &amp; Time</label>
                        <input
                          type="datetime-local"
                          value={editDate}
                          onChange={(e) => setEditDate(e.target.value)}
                          className="w-full rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="mb-0.5 block text-[10px] text-[#5E514F]">End Date &amp; Time</label>
                        <input
                          type="datetime-local"
                          value={editEndDate}
                          onChange={(e) => setEditEndDate(e.target.value)}
                          className="w-full rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 text-xs"
                        />
                      </div>
                      <input
                        value={editLocation}
                        onChange={(e) => setEditLocation(e.target.value)}
                        placeholder="Location"
                        className="rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 text-xs sm:col-span-2"
                      />
                    </div>
                    <input
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                      placeholder="Session notes"
                      className="w-full rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 text-xs"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingDetails(false)}
                        className="rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 text-xs"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingDetails}
                        className="rounded-lg bg-[#8A112C] px-3.5 py-1.5 text-xs font-medium text-[#FAF1DF] disabled:opacity-60"
                      >
                        {savingDetails ? 'Saving...' : 'Update Session'}
                      </button>
                    </div>
                  </form>
                )}

                {canManageSelected ? (
                  <div className="divide-y divide-[#E3D4B7] max-h-[480px] overflow-y-auto">
                    {activeSessionRoster.length === 0 ? (
                      <p className="py-6 text-xs text-[#5E514F]">
                        No active, verified members found in this department roster.
                      </p>
                    ) : (
                      activeSessionRoster.map((m) => {
                        const entry = draftStatuses[m.user_id] || {
                          status:
                            m.status === 'on_leave'
                              ? ('excused' as AttendanceStatus)
                              : ('not_recorded' as AttendanceStatus),
                          note: m.status === 'on_leave' ? 'Approved leave period' : '',
                        };
                        const savedRec = (selectedSession.records || []).find(
                          (r) => r.user_id === m.user_id
                        );
                        const ptDelta = previewPointDelta(
                          entry.status,
                          Boolean(savedRec?.is_on_approved_leave || m.status === 'on_leave')
                        );
                        return (
                          <div key={m.user_id} className="py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="min-w-0 flex-1">
                              <p className="font-medium text-[#1E1617] truncate">
                                {m.full_name}{' '}
                                {m.status === 'on_leave' && (
                                  <span className="text-[#D05D48]">(Approved Leave)</span>
                                )}
                              </p>
                              <p className="font-mono text-[11px] text-[#5E514F]">{m.member_code}</p>
                            </div>
                            <span
                              className={`font-mono text-[11px] font-semibold tabular-nums ${
                                ptDelta > 0
                                  ? 'text-[#166534]'
                                  : ptDelta < 0
                                    ? 'text-[#B91C1C]'
                                    : 'text-[#5E514F]'
                              }`}
                            >
                              {formatPointText(ptDelta)}
                            </span>
                            <select
                              value={entry.status}
                              onChange={(e) =>
                                setDraftStatuses((prev) => ({
                                  ...prev,
                                  [m.user_id]: {
                                    ...entry,
                                    status: e.target.value as AttendanceStatus,
                                  },
                                }))
                              }
                              className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-2.5 py-1.5 text-xs"
                            >
                              <option value="present">Present (+1)</option>
                              <option value="late">Late (+0.5)</option>
                              <option value="absent">Absent (-1)</option>
                              <option value="excused">Excused / Leave (0)</option>
                              <option value="not_recorded">Not Recorded (0)</option>
                            </select>
                            <input
                              value={entry.note}
                              onChange={(e) =>
                                setDraftStatuses((prev) => ({
                                  ...prev,
                                  [m.user_id]: { ...entry, note: e.target.value },
                                }))
                              }
                              placeholder="Optional note"
                              className="w-36 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-2.5 py-1.5 text-xs"
                            />
                          </div>
                        );
                      })
                    )}
                  </div>
                ) : (
                  <div className="space-y-3 text-xs">
                    {(selectedSession.records || []).length === 0 ? (
                      <p className="text-[#5E514F]">Your attendance for this session has not been recorded yet.</p>
                    ) : (
                      (selectedSession.records || []).map((r) => {
                        const ptDelta = previewPointDelta(r.status, r.is_on_approved_leave);
                        return (
                          <div key={r.id} className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-3 flex items-center justify-between gap-2">
                            <div>
                              <p className="font-medium text-[#1E1617]">Your Attendance Status</p>
                              {r.is_on_approved_leave && (
                                <p className="text-[#D05D48]">Excluded from percentage and penalties due to approved leave</p>
                              )}
                              {r.note && <p className="text-[#5E514F]">{r.note}</p>}
                            </div>
                            <div className="flex items-center gap-3">
                              <span
                                className={`font-mono text-xs font-semibold tabular-nums ${
                                  ptDelta > 0
                                    ? 'text-[#166534]'
                                    : ptDelta < 0
                                      ? 'text-[#B91C1C]'
                                      : 'text-[#5E514F]'
                                }`}
                              >
                                {formatPointText(ptDelta)}
                              </span>
                              <StatusText status={r.status} />
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      {deleteTarget && (
        <ConfirmDialog
          open={Boolean(deleteTarget)}
          title="Delete Attendance Session"
          description={`Permanently delete "${deleteTarget.title}" and its attendance records?`}
          confirmLabel="Delete Session"
          variant="danger"
          onConfirm={handleDeleteSession}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </WorkspaceShell>
  );
}
