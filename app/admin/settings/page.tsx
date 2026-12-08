'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';

export default function AdminSettingsPage() {
  const { authFetch, role, firebaseUser } = useAuth();
  const [bankName, setBankName] = useState('');
  const [accountName, setAccountName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [mfsProvider, setMfsProvider] = useState('');
  const [mfsNumber, setMfsNumber] = useState('');
  const [cashDesk, setCashDesk] = useState('');
  const [saved, setSaved] = useState('');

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
    if (firebaseUser?.emailVerified && role === 'super_admin') {
      void Promise.resolve().then(() => loadSettings());
    }
  }, [firebaseUser, role, loadSettings]);

  if (role !== 'super_admin') {
    return (
      <WorkspaceShell title="Platform Settings" breadcrumb="ORIVA / Admin / Settings">
        <div className="rounded-xl border border-[#E5DDD0] bg-white p-8 text-sm text-[#5C514E]">
          Super Admin privileges are required to modify platform settings.
        </div>
      </WorkspaceShell>
    );
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaved('');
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
      setSaved('Manual payment instructions saved and published to event checkout.');
    }
  };

  return (
    <WorkspaceShell title="Platform Settings" breadcrumb="ORIVA / Admin / Settings">
      <form
        onSubmit={handleSave}
        className="max-w-2xl rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-6"
      >
        <div>
          <h2 className="font-display text-lg font-semibold text-[#1B1615]">
            Manual Payment Instructions
          </h2>
          <p className="text-xs text-[#5C514E]">
            Displayed automatically to guests and members during event ticket checkout.
          </p>
        </div>

        {saved && (
          <div className="flex items-center gap-2 rounded-lg border border-[#166534]/30 bg-[#ECFDF5] px-4 py-2 text-xs text-[#166534]">
            <CheckCircle2 className="h-4 w-4" />
            <span>{saved}</span>
          </div>
        )}

        <div className="space-y-3 border-t border-[#E5DDD0] pt-4">
          <p className="text-sm font-medium text-[#6B1D2F]">Bank Transfer Details</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              value={bankName}
              onChange={(e) => setBankName(e.target.value)}
              placeholder="Bank Name"
              className="rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
            />
            <input
              value={accountName}
              onChange={(e) => setAccountName(e.target.value)}
              placeholder="Account Holder Name"
              className="rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
            />
          </div>
          <input
            value={accountNumber}
            onChange={(e) => setAccountNumber(e.target.value)}
            placeholder="Account Number / IBAN"
            className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm font-mono"
          />
        </div>

        <div className="space-y-3 border-t border-[#E5DDD0] pt-4">
          <p className="text-sm font-medium text-[#6B1D2F]">Mobile Financial Service (MFS)</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              value={mfsProvider}
              onChange={(e) => setMfsProvider(e.target.value)}
              placeholder="Provider Name"
              className="rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
            />
            <input
              value={mfsNumber}
              onChange={(e) => setMfsNumber(e.target.value)}
              placeholder="Merchant / Wallet Number"
              className="rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm font-mono"
            />
          </div>
        </div>

        <div className="space-y-3 border-t border-[#E5DDD0] pt-4">
          <p className="text-sm font-medium text-[#6B1D2F]">Cash Settlement Desk</p>
          <input
            value={cashDesk}
            onChange={(e) => setCashDesk(e.target.value)}
            placeholder="Desk location & operating hours"
            className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
          />
        </div>

        <button
          type="submit"
          className="rounded-lg bg-[#6B1D2F] px-5 py-2.5 text-sm font-medium text-[#FAF7F2] hover:bg-[#541524]"
        >
          Save Payment Instructions
        </button>
      </form>
    </WorkspaceShell>
  );
}
