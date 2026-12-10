'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CalendarDays, ChevronLeft, ChevronRight, ExternalLink, Plus, Trash2 } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import type { CalendarEventCategory, Department, DocumentVisibility } from '@/lib/types';

interface UnifiedCalendarItem {
  id: string;
  source: 'calendar' | 'event' | 'task' | 'attendance' | 'policy' | 'leave';
  title: string;
  description: string;
  category: string;
  departmentId: string | null;
  departmentName: string;
  startAt: string;
  endAt: string;
  location: string;
  href: string;
  editable?: boolean;
}

const SOURCE_COLORS: Record<UnifiedCalendarItem['source'], string> = {
  calendar: 'border-l-[#8A112C]',
  event: 'border-l-[#D05D48]',
  task: 'border-l-[#1E1617]',
  attendance: 'border-l-[#166534]',
  policy: 'border-l-[#9A6700]',
  leave: 'border-l-[#633056]',
};

export default function UnifiedCalendarPage() {
  const { authFetch, firebaseUser } = useAuth();
  const notify = useNotify();

  const [viewMode, setViewMode] = useState<'month' | 'week' | 'day'>('month');
  const [anchorDate, setAnchorDate] = useState(() => new Date());
  const [items, setItems] = useState<UnifiedCalendarItem[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [canDelete, setCanDelete] = useState(false);
  const [filterDeptId, setFilterDeptId] = useState('');
  const [filterSource, setFilterSource] = useState('all');
  const [loading, setLoading] = useState(true);

  const [showCreate, setShowCreate] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState<CalendarEventCategory>('org_meeting');
  const [newDeptId, setNewDeptId] = useState('');
  const [newVisibility, setNewVisibility] = useState<DocumentVisibility>('members');
  const [newStart, setNewStart] = useState('');
  const [newEnd, setNewEnd] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);

  const tz = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  }, []);

  const loadCalendar = useCallback(async () => {
    try {
      const res = await authFetch('/api/calendar');
      const data = await res.json();
      if (res.ok) {
        setItems(data.items || []);
        setDepartments(data.departments || []);
        setCanManage(Boolean(data.canManage));
        setCanDelete(Boolean(data.canDelete));
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    if (firebaseUser?.emailVerified) {
      void Promise.resolve().then(() => loadCalendar());
    }
  }, [firebaseUser, loadCalendar]);

  const filteredItems = useMemo(() => {
    return items.filter((it) => {
      if (filterDeptId && it.departmentId !== filterDeptId) return false;
      if (filterSource !== 'all' && it.source !== filterSource) return false;
      return true;
    });
  }, [items, filterDeptId, filterSource]);

  const monthCells = useMemo(() => {
    const year = anchorDate.getFullYear();
    const month = anchorDate.getMonth();
    const firstDay = new Date(year, month, 1);
    const startWeekday = firstDay.getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: (Date | null)[] = [];
    for (let i = 0; i < startWeekday; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(year, month, d));
    return cells;
  }, [anchorDate]);

  const weekDays = useMemo(() => {
    const base = new Date(anchorDate);
    const diff = base.getDay();
    base.setDate(base.getDate() - diff);
    return Array.from({ length: 7 }).map((_, idx) => {
      const d = new Date(base);
      d.setDate(base.getDate() + idx);
      return d;
    });
  }, [anchorDate]);

  const itemsForDay = useCallback(
    (day: Date) => {
      const y = day.getFullYear();
      const m = day.getMonth();
      const d = day.getDate();
      const dayStart = new Date(y, m, d, 0, 0, 0).getTime();
      const dayEnd = new Date(y, m, d, 23, 59, 59).getTime();
      return filteredItems.filter((it) => {
        const s = new Date(it.startAt).getTime();
        const e = new Date(it.endAt || it.startAt).getTime();
        return s <= dayEnd && e >= dayStart;
      });
    },
    [filteredItems]
  );

  const shiftAnchor = (dir: -1 | 1) => {
    const next = new Date(anchorDate);
    if (viewMode === 'month') next.setMonth(next.getMonth() + dir);
    else if (viewMode === 'week') next.setDate(next.getDate() + dir * 7);
    else next.setDate(next.getDate() + dir);
    setAnchorDate(next);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await authFetch('/api/calendar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newTitle,
          description: newDesc,
          category: newCategory,
          departmentId: newDeptId || null,
          visibility: newVisibility,
          startAt: newStart,
          endAt: newEnd || newStart,
          timezone: tz,
          location: newLocation,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Could not save event', data.error || 'Check date and title.');
      } else {
        notify.success('Calendar event added', newTitle);
        setNewTitle('');
        setNewDesc('');
        setNewLocation('');
        setShowCreate(false);
        await loadCalendar();
      }
    } catch {
      notify.error('Network connection error', 'Unable to save calendar event.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTargetId) return;
    const rawId = deleteTargetId.replace(/^cal:/, '');
    const res = await authFetch(`/api/calendar?id=${encodeURIComponent(rawId)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      notify.success('Calendar event removed', 'Schedule updated.');
      setDeleteTargetId(null);
      await loadCalendar();
    } else {
      notify.error('Delete failed', 'Unable to delete event.');
    }
  };

  return (
    <WorkspaceShell
      title="Unified Organizational Calendar"
      breadcrumb="ORIVA / Workspace / Calendar"
      actions={
        canManage && (
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#8A112C] px-3.5 py-1.5 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Schedule Entry</span>
          </button>
        )
      }
    >
      <div className="space-y-6">
        {showCreate && canManage && (
          <form
            onSubmit={handleCreate}
            className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-4"
          >
            <h2 className="font-display text-base font-semibold text-[#1E1617]">
              Add Organizational Calendar Entry ({tz})
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <input
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Event or meeting title"
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
              />
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as CalendarEventCategory)}
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
              >
                <option value="org_meeting">Organization Meeting</option>
                <option value="dept_meeting">Department Meeting</option>
                <option value="training">Training / Workshop</option>
                <option value="milestone">Milestone</option>
                <option value="deadline">Deadline</option>
                <option value="other">Other</option>
              </select>
              <select
                value={newVisibility}
                onChange={(e) => setNewVisibility(e.target.value as DocumentVisibility)}
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
              >
                <option value="members">All Members</option>
                <option value="department">Department Only</option>
                <option value="admin">Admins Only</option>
                <option value="public">Public</option>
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
                value={newStart}
                onChange={(e) => setNewStart(e.target.value)}
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
              />
              <input
                type="datetime-local"
                value={newEnd}
                onChange={(e) => setNewEnd(e.target.value)}
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
              />
              <input
                value={newLocation}
                onChange={(e) => setNewLocation(e.target.value)}
                placeholder="Location or link"
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
              />
              <input
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Agenda or notes"
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs sm:col-span-2"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF]"
              >
                {saving ? 'Saving...' : 'Save Entry'}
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

        {/* Controls Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => shiftAnchor(-1)}
              aria-label="Previous period"
              className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-1.5 hover:bg-[#F3E7CE]"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="font-display text-base font-semibold text-[#1E1617] min-w-[160px] text-center">
              {anchorDate.toLocaleDateString(undefined, {
                month: 'long',
                year: 'numeric',
                ...(viewMode === 'day' ? { day: 'numeric' } : {}),
              })}
            </span>
            <button
              type="button"
              onClick={() => shiftAnchor(1)}
              aria-label="Next period"
              className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-1.5 hover:bg-[#F3E7CE]"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setAnchorDate(new Date())}
              className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-2.5 py-1 text-xs font-medium"
            >
              Today
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={filterSource}
              onChange={(e) => setFilterSource(e.target.value)}
              className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-2.5 py-1.5 text-xs"
            >
              <option value="all">All Feeds</option>
              <option value="calendar">Meetings &amp; Schedule</option>
              <option value="event">Published Events</option>
              <option value="task">Task Deadlines</option>
              <option value="attendance">Attendance Sessions</option>
              <option value="policy">Policy Deadlines</option>
              <option value="leave">Approved Leaves</option>
            </select>
            <select
              value={filterDeptId}
              onChange={(e) => setFilterDeptId(e.target.value)}
              className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-2.5 py-1.5 text-xs"
            >
              <option value="">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <div className="inline-flex rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-0.5 text-xs">
              {(['month', 'week', 'day'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setViewMode(mode)}
                  className={`rounded-md px-2.5 py-1 capitalize font-medium ${
                    viewMode === mode ? 'bg-[#8A112C] text-[#FAF1DF]' : 'text-[#1E1617]'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Calendar Views */}
        {loading ? (
          <p className="text-sm text-[#5E514F]">Loading schedule...</p>
        ) : viewMode === 'month' ? (
          <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] overflow-hidden">
            <div className="grid grid-cols-7 border-b border-[#E3D4B7] bg-[#FAF1DF] text-center text-[11px] font-semibold text-[#5E514F]">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                <div key={d} className="py-2">
                  {d}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 divide-x divide-y divide-[#E3D4B7]">
              {monthCells.map((cell, idx) => {
                if (!cell) {
                  return <div key={`empty-${idx}`} className="min-h-[92px] bg-[#FAF1DF]/40" />;
                }
                const dayItems = itemsForDay(cell);
                return (
                  <div
                    key={cell.toISOString()}
                    className="min-h-[92px] p-1.5 space-y-1 bg-[#FFFDF8]"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setAnchorDate(cell);
                        setViewMode('day');
                      }}
                      className="font-mono text-[11px] font-semibold text-[#1E1617] hover:text-[#8A112C]"
                    >
                      {cell.getDate()}
                    </button>
                    <div className="space-y-1">
                      {dayItems.slice(0, 3).map((it) => (
                        <Link
                          key={it.id}
                          href={it.href}
                          className={`block truncate rounded border-l-2 bg-[#FAF1DF] px-1.5 py-0.5 text-[10px] font-medium text-[#1E1617] hover:bg-[#F3E7CE] ${SOURCE_COLORS[it.source]}`}
                          title={it.title}
                        >
                          {it.title}
                        </Link>
                      ))}
                      {dayItems.length > 3 && (
                        <p className="text-[10px] text-[#8A112C] font-medium">
                          +{dayItems.length - 3} more
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : viewMode === 'week' ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-7">
            {weekDays.map((day) => {
              const dayItems = itemsForDay(day);
              return (
                <div key={day.toISOString()} className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-3 space-y-2">
                  <p className="font-display text-xs font-semibold text-[#1E1617] border-b border-[#E3D4B7] pb-1.5">
                    {day.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
                  </p>
                  {dayItems.length === 0 ? (
                    <p className="text-[11px] text-[#5E514F]">No entries</p>
                  ) : (
                    dayItems.map((it) => (
                      <Link
                        key={it.id}
                        href={it.href}
                        className={`block rounded-lg border-l-2 bg-[#FAF1DF] p-2 text-xs space-y-0.5 ${SOURCE_COLORS[it.source]}`}
                      >
                        <p className="font-medium text-[#1E1617] leading-snug">{it.title}</p>
                        <p className="font-mono text-[10px] text-[#5E514F]">
                          {new Date(it.startAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </Link>
                    ))
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-3">
            <h3 className="font-display text-base font-semibold text-[#1E1617]">
              Schedule for {anchorDate.toDateString()} ({tz})
            </h3>
            {itemsForDay(anchorDate).length === 0 ? (
              <div className="py-8 text-center space-y-2">
                <CalendarDays className="mx-auto h-6 w-6 text-[#D05D48]" />
                <p className="text-xs text-[#5E514F]">No scheduled items for this day.</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {itemsForDay(anchorDate).map((it) => (
                  <div
                    key={it.id}
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E3D4B7] border-l-4 bg-[#FAF1DF] p-3.5 text-xs ${SOURCE_COLORS[it.source]}`}
                  >
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-[#1E1617]">{it.title}</p>
                      <p className="text-[#5E514F]">
                        {it.departmentName} · {new Date(it.startAt).toLocaleString()}{' '}
                        {it.location ? `· ${it.location}` : ''}
                      </p>
                      {it.description && <p className="text-[#5E514F]">{it.description}</p>}
                    </div>
                    <div className="flex items-center gap-2">
                      <Link
                        href={it.href}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-2.5 py-1 text-xs font-medium text-[#8A112C]"
                      >
                        <span>Open</span>
                        <ExternalLink className="h-3 w-3" />
                      </Link>
                      {canDelete && it.source === 'calendar' && (
                        <button
                          type="button"
                          onClick={() => setDeleteTargetId(it.id)}
                          aria-label="Delete event"
                          className="rounded p-1.5 text-[#B91C1C] hover:bg-[#FEF2F2]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {deleteTargetId && (
        <ConfirmDialog
          open={Boolean(deleteTargetId)}
          title="Delete Calendar Event"
          description="Remove this scheduled entry from the ORIVA calendar?"
          confirmLabel="Delete Event"
          variant="danger"
          onConfirm={handleDelete}
          onClose={() => setDeleteTargetId(null)}
        />
      )}
    </WorkspaceShell>
  );
}
