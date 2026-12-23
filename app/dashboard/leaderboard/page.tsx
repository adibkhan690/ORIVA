'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Award, CalendarCheck2, CheckCircle2, History, SlidersHorizontal, Trophy } from 'lucide-react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { StatusText } from '@/components/ui/status-text';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type {
  AttendancePointLedgerEntry,
  CustomRoleRecord,
  Department,
  LeaderboardRow,
  TaskCreditLedgerEntry,
} from '@/lib/types';

function formatSignedScore(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return rounded > 0 ? `+${rounded}` : String(rounded);
}

export default function DashboardLeaderboardPage() {
  const { authFetch, firebaseUser, role, hasPermission, loading: authLoading } = useAuth();
  const notify = useNotify();

  const [rows, setRows] = useState<LeaderboardRow[]>([]);
  const [myRank, setMyRank] = useState<LeaderboardRow | null>(null);
  const [myLedger, setMyLedger] = useState<TaskCreditLedgerEntry[]>([]);
  const [myAttendanceLedger, setMyAttendanceLedger] = useState<AttendancePointLedgerEntry[]>([]);
  const [attendancePointsMigrationPending, setAttendancePointsMigrationPending] = useState(false);
  const [ledgerTab, setLedgerTab] = useState<'task' | 'attendance'>('task');
  const [departments, setDepartments] = useState<Department[]>([]);
  const [roles, setRoles] = useState<CustomRoleRecord[]>([]);
  const [canAdjustCredits, setCanAdjustCredits] = useState(false);
  const [loading, setLoading] = useState(true);

  const [departmentId, setDepartmentId] = useState('');
  const [roleId, setRoleId] = useState('');
  const [period, setPeriod] = useState<'all' | '30d' | '90d'>('all');
  const [includeOnLeave, setIncludeOnLeave] = useState(true);

  // Manual credit / attendance point adjustment modal state
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustLedgerType, setAdjustLedgerType] = useState<'task' | 'attendance'>('task');
  const [targetUserId, setTargetUserId] = useState('');
  const [delta, setDelta] = useState('1');
  const [reason, setReason] = useState('');
  const [confirmAdjust, setConfirmAdjust] = useState(false);
  const [submittingAdjust, setSubmittingAdjust] = useState(false);

  const isMemberOrAbove = ['member', 'department_head', 'administrator', 'super_admin'].includes(role);
  const canView = isMemberOrAbove && (role === 'super_admin' || hasPermission('leaderboard.view'));

  const loadLeaderboard = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (departmentId) qs.set('departmentId', departmentId);
      if (roleId) qs.set('roleId', roleId);
      qs.set('period', period);
      qs.set('includeOnLeave', includeOnLeave ? 'true' : 'false');

      const res = await authFetch(`/api/leaderboard?${qs.toString()}`);
      const data = await res.json();
      if (res.ok) {
        setRows(data.rows || []);
        setMyRank(data.myRank || null);
        setMyLedger(data.myLedger || []);
        setMyAttendanceLedger(data.myAttendanceLedger || []);
        setAttendancePointsMigrationPending(Boolean(data.attendancePointsMigrationPending));
        setDepartments(data.departments || []);
        setRoles(data.roles || []);
        setCanAdjustCredits(Boolean(data.canAdjustCredits));
      } else {
        notify.error('Access error', data.error || 'Could not load performance leaderboard.');
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch, departmentId, roleId, period, includeOnLeave, notify]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && canView) {
      const timer = window.setTimeout(() => {
        void loadLeaderboard();
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [firebaseUser, canView, loadLeaderboard]);

  useOrivaRealtime(
    ['task_credit_ledger', 'task_submissions', 'attendance_point_ledger', 'attendance_sessions'],
    () => {
      void loadLeaderboard();
    },
    Boolean(firebaseUser?.emailVerified && canView)
  );

  const handleSubmitAdjustment = async () => {
    const parsedDelta = Number(delta);
    const validTask = adjustLedgerType === 'task' && Number.isInteger(parsedDelta);
    const validAtt = adjustLedgerType === 'attendance' && Math.round(parsedDelta * 2) === parsedDelta * 2;
    if (!targetUserId || parsedDelta === 0 || (!validTask && !validAtt) || reason.trim().length < 3) {
      notify.warning(
        'Invalid adjustment',
        adjustLedgerType === 'task'
          ? 'Select a member, a non-zero integer task credit delta, and a clear reason.'
          : 'Select a member, a non-zero 0.5-step attendance point delta, and a clear reason.'
      );
      return;
    }
    setSubmittingAdjust(true);
    try {
      const res = await authFetch('/api/leaderboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetUserId,
          ledgerType: adjustLedgerType,
          delta: parsedDelta,
          reason: reason.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Adjustment rejected', data.error || 'Could not apply adjustment.');
      } else {
        notify.success(
          adjustLedgerType === 'attendance' ? 'Attendance points adjusted' : 'Task credit adjusted',
          'Ledger updated, audited, and combined leaderboard recalculated.'
        );
        setAdjustOpen(false);
        setConfirmAdjust(false);
        setTargetUserId('');
        setDelta('1');
        setReason('');
        await loadLeaderboard();
      }
    } finally {
      setSubmittingAdjust(false);
    }
  };

  const adjustableMembers = rows.filter((r) => r.user_id !== firebaseUser?.uid);

  return (
    <WorkspaceShell
      title="Performance & Credit Leaderboard"
      breadcrumb="ORIVA / Workspace / Leaderboard"
      actions={
        canView &&
        canAdjustCredits && (
          <button
            type="button"
            onClick={() => setAdjustOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#571C2C] px-3.5 py-1.5 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F]"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>{adjustOpen ? 'Close Adjustment' : 'Adjust Member Score'}</span>
          </button>
        )
      }
    >
      {!authLoading && !canView ? (
        <AccessDeniedPanel message="Performance Leaderboard is restricted to verified ORIVA organizational members." />
      ) : (
        <div className="space-y-6">
          {attendancePointsMigrationPending && (
            <div className="rounded-xl border border-[#C5A36B]/60 bg-[#F8F4ED] px-4 py-3 text-xs text-[#665E59]">
              Attendance point ledger requires Supabase migration <code className="font-mono text-[#282321]">0009_oriva_master_enhancements.sql</code>. Task credit standings remain active.
            </div>
          )}

          {/* Personal Combined Standing Summary */}
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-[#C5A36B]/50 bg-[#FFFCF7] p-4">
              <p className="text-xs text-[#665E59]">Your Overall Rank</p>
              <p className="mt-1 font-display text-2xl font-bold text-[#571C2C] tabular-nums">
                {myRank ? `#${myRank.rank}` : '—'}
              </p>
              <p className="text-[11px] text-[#665E59]">Combined score standing</p>
            </div>
            <div className="rounded-xl border border-[#571C2C]/25 bg-[#FFFCF7] p-4">
              <p className="text-xs text-[#665E59]">Overall Score</p>
              <p className="mt-1 font-display text-2xl font-bold text-[#282321] tabular-nums">
                {myRank?.overall_score ?? 0}
              </p>
              <p className="text-[11px] text-[#665E59]">Task Credits + Attendance Points</p>
            </div>
            <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4">
              <p className="text-xs text-[#665E59]">Task Credit Balance</p>
              <p className="mt-1 font-display text-2xl font-bold text-[#245C3E] tabular-nums">
                {myRank?.total_credit ?? 0}
              </p>
              <p className="text-[11px] text-[#665E59]">
                +{myRank?.credits_earned ?? 0} earned · -{myRank?.credits_deducted ?? 0} overdue
              </p>
            </div>
            <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4">
              <p className="text-xs text-[#665E59]">Attendance Points</p>
              <p className="mt-1 font-display text-2xl font-bold text-[#72283D] tabular-nums">
                {myRank?.attendance_points_balance ?? 0}
              </p>
              <p className="text-[11px] text-[#665E59]">
                +{myRank?.attendance_points_earned ?? 0} earned · -{myRank?.attendance_points_deducted ?? 0} absent
              </p>
            </div>
          </section>

          {/* Point Rules Legend */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] px-4 py-2.5 text-[11px] text-[#665E59]">
            <span>
              <strong className="text-[#282321]">Combined Scoring:</strong> Overall Score = Task Credits + Attendance Points
            </span>
            <span>
              Task: Approved <strong className="text-[#245C3E]">+1</strong> · Overdue <strong className="text-[#9B2C2C]">-1</strong>
              {' · '}
              Attendance (finalized): Present <strong className="text-[#245C3E]">+1</strong> · Late{' '}
              <strong className="text-[#9C4E39]">+0.5</strong> · Absent <strong className="text-[#9B2C2C]">-1</strong> · Excused{' '}
              <strong className="text-[#282321]">0</strong>
            </span>
          </div>

          {/* Manual Adjustment Drawer */}
          {adjustOpen && canAdjustCredits && (
            <section className="rounded-xl border border-[#571C2C]/35 bg-[#FFFCF7] p-5 space-y-4">
              <div>
                <h2 className="font-display text-base font-semibold text-[#282321]">
                  Manual Score Adjustment (Audited Ledger)
                </h2>
                <p className="text-xs text-[#665E59]">
                  Adjust another member&apos;s Task Credit or Attendance Point ledger. Self-modification is blocked by server authorization.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
                <select
                  value={adjustLedgerType}
                  onChange={(e) => setAdjustLedgerType(e.target.value as 'task' | 'attendance')}
                  className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs"
                >
                  <option value="task">Task Credits</option>
                  <option value="attendance">Attendance Points</option>
                </select>
                <select
                  value={targetUserId}
                  onChange={(e) => setTargetUserId(e.target.value)}
                  className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs sm:col-span-2"
                >
                  <option value="">Select target member...</option>
                  {adjustableMembers.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      #{m.rank} · {m.full_name} ({m.overall_score} overall)
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  step={adjustLedgerType === 'attendance' ? '0.5' : '1'}
                  min={-10}
                  max={10}
                  value={delta}
                  onChange={(e) => setDelta(e.target.value)}
                  placeholder="Delta"
                  className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={() => setConfirmAdjust(true)}
                  disabled={submittingAdjust}
                  className="rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
                >
                  Apply Adjustment
                </button>
              </div>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Required audit justification (e.g. Verified attendance exception or retroactive task recognition)"
                className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs"
              />
            </section>
          )}

          {/* Filters */}
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 sm:grid-cols-4">
            <select
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
              className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs"
            >
              <option value="">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <select
              value={roleId}
              onChange={(e) => setRoleId(e.target.value)}
              className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs"
            >
              <option value="">All Roles</option>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value as 'all' | '30d' | '90d')}
              className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs"
            >
              <option value="all">All Time</option>
              <option value="30d">Last 30 Days</option>
              <option value="90d">Last 90 Days</option>
            </select>
            <label className="flex items-center gap-2 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-1.5 text-xs text-[#282321] cursor-pointer">
              <input
                type="checkbox"
                checked={includeOnLeave}
                onChange={(e) => setIncludeOnLeave(e.target.checked)}
                className="accent-[#571C2C]"
              />
              <span>Include Members On Leave</span>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Rankings Table */}
            <section className="overflow-hidden rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] lg:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DDD4C6] px-5 py-3.5">
                <div className="flex items-center gap-2">
                  <Trophy className="h-4 w-4 text-[#571C2C]" />
                  <h2 className="font-display text-base font-semibold text-[#282321]">
                    Combined Member Standings ({rows.length})
                  </h2>
                </div>
                <span className="text-[11px] text-[#665E59]">
                  Excludes visitors, applicants &amp; guest customers
                </span>
              </div>
              {loading ? (
                <p className="p-8 text-center text-sm text-[#665E59]">
                  Computing combined task &amp; attendance rankings...
                </p>
              ) : rows.length === 0 ? (
                <p className="p-8 text-center text-xs text-[#665E59]">
                  No organizational members match the active filters.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F8F4ED] text-[#665E59]">
                      <tr>
                        <th className="px-4 py-3 font-medium">Rank</th>
                        <th className="px-4 py-3 font-medium">Member</th>
                        <th className="px-4 py-3 font-medium">Department &amp; Role</th>
                        <th className="px-4 py-3 font-medium">Standing</th>
                        <th className="px-4 py-3 font-medium text-right">Task Credits</th>
                        <th className="px-4 py-3 font-medium text-right">Attendance Pts</th>
                        <th className="px-4 py-3 font-medium text-right">Overall Score</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DDD4C6]">
                      {rows.map((r) => {
                        const isMe = r.user_id === firebaseUser?.uid;
                        return (
                          <tr
                            key={r.user_id}
                            className={isMe ? 'bg-[#F8F4ED]' : 'hover:bg-[#F8F4ED]/55'}
                          >
                            <td className="px-4 py-3 font-mono font-bold text-[#571C2C] tabular-nums">
                              #{r.rank}
                            </td>
                            <td className="px-4 py-3">
                              <p className="font-medium text-[#282321]">
                                {r.full_name} {isMe ? '(You)' : ''}
                              </p>
                              <p className="text-[11px] text-[#665E59] truncate max-w-[190px]">
                                {r.email}
                              </p>
                            </td>
                            <td className="px-4 py-3 text-[#665E59]">
                              <p className="text-[#282321]">{r.department_name}</p>
                              <p className="text-[11px]">{r.primary_role_name}</p>
                            </td>
                            <td className="px-4 py-3">
                              <StatusText status={r.membership_status} />
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums">
                              <span className="font-semibold text-[#245C3E]">{r.total_credit}</span>
                              <span className="block text-[10px] text-[#665E59]">
                                {r.approved_tasks_count} ok · -{r.credits_deducted}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums">
                              <span className="font-semibold text-[#72283D]">
                                {r.attendance_points_balance}
                              </span>
                              <span className="block text-[10px] text-[#665E59]">
                                {r.attendance_sessions_counted} sess
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-sm font-bold text-[#282321] tabular-nums">
                              {r.overall_score}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Personal Ledger Audit History */}
            <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-3 lg:col-span-4">
              <div className="flex items-center justify-between gap-2 border-b border-[#DDD4C6] pb-3">
                <div className="flex items-center gap-2">
                  <History className="h-4 w-4 text-[#571C2C]" />
                  <h2 className="font-display text-base font-semibold text-[#282321]">
                    My Point Ledgers
                  </h2>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-[#F8F4ED] p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setLedgerTab('task')}
                  className={`rounded-md px-2.5 py-1.5 font-medium transition-colors ${
                    ledgerTab === 'task'
                      ? 'bg-[#571C2C] text-[#F8F4ED]'
                      : 'text-[#665E59] hover:text-[#282321]'
                  }`}
                >
                  Task Credits ({myLedger.length})
                </button>
                <button
                  type="button"
                  onClick={() => setLedgerTab('attendance')}
                  className={`rounded-md px-2.5 py-1.5 font-medium transition-colors ${
                    ledgerTab === 'attendance'
                      ? 'bg-[#571C2C] text-[#F8F4ED]'
                      : 'text-[#665E59] hover:text-[#282321]'
                  }`}
                >
                  Attendance Pts ({myAttendanceLedger.length})
                </button>
              </div>

              {ledgerTab === 'task' ? (
                myLedger.length === 0 ? (
                  <div className="py-6 text-center space-y-2 text-xs text-[#665E59]">
                    <Award className="mx-auto h-5 w-5 text-[#9C4E39]" />
                    <p>
                      No task credit entries yet. Complete assigned tasks and submit proof to earn +1 credit per approved task.
                    </p>
                  </div>
                ) : (
                  <div className="max-h-[460px] space-y-2.5 overflow-y-auto pr-1">
                    {myLedger.map((entry) => (
                      <div
                        key={entry.id}
                        className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-3 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <StatusText status={entry.entry_type} />
                          <span
                            className={`font-mono font-bold tabular-nums ${
                              entry.delta > 0 ? 'text-[#245C3E]' : 'text-[#9B2C2C]'
                            }`}
                          >
                            {formatSignedScore(entry.delta)}
                          </span>
                        </div>
                        {entry.task?.title && (
                          <p className="font-medium text-[#282321] inline-flex items-center gap-1">
                            <CheckCircle2 className="h-3 w-3 text-[#571C2C]" />
                            <span>{entry.task.title}</span>
                          </p>
                        )}
                        <p className="text-[#665E59]">{entry.reason}</p>
                        <p className="font-mono text-[11px] text-[#665E59] tabular-nums">
                          {new Date(entry.created_at).toLocaleString()}
                        </p>
                      </div>
                    ))}
                  </div>
                )
              ) : myAttendanceLedger.length === 0 ? (
                <div className="py-6 text-center space-y-2 text-xs text-[#665E59]">
                  <CalendarCheck2 className="mx-auto h-5 w-5 text-[#72283D]" />
                  <p>
                    No attendance point entries yet. Points apply once a session ends and attendance is finalized by leadership.
                  </p>
                </div>
              ) : (
                <div className="max-h-[460px] space-y-2.5 overflow-y-auto pr-1">
                  {myAttendanceLedger.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <StatusText status={entry.entry_type} />
                        <span
                          className={`font-mono font-bold tabular-nums ${
                            entry.delta > 0 ? 'text-[#245C3E]' : 'text-[#9B2C2C]'
                          }`}
                        >
                          {formatSignedScore(entry.delta)}
                        </span>
                      </div>
                      {entry.session?.title && (
                        <p className="font-medium text-[#282321] inline-flex items-center gap-1">
                          <CalendarCheck2 className="h-3 w-3 text-[#72283D]" />
                          <span>{entry.session.title}</span>
                        </p>
                      )}
                      <p className="text-[#665E59]">{entry.reason}</p>
                      <p className="font-mono text-[11px] text-[#665E59] tabular-nums">
                        {new Date(entry.created_at).toLocaleString()}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {confirmAdjust && (
        <ConfirmDialog
          open={confirmAdjust}
          title={
            adjustLedgerType === 'attendance'
              ? 'Confirm Attendance Point Adjustment'
              : 'Confirm Manual Task Credit Adjustment'
          }
          description={`Apply a ${
            adjustLedgerType === 'attendance' ? 'attendance point' : 'task credit'
          } delta of ${Number(delta) > 0 ? `+${delta}` : delta} to the selected member's permanent ledger?`}
          confirmLabel="Confirm Adjustment"
          variant={Number(delta) < 0 ? 'danger' : 'primary'}
          onConfirm={handleSubmitAdjustment}
          onClose={() => setConfirmAdjust(false)}
        />
      )}
    </WorkspaceShell>
  );
}
