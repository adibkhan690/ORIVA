'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Clock,
  ExternalLink,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { StatusText } from '@/components/ui/status-text';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type {
  CustomRoleRecord,
  Department,
  MembershipApplication,
  MembershipHistoryRecord,
  MembershipRequestRecord,
} from '@/lib/types';

type ApprovalTab =
  | 'all'
  | 'applications'
  | 'renewals'
  | 'leave'
  | 'resignation'
  | 'rejoining'
  | 'payments'
  | 'history';

interface ApprovalAppItem extends MembershipApplication {
  isOverdue?: boolean;
}

interface ApprovalRequestItem extends MembershipRequestRecord {
  membership?: {
    member_code: string;
    status: string;
    tier: string;
    digital_id_status?: string;
    on_hold_started_at?: string | null;
    hold_expires_at?: string | null;
    retired_at?: string | null;
  } | null;
  isOverdue?: boolean;
}

interface OnLeaveMemberItem {
  id: string;
  user_id: string;
  member_code: string;
  tier: string;
  expected_return_date: string | null;
  leave_start_date: string | null;
  leave_reason: string;
  profile?: { id: string; full_name: string; email: string; organization_title?: string } | null;
}

interface PendingRenewalItem {
  id: string;
  user_id: string;
  member_code: string;
  tier: string;
  joined_at: string;
  expires_at: string | null;
  updated_at: string;
  isOverdue?: boolean;
  profile?: { id: string; full_name: string; email: string; organization_title?: string } | null;
}

interface PaymentQueueItem {
  id: string;
  method: string;
  amount: number;
  transaction_reference: string;
  status: string;
  submitted_at: string;
  isOverdue?: boolean;
  order?: {
    id: string;
    order_number: string;
    buyer_name: string;
    buyer_email: string;
    total_amount: number;
    currency: string;
    quantity: number;
    event?: { title: string } | null;
  } | null;
}

interface HistoryItem extends MembershipHistoryRecord {
  profile?: { full_name: string; email: string } | null;
}

