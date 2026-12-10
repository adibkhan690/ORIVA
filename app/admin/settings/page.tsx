'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { BellRing } from 'lucide-react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';

export default function AdminSettingsPage() {
  const { authFetch, role, firebaseUser, loading: authLoading } = useAuth();
  const notify = useNotify();

  const [bankName, setBankName] = useState('');
  const [accountName, setAccountName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [mfsProvider, setMfsProvider] = useState('');
  const [mfsNumber, setMfsNumber] = useState('');
  const [cashDesk, setCashDesk] = useState('');
  const [saving, setSaving] = useState(false);

  // Reminder Policy Configuration
  const [pendingApprovalHours, setPendingApprovalHours] = useState(48);
  const [leaveReturnDaysBefore, setLeaveReturnDaysBefore] = useState(3);
  const [taskDeadlineHoursBefore, setTaskDeadlineHoursBefore] = useState(24);
  const [upcomingEventHoursBefore, setUpcomingEventHoursBefore] = useState(24);
  const [policyAckDaysBefore, setPolicyAckDaysBefore] = useState(2);
  const [savingReminders, setSavingReminders] = useState(false);
  const [runningScan, setRunningScan] = useState(false);

  // Audit Retention Configuration
  const [opRetentionDays, setOpRetentionDays] = useState(7);
  const [secRetentionDays, setSecRetentionDays] = useState(90);
  const [auditBatchSize, setAuditBatchSize] = useState(500);
  const [savingAuditPolicy, setSavingAuditPolicy] = useState(false);
  const [runningAuditCleanup, setRunningAuditCleanup] = useState(false);

  const isSuperAdmin = role === 'super_admin';

  const loadSettings = useCallback(async () => {
    const res = await authFetch('/api/admin/settings');
    if (res.ok) {
      const data = await res.json();
      const pay = (data.settings || []).find(
        (s: { key: string; value: Record<string, Record<string, string>> }) =>
          s.key === 'payment_instructions'
      )?.value;
      if (pay) {
        setBankName(pay.bank_transfer?.bankName || '');
        setAccountName(pay.bank_transfer?.accountName || '');
        setAccountNumber(pay.bank_transfer?.accountNumber || '');
        setMfsProvider(pay.mobile_financial_service?.provider || '');
        setMfsNumber(pay.mobile_financial_service?.merchantNumber || '');
        setCashDesk(pay.cash?.deskLocation || '');
      }

      const rem = (data.settings || []).find(
        (s: { key: string; value: Record<string, number> }) => s.key === 'reminder_policy'
      )?.value;
      if (rem) {
        if (rem.pendingApprovalHours) setPendingApprovalHours(rem.pendingApprovalHours);
        if (rem.leaveReturnDaysBefore) setLeaveReturnDaysBefore(rem.leaveReturnDaysBefore);
        if (rem.taskDeadlineHoursBefore) setTaskDeadlineHoursBefore(rem.taskDeadlineHoursBefore);
        if (rem.upcomingEventHoursBefore) setUpcomingEventHoursBefore(rem.upcomingEventHoursBefore);
        if (rem.policyAckDaysBefore) setPolicyAckDaysBefore(rem.policyAckDaysBefore);
      }

      const ret = (data.settings || []).find(
        (s: { key: string; value: Record<string, number> }) => s.key === 'audit_retention_policy'
      )?.value;
      if (ret) {
        if (ret.operationalRetentionDays) setOpRetentionDays(ret.operationalRetentionDays);
        if (ret.securityRetentionDays) setSecRetentionDays(ret.securityRetentionDays);
        if (ret.batchSize) setAuditBatchSize(ret.batchSize);
      }
    }
  }, [authFetch]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && isSuperAdmin) {
      void Promise.resolve().then(() => loadSettings());
    }
  }, [firebaseUser, isSuperAdmin, loadSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await authFetch('/api/admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_setting',
          key: 'payment_instructions',
          value: {
            bank_transfer: {
              title: 'Bank Transfer',
              bankName,
              accountName,
              accountNumber,
              referenceNote: 'Include your ORIVA Order Number in the transfer memo.',
            },
            mobile_financial_service: {
              title: 'Mobile Financial Service (MFS)',
              provider: mfsProvider,
              merchantNumber: mfsNumber,
              referenceNote: 'Submit the Transaction ID and upload screenshot receipt.',
            },
            cash: {
              title: 'Cash Settlement Desk',
              deskLocation: cashDesk,
              referenceNote: 'Present your Order Number to receive a signed desk receipt code.',
            },
          },
        }),
      });
      if (res.ok) {
        notify.success(
          'Platform settings updated',
          'Manual payment instructions published to event checkout.'
        );
      } else {
        notify.error('Update failed', 'Could not save platform settings.');
      }
    } catch {
      notify.error('Network connection error', 'Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveReminderPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingReminders(true);
    try {
      const res = await authFetch('/api/admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_setting',
          key: 'reminder_policy',
          value: {
            pendingApprovalHours: Number(pendingApprovalHours),
            leaveReturnDaysBefore: Number(leaveReturnDaysBefore),
            taskDeadlineHoursBefore: Number(taskDeadlineHoursBefore),
            upcomingEventHoursBefore: Number(upcomingEventHoursBefore),
            policyAckDaysBefore: Number(policyAckDaysBefore),
          },
        }),
      });
      if (res.ok) {
        notify.success(
          'Reminder policy saved',
          'Automated escalation and deadline intervals updated.'
        );
      } else {
        notify.error('Save failed', 'Could not save reminder configuration.');
      }
    } catch {
      notify.error('Network connection error', 'Please try again.');
    } finally {
      setSavingReminders(false);
    }
  };

  const handleRunReminderScan = async () => {
    setRunningScan(true);
    try {
      const res = await authFetch('/api/cron/reminders', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        notify.success(
          'Reminder scan completed',
          `${data.dispatchedCount || 0} reminder notification(s) dispatched.`
        );
      } else {
        notify.error('Scan failed', data.error || 'Could not run automated reminders.');
      }
    } catch {
      notify.error('Network connection error', 'Unable to run reminder scan.');
    } finally {
      setRunningScan(false);
    }
  };

  const handleSaveAuditPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAuditPolicy(true);
    try {
      const res = await authFetch('/api/admin/audit-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_retention_policy',
          operationalRetentionDays: Number(opRetentionDays),
          securityRetentionDays: Number(secRetentionDays),
          batchSize: Number(auditBatchSize),
        }),
      });
      if (res.ok) {
        notify.success(
          'Audit retention saved',
          `Operational logs purge after ${opRetentionDays}d; security logs retained ${secRetentionDays}d+.`
        );
      } else {
        notify.error('Save failed', 'Could not update audit retention settings.');
      }
    } finally {
      setSavingAuditPolicy(false);
    }
  };

  const handleRunAuditCleanup = async () => {
    setRunningAuditCleanup(true);
    try {
      const res = await authFetch('/api/cron/audit-cleanup', { method: 'POST' });
      const data = await res.json();
      if (data.status === 'migration_pending') {
        notify.warning('Migration needed', data.errorMessage || 'Apply migration 0005 first.');
      } else if (res.ok) {
        notify.success(
          'Audit cleanup completed',
          `Removed ${data.deletedCount || 0} expired operational log(s).`
        );
      } else {
        notify.error('Cleanup failed', data.errorMessage || data.error || 'Could not run cleanup.');
      }
    } finally {
      setRunningAuditCleanup(false);
    }
  };

  return (
    <WorkspaceShell title="Platform Settings" breadcrumb="ORIVA / Admin / Settings">
      {!authLoading && !isSuperAdmin ? (
        <AccessDeniedPanel message="Super Admin privileges are required to modify platform-wide settings and payment instructions." />
      ) : (
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
          <form
            onSubmit={handleSave}
            className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-6"
          >
            <div>
              <h2 className="font-display text-lg font-semibold text-[#1E1617]">
                Manual Payment Instructions
              </h2>
              <p className="text-xs text-[#5E514F]">
                Displayed automatically to guests and members during event ticket checkout.
              </p>
            </div>

            <div className="space-y-3 border-t border-[#E3D4B7] pt-4">
              <p className="text-sm font-medium text-[#8A112C]">Bank Transfer Details</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="Bank Name"
                  className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                />
                <input
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                  placeholder="Account Holder Name"
                  className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                />
              </div>
              <input
                value={accountNumber}
                onChange={(e) => setAccountNumber(e.target.value)}
                placeholder="Account Number / IBAN"
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm font-mono"
              />
            </div>

            <div className="space-y-3 border-t border-[#E3D4B7] pt-4">
              <p className="text-sm font-medium text-[#8A112C]">Mobile Financial Service (MFS)</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  value={mfsProvider}
                  onChange={(e) => setMfsProvider(e.target.value)}
                  placeholder="Provider Name"
                  className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                />
                <input
                  value={mfsNumber}
                  onChange={(e) => setMfsNumber(e.target.value)}
                  placeholder="Merchant / Wallet Number"
                  className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <div className="space-y-3 border-t border-[#E3D4B7] pt-4">
              <p className="text-sm font-medium text-[#8A112C]">Cash Settlement Desk</p>
              <input
                value={cashDesk}
                onChange={(e) => setCashDesk(e.target.value)}
                placeholder="Desk location & operating hours"
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-[#8A112C] px-5 py-2.5 text-sm font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Payment Instructions'}
            </button>
          </form>

          {/* Automated Reminder & Escalation Schedule */}
          <form
            onSubmit={handleSaveReminderPolicy}
            className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-6"
          >
            <div>
              <h2 className="font-display text-lg font-semibold text-[#1E1617]">
                Automated Reminder &amp; Escalation Intervals
              </h2>
              <p className="text-xs text-[#5E514F]">
                Controls scheduled server-side reminders and overdue approval flagging across ORIVA.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 border-t border-[#E3D4B7] pt-4 sm:grid-cols-2 text-xs">
              <div className="space-y-1">
                <label className="font-medium text-[#1E1617]">
                  Approval Escalation Threshold (hours)
                </label>
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={pendingApprovalHours}
                  onChange={(e) => setPendingApprovalHours(Number(e.target.value))}
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-[#1E1617]">
                  Leave Return Reminder (days before)
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={leaveReturnDaysBefore}
                  onChange={(e) => setLeaveReturnDaysBefore(Number(e.target.value))}
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-[#1E1617]">
                  Task Deadline Alert (hours before)
                </label>
                <input
                  type="number"
                  min={1}
                  max={168}
                  value={taskDeadlineHoursBefore}
                  onChange={(e) => setTaskDeadlineHoursBefore(Number(e.target.value))}
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-[#1E1617]">
                  Upcoming Event Alert (hours before)
                </label>
                <input
                  type="number"
                  min={1}
                  max={168}
                  value={upcomingEventHoursBefore}
                  onChange={(e) => setUpcomingEventHoursBefore(Number(e.target.value))}
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="font-medium text-[#1E1617]">
                  Policy Acknowledgement Alert (days before deadline)
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={policyAckDaysBefore}
                  onChange={(e) => setPolicyAckDaysBefore(Number(e.target.value))}
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <button
                type="submit"
                disabled={savingReminders}
                className="rounded-lg bg-[#8A112C] px-5 py-2.5 text-sm font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
              >
                {savingReminders ? 'Saving...' : 'Save Reminder Policy'}
              </button>
              <button
                type="button"
                disabled={runningScan}
                onClick={handleRunReminderScan}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-4 py-2.5 text-sm font-medium text-[#8A112C] hover:bg-[#F3E7CE] disabled:opacity-60"
              >
                <BellRing className="h-4 w-4" />
                <span>{runningScan ? 'Scanning...' : 'Run Reminder Scan Now'}</span>
              </button>
            </div>
          </form>

          {/* Two-Tier Audit Retention & Automated Cleanup */}
          <form
            onSubmit={handleSaveAuditPolicy}
            className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-5 lg:col-span-2"
          >
            <div>
              <h2 className="font-display text-lg font-semibold text-[#1E1617]">
                Audit Log Retention &amp; Daily Cleanup Policy
              </h2>
              <p className="text-xs text-[#5E514F]">
                Operational activity logs are automatically purged after the retention window, while Security logs (90+ days), financial/payment/ticket trails, and held logs are permanently exempt.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 border-t border-[#E3D4B7] pt-4 sm:grid-cols-3 text-xs">
              <div className="space-y-1">
                <label className="font-medium text-[#1E1617]">Operational Retention (days)</label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={opRetentionDays}
                  onChange={(e) => setOpRetentionDays(Number(e.target.value))}
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-[#1E1617]">Security Retention (days &ge;90)</label>
                <input
                  type="number"
                  min={90}
                  max={3650}
                  value={secRetentionDays}
                  onChange={(e) => setSecRetentionDays(Number(e.target.value))}
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-[#1E1617]">Batch Cleanup Limit</label>
                <input
                  type="number"
                  min={50}
                  max={2000}
                  value={auditBatchSize}
                  onChange={(e) => setAuditBatchSize(Number(e.target.value))}
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-3 pt-1">
              <button
                type="submit"
                disabled={savingAuditPolicy}
                className="rounded-lg bg-[#8A112C] px-5 py-2.5 text-sm font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
              >
                {savingAuditPolicy ? 'Saving...' : 'Save Retention Policy'}
              </button>
              <button
                type="button"
                disabled={runningAuditCleanup}
                onClick={handleRunAuditCleanup}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-4 py-2.5 text-sm font-medium text-[#8A112C] hover:bg-[#F3E7CE] disabled:opacity-60"
              >
                <span>{runningAuditCleanup ? 'Running...' : 'Run Audit Cleanup Now'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </WorkspaceShell>
  );
}
