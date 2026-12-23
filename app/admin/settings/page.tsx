'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { BellRing, Globe, Play, Scale, Settings, ShieldAlert, Trash2 } from 'lucide-react';
import { WebsiteEditor } from '@/components/admin/website-editor';
import { PaymentMethodsManager } from '@/components/admin/payment-methods-manager';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { StatusText } from '@/components/ui/status-text';
import type { AutomationJobRunRecord, DeletionRequestRecord } from '@/lib/types';

interface ImpactPreview {
  entityType: string;
  entityId: string;
  entityLabel: string;
  blockingFinancialRecords: number;
  legalHoldActive: boolean;
  impactSummary: string;
  recommendedMode: 'archive' | 'soft_delete' | 'anonymize' | 'purge';
  canPurgeSafely: boolean;
}

export default function AdminSettingsPage() {
  const { authFetch, role, hasPermission, firebaseUser, loading: authLoading } = useAuth();
  const notify = useNotify();
  const [tabOverride, setTabOverride] = useState<'platform' | 'website' | null>(null);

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

  // Organizational Governance Toggles & Retention Policy
  const [appsEnabled, setAppsEnabled] = useState(true);
  const [allowMultiDept, setAllowMultiDept] = useState(false);
  const [gracePeriodDays, setGracePeriodDays] = useState(30);
  const [protectFinancialRecords, setProtectFinancialRecords] = useState(true);
  const [protectLegalHoldRecords, setProtectLegalHoldRecords] = useState(true);
  const [savingGovernance, setSavingGovernance] = useState(false);

  // Reapplication & Membership Fee Policy
  const [reappMode, setReappMode] = useState<'next_circular' | 'cooldown_days' | 'immediate'>('next_circular');
  const [reappCooldownDays, setReappCooldownDays] = useState(30);
  const [feeEnabled, setFeeEnabled] = useState(false);
  const [feeAmount, setFeeAmount] = useState(500);
  const [feeCurrency, setFeeCurrency] = useState('BDT');
  const [feePurposeLabel, setFeePurposeLabel] = useState('Annual Membership Activation & Renewal Fee');
  const [feeInstructions, setFeeInstructions] = useState(
    'Submit payment reference using the official ORIVA treasury account.'
  );
  const [savingCircularMembershipPolicies, setSavingCircularMembershipPolicies] = useState(false);

  // Automation Orchestrator & Job Run History
  const [automationRuns, setAutomationRuns] = useState<AutomationJobRunRecord[]>([]);
  const [lastDryRunSummary, setLastDryRunSummary] = useState<Record<string, unknown> | null>(null);
  const [runningAutomation, setRunningAutomation] = useState(false);

  // Data Retention, Deletion Lifecycle & Legal Hold Queue
  const [retentionRequests, setRetentionRequests] = useState<DeletionRequestRecord[]>([]);
  const [retEntityType, setRetEntityType] = useState<DeletionRequestRecord['entity_type']>('user_account');
  const [retEntityId, setRetEntityId] = useState('');
  const [retActionMode, setRetActionMode] = useState<DeletionRequestRecord['action_mode']>('anonymize');
  const [retReason, setRetReason] = useState('');
  const [impactPreview, setImpactPreview] = useState<ImpactPreview | null>(null);
  const [retentionBusy, setRetentionBusy] = useState(false);

  // Audit Retention Configuration
  const [opRetentionDays, setOpRetentionDays] = useState(7);
  const [secRetentionDays, setSecRetentionDays] = useState(90);
  const [auditBatchSize, setAuditBatchSize] = useState(500);
  const [savingAuditPolicy, setSavingAuditPolicy] = useState(false);
  const [runningAuditCleanup, setRunningAuditCleanup] = useState(false);

  const isSuperAdmin = role === 'super_admin';
  const canAccessPlatformSettings = isSuperAdmin;
  const canAccessWebsiteEditor =
    isSuperAdmin ||
    hasPermission('website.view') ||
    hasPermission('website.edit') ||
    hasPermission('website.publish') ||
    hasPermission('website.media');
  const canAccessAny = canAccessPlatformSettings || canAccessWebsiteEditor;

  const loadSettings = useCallback(async () => {
    const [settingsRes, retentionRes] = await Promise.all([
      authFetch('/api/admin/settings'),
      authFetch('/api/admin/retention'),
    ]);

    if (settingsRes.ok) {
      const data = await settingsRes.json();
      const settingsList = (data.settings || []) as { key: string; value: Record<string, unknown> }[];

      const pay = settingsList.find((s) => s.key === 'payment_instructions')?.value as
        | Record<string, Record<string, string>>
        | undefined;
      if (pay) {
        setBankName(pay.bank_transfer?.bankName || '');
        setAccountName(pay.bank_transfer?.accountName || '');
        setAccountNumber(pay.bank_transfer?.accountNumber || '');
        setMfsProvider(pay.mobile_financial_service?.provider || '');
        setMfsNumber(pay.mobile_financial_service?.merchantNumber || '');
        setCashDesk(pay.cash?.deskLocation || '');
      }

      const rem = settingsList.find((s) => s.key === 'reminder_policy')?.value as
        | Record<string, number>
        | undefined;
      if (rem) {
        if (rem.pendingApprovalHours) setPendingApprovalHours(rem.pendingApprovalHours);
        if (rem.leaveReturnDaysBefore) setLeaveReturnDaysBefore(rem.leaveReturnDaysBefore);
        if (rem.taskDeadlineHoursBefore) setTaskDeadlineHoursBefore(rem.taskDeadlineHoursBefore);
        if (rem.upcomingEventHoursBefore) setUpcomingEventHoursBefore(rem.upcomingEventHoursBefore);
        if (rem.policyAckDaysBefore) setPolicyAckDaysBefore(rem.policyAckDaysBefore);
      }

      const ret = settingsList.find((s) => s.key === 'audit_retention_policy')?.value as
        | Record<string, number>
        | undefined;
      if (ret) {
        if (ret.operationalRetentionDays) setOpRetentionDays(ret.operationalRetentionDays);
        if (ret.securityRetentionDays) setSecRetentionDays(ret.securityRetentionDays);
        if (ret.batchSize) setAuditBatchSize(ret.batchSize);
      }

      const appToggle = settingsList.find((s) => s.key === 'membership_applications_enabled')?.value;
      if (appToggle && typeof appToggle.enabled === 'boolean') {
        setAppsEnabled(appToggle.enabled);
      }

      const multiToggle = settingsList.find((s) => s.key === 'allow_multi_department_membership')?.value;
      if (multiToggle && typeof multiToggle.enabled === 'boolean') {
        setAllowMultiDept(multiToggle.enabled);
      }

      const delPolicy = settingsList.find((s) => s.key === 'deletion_retention_policy')?.value;
      if (delPolicy) {
        if (typeof delPolicy.gracePeriodDays === 'number') setGracePeriodDays(delPolicy.gracePeriodDays);
        if (typeof delPolicy.protectFinancialRecords === 'boolean') {
          setProtectFinancialRecords(delPolicy.protectFinancialRecords);
        }
        if (typeof delPolicy.protectLegalHoldRecords === 'boolean') {
          setProtectLegalHoldRecords(delPolicy.protectLegalHoldRecords);
        }
      }

      const reappPolicy = settingsList.find((s) => s.key === 'reapplication_policy')?.value;
      if (reappPolicy) {
        if (
          reappPolicy.mode === 'next_circular' ||
          reappPolicy.mode === 'cooldown_days' ||
          reappPolicy.mode === 'immediate'
        ) {
          setReappMode(reappPolicy.mode);
        }
        if (typeof reappPolicy.cooldownDays === 'number') {
          setReappCooldownDays(reappPolicy.cooldownDays);
        }
      }

      const feePolicy = settingsList.find((s) => s.key === 'membership_fee_policy')?.value;
      if (feePolicy) {
        if (typeof feePolicy.enabled === 'boolean') setFeeEnabled(feePolicy.enabled);
        if (typeof feePolicy.amount === 'number') setFeeAmount(feePolicy.amount);
        if (typeof feePolicy.currency === 'string') setFeeCurrency(feePolicy.currency);
        if (typeof feePolicy.purposeLabel === 'string') setFeePurposeLabel(feePolicy.purposeLabel);
        if (typeof feePolicy.instructions === 'string') setFeeInstructions(feePolicy.instructions);
      }

      if (Array.isArray(data.automationJobRuns)) {
        setAutomationRuns(data.automationJobRuns);
      }
    }

    if (retentionRes.ok) {
      const rData = await retentionRes.json();
      setRetentionRequests(rData.requests || []);
    }
  }, [authFetch]);

  useEffect(() => {
    void Promise.resolve().then(() => {
      if (typeof window !== 'undefined') {
        const tabParam = new URLSearchParams(window.location.search).get('tab');
        if (tabParam === 'website' && canAccessWebsiteEditor) {
          setTabOverride('website');
        }
      }
    });
  }, [canAccessWebsiteEditor]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && canAccessPlatformSettings) {
      void Promise.resolve().then(() => loadSettings());
    }
  }, [firebaseUser, canAccessPlatformSettings, loadSettings]);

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

  const handleSaveGovernanceToggles = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingGovernance(true);
    try {
      const calls = [
        authFetch('/api/admin/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update_setting',
            key: 'membership_applications_enabled',
            value: { enabled: appsEnabled },
          }),
        }),
        authFetch('/api/admin/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update_setting',
            key: 'allow_multi_department_membership',
            value: { enabled: allowMultiDept },
          }),
        }),
        authFetch('/api/admin/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update_setting',
            key: 'deletion_retention_policy',
            value: {
              gracePeriodDays: Number(gracePeriodDays),
              protectFinancialRecords,
              protectLegalHoldRecords,
            },
          }),
        }),
      ];
      const results = await Promise.all(calls);
      if (results.every((r) => r.ok)) {
        notify.success(
          'Governance controls updated',
          'Membership application intake, multi-department rules, and retention safeguards saved.'
        );
      } else {
        notify.error('Update failed', 'Could not save one or more governance toggles.');
      }
    } catch {
      notify.error('Network connection error', 'Please try again.');
    } finally {
      setSavingGovernance(false);
    }
  };

  const handleSaveCircularAndFeePolicies = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCircularMembershipPolicies(true);
    try {
      const results = await Promise.all([
        authFetch('/api/admin/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update_setting',
            key: 'reapplication_policy',
            value: {
              mode: reappMode,
              cooldownDays: Number(reappCooldownDays),
            },
          }),
        }),
        authFetch('/api/admin/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update_setting',
            key: 'membership_fee_policy',
            value: {
              enabled: feeEnabled,
              amount: Number(feeAmount),
              currency: feeCurrency.trim() || 'BDT',
              purposeLabel: feePurposeLabel.trim() || 'Annual Membership Activation & Renewal Fee',
              instructions: feeInstructions.trim(),
            },
          }),
        }),
      ]);
      if (results.every((r) => r.ok)) {
        notify.success(
          'Reapplication & fee policies updated',
          'Rejected applicant cooldowns and membership fee options are saved.'
        );
      } else {
        notify.error('Save failed', 'Could not save reapplication or membership fee policy.');
      }
    } catch {
      notify.error('Network connection error', 'Please try again.');
    } finally {
      setSavingCircularMembershipPolicies(false);
    }
  };

  const handleRunAutomationScan = async (dryRun: boolean) => {
    setRunningAutomation(true);
    try {
      const res = await authFetch('/api/admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run_automation_scan', dryRun }),
      });
      const data = await res.json();
      if (res.ok) {
        setLastDryRunSummary(data.result || null);
        notify.success(
          dryRun ? 'Automation dry-run complete' : 'Live automation scan completed',
          dryRun
            ? `Previewed ${data.result?.wouldDispatchCount ?? 0} reminder(s) without mutating records.`
            : `Dispatched ${data.result?.dispatchedCount ?? 0} reminder(s) and updated lifecycle states.`
        );
        await loadSettings();
      } else {
        notify.error('Automation scan failed', data.error || 'Could not execute automation pass.');
      }
    } catch {
      notify.error('Network connection error', 'Unable to run automation scan.');
    } finally {
      setRunningAutomation(false);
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
        await loadSettings();
      } else {
        notify.error('Scan failed', data.error || 'Could not run automated reminders.');
      }
    } catch {
      notify.error('Network connection error', 'Unable to run reminder scan.');
    } finally {
      setRunningScan(false);
    }
  };

  const handleInspectImpact = async () => {
    if (!retEntityId.trim()) {
      notify.warning('Record ID required', 'Enter a target record ID or UUID to inspect dependencies.');
      return;
    }
    setRetentionBusy(true);
    try {
      const res = await authFetch('/api/admin/retention', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'inspect_impact',
          entityType: retEntityType,
          entityId: retEntityId.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.impact) {
        setImpactPreview(data.impact);
        setRetActionMode(data.impact.recommendedMode);
      } else {
        notify.error('Inspection failed', data.error || 'Could not inspect record dependencies.');
      }
    } finally {
      setRetentionBusy(false);
    }
  };

  const handleCreateRetentionRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!retEntityId.trim() || retReason.trim().length < 5) {
      notify.warning('Validation required', 'Provide both an Entity ID and a reason (min 5 chars).');
      return;
    }
    setRetentionBusy(true);
    try {
      const res = await authFetch('/api/admin/retention', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_request',
          entityType: retEntityType,
          entityId: retEntityId.trim(),
          actionMode: retActionMode,
          reason: retReason.trim(),
          gracePeriodDays: Number(gracePeriodDays),
        }),
      });
      const data = await res.json();
      if (res.ok) {
        notify.success('Retention request queued', 'Impact assessment recorded in retention governance log.');
        setRetEntityId('');
        setRetReason('');
        setImpactPreview(null);
        await loadSettings();
      } else {
        notify.error('Request blocked', data.error || 'Unable to queue retention action.');
      }
    } finally {
      setRetentionBusy(false);
    }
  };

  const runRetentionAction = async (body: Record<string, unknown>, successMsg: string) => {
    setRetentionBusy(true);
    try {
      const res = await authFetch('/api/admin/retention', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (res.ok) {
        notify.success('Retention governance updated', successMsg);
        await loadSettings();
      } else {
        notify.error('Retention action failed', data.error || 'Operation rejected.');
      }
    } finally {
      setRetentionBusy(false);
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

  const effectiveTab: 'platform' | 'website' =
    tabOverride === 'website' && canAccessWebsiteEditor
      ? 'website'
      : tabOverride === 'platform' && canAccessPlatformSettings
        ? 'platform'
        : !canAccessPlatformSettings && canAccessWebsiteEditor
          ? 'website'
          : 'platform';

  return (
    <WorkspaceShell title="Platform & Website" breadcrumb="ORIVA / Admin / Platform">
      {!authLoading && !canAccessAny ? (
        <AccessDeniedPanel message="Super Admin or authorized Website/Platform Governance privileges are required to access platform controls or the public website editor." />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              {canAccessPlatformSettings && (
                <button
                  type="button"
                  onClick={() => setTabOverride('platform')}
                  className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                    effectiveTab === 'platform'
                      ? 'bg-[#571C2C] text-[#F8F4ED]'
                      : 'border border-[#DDD4C6] bg-[#F8F4ED] text-[#665E59] hover:text-[#282321]'
                  }`}
                >
                  <Settings className="h-4 w-4" />
                  <span>Platform Controls</span>
                </button>
              )}
              {canAccessWebsiteEditor && (
                <button
                  type="button"
                  onClick={() => setTabOverride('website')}
                  className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                    effectiveTab === 'website'
                      ? 'bg-[#571C2C] text-[#F8F4ED]'
                      : 'border border-[#DDD4C6] bg-[#F8F4ED] text-[#665E59] hover:text-[#282321]'
                  }`}
                >
                  <Globe className="h-4 w-4" />
                  <span>Interactive Website Editor</span>
                </button>
              )}
            </div>
            <p className="text-xs text-[#665E59]">
              {effectiveTab === 'website'
                ? 'Manage live public pages, navigation, media assets, theme tokens, and draft/publish history.'
                : 'Manage organizational treasury settings, governance policies, retention, and automation jobs.'}
            </p>
          </div>

          {effectiveTab === 'website' && canAccessWebsiteEditor ? (
            <WebsiteEditor />
          ) : (
            <div className="space-y-8">
              <PaymentMethodsManager />
              <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
          <form
            onSubmit={handleSave}
            className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-6"
          >
            <div>
              <h2 className="font-display text-lg font-semibold text-[#282321]">
                Manual Payment Instructions
              </h2>
              <p className="text-xs text-[#665E59]">
                Displayed automatically to guests and members during event ticket checkout.
              </p>
            </div>

            <div className="space-y-3 border-t border-[#DDD4C6] pt-4">
              <p className="text-sm font-medium text-[#571C2C]">Bank Transfer Details</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="Bank Name"
                  className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                />
                <input
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                  placeholder="Account Holder Name"
                  className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                />
              </div>
              <input
                value={accountNumber}
                onChange={(e) => setAccountNumber(e.target.value)}
                placeholder="Account Number / IBAN"
                className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm font-mono"
              />
            </div>

            <div className="space-y-3 border-t border-[#DDD4C6] pt-4">
              <p className="text-sm font-medium text-[#571C2C]">Mobile Financial Service (MFS)</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  value={mfsProvider}
                  onChange={(e) => setMfsProvider(e.target.value)}
                  placeholder="Provider Name"
                  className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                />
                <input
                  value={mfsNumber}
                  onChange={(e) => setMfsNumber(e.target.value)}
                  placeholder="Merchant / Wallet Number"
                  className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <div className="space-y-3 border-t border-[#DDD4C6] pt-4">
              <p className="text-sm font-medium text-[#571C2C]">Cash Settlement Desk</p>
              <input
                value={cashDesk}
                onChange={(e) => setCashDesk(e.target.value)}
                placeholder="Desk location & operating hours"
                className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-[#571C2C] px-5 py-2.5 text-sm font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Payment Instructions'}
            </button>
          </form>

          {/* Automated Reminder & Escalation Schedule */}
          <form
            onSubmit={handleSaveReminderPolicy}
            className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-6"
          >
            <div>
              <h2 className="font-display text-lg font-semibold text-[#282321]">
                Automated Reminder &amp; Escalation Intervals
              </h2>
              <p className="text-xs text-[#665E59]">
                Controls scheduled server-side reminders and overdue approval flagging across ORIVA.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 border-t border-[#DDD4C6] pt-4 sm:grid-cols-2 text-xs">
              <div className="space-y-1">
                <label className="font-medium text-[#282321]">
                  Approval Escalation Threshold (hours)
                </label>
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={pendingApprovalHours}
                  onChange={(e) => setPendingApprovalHours(Number(e.target.value))}
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-[#282321]">
                  Leave Return Reminder (days before)
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={leaveReturnDaysBefore}
                  onChange={(e) => setLeaveReturnDaysBefore(Number(e.target.value))}
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-[#282321]">
                  Task Deadline Alert (hours before)
                </label>
                <input
                  type="number"
                  min={1}
                  max={168}
                  value={taskDeadlineHoursBefore}
                  onChange={(e) => setTaskDeadlineHoursBefore(Number(e.target.value))}
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-[#282321]">
                  Upcoming Event Alert (hours before)
                </label>
                <input
                  type="number"
                  min={1}
                  max={168}
                  value={upcomingEventHoursBefore}
                  onChange={(e) => setUpcomingEventHoursBefore(Number(e.target.value))}
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="font-medium text-[#282321]">
                  Policy Acknowledgement Alert (days before deadline)
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={policyAckDaysBefore}
                  onChange={(e) => setPolicyAckDaysBefore(Number(e.target.value))}
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <button
                type="submit"
                disabled={savingReminders}
                className="rounded-lg bg-[#571C2C] px-5 py-2.5 text-sm font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
              >
                {savingReminders ? 'Saving...' : 'Save Reminder Policy'}
              </button>
              <button
                type="button"
                disabled={runningScan}
                onClick={handleRunReminderScan}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-4 py-2.5 text-sm font-medium text-[#571C2C] hover:bg-[#EEE7DD] disabled:opacity-60"
              >
                <BellRing className="h-4 w-4" />
                <span>{runningScan ? 'Scanning...' : 'Run Reminder Scan Now'}</span>
              </button>
            </div>
          </form>

          {/* Organizational Lifecycle & Governance Toggles */}
          <form
            onSubmit={handleSaveGovernanceToggles}
            className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-5 lg:col-span-2"
          >
            <div>
              <h2 className="font-display text-lg font-semibold text-[#282321]">
                Organizational Lifecycle &amp; Governance Toggles
              </h2>
              <p className="text-xs text-[#665E59]">
                Super Admin controls for membership intake, department placement exclusivity, and deletion grace periods.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 border-t border-[#DDD4C6] pt-4 md:grid-cols-3 text-xs">
              <label className="flex items-start gap-2.5 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-3.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={appsEnabled}
                  onChange={(e) => setAppsEnabled(e.target.checked)}
                  className="mt-0.5 accent-[#571C2C]"
                />
                <span>
                  <strong className="block text-[#282321]">Accept New Membership Applications</strong>
                  <span className="text-[#665E59]">
                    When disabled, new standard applications are paused while active members and drafts remain intact.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-3.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowMultiDept}
                  onChange={(e) => setAllowMultiDept(e.target.checked)}
                  className="mt-0.5 accent-[#571C2C]"
                />
                <span>
                  <strong className="block text-[#282321]">Allow Multi-Department Membership</strong>
                  <span className="text-[#665E59]">
                    When off, members hold one primary active department placement and must use atomic transfer.
                  </span>
                </span>
              </label>

              <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-3.5 space-y-2">
                <label className="block font-semibold text-[#282321]">
                  Deletion Grace Period (Days)
                </label>
                <input
                  type="number"
                  min={0}
                  max={365}
                  value={gracePeriodDays}
                  onChange={(e) => setGracePeriodDays(Number(e.target.value))}
                  className="w-full rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5 text-xs font-mono"
                />
                <div className="flex flex-wrap gap-3 pt-1">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={protectFinancialRecords}
                      onChange={(e) => setProtectFinancialRecords(e.target.checked)}
                      className="accent-[#571C2C]"
                    />
                    <span>Protect Financial</span>
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={protectLegalHoldRecords}
                      onChange={(e) => setProtectLegalHoldRecords(e.target.checked)}
                      className="accent-[#571C2C]"
                    />
                    <span>Protect Legal Hold</span>
                  </label>
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={savingGovernance}
              className="rounded-lg bg-[#571C2C] px-5 py-2.5 text-sm font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
            >
              {savingGovernance ? 'Saving...' : 'Save Governance Controls'}
            </button>
          </form>

            {/* Rejected Applicant Reapplication & Membership Fee Policy */}
          <form
            onSubmit={handleSaveCircularAndFeePolicies}
            className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-5 lg:col-span-2"
          >
            <div>
              <h2 className="font-display text-lg font-semibold text-[#282321]">
                Rejected Applicant Reapplication &amp; Membership Fee Policy
              </h2>
              <p className="text-xs text-[#665E59]">
                Controls when rejected applicants may apply again and whether optional manual membership activation or renewal fee submissions are active on Digital ID pages.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 border-t border-[#DDD4C6] pt-4 md:grid-cols-2 text-xs">
              <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-4 space-y-3">
                <p className="font-semibold text-[#282321]">Rejected Applicant Reapplication Rule</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="block font-medium text-[#282321]">Reapplication Mode</label>
                    <select
                      value={reappMode}
                      onChange={(e) =>
                        setReappMode(
                          e.target.value as 'next_circular' | 'cooldown_days' | 'immediate'
                        )
                      }
                      className="w-full rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-2 text-xs"
                    >
                      <option value="next_circular">Next Circular Only</option>
                      <option value="cooldown_days">Cooldown Days Window</option>
                      <option value="immediate">Allow Immediate Reapplication</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="block font-medium text-[#282321]">Cooldown Days</label>
                    <input
                      type="number"
                      min={0}
                      max={365}
                      value={reappCooldownDays}
                      onChange={(e) => setReappCooldownDays(Number(e.target.value))}
                      className="w-full rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-2 text-xs font-mono tabular-nums"
                    />
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold text-[#282321]">Membership Activation &amp; Renewal Fee</p>
                  <label className="flex items-center gap-1.5 font-medium text-[#282321] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={feeEnabled}
                      onChange={(e) => setFeeEnabled(e.target.checked)}
                      className="accent-[#571C2C]"
                    />
                    <span>Enabled</span>
                  </label>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <div className="space-y-1">
                    <label className="block font-medium text-[#282321]">Fee Amount</label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={feeAmount}
                      onChange={(e) => setFeeAmount(Number(e.target.value))}
                      className="w-full rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5 text-xs font-mono tabular-nums"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-medium text-[#282321]">Currency</label>
                    <input
                      value={feeCurrency}
                      onChange={(e) => setFeeCurrency(e.target.value)}
                      className="w-full rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-medium text-[#282321]">Purpose Label</label>
                    <input
                      value={feePurposeLabel}
                      onChange={(e) => setFeePurposeLabel(e.target.value)}
                      className="w-full rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5 text-xs"
                    />
                  </div>
                </div>
                <input
                  value={feeInstructions}
                  onChange={(e) => setFeeInstructions(e.target.value)}
                  placeholder="Instructions displayed on Digital ID card payment form..."
                  className="w-full rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={savingCircularMembershipPolicies}
              className="rounded-lg bg-[#571C2C] px-5 py-2.5 text-sm font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
            >
              {savingCircularMembershipPolicies
                ? 'Saving...'
                : 'Save Reapplication & Membership Fee Policy'}
            </button>
          </form>

          {/* Automation Orchestrator & Run History */}
          <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-5 lg:col-span-2">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-semibold text-[#282321]">
                  Automation Orchestrator &amp; Run History
                </h2>
                <p className="text-xs text-[#665E59]">
                  Coordinates application circular schedule syncs, overdue task credit checks, ended-event guest reversions, 3-month Digital ID hold retirement, expired temporary role cleanup, and scheduled retention execution.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={runningAutomation}
                  onClick={() => handleRunAutomationScan(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-4 py-2 text-xs font-medium text-[#571C2C] hover:bg-[#EEE7DD] disabled:opacity-60"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>{runningAutomation ? 'Running...' : 'Run Dry-Run Preview'}</span>
                </button>
                <button
                  type="button"
                  disabled={runningAutomation}
                  onClick={() => handleRunAutomationScan(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
                >
                  <BellRing className="h-3.5 w-3.5" />
                  <span>{runningAutomation ? 'Executing...' : 'Execute Live Automation Scan'}</span>
                </button>
              </div>
            </div>

            {lastDryRunSummary && (
              <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-4 text-xs space-y-1">
                <p className="font-semibold text-[#282321]">
                  Latest Manual Scan Output ({lastDryRunSummary.dryRun ? 'Dry-Run Preview' : 'Live Execution'})
                </p>
                <p className="font-mono text-[#665E59]">
                  Dispatched: {String(lastDryRunSummary.dispatchedCount ?? 0)} · Previewed:{' '}
                  {String(lastDryRunSummary.wouldDispatchCount ?? 0)} · Retired IDs:{' '}
                  {String(lastDryRunSummary.retiredHoldIds ?? 0)} · Expired Roles:{' '}
                  {String(lastDryRunSummary.expiredRoleAssignments ?? 0)} · Restrictions Lifted:{' '}
                  {String(lastDryRunSummary.liftedRestrictions ?? 0)} · Deletions Executed:{' '}
                  {String(lastDryRunSummary.executedDeletions ?? 0)}
                </p>
                <p className="font-mono text-[#665E59]">
                  Circular Sync:{' '}
                  {lastDryRunSummary.circularSync
                    ? `Opened ${(lastDryRunSummary.circularSync as Record<string, number>).opened ?? 0} / Closed ${(lastDryRunSummary.circularSync as Record<string, number>).closed ?? 0}`
                    : '0'}{' '}
                  · Overdue Task Deductions:{' '}
                  {lastDryRunSummary.overdueTaskCredits
                    ? `${(lastDryRunSummary.overdueTaskCredits as Record<string, number>).deducted ?? 0} deducted / ${(lastDryRunSummary.overdueTaskCredits as Record<string, number>).skipped ?? 0} skipped`
                    : '0'}{' '}
                  · Guest Reversions:{' '}
                  {lastDryRunSummary.guestReversions
                    ? `${(lastDryRunSummary.guestReversions as Record<string, number>).reverted ?? 0}`
                    : '0'}
                </p>
              </div>
            )}

            <div className="overflow-x-auto rounded-lg border border-[#DDD4C6]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#DDD4C6] bg-[#F8F4ED] font-medium text-[#665E59]">
                  <tr>
                    <th className="px-3 py-2.5">Started</th>
                    <th className="px-3 py-2.5">Trigger</th>
                    <th className="px-3 py-2.5">Mode</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DDD4C6]">
                  {automationRuns.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-5 text-center text-[#665E59]">
                        No automation runs logged yet (apply migration 0006 or run a dry-run preview above).
                      </td>
                    </tr>
                  ) : (
                    automationRuns.map((run) => (
                      <tr key={run.id}>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-[#665E59]">
                          {new Date(run.started_at).toLocaleString()}
                        </td>
                        <td className="px-3 py-2.5 text-[#282321]">
                          {run.triggered_by} {run.actor_email ? `(${run.actor_email})` : ''}
                        </td>
                        <td className="px-3 py-2.5 text-[#665E59]">
                          {run.dry_run ? 'Dry Run' : 'Live'}
                        </td>
                        <td className="px-3 py-2.5">
                          <StatusText status={run.status === 'success' ? 'completed' : 'rejected'} />
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-[#665E59]">
                          {JSON.stringify(run.summary)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Data Retention, Deletion Lifecycle & Legal Hold Queue */}
          <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-5 lg:col-span-2">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-semibold text-[#282321] flex items-center gap-2">
                  <Scale className="h-4 w-4 text-[#571C2C]" />
                  <span>Data Retention, Deletion Lifecycle &amp; Legal Hold Queue</span>
                </h2>
                <p className="text-xs text-[#665E59]">
                  Inspect dependency impact before queueing Archive, Soft Delete, Anonymize, or Purge actions. Financial and Legal Hold records cannot be purged.
                </p>
              </div>
              <button
                type="button"
                disabled={retentionBusy}
                onClick={() =>
                  runRetentionAction(
                    { action: 'execute_due_now', dryRun: false },
                    'Processed all eligible scheduled retention records past grace period.'
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3.5 py-2 text-xs font-medium text-[#571C2C] hover:bg-[#EEE7DD] disabled:opacity-60"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Execute Due Scheduled Deletions</span>
              </button>
            </div>

            <form
              onSubmit={handleCreateRetentionRequest}
              className="grid grid-cols-1 gap-3 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-4 sm:grid-cols-12 text-xs"
            >
              <div className="sm:col-span-3 space-y-1">
                <label className="font-medium text-[#282321]">Entity Type</label>
                <select
                  value={retEntityType}
                  onChange={(e) =>
                    setRetEntityType(e.target.value as DeletionRequestRecord['entity_type'])
                  }
                  className="w-full rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-2 text-xs"
                >
                  <option value="user_account">User Account</option>
                  <option value="membership">Membership</option>
                  <option value="guest_customer">Guest Customer</option>
                  <option value="department">Department</option>
                  <option value="event">Event</option>
                  <option value="document">Document</option>
                  <option value="support_request">Support Request</option>
                  <option value="order">Order (Financial Protected)</option>
                </select>
              </div>
              <div className="sm:col-span-4 space-y-1">
                <label className="font-medium text-[#282321]">Record ID / UID</label>
                <div className="flex gap-1.5">
                  <input
                    value={retEntityId}
                    onChange={(e) => setRetEntityId(e.target.value)}
                    placeholder="Record UUID or Firebase UID..."
                    className="flex-1 rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-2 text-xs font-mono"
                  />
                  <button
                    type="button"
                    disabled={retentionBusy}
                    onClick={handleInspectImpact}
                    className="rounded border border-[#571C2C]/40 bg-[#FFFCF7] px-2.5 py-2 text-xs font-medium text-[#571C2C] hover:bg-[#EEE7DD]"
                  >
                    Inspect Impact
                  </button>
                </div>
              </div>
              <div className="sm:col-span-2 space-y-1">
                <label className="font-medium text-[#282321]">Action Mode</label>
                <select
                  value={retActionMode}
                  onChange={(e) =>
                    setRetActionMode(e.target.value as DeletionRequestRecord['action_mode'])
                  }
                  className="w-full rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-2 text-xs"
                >
                  <option value="archive">Archive</option>
                  <option value="soft_delete">Soft Delete</option>
                  <option value="anonymize">Anonymize</option>
                  <option value="purge">Purge (If Unlinked)</option>
                </select>
              </div>
              <div className="sm:col-span-3 space-y-1">
                <label className="font-medium text-[#282321]">Governance Reason *</label>
                <div className="flex gap-1.5">
                  <input
                    value={retReason}
                    onChange={(e) => setRetReason(e.target.value)}
                    placeholder="GDPR request, archive..."
                    className="flex-1 rounded border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-2 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={retentionBusy}
                    className="rounded bg-[#571C2C] px-3 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F]"
                  >
                    Queue
                  </button>
                </div>
              </div>
            </form>

            {impactPreview && (
              <div className="rounded-lg border border-[#571C2C]/30 bg-[#F8F4ED] p-4 text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold text-[#282321] flex items-center gap-1.5">
                    <ShieldAlert className="h-4 w-4 text-[#571C2C]" />
                    <span>Impact Report: {impactPreview.entityLabel}</span>
                  </p>
                  <span className="font-mono text-[#571C2C]">
                    Recommended: {impactPreview.recommendedMode.toUpperCase()}
                  </span>
                </div>
                <p className="text-[#665E59]">{impactPreview.impactSummary}</p>
                <p className="text-[11px] text-[#665E59]">
                  Blocking Financial Records: {impactPreview.blockingFinancialRecords} · Legal Hold Active:{' '}
                  {impactPreview.legalHoldActive ? 'Yes' : 'No'} · Hard Purge Allowed:{' '}
                  {impactPreview.canPurgeSafely ? 'Yes' : 'No (Use Anonymize / Archive)'}
                </p>
              </div>
            )}

            <div className="overflow-x-auto rounded-lg border border-[#DDD4C6]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#DDD4C6] bg-[#F8F4ED] font-medium text-[#665E59]">
                  <tr>
                    <th className="px-3 py-2.5">Target</th>
                    <th className="px-3 py-2.5">Mode &amp; Reason</th>
                    <th className="px-3 py-2.5">Lifecycle</th>
                    <th className="px-3 py-2.5">Scheduled Purge</th>
                    <th className="px-3 py-2.5">Governance Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DDD4C6]">
                  {retentionRequests.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-5 text-center text-[#665E59]">
                        No data retention or deletion requests queued.
                      </td>
                    </tr>
                  ) : (
                    retentionRequests.map((reqItem) => (
                      <tr key={reqItem.id}>
                        <td className="px-3 py-2.5">
                          <p className="font-semibold text-[#282321]">{reqItem.entity_label || reqItem.entity_id}</p>
                          <p className="font-mono text-[11px] text-[#665E59]">
                            {reqItem.entity_type} · {reqItem.entity_id}
                          </p>
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-medium text-[#571C2C] uppercase">{reqItem.action_mode}</p>
                          <p className="text-[#665E59]">{reqItem.reason}</p>
                        </td>
                        <td className="px-3 py-2.5">
                          <StatusText
                            status={reqItem.legal_hold ? 'on_legal_hold' : reqItem.lifecycle_status}
                          />
                        </td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-[#665E59]">
                          {reqItem.scheduled_purge_at
                            ? new Date(reqItem.scheduled_purge_at).toLocaleDateString()
                            : 'Immediate / Manual'}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap gap-2">
                            {!['anonymized', 'permanently_purged', 'active'].includes(
                              reqItem.lifecycle_status
                            ) && (
                              <>
                                <button
                                  type="button"
                                  disabled={retentionBusy}
                                  onClick={() =>
                                    runRetentionAction(
                                      {
                                        action: 'toggle_legal_hold',
                                        requestId: reqItem.id,
                                        legalHold: !reqItem.legal_hold,
                                        legalHoldReason: !reqItem.legal_hold
                                          ? 'Super Admin Legal Hold applied'
                                          : '',
                                      },
                                      reqItem.legal_hold
                                        ? 'Legal Hold released.'
                                        : 'Legal Hold placed on record.'
                                    )
                                  }
                                  className="text-xs font-medium text-[#72283D] hover:underline"
                                >
                                  {reqItem.legal_hold ? 'Release Hold' : 'Toggle Legal Hold'}
                                </button>
                                {!reqItem.legal_hold && (
                                  <button
                                    type="button"
                                    disabled={retentionBusy}
                                    onClick={() =>
                                      runRetentionAction(
                                        {
                                          action: 'approve_request',
                                          requestId: reqItem.id,
                                          executeNow: true,
                                        },
                                        'Retention action approved and executed.'
                                      )
                                    }
                                    className="text-xs font-medium text-[#245C3E] hover:underline"
                                  >
                                    Approve &amp; Execute
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={retentionBusy}
                                  onClick={() =>
                                    runRetentionAction(
                                      { action: 'cancel_request', requestId: reqItem.id },
                                      'Retention request cancelled.'
                                    )
                                  }
                                  className="text-xs font-medium text-[#9B2C2C] hover:underline"
                                >
                                  Cancel
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Two-Tier Audit Retention & Automated Cleanup */}
          <form
            onSubmit={handleSaveAuditPolicy}
            className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-5 lg:col-span-2"
          >
            <div>
              <h2 className="font-display text-lg font-semibold text-[#282321]">
                Audit Log Retention &amp; Daily Cleanup Policy
              </h2>
              <p className="text-xs text-[#665E59]">
                Operational activity logs are automatically purged after the retention window, while Security logs (90+ days), financial/payment/ticket trails, and held logs are permanently exempt.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 border-t border-[#DDD4C6] pt-4 sm:grid-cols-3 text-xs">
              <div className="space-y-1">
                <label className="font-medium text-[#282321]">Operational Retention (days)</label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={opRetentionDays}
                  onChange={(e) => setOpRetentionDays(Number(e.target.value))}
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-[#282321]">Security Retention (days &ge;90)</label>
                <input
                  type="number"
                  min={90}
                  max={3650}
                  value={secRetentionDays}
                  onChange={(e) => setSecRetentionDays(Number(e.target.value))}
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-[#282321]">Batch Cleanup Limit</label>
                <input
                  type="number"
                  min={50}
                  max={2000}
                  value={auditBatchSize}
                  onChange={(e) => setAuditBatchSize(Number(e.target.value))}
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-3 pt-1">
              <button
                type="submit"
                disabled={savingAuditPolicy}
                className="rounded-lg bg-[#571C2C] px-5 py-2.5 text-sm font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
              >
                {savingAuditPolicy ? 'Saving...' : 'Save Retention Policy'}
              </button>
              <button
                type="button"
                disabled={runningAuditCleanup}
                onClick={handleRunAuditCleanup}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-4 py-2.5 text-sm font-medium text-[#571C2C] hover:bg-[#EEE7DD] disabled:opacity-60"
              >
                <span>{runningAuditCleanup ? 'Running...' : 'Run Audit Cleanup Now'}</span>
              </button>
            </div>
          </form>
        </div>
            </div>
          )}
        </div>
      )}
    </WorkspaceShell>
  );
}