export default function AdminApprovalsHubPage() {
  const { authFetch, firebaseUser, role, hasPermission, loading: authLoading } = useAuth();
  const notify = useNotify();

  const [tab, setTab] = useState<ApprovalTab>('all');
  const [applications, setApplications] = useState<ApprovalAppItem[]>([]);
  const [requests, setRequests] = useState<ApprovalRequestItem[]>([]);
  const [onLeaveMembers, setOnLeaveMembers] = useState<OnLeaveMemberItem[]>([]);
  const [pendingRenewals, setPendingRenewals] = useState<PendingRenewalItem[]>([]);
  const [payments, setPayments] = useState<PaymentQueueItem[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [customRoles, setCustomRoles] = useState<CustomRoleRecord[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [pendingHours, setPendingHours] = useState(48);
  const [loading, setLoading] = useState(true);
  const [scanningReminders, setScanningReminders] = useState(false);

  const [decisionNote, setDecisionNote] = useState('');
  const [appDeptOverrides, setAppDeptOverrides] = useState<Record<string, string>>({});
  const [rejoinDeptId, setRejoinDeptId] = useState('');
  const [rejoinTier, setRejoinTier] = useState('Standard Member');
  const [rejoinRoleIds, setRejoinRoleIds] = useState<string[]>([]);
  const [processing, setProcessing] = useState(false);
  const [queueLoadedAtMs, setQueueLoadedAtMs] = useState(0);

  const [pendingConfirm, setPendingConfirm] = useState<{
    kind: 'request' | 'return' | 'renewal' | 'application' | 'payment';
    action: string;
    id: string;
    departmentId?: string;
    title: string;
    description: string;
    variant: 'primary' | 'danger' | 'warning';
  } | null>(null);

  const canAccess =
    role === 'super_admin' ||
    role === 'administrator' ||
    hasPermission('approvals.view') ||
    hasPermission('approvals.approve') ||
    hasPermission('members.edit') ||
    hasPermission('payments.approve');

  const canApproveLifecycle =
    role === 'super_admin' ||
    hasPermission('approvals.approve') ||
    hasPermission('approvals.edit');

  const loadQueue = useCallback(async () => {
    try {
      const res = await authFetch('/api/approvals');
      const data = await res.json();
      if (res.ok) {
        setApplications(data.applications || []);
        setRequests(data.membershipRequests || []);
        setOnLeaveMembers(data.onLeaveMembers || []);
        setPendingRenewals(data.pendingRenewals || []);
        setPayments(data.payments || []);
        setDepartments(data.departments || []);
        setCustomRoles(data.customRoles || []);
        setHistory(data.history || []);
        setQueueLoadedAtMs(Date.now());
        if (data.pendingApprovalHours) setPendingHours(data.pendingApprovalHours);
      } else {
        notify.error('Access denied', data.error || 'Could not load approval queues.');
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch, notify]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && canAccess) {
      void Promise.resolve().then(() => loadQueue());
    }
  }, [firebaseUser, canAccess, loadQueue]);

  useOrivaRealtime(
    ['membership_applications', 'membership_requests', 'memberships', 'payments'],
    () => {
      void loadQueue();
    },
    Boolean(firebaseUser?.emailVerified && canAccess)
  );

  const pendingApps = useMemo(
    () => applications.filter((a) => ['submitted', 'under_review'].includes(a.status)),
    [applications]
  );
  const pendingLeaveReqs = useMemo(
    () =>
      requests.filter(
        (r) =>
          r.status === 'pending_review' &&
          ['temporary_leave', 'leave_extension'].includes(r.request_type)
      ),
    [requests]
  );
  const pendingResignReqs = useMemo(
    () =>
      requests.filter((r) => r.status === 'pending_review' && r.request_type === 'resignation'),
    [requests]
  );
  const pendingRejoinReqs = useMemo(
    () => requests.filter((r) => r.status === 'pending_review' && r.request_type === 'rejoining'),
    [requests]
  );
  const pendingPayments = useMemo(
    () => payments.filter((p) => p.status === 'pending'),
    [payments]
  );

  const overdueCount = useMemo(
    () =>
      pendingApps.filter((a) => a.isOverdue).length +
      requests.filter((r) => r.isOverdue).length +
      pendingRenewals.filter((m) => m.isOverdue).length +
      pendingPayments.filter((p) => p.isOverdue).length,
    [pendingApps, requests, pendingRenewals, pendingPayments]
  );

  const runAction = async () => {
    if (!pendingConfirm) return;
    setProcessing(true);
    try {
      let res: Response;
      if (pendingConfirm.kind === 'application') {
        res = await authFetch(`/api/applications/${pendingConfirm.id}/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            decision: pendingConfirm.action,
            reviewNotes: decisionNote,
            tier: 'Standard Member',
            ...(pendingConfirm.action === 'approved' && pendingConfirm.departmentId
              ? { approvedDepartmentId: pendingConfirm.departmentId }
              : {}),
          }),
        });
      } else if (pendingConfirm.kind === 'payment') {
        res = await authFetch(`/api/payments/${pendingConfirm.id}/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            decision: pendingConfirm.action,
            verificationNotes: decisionNote,
          }),
        });
      } else if (pendingConfirm.kind === 'return' || pendingConfirm.kind === 'renewal') {
        res = await authFetch('/api/approvals', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: pendingConfirm.action,
            userId: pendingConfirm.id,
            decisionNote,
          }),
        });
      } else {
        res = await authFetch('/api/approvals', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: pendingConfirm.action,
            requestId: pendingConfirm.id,
            decisionNote,
            assignedDepartmentId: rejoinDeptId || undefined,
            assignedTier: rejoinTier,
            assignedRoleIds: rejoinRoleIds,
          }),
        });
      }

      const data = await res.json();
      if (!res.ok) {
        notify.error('Action failed', data.error || 'Could not process approval.');
      } else {
        notify.success('Decision recorded', 'Status updated and member notified.');
        setDecisionNote('');
        setRejoinRoleIds([]);
        await loadQueue();
      }
    } catch {
      notify.error('Network connection error', 'Unable to finalize decision.');
    } finally {
      setProcessing(false);
      setPendingConfirm(null);
    }
  };

  const triggerReminderScan = async () => {
    setScanningReminders(true);
    try {
      const res = await authFetch('/api/cron/reminders', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Scan failed', data.error || 'Unable to run reminder scan.');
      } else {
        notify.success(
          'Reminder scan complete',
          `${data.dispatchedCount || 0} automated reminder(s) dispatched.`
        );
      }
    } catch {
      notify.error('Network connection error', 'Reminder scan request failed.');
    } finally {
      setScanningReminders(false);
    }
  };

  return (
    <WorkspaceShell
      title="Centralized Approvals Hub"
      breadcrumb="ORIVA / Admin / Approvals"
      actions={
        role === 'super_admin' && (
          <button
            type="button"
            disabled={scanningReminders}
            onClick={triggerReminderScan}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 text-xs font-medium text-[#8A112C] hover:bg-[#F3E7CE] disabled:opacity-60"
          >
            <BellRing className="h-3.5 w-3.5" />
            <span>{scanningReminders ? 'Scanning...' : 'Run Reminder Scan'}</span>
          </button>
        )
      }
    >
      {!authLoading && !canAccess ? (
        <AccessDeniedPanel message="Centralized Approvals Hub requires administrative review permissions." />
      ) : (
        <div className="space-y-6">
          {/* Summary Strip */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
              <p className="text-xs text-[#5E514F]">Applications</p>
              <p className="mt-1 font-display text-2xl font-bold text-[#8A112C]">
                {pendingApps.length}
              </p>
            </div>
            <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
              <p className="text-xs text-[#5E514F]">Renewals</p>
              <p className="mt-1 font-display text-2xl font-bold text-[#8F6224]">
                {pendingRenewals.length}
              </p>
            </div>
            <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
              <p className="text-xs text-[#5E514F]">Leave / Extension</p>
              <p className="mt-1 font-display text-2xl font-bold text-[#1E1617]">
                {pendingLeaveReqs.length}
              </p>
            </div>
            <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
              <p className="text-xs text-[#5E514F]">On Leave (Active)</p>
              <p className="mt-1 font-display text-2xl font-bold text-[#D05D48]">
                {onLeaveMembers.length}
              </p>
            </div>
            <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
              <p className="text-xs text-[#5E514F]">Resignations</p>
              <p className="mt-1 font-display text-2xl font-bold text-[#B91C1C]">
                {pendingResignReqs.length}
              </p>
            </div>
            <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
              <p className="text-xs text-[#5E514F]">Rejoining</p>
              <p className="mt-1 font-display text-2xl font-bold text-[#1E1617]">
                {pendingRejoinReqs.length}
              </p>
            </div>
            <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
              <p className="text-xs text-[#5E514F]">Overdue (&gt;{pendingHours}h)</p>
              <p className="mt-1 font-display text-2xl font-bold text-[#B91C1C]">
                {overdueCount}
              </p>
            </div>
          </div>

          {/* Decision Note Input & Tab Filters */}
          <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4 space-y-4">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['all', 'All Pending'],
                  ['applications', `Applications (${pendingApps.length})`],
                  ['renewals', `Renewals (${pendingRenewals.length})`],
                  ['leave', `Leave & Return (${pendingLeaveReqs.length + onLeaveMembers.length})`],
                  ['resignation', `Resignations (${pendingResignReqs.length})`],
                  ['rejoining', `Rejoining (${pendingRejoinReqs.length})`],
                  ['payments', `Payments (${pendingPayments.length})`],
                  ['history', 'Decision History'],
                ] as [ApprovalTab, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    tab === key
                      ? 'bg-[#8A112C] text-[#FAF1DF]'
                      : 'bg-[#FAF1DF] text-[#1E1617] hover:bg-[#F3E7CE]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {tab !== 'history' && (
              <div>
                <label className="block text-xs font-medium text-[#1E1617] mb-1">
                  Shared Decision / Administrative Note (attached to next approval or rejection)
                </label>
                <input
                  value={decisionNote}
                  onChange={(e) => setDecisionNote(e.target.value)}
                  placeholder="Optional administrative note recorded in audit log and sent to applicant/member..."
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                />
              </div>
            )}
          </div>

          {loading ? (
            <p className="text-sm text-[#5E514F]">Loading approval queues...</p>
          ) : (
            <div className="space-y-6">
              {/* Pending Applications */}
              {(tab === 'all' || tab === 'applications') && (
                <section className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-base font-semibold text-[#1E1617]">
                      Membership Applications ({pendingApps.length})
                    </h2>
                    <Link
                      href="/admin/applications"
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#8A112C] hover:underline"
                    >
                      <span>Full Dossier View</span>
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  </div>
                  {pendingApps.length === 0 ? (
                    <p className="text-xs text-[#5E514F]">No pending membership applications.</p>
                  ) : (
                    <div className="divide-y divide-[#E3D4B7]">
                      {pendingApps.map((app) => (
                        <div key={app.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-[#1E1617]">
                                {app.full_name}
                              </span>
                              <StatusText status={app.status} />
                              {app.isOverdue && (
                                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#B91C1C]">
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                  Overdue
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-[#5E514F]">
                              {app.email} · WhatsApp: {app.whatsapp_normalized || app.phone || '—'} · IG:{' '}
                              {app.instagram_handle || '—'} · Requested Dept:{' '}
                              {app.department?.name || 'General'}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              value={
                                appDeptOverrides[app.id] ??
                                app.approved_department_id ??
                                app.requested_department_id ??
                                app.preferred_department_id ??
                                ''
                              }
                              onChange={(e) =>
                                setAppDeptOverrides((prev) => ({ ...prev, [app.id]: e.target.value }))
                              }
                              className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-2.5 py-1.5 text-xs"
                              aria-label="Approved Department"
                            >
                              <option value="">Requested Dept</option>
                              {departments.map((d) => (
                                <option key={d.id} value={d.id}>
                                  {d.name}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={processing}
                              onClick={() => {
                                const chosenDeptId =
                                  appDeptOverrides[app.id] ??
                                  app.approved_department_id ??
                                  app.requested_department_id ??
                                  app.preferred_department_id ??
                                  '';
                                const deptName =
                                  departments.find((d) => d.id === chosenDeptId)?.name ||
                                  app.department?.name ||
                                  'the selected department';
                                setPendingConfirm({
                                  kind: 'application',
                                  action: 'approved',
                                  id: app.id,
                                  departmentId: chosenDeptId || undefined,
                                  title: `Approve ${app.full_name}`,
                                  description: `Issue Digital ORIVA ID, assign to ${deptName}, and activate membership for ${app.full_name}?`,
                                  variant: 'primary',
                                });
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#166534] px-3 py-1.5 text-xs font-medium text-white"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>Approve</span>
                            </button>
                            <button
                              type="button"
                              disabled={processing}
                              onClick={() =>
                                setPendingConfirm({
                                  kind: 'application',
                                  action: 'rejected',
                                  id: app.id,
                                  title: `Reject ${app.full_name}`,
                                  description: `Decline membership application from ${app.full_name}?`,
                                  variant: 'danger',
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-[#B91C1C] px-3 py-1.5 text-xs font-medium text-white"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              <span>Reject</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* Membership Renewal Requests */}
              {(tab === 'all' || tab === 'renewals') && (
                <section className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-3">
                  <h2 className="font-display text-base font-semibold text-[#1E1617]">
                    Membership Renewal Requests ({pendingRenewals.length})
                  </h2>
                  {pendingRenewals.length === 0 ? (
                    <p className="text-xs text-[#5E514F]">No pending membership renewal requests.</p>
                  ) : (
                    <div className="divide-y divide-[#E3D4B7]">
                      {pendingRenewals.map((m) => (
                        <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-[#1E1617]">
                                {m.profile?.full_name || m.user_id}
                              </span>
                              <span className="font-mono text-xs text-[#8A112C]">({m.member_code})</span>
                              <StatusText status="pending_renewal" />
                              {m.isOverdue && (
                                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#B91C1C]">
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                  Overdue
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-[#5E514F]">
                              {m.profile?.email || ''} · Tier: {m.tier} · Current Expiry:{' '}
                              <span className="font-mono">
                                {m.expires_at ? new Date(m.expires_at).toLocaleDateString() : 'None set'}
                              </span>
                            </p>
                          </div>
                          {canApproveLifecycle && (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={processing}
                                onClick={() =>
                                  setPendingConfirm({
                                    kind: 'renewal',
                                    action: 'approve_renewal',
                                    id: m.user_id,
                                    title: `Renew Membership: ${m.profile?.full_name || m.member_code}`,
                                    description: `Approve renewal for ${m.member_code}, restore Active standing, and extend validity by 1 year?`,
                                    variant: 'primary',
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-lg bg-[#166534] px-3 py-1.5 text-xs font-medium text-white"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                <span>Approve &amp; Renew (+1 Yr)</span>
                              </button>
                              <button
                                type="button"
                                disabled={processing}
                                onClick={() =>
                                  setPendingConfirm({
                                    kind: 'renewal',
                                    action: 'reject_renewal',
                                    id: m.user_id,
                                    title: `Decline Renewal: ${m.profile?.full_name || m.member_code}`,
                                    description: `Decline renewal request for ${m.member_code}?`,
                                    variant: 'danger',
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-lg bg-[#B91C1C] px-3 py-1.5 text-xs font-medium text-white"
                              >
                                <XCircle className="h-3.5 w-3.5" />
                                <span>Decline</span>
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* Temporary Leave & Extension Requests + On-Leave Confirm Return */}
              {(tab === 'all' || tab === 'leave') && (
                <section className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-4">
                  <h2 className="font-display text-base font-semibold text-[#1E1617]">
                    Temporary Leave, Extensions &amp; Return Confirmation
                  </h2>
                  {pendingLeaveReqs.length === 0 && onLeaveMembers.length === 0 ? (
                    <p className="text-xs text-[#5E514F]">No pending leave requests or members on leave.</p>
                  ) : (
                    <div className="space-y-4">
                      {pendingLeaveReqs.map((r) => (
                        <div key={r.id} className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-4 flex flex-wrap items-center justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-[#1E1617]">
                                {r.profile?.full_name || r.user_id}
                              </span>
                              <span className="text-xs font-medium text-[#8A112C] capitalize">
                                {r.request_type.replace(/_/g, ' ')}
                              </span>
                              {r.isOverdue && (
                                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#B91C1C]">
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                  Overdue
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-[#5E514F]">
                              {r.reason} ·{' '}
                              <span className="font-mono">
                                {r.start_date ? `${r.start_date} to ` : 'Until '}
                                {r.expected_return_date}
                              </span>
                            </p>
                          </div>
                          {canApproveLifecycle && (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingConfirm({
                                    kind: 'request',
                                    action:
                                      r.request_type === 'temporary_leave'
                                        ? 'approve_leave'
                                        : 'approve_extension',
                                    id: r.id,
                                    title: `Approve ${r.request_type.replace(/_/g, ' ')}`,
                                    description: `Approve request for ${r.profile?.full_name || r.user_id}?`,
                                    variant: 'primary',
                                  })
                                }
                                className="rounded-lg bg-[#166534] px-3 py-1.5 text-xs font-medium text-white"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingConfirm({
                                    kind: 'request',
                                    action:
                                      r.request_type === 'temporary_leave'
                                        ? 'reject_leave'
                                        : 'reject_extension',
                                    id: r.id,
                                    title: `Reject ${r.request_type.replace(/_/g, ' ')}`,
                                    description: `Decline request from ${r.profile?.full_name || r.user_id}?`,
                                    variant: 'danger',
                                  })
                                }
                                className="rounded-lg bg-[#B91C1C] px-3 py-1.5 text-xs font-medium text-white"
                              >
                                Reject
                              </button>
                            </div>
                          )}
                        </div>
                      ))}

                      {onLeaveMembers.length > 0 && (
                        <div className="space-y-2 pt-2">
                          <p className="text-xs font-semibold text-[#1E1617]">
                            Members Currently On Leave (Super Admin Return Confirmation Required)
                          </p>
                          {onLeaveMembers.map((m) => (
                            <div key={m.id} className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-3.5 flex flex-wrap items-center justify-between gap-3">
                              <div className="space-y-0.5 text-xs">
                                <p className="font-semibold text-[#1E1617]">
                                  {m.profile?.full_name || m.user_id}{' '}
                                  <span className="font-mono text-[#8A112C]">({m.member_code})</span>
                                </p>
                                <p className="text-[#5E514F]">
                                  Expected Return:{' '}
                                  <span className="font-mono">
                                    {m.expected_return_date || 'Not specified'}
                                  </span>{' '}
                                  {m.leave_reason ? `· ${m.leave_reason}` : ''}
                                </p>
                              </div>
                              {canApproveLifecycle && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPendingConfirm({
                                      kind: 'return',
                                      action: 'confirm_return',
                                      id: m.user_id,
                                      title: `Confirm Return: ${m.profile?.full_name || m.member_code}`,
                                      description: `Reactivate ${m.member_code} from On Leave back to Active standing?`,
                                      variant: 'primary',
                                    })
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#8A112C] px-3 py-1.5 text-xs font-medium text-[#FAF1DF]"
                                >
                                  <Clock className="h-3.5 w-3.5" />
                                  <span>Confirm Return &amp; Reactivate</span>
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </section>
              )}

              {/* Resignations */}
              {(tab === 'all' || tab === 'resignation') && (
                <section className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-3">
                  <h2 className="font-display text-base font-semibold text-[#1E1617]">
                    Permanent Resignation Requests ({pendingResignReqs.length})
                  </h2>
                  {pendingResignReqs.length === 0 ? (
                    <p className="text-xs text-[#5E514F]">No pending resignation requests.</p>
                  ) : (
                    <div className="space-y-3">
                      {pendingResignReqs.map((r) => (
                        <div key={r.id} className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-4 flex flex-wrap items-center justify-between gap-3">
                          <div className="space-y-1 text-xs">
                            <p className="text-sm font-semibold text-[#1E1617]">
                              {r.profile?.full_name || r.user_id}{' '}
                              <span className="font-mono text-[#8A112C]">
                                {r.membership?.member_code || ''}
                              </span>
                            </p>
                            <p className="text-[#5E514F]">
                              Effective: <span className="font-mono">{r.effective_date}</span> · {r.reason}
                            </p>
                          </div>
                          {canApproveLifecycle && (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingConfirm({
                                    kind: 'request',
                                    action: 'approve_resignation',
                                    id: r.id,
                                    title: `Approve Resignation: ${r.profile?.full_name || r.user_id}`,
                                    description:
                                      'Transition member to Former Member, revoke active roles, preserve Digital ORIVA ID and records, and exclude from active department counts?',
                                    variant: 'warning',
                                  })
                                }
                                className="rounded-lg bg-[#8A112C] px-3 py-1.5 text-xs font-medium text-[#FAF1DF]"
                              >
                                Approve Resignation
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingConfirm({
                                    kind: 'request',
                                    action: 'reject_resignation',
                                    id: r.id,
                                    title: `Decline Resignation: ${r.profile?.full_name || r.user_id}`,
                                    description: 'Decline resignation and keep membership active?',
                                    variant: 'primary',
                                  })
                                }
                                className="rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 text-xs font-medium text-[#1E1617]"
                              >
                                Keep Active
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* Former Member Rejoining */}
              {(tab === 'all' || tab === 'rejoining') && (
                <section className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-4">
                  <h2 className="font-display text-base font-semibold text-[#1E1617]">
                    Former Member Rejoining Requests ({pendingRejoinReqs.length})
                  </h2>
                  {pendingRejoinReqs.length === 0 ? (
                    <p className="text-xs text-[#5E514F]">No pending rejoining requests.</p>
                  ) : (
                    <div className="space-y-4">
                      {pendingRejoinReqs.map((r) => {
                        const holdExpiresAt = r.membership?.hold_expires_at || null;
                        const holdExpired =
                          r.membership?.digital_id_status === 'retired' ||
                          Boolean(
                            holdExpiresAt &&
                              queueLoadedAtMs > 0 &&
                              new Date(holdExpiresAt).getTime() <= queueLoadedAtMs
                          );
                        const holdStatus = holdExpired
                          ? 'retired'
                          : r.membership?.digital_id_status || 'on_hold';
                        return (
                          <div key={r.id} className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-4 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="space-y-1 text-xs">
                                <p className="text-sm font-semibold text-[#1E1617]">
                                  {r.profile?.full_name || r.user_id}{' '}
                                  <span className="font-mono text-[#8A112C]">
                                    (Preserved ID: {r.membership?.member_code || 'N/A'})
                                  </span>
                                </p>
                                <p className="text-[#5E514F]">
                                  Requested Dept: {r.department?.name || 'Any'} · Reason: {r.reason}
                                </p>
                                <div className="flex flex-wrap items-center gap-3 pt-0.5">
                                  <span className="text-[#5E514F]">ID Hold Status:</span>
                                  <StatusText status={holdStatus} />
                                  {holdExpiresAt && (
                                    <span className="font-mono text-[11px] text-[#5E514F] tabular-nums">
                                      3-Month Window Ends: {new Date(holdExpiresAt).toLocaleDateString()}
                                    </span>
                                  )}
                                </div>
                                {holdExpired && (
                                  <p className="font-medium text-[#B91C1C]">
                                    Hold window expired — Digital ORIVA ID is permanently retired and cannot be reactivated.
                                  </p>
                                )}
                              </div>
                              <StatusText status={r.status} />
                            </div>

                            {canApproveLifecycle && (
                              <div className="grid grid-cols-1 gap-3 border-t border-[#E3D4B7] pt-3 sm:grid-cols-2">
                                <div>
                                  <label className="block text-[11px] font-medium text-[#1E1617] mb-1">
                                    Assign Department
                                  </label>
                                  <select
                                    value={rejoinDeptId || r.requested_department_id || ''}
                                    onChange={(e) => setRejoinDeptId(e.target.value)}
                                    disabled={holdExpired}
                                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-2.5 py-1.5 text-xs disabled:opacity-60"
                                  >
                                    <option value="">Use Requested Department</option>
                                    {departments.map((d) => (
                                      <option key={d.id} value={d.id}>
                                        {d.name}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <label className="block text-[11px] font-medium text-[#1E1617] mb-1">
                                    Membership Tier
                                  </label>
                                  <input
                                    value={rejoinTier}
                                    onChange={(e) => setRejoinTier(e.target.value)}
                                    disabled={holdExpired}
                                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-2.5 py-1.5 text-xs disabled:opacity-60"
                                  />
                                </div>
                                {customRoles.length > 0 && !holdExpired && (
                                  <div className="sm:col-span-2">
                                    <p className="text-[11px] font-medium text-[#1E1617] mb-1">
                                      Optional Custom Roles
                                    </p>
                                    <div className="flex flex-wrap gap-3">
                                      {customRoles.map((cr) => (
                                        <label key={cr.id} className="inline-flex items-center gap-1.5 text-xs">
                                          <input
                                            type="checkbox"
                                            checked={rejoinRoleIds.includes(cr.id)}
                                            onChange={(e) =>
                                              setRejoinRoleIds((prev) =>
                                                e.target.checked
                                                  ? [...prev, cr.id]
                                                  : prev.filter((x) => x !== cr.id)
                                              )
                                            }
                                            className="accent-[#8A112C]"
                                          />
                                          <span>{cr.name}</span>
                                        </label>
                                      ))}
                                    </div>
                                  </div>
                                )}
                                <div className="sm:col-span-2 flex flex-wrap gap-2 pt-1">
                                  <button
                                    type="button"
                                    disabled={holdExpired || processing}
                                    onClick={() =>
                                      setPendingConfirm({
                                        kind: 'request',
                                        action: 'approve_rejoining',
                                        id: r.id,
                                        title: `Approve Rejoining: ${r.profile?.full_name || r.user_id}`,
                                        description: `Reactivate original Digital ORIVA ID ${r.membership?.member_code || ''} and assign selected department & roles?`,
                                        variant: 'primary',
                                      })
                                    }
                                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#166534] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-45"
                                  >
                                    <RotateCcw className="h-3.5 w-3.5" />
                                    <span>Approve &amp; Preserve Original ID</span>
                                  </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPendingConfirm({
                                      kind: 'request',
                                      action: 'reject_rejoining',
                                      id: r.id,
                                      title: 'Decline Rejoining Request',
                                      description: `Keep ${r.profile?.full_name || r.user_id} as Former Member?`,
                                      variant: 'danger',
                                    })
                                  }
                                  className="rounded-lg bg-[#B91C1C] px-3 py-1.5 text-xs font-medium text-white"
                                >
                                  Decline
                                </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}

              {/* Pending Payments */}
              {(tab === 'all' || tab === 'payments') && (
                <section className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-base font-semibold text-[#1E1617]">
                      Pending Event Payments ({pendingPayments.length})
                    </h2>
                    <Link
                      href="/admin/orders"
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#8A112C] hover:underline"
                    >
                      <span>Orders &amp; Receipts</span>
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  </div>
                  {pendingPayments.length === 0 ? (
                    <p className="text-xs text-[#5E514F]">No pending ticket payment verifications.</p>
                  ) : (
                    <div className="divide-y divide-[#E3D4B7]">
                      {pendingPayments.map((p) => (
                        <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                          <div>
                            <p className="text-sm font-semibold text-[#1E1617]">
                              {p.order?.order_number} · {p.order?.buyer_name}
                            </p>
                            <p className="text-[#5E514F]">
                              {p.order?.event?.title} · Ref: <span className="font-mono">{p.transaction_reference}</span> ·{' '}
                              <span className="font-mono font-semibold text-[#8A112C]">
                                {p.order?.currency || 'BDT'} {p.amount}
                              </span>
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setPendingConfirm({
                                  kind: 'payment',
                                  action: 'verified',
                                  id: p.id,
                                  title: `Verify Payment ${p.order?.order_number}`,
                                  description: `Confirm receipt of ${p.order?.currency || 'BDT'} ${p.amount} and issue QR ticket(s)?`,
                                  variant: 'primary',
                                })
                              }
                              className="rounded-lg bg-[#166534] px-3 py-1.5 text-xs font-medium text-white"
                            >
                              Verify &amp; Issue Tickets
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setPendingConfirm({
                                  kind: 'payment',
                                  action: 'rejected',
                                  id: p.id,
                                  title: `Reject Payment ${p.order?.order_number}`,
                                  description: 'Reject this payment submission?',
                                  variant: 'danger',
                                })
                              }
                              className="rounded-lg bg-[#B91C1C] px-3 py-1.5 text-xs font-medium text-white"
                            >
                              Reject
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* Audit History Tab */}
              {tab === 'history' && (
                <section className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-3">
                  <h2 className="font-display text-base font-semibold text-[#1E1617]">
                    Membership Lifecycle Transition Log
                  </h2>
                  {history.length === 0 ? (
                    <p className="text-xs text-[#5E514F]">No lifecycle transitions logged yet.</p>
                  ) : (
                    <div className="divide-y divide-[#E3D4B7]">
                      {history.map((h) => (
                        <div key={h.id} className="py-3 text-xs flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="font-semibold text-[#1E1617]">
                              {h.profile?.full_name || h.user_id}: {h.previous_status} → {h.new_status.replace(/_/g, ' ')}
                            </p>
                            {(h.reason || h.admin_note) && (
                              <p className="text-[#5E514F]">
                                {h.reason} {h.admin_note ? `— Note: ${h.admin_note}` : ''}
                              </p>
                            )}
                          </div>
                          <p className="font-mono text-[11px] text-[#5E514F]">
                            {new Date(h.created_at).toLocaleString()} · {h.actor_email || 'System'}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
      )}

      {pendingConfirm && (
        <ConfirmDialog
          open={Boolean(pendingConfirm)}
          title={pendingConfirm.title}
          description={pendingConfirm.description}
          confirmLabel="Confirm Decision"
          variant={pendingConfirm.variant}
          onConfirm={runAction}
          onClose={() => setPendingConfirm(null)}
        />
      )}
    </WorkspaceShell>
  );
}
