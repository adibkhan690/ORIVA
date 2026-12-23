'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CreditCard, Plus, Power, Save } from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';

interface PaymentMethodRow {
  id: string;
  display_name: string;
  provider: string;
  payment_type: 'bank_transfer' | 'mobile_banking' | 'card_manual' | 'cash_office' | 'other';
  account_holder: string;
  account_number: string;
  bank_name: string;
  branch_name: string;
  instructions: string;
  requires_transaction_ref: boolean;
  requires_sender_number: boolean;
  requires_proof_upload: boolean;
  is_active: boolean;
  display_order: number;
}

const EMPTY_DRAFT = {
  display_name: '',
  provider: 'bKash',
  payment_type: 'mobile_banking' as PaymentMethodRow['payment_type'],
  account_holder: '',
  account_number: '',
  bank_name: '',
  branch_name: '',
  instructions: '',
  requires_transaction_ref: true,
  requires_sender_number: true,
  requires_proof_upload: true,
  is_active: true,
  display_order: 0,
};

export function PaymentMethodsManager() {
  const { authFetch } = useAuth();
  const notify = useNotify();

  const [methods, setMethods] = useState<PaymentMethodRow[]>([]);
  const [migrationPending, setMigrationPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_DRAFT);

  const loadMethods = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/payment-methods?includeInactive=true');
      const data = await res.json();
      if (res.ok) {
        setMethods(data.methods || []);
        setMigrationPending(Boolean(data.migrationPending));
      }
    } catch {
      notify.error('Load failed', 'Could not reach payment methods endpoint.');
    } finally {
      setLoading(false);
    }
  }, [authFetch, notify]);

  useEffect(() => {
    void Promise.resolve().then(() => loadMethods());
  }, [loadMethods]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await authFetch('/api/admin/payment-methods', {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editingId ? { id: editingId, ...form } : form),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Save failed', data.error || 'Unable to save payment method.');
      } else {
        notify.success(
          editingId ? 'Payment method updated' : 'Payment method added',
          `${form.display_name} has been saved.`
        );
        setForm(EMPTY_DRAFT);
        setEditingId(null);
        setShowForm(false);
        await loadMethods();
      }
    } catch {
      notify.error('Connection error', 'Could not save payment method.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (m: PaymentMethodRow) => {
    setTogglingId(m.id);
    try {
      const res = await authFetch('/api/admin/payment-methods', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: m.id, is_active: !m.is_active }),
      });
      if (res.ok) {
        notify.info(
          m.is_active ? 'Method disabled' : 'Method enabled',
          m.is_active
            ? `${m.display_name} is hidden from new transactions; historical records are preserved.`
            : `${m.display_name} is now active.`
        );
        await loadMethods();
      } else {
        notify.error('Toggle failed', 'Could not update payment method status.');
      }
    } catch {
      notify.error('Connection error', 'Could not update payment method status.');
    } finally {
      setTogglingId(null);
    }
  };

  const startEdit = (m: PaymentMethodRow) => {
    setEditingId(m.id);
    setForm({
      display_name: m.display_name,
      provider: m.provider,
      payment_type: m.payment_type,
      account_holder: m.account_holder,
      account_number: m.account_number,
      bank_name: m.bank_name,
      branch_name: m.branch_name,
      instructions: m.instructions,
      requires_transaction_ref: m.requires_transaction_ref,
      requires_sender_number: m.requires_sender_number,
      requires_proof_upload: m.requires_proof_upload,
      is_active: m.is_active,
      display_order: m.display_order,
    });
    setShowForm(true);
  };

  return (
    <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <CreditCard className="h-4 w-4 text-[#571C2C]" />
          <div>
            <h2 className="font-display text-base font-semibold text-[#282321]">
              Manual Payment Methods (Bank, bKash, Nagad, Rocket &amp; Custom)
            </h2>
            <p className="text-xs text-[#665E59]">
              Configure multiple payment destinations. Disabled methods stay hidden on new checkouts while historical records remain intact.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditingId(null);
            setForm(EMPTY_DRAFT);
            setShowForm((prev) => !prev);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#571C2C] px-3 py-1.5 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F]"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{showForm ? 'Cancel' : 'Add Method'}</span>
        </button>
      </div>

      {migrationPending && (
        <div className="rounded-lg border border-[#8A5618]/30 bg-[#FAF4E8] p-3 text-xs text-[#6E4412]">
          Apply migration <span className="font-mono">0011_oriva_platform_redesign.sql</span> in Supabase SQL Editor to store configurable manual payment methods.
        </div>
      )}

      {showForm && (
        <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-3 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/60 p-4 sm:grid-cols-2">
          <input
            required
            value={form.display_name}
            onChange={(e) => setForm((f) => ({ ...f, display_name: e.target.value }))}
            placeholder="Display Name (e.g., ORIVA Official bKash)"
            className="rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-2 text-xs"
          />
          <input
            required
            value={form.provider}
            onChange={(e) => setForm((f) => ({ ...f, provider: e.target.value }))}
            placeholder="Provider (bKash, Nagad, Rocket, City Bank)"
            className="rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-2 text-xs"
          />
          <select
            value={form.payment_type}
            onChange={(e) =>
              setForm((f) => ({ ...f, payment_type: e.target.value as PaymentMethodRow['payment_type'] }))
            }
            className="rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-2 text-xs"
          >
            <option value="mobile_banking">Mobile Banking</option>
            <option value="bank_transfer">Bank Transfer</option>
            <option value="card_manual">Manual Card / Terminal</option>
            <option value="cash_office">Cash / Office Desk</option>
            <option value="other">Other</option>
          </select>
          <input
            type="number"
            min={0}
            value={form.display_order}
            onChange={(e) => setForm((f) => ({ ...f, display_order: Number(e.target.value || 0) }))}
            placeholder="Display Order"
            className="rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-2 text-xs"
          />
          <input
            value={form.account_holder}
            onChange={(e) => setForm((f) => ({ ...f, account_holder: e.target.value }))}
            placeholder="Account Holder Name"
            className="rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-2 text-xs"
          />
          <input
            value={form.account_number}
            onChange={(e) => setForm((f) => ({ ...f, account_number: e.target.value }))}
            placeholder="Account / Merchant Number"
            className="rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-2 text-xs"
          />
          <input
            value={form.bank_name}
            onChange={(e) => setForm((f) => ({ ...f, bank_name: e.target.value }))}
            placeholder="Bank Name (optional)"
            className="rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-2 text-xs"
          />
          <input
            value={form.branch_name}
            onChange={(e) => setForm((f) => ({ ...f, branch_name: e.target.value }))}
            placeholder="Branch Name (optional)"
            className="rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-2 text-xs"
          />
          <textarea
            rows={2}
            value={form.instructions}
            onChange={(e) => setForm((f) => ({ ...f, instructions: e.target.value }))}
            placeholder="Payment instructions shown to applicants / attendees..."
            className="sm:col-span-2 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-2 text-xs"
          />
          <div className="sm:col-span-2 flex flex-wrap gap-4 text-xs text-[#282321]">
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={form.requires_transaction_ref}
                onChange={(e) => setForm((f) => ({ ...f, requires_transaction_ref: e.target.checked }))}
                className="accent-[#571C2C]"
              />
              Require Transaction Ref
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={form.requires_sender_number}
                onChange={(e) => setForm((f) => ({ ...f, requires_sender_number: e.target.checked }))}
                className="accent-[#571C2C]"
              />
              Require Sender Number
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={form.requires_proof_upload}
                onChange={(e) => setForm((f) => ({ ...f, requires_proof_upload: e.target.checked }))}
                className="accent-[#571C2C]"
              />
              Require Receipt Upload
            </label>
          </div>
          <div className="sm:col-span-2 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? 'Saving...' : editingId ? 'Update Method' : 'Save Payment Method'}</span>
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="h-24 oriva-skeleton rounded-lg bg-[#F8F4ED]" />
      ) : methods.length === 0 ? (
        <p className="text-xs text-[#665E59]">No configurable manual payment methods created yet.</p>
      ) : (
        <div className="divide-y divide-[#DDD4C6]">
          {methods.map((m) => (
            <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
              <div className="space-y-0.5">
                <p className="font-semibold text-[#282321]">
                  {m.display_name}{' '}
                  <span className="font-normal text-[#665E59]">
                    · {m.provider} ({m.payment_type.replace('_', ' ')})
                  </span>
                </p>
                <p className="font-mono text-[#665E59]">
                  {m.account_number || 'No account number'} {m.account_holder ? `· ${m.account_holder}` : ''} · Order #{m.display_order}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className={m.is_active ? 'font-medium text-[#245C3E]' : 'font-medium text-[#8A5618]'}>
                  {m.is_active ? 'Active' : 'Disabled'}
                </span>
                <button
                  type="button"
                  onClick={() => startEdit(m)}
                  className="rounded-md border border-[#DDD4C6] bg-[#F8F4ED] px-2.5 py-1 text-xs font-medium text-[#282321] hover:bg-[#EEE7DD]"
                >
                  Edit
                </button>
                <button
                  type="button"
                  disabled={togglingId === m.id}
                  onClick={() => void handleToggleActive(m)}
                  className="inline-flex items-center gap-1 rounded-md border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1 text-xs font-medium text-[#665E59] hover:text-[#282321] disabled:opacity-60"
                >
                  <Power className="h-3 w-3" />
                  <span>{togglingId === m.id ? 'Updating...' : m.is_active ? 'Disable' : 'Enable'}</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
