'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CalendarCheck2, Download, Plus, Save, Trash2 } from 'lucide-react';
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

interface AttendanceSummary {
  totalSessions: number;
  presentCount: number;
  lateCount: number;
  absentCount: number;
  excusedLeaveCount: number;
  attendanceRate: number | null;
}

interface RosterMember {
  user_id: string;
  member_code: string;
  status: string;
  full_name: string;
  email: string;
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
  const [roster, setRoster] = useState<RosterMember[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [canDelete, setCanDelete] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AttendanceSessionRecord | null>(null);
  const [summary, setSummary] = useState<AttendanceSummary>({
    totalSessions: 0,
    presentCount: 0,
    lateCount: 0,
    absentCount: 0,
    excusedLeaveCount: 0,
    attendanceRate: null,
  });
  const [loading, setLoading] = useState(true);

  const [filterDeptId, setFilterDeptId] = useState('');
  const [filterType, setFilterType] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // Create session drawer
  const [showCreate, setShowCreate] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newType, setNewType] = useState<AttendanceActivityType>('org_meeting');
  const [newDeptId, setNewDeptId] = useState('');
  const [newDate, setNewDate] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [creating, setCreating] = useState(false);

  // Selected session marking
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draftStatuses, setDraftStatuses] = useState<
    Record<string, { status: AttendanceStatus; note: string }>
  >({});
  const [savingMarks, setSavingMarks] = useState(false);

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
        setDepartments(data.departments || []);
        setRoster(data.roster || []);
        setCanManage(Boolean(data.canManage));
        setCanDelete(Boolean(data.canDelete));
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
    ['attendance_sessions', 'attendance_records'],
    () => {
      void loadAttendance();
    },
    Boolean(firebaseUser?.emailVerified)
  );

  const selectedSession = sessions.find((s) => s.id === selectedId) || null;

  const selectSessionForMarking = (session: AttendanceSessionRecord) => {
    setSelectedId(session.id);
    const nextMap: Record<string, { status: AttendanceStatus; note: string }> = {};
    for (const r of session.records || []) {
      nextMap[r.user_id] = { status: r.status, note: r.note || '' };
    }
    for (const member of roster) {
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
          location: newLocation,
          notes: newNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Could not create session', data.error || 'Check session inputs.');
      } else {
        notify.success('Attendance session created', newTitle);
        setNewTitle('');
        setNewLocation('');
        setNewNotes('');
        setShowCreate(false);
        await loadAttendance();
      }
    } catch {
      notify.error('Network connection error', 'Failed to create session.');
    } finally {
      setCreating(false);
    }
  };

  const handleSaveAttendance = async () => {
    if (!selectedSession) return;
    setSavingMarks(true);
    try {
      const entries = Object.entries(draftStatuses).map(([userId, val]) => ({
        userId,
        status: val.status,
        note: val.note,
      }));
      const res = await authFetch('/api/attendance', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: selectedSession.id, entries }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Save failed', data.error || 'Could not update attendance.');
      } else {
        notify.success('Attendance saved', `${data.updatedCount} record(s) updated.`);
        await loadAttendance();
      }
    } catch {
      notify.error('Network connection error', 'Unable to save attendance.');
    } finally {
      setSavingMarks(false);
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
        {/* Metrics Summary */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
            <p className="text-xs text-[#5E514F]">Attendance Rate</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#8A112C]">
              {summary.attendanceRate !== null ? `${summary.attendanceRate}%` : '—'}
            </p>
            <p className="text-[11px] text-[#5E514F]">Excludes approved leave</p>
          </div>
          <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
            <p className="text-xs text-[#5E514F]">Sessions</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#1E1617]">
              {summary.totalSessions}
            </p>
          </div>
          <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
            <p className="text-xs text-[#5E514F]">Present / Late</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#166534]">
              {summary.presentCount + summary.lateCount}
            </p>
          </div>
          <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
            <p className="text-xs text-[#5E514F]">Absent</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#B91C1C]">
              {summary.absentCount}
            </p>
          </div>
          <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
            <p className="text-xs text-[#5E514F]">Excused / Leave</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#D05D48]">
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
            <h2 className="font-display text-base font-semibold text-[#1E1617]">
              Create Attendance Session
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <input
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Session title (e.g. Monthly General Assembly)"
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
              />
              <select
                value={newType}
                onChange={(e) => setNewType(e.target.value as AttendanceActivityType)}
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
              >
                {Object.entries(ACTIVITY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <select
                value={newDeptId}
                onChange={(e) => setNewDeptId(e.target.value)}
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
              >
                <option value="">Organization-wide</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <input
                required
                type="datetime-local"
                value={newDate}
                onChange={(e) => setNewDate(e.target.value)}
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
              />
              <input
                value={newLocation}
                onChange={(e) => setNewLocation(e.target.value)}
                placeholder="Location or video call room"
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
              />
              <input
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder="Session agenda / notes"
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
              />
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
            <option value="">All Departments</option>
            {departments.map((d) => (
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
                      {ownRec && <StatusText status={ownRec.status} />}
                    </div>
                    <p className="text-xs text-[#5E514F]">
                      {ACTIVITY_LABELS[s.activity_type]} · {s.department?.name || 'Organization-wide'}
                    </p>
                    <p className="font-mono text-[11px] text-[#5E514F]">
                      {new Date(s.session_date).toLocaleString()} {s.location ? `· ${s.location}` : ''}
                    </p>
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
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E3D4B7] pb-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-[#1E1617]">
                      {selectedSession.title}
                    </h2>
                    <p className="text-xs text-[#5E514F]">
                      {new Date(selectedSession.session_date).toLocaleString()} ·{' '}
                      {selectedSession.department?.name || 'Organization-wide'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(selectedSession)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#B91C1C]/35 bg-[#FFFDF8] px-3 py-2 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Delete</span>
                      </button>
                    )}
                    {canManage && (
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

                {canManage ? (
                  <div className="divide-y divide-[#E3D4B7] max-h-[480px] overflow-y-auto">
                    {roster.map((m) => {
                      const entry = draftStatuses[m.user_id] || {
                        status: 'not_recorded' as AttendanceStatus,
                        note: '',
                      };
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
                            <option value="present">Present</option>
                            <option value="late">Late</option>
                            <option value="absent">Absent</option>
                            <option value="excused">Excused / Leave</option>
                            <option value="not_recorded">Not Recorded</option>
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
                    })}
                  </div>
                ) : (
                  <div className="space-y-3 text-xs">
                    {(selectedSession.records || []).length === 0 ? (
                      <p className="text-[#5E514F]">Your attendance for this session has not been recorded yet.</p>
                    ) : (
                      (selectedSession.records || []).map((r) => (
                        <div key={r.id} className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-3 flex items-center justify-between">
                          <div>
                            <p className="font-medium text-[#1E1617]">Your Attendance Status</p>
                            {r.is_on_approved_leave && (
                              <p className="text-[#D05D48]">Excluded from percentage due to approved leave</p>
                            )}
                            {r.note && <p className="text-[#5E514F]">{r.note}</p>}
                          </div>
                          <StatusText status={r.status} />
                        </div>
                      ))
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
