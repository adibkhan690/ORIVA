'use client';

import React, { useCallback, useEffect, useState } from 'react';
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

  return (
    <WorkspaceShell title="Platform Settings" breadcrumb="ORIVA / Admin / Settings">
      {!authLoading && !isSuperAdmin ? (
        <AccessDeniedPanel message="Super Admin privileges are required to modify platform-wide settings and payment instructions." />
      ) : (
        <form
          onSubmit={handleSave}
          className="max-w-2xl rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-6"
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
      )}
    </WorkspaceShell>
  );
}
