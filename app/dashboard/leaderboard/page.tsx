'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Award, CheckCircle2, History, SlidersHorizontal, Trophy } from 'lucide-react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { StatusText } from '@/components/ui/status-text';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type {
  CustomRoleRecord,
  Department,
  LeaderboardRow,
  TaskCreditLedgerEntry,
} from '@/lib/types';

export default function DashboardLeaderboardPage() {
  const { authFetch, firebaseUser, role, hasPermission, loading: authLoading } = useAuth();
  const notify = useNotify();

  const [rows, setRows] = useState<LeaderboardRow[]>([]);
  const [myRank, setMyRank] = useState<LeaderboardRow | null>(null);
  const [myLedger, setMyLedger] = useState<TaskCreditLedgerEntry[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [roles, setRoles] = useState<CustomRoleRecord[]>([]);
  const [canAdjustCredits, setCanAdjustCredits] = useState(false);
  const [loading, setLoading] = useState(true);

  const [departmentId, setDepartmentId] = useState('');
  const [roleId, setRoleId] = useState('');
  const [period, setPeriod] = useState<'all' | '30d' | '90d'>('all');
  const [includeOnLeave, setIncludeOnLeave] = useState(true);

  // Manual credit adjustment modal state
  const [adjustOpen, setAdjustOpen] = useState(false);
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
        setDepartments(data.departments || []);
        setRoles(data.roles || []);
        setCanAdjustCredits(Boolean(data.canAdjustCredits));
      } else {
        notify.error('Access error', data.error || 'Could not load task credit leaderboard.');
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
    ['task_credit_ledger', 'task_submissions'],
    () => {
      void loadLeaderboard();
    },
    Boolean(firebaseUser?.emailVerified && canView)
  );

  const handleSubmitAdjustment = async () => {
    const parsedDelta = Number(delta);
    if (!targetUserId || !Number.isInteger(parsedDelta) || parsedDelta === 0 || reason.trim().length < 3) {
      notify.warning('Invalid adjustment', 'Select a member, a non-zero integer delta, and provide a clear reason.');
      return;
    }
    setSubmittingAdjust(true);
    try {
      const res = await authFetch('/api/leaderboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetUserId,
          delta: parsedDelta,
          reason: reason.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Adjustment rejected', data.error || 'Could not adjust task credit.');
      } else {
        notify.success('Task credit adjusted', 'Ledger updated and audited.');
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
      title="Task Credit Leaderboard"
      breadcrumb="ORIVA / Workspace / Credit Leaderboard"
      actions={
        canView &&
        canAdjustCredits && (
          <button
            type="button"
            onClick={() => setAdjustOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#8A112C] px-3.5 py-1.5 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21]"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>{adjustOpen ? 'Close Adjustment' : 'Adjust Member Credit'}</span>
          </button>
        )
      }
    >
      {!authLoading && !canView ? (
        <AccessDeniedPanel message="Task Credit Leaderboard is restricted to verified ORIVA organizational members." />
      ) : (
        <div className="space-y-6">
          {/* Personal Standing Summary */}
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-[#D29F58]/50 bg-[#FFFDF8] p-4">
              <p className="text-xs text-[#5E514F]">Your Current Rank</p>
              <p className="mt-1 font-display text-2xl font-bold text-[#8A112C] tabular-nums">
                {myRank ? `#${myRank.rank}` : '—'}
              </p>
              <p className="text-[11px] text-[#5E514F]">Verified member standings</p>
            </div>
            <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
              <p className="text-xs text-[#5E514F]">Net Task Credits</p>
              <p className="mt-1 font-display text-2xl font-bold text-[#1E1617] tabular-nums">
                {myRank?.total_credit ?? 0}
              </p>
              <p className="text-[11px] text-[#5E514F]">Earned minus overdue penalties</p>
            </div>
            <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
              <p className="text-xs text-[#5E514F]">Approved Tasks (+1)</p>
              <p className="mt-1 font-display text-2xl font-bold text-[#166534] tabular-nums">
                {myRank?.approved_tasks_count ?? 0}
              </p>
              <p className="text-[11px] text-[#5E514F]">Proofs verified by HR / Admin</p>
            </div>
            <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
              <p className="text-xs text-[#5E514F]">Overdue Deductions</p>
              <p className="mt-1 font-display text-2xl font-bold text-[#B91C1C] tabular-nums">
                {myRank?.credits_deducted ?? 0}
              </p>
              <p className="text-[11px] text-[#5E514F]">Excused / On-Leave excluded</p>
            </div>
          </section>

          {/* Manual Adjustment Drawer */}
          {adjustOpen && canAdjustCredits && (
            <section className="rounded-xl border border-[#8A112C]/35 bg-[#FFFDF8] p-5 space-y-4">
              <div>
                <h2 className="font-display text-base font-semibold text-[#1E1617]">
                  Manual Credit Adjustment (Audited Ledger)
                </h2>
                <p className="text-xs text-[#5E514F]">
                  Adjust another member&apos;s task credit ledger. Self-credit modification is blocked by server authorization.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <select
                  value={targetUserId}
                  onChange={(e) => setTargetUserId(e.target.value)}
                  className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs sm:col-span-2"
                >
                  <option value="">Select target member...</option>
                  {adjustableMembers.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      #{m.rank} · {m.full_name} ({m.total_credit} credits)
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={-10}
                  max={10}
                  value={delta}
                  onChange={(e) => setDelta(e.target.value)}
                  placeholder="Delta (+1 or -1)"
                  className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={() => setConfirmAdjust(true)}
                  disabled={submittingAdjust}
                  className="rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
                >
                  Apply Adjustment
                </button>
              </div>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Required audit justification (e.g. Retroactive recognition for unlogged assembly deliverable)"
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
              />
            </section>
          )}

          {/* Filters */}
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4 sm:grid-cols-4">
            <select
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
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
              value={roleId}
              onChange={(e) => setRoleId(e.target.value)}
              className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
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
              className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
            >
              <option value="all">All Time</option>
              <option value="30d">Last 30 Days</option>
              <option value="90d">Last 90 Days</option>
            </select>
            <label className="flex items-center gap-2 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs text-[#1E1617] cursor-pointer">
              <input
                type="checkbox"
                checked={includeOnLeave}
                onChange={(e) => setIncludeOnLeave(e.target.checked)}
                className="accent-[#8A112C]"
              />
              <span>Include Members On Leave</span>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Rankings Table */}
            <section className="overflow-hidden rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] lg:col-span-8">
              <div className="flex items-center justify-between border-b border-[#E3D4B7] px-5 py-3.5">
                <div className="flex items-center gap-2">
                  <Trophy className="h-4 w-4 text-[#8A112C]" />
                  <h2 className="font-display text-base font-semibold text-[#1E1617]">
                    Verified Member Standings ({rows.length})
                  </h2>
                </div>
                <span className="text-[11px] text-[#5E514F]">
                  Excludes visitors, applicants &amp; guest customers
                </span>
              </div>
              {loading ? (
                <p className="p-8 text-center text-sm text-[#5E514F]">Computing task credit rankings...</p>
              ) : rows.length === 0 ? (
                <p className="p-8 text-center text-xs text-[#5E514F]">
                  No organizational members match the active filters.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#FAF1DF] text-[#5E514F]">
                      <tr>
                        <th className="px-4 py-3 font-medium">Rank</th>
                        <th className="px-4 py-3 font-medium">Member</th>
                        <th className="px-4 py-3 font-medium">Department &amp; Role</th>
                        <th className="px-4 py-3 font-medium">Standing</th>
                        <th className="px-4 py-3 font-medium text-right">Approved</th>
                        <th className="px-4 py-3 font-medium text-right">Deducted</th>
                        <th className="px-4 py-3 font-medium text-right">Net Credits</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E3D4B7]">
                      {rows.map((r) => {
                        const isMe = r.user_id === firebaseUser?.uid;
                        return (
                          <tr
                            key={r.user_id}
                            className={isMe ? 'bg-[#FAF1DF]' : 'hover:bg-[#FAF1DF]/55'}
                          >
                            <td className="px-4 py-3 font-mono font-bold text-[#8A112C] tabular-nums">
                              #{r.rank}
                            </td>
                            <td className="px-4 py-3">
                              <p className="font-medium text-[#1E1617]">
                                {r.full_name} {isMe ? '(You)' : ''}
                              </p>
                              <p className="text-[11px] text-[#5E514F] truncate max-w-[190px]">
                                {r.email}
                              </p>
                            </td>
                            <td className="px-4 py-3 text-[#5E514F]">
                              <p className="text-[#1E1617]">{r.department_name}</p>
                              <p className="text-[11px]">{r.primary_role_name}</p>
                            </td>
                            <td className="px-4 py-3">
                              <StatusText status={r.membership_status} />
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-[#166534] tabular-nums">
                              {r.approved_tasks_count}
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-[#B91C1C] tabular-nums">
                              {r.credits_deducted}
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-sm font-bold text-[#1E1617] tabular-nums">
                              {r.total_credit}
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
            <section className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-3 lg:col-span-4">
              <div className="flex items-center gap-2 border-b border-[#E3D4B7] pb-3">
                <History className="h-4 w-4 text-[#8A112C]" />
                <h2 className="font-display text-base font-semibold text-[#1E1617]">
                  My Credit Ledger
                </h2>
              </div>
              {myLedger.length === 0 ? (
                <div className="py-6 text-center space-y-2 text-xs text-[#5E514F]">
                  <Award className="mx-auto h-5 w-5 text-[#D05D48]" />
                  <p>No credit entries recorded yet. Complete assigned tasks and submit proof to earn +1 credit per approved task.</p>
                </div>
              ) : (
                <div className="max-h-[480px] space-y-2.5 overflow-y-auto pr-1">
                  {myLedger.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <StatusText status={entry.entry_type} />
                        <span
                          className={`font-mono font-bold tabular-nums ${
                            entry.delta > 0 ? 'text-[#166534]' : 'text-[#B91C1C]'
                          }`}
                        >
                          {entry.delta > 0 ? `+${entry.delta}` : entry.delta}
                        </span>
                      </div>
                      {entry.task?.title && (
                        <p className="font-medium text-[#1E1617] inline-flex items-center gap-1">
                          <CheckCircle2 className="h-3 w-3 text-[#8A112C]" />
                          <span>{entry.task.title}</span>
                        </p>
                      )}
                      <p className="text-[#5E514F]">{entry.reason}</p>
                      <p className="font-mono text-[11px] text-[#5E514F] tabular-nums">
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
          title="Confirm Manual Task Credit Adjustment"
          description={`Apply a credit delta of ${Number(delta) > 0 ? `+${delta}` : delta} to the selected member's permanent credit ledger?`}
          confirmLabel="Confirm Adjustment"
          variant={Number(delta) < 0 ? 'danger' : 'primary'}
          onConfirm={handleSubmitAdjustment}
          onClose={() => setConfirmAdjust(false)}
        />
      )}
    </WorkspaceShell>
  );
}
