'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CreditCard, Printer, Upload } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { QrCodeView } from '@/components/ui/qr-code-view';
import { StatusText } from '@/components/ui/status-text';
import { OrivaLogo } from '@/components/ui/oriva-logo';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { getPublicAppUrl } from '@/lib/env';
import {
  getEffectiveMembershipPaymentStatus,
  isWaivedMembershipPayment,
} from '@/lib/payments/helpers';
import { ROLE_LABELS, type MembershipFeePolicySetting, type MembershipPayment } from '@/lib/types';

export default function DigitalIdPage() {
  const { profile, role, membership, accountState, authFetch, firebaseUser } = useAuth();
  const notify = useNotify();
  const [departments, setDepartments] = useState<string[]>([]);
  const [feePolicy, setFeePolicy] = useState<MembershipFeePolicySetting | null>(null);
  const [payments, setPayments] = useState<MembershipPayment[]>([]);
  const [payMethod, setPayMethod] = useState<'mobile_financial_service' | 'bank_transfer' | 'cash'>(
    'mobile_financial_service'
  );
  const [txRef, setTxRef] = useState('');
  const [payerNote, setPayerNote] = useState('');
  const [receiptPath, setReceiptPath] = useState('');
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [submittingPayment, setSubmittingPayment] = useState(false);

  const loadCredentialDetails = useCallback(async () => {
    try {
      const [svcRes, payRes] = await Promise.all([
        authFetch('/api/membership/services'),
        authFetch('/api/membership/payments?scope=mine'),
      ]);
      const [svcData, payData] = await Promise.all([
        svcRes.json().catch(() => ({})),
        payRes.json().catch(() => ({})),
      ]);
      if (Array.isArray(svcData.departmentMemberships)) {
        setDepartments(
          svcData.departmentMemberships
            .map((d: { department?: { name?: string } | null }) => d.department?.name || '')
            .filter(Boolean)
        );
      }
      if (payData.membershipFeePolicy) setFeePolicy(payData.membershipFeePolicy);
      if (Array.isArray(payData.payments)) setPayments(payData.payments);
    } catch {
      // Non-fatal
    }
  }, [authFetch]);

  useEffect(() => {
    if (!firebaseUser?.emailVerified || !membership) return;
    const timer = window.setTimeout(() => {
      void loadCredentialDetails();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [firebaseUser, membership, loadCredentialDetails]);

  const handleUploadReceipt = async (file: File) => {
    setUploadingReceipt(true);
    try {
      const fd = new FormData();
      fd.append('bucket', 'payment-receipts');
      fd.append('purpose', 'membership-payment');
      fd.append('file', file);
      const res = await authFetch('/api/storage/upload', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Receipt upload failed.');
      setReceiptPath(data.path);
      notify.success('Receipt attached', file.name);
    } catch (err) {
      notify.error('Upload failed', err instanceof Error ? err.message : 'Unable to upload receipt.');
    } finally {
      setUploadingReceipt(false);
    }
  };

  const handleSubmitMembershipFee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!txRef.trim()) {
      notify.warning('Reference required', 'Enter your bank or mobile financial reference number.');
      return;
    }
    setSubmittingPayment(true);
    try {
      const purpose = membership?.status === 'pending_renewal' ? 'renewal' : 'activation';
      const res = await authFetch('/api/membership/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          purpose,
          method: payMethod,
          transactionReference: txRef.trim(),
          payerAccountNote: payerNote.trim(),
          receiptPath,
          amount: feePolicy?.amount ?? 0,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Submission failed', data.error || 'Unable to record fee payment.');
      } else {
        notify.success(
          'Payment submitted for Finance review',
          'ORIVA Finance will verify your receipt and update your membership validity.'
        );
        setTxRef('');
        setPayerNote('');
        setReceiptPath('');
        await loadCredentialDetails();
      }
    } finally {
      setSubmittingPayment(false);
    }
  };

  const verifyUrl = membership
    ? `${getPublicAppUrl()}/verify/${encodeURIComponent(membership.member_code)}`
    : '';
  const digitalIdStatus = accountState?.digitalIdStatus || membership?.digital_id_status || membership?.status || 'active';

  return (
    <WorkspaceShell
      title="Digital ORIVA ID"
      breadcrumb="ORIVA / Workspace / Digital ID"
      actions={
        membership && (
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 text-xs font-medium text-[#1E1617] hover:bg-[#F3E7CE]"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Print Credential</span>
          </button>
        )
      }
    >
      {!membership ? (
        <div className="max-w-xl rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-8 space-y-4">
          <h2 className="font-display text-xl font-semibold text-[#1E1617]">
            No Membership ID Issued Yet
          </h2>
          <p className="text-sm text-[#5E514F]">
            Digital ORIVA IDs are issued automatically when your membership application is approved by an authorized administrator.
          </p>
          <Link
            href="/dashboard/membership"
            className="inline-block rounded-lg bg-[#8A112C] px-4 py-2 text-sm font-medium text-[#FAF1DF] hover:bg-[#680C21]"
          >
            Go to Membership Portal
          </Link>
        </div>
      ) : (
        <div className="max-w-2xl space-y-6">
          {digitalIdStatus === 'on_hold' && (
            <div className="rounded-xl border border-[#D29F58]/60 bg-[#FFFDF8] p-4 text-xs text-[#5E514F]">
              <p className="font-semibold text-[#8A112C]">
                Digital ORIVA ID On 3-Month Hold
                {accountState?.holdDaysRemaining !== null && accountState?.holdDaysRemaining !== undefined
                  ? ` (${accountState.holdDaysRemaining} day(s) remaining)`
                  : ''}
              </p>
              <p className="mt-1">
                Your credential (<span className="font-mono">{membership.member_code}</span>) is reserved while you hold Former Member status
                {accountState?.holdExpiresAt
                  ? ` until ${new Date(accountState.holdExpiresAt).toLocaleDateString()}`
                  : ''}. Submitting and receiving approval on a rejoining request reactivates this same ID.
              </p>
            </div>
          )}

          {digitalIdStatus === 'retired' && (
            <div className="rounded-xl border border-[#B91C1C]/35 bg-[#FFFDF8] p-4 text-xs text-[#5E514F]">
              <p className="font-semibold text-[#B91C1C]">
                Digital ORIVA ID Retired (3-Month Hold Window Expired)
              </p>
              <p className="mt-1">
                This credential is archived as a historical verification record and cannot be reactivated directly.
              </p>
            </div>
          )}

          <div className="overflow-hidden rounded-2xl border border-[#D29F58]/60 bg-gradient-to-r from-[#8A112C] via-[#730F26] to-[#633056] text-[#FAF1DF] shadow-sm">
            <div className="flex items-center justify-between border-b border-[#D29F58]/35 px-6 py-4">
              <OrivaLogo variant="card-dark" />
              <p className="text-xs font-medium text-[#FAF1DF]/85">Official Digital Member Credential</p>
            </div>

            <div className="grid grid-cols-1 gap-6 bg-[#FAF1DF] p-6 text-[#1E1617] sm:grid-cols-12 sm:items-center">
              <div className="space-y-4 sm:col-span-7">
                <div className="flex items-center gap-3.5">
                  {profile?.avatar_url ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={profile.avatar_url}
                      alt={profile.full_name || 'Member'}
                      referrerPolicy="no-referrer"
                      className="h-14 w-14 shrink-0 rounded-xl border border-[#E3D4B7] object-cover bg-[#FFFDF8]"
                    />
                  ) : (
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] font-display text-xl font-bold text-[#8A112C]">
                      {(profile?.full_name || 'O').slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-xs text-[#5E514F]">Member Name</p>
                    <p className="font-display text-xl font-bold text-[#1E1617] truncate">
                      {profile?.full_name || 'ORIVA Member'}
                    </p>
                    {profile?.organization_title && (
                      <p className="text-xs text-[#5E514F] truncate">{profile.organization_title}</p>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <p className="text-[#5E514F]">Member ID</p>
                    <p className="font-mono font-semibold text-[#8A112C]">{membership.member_code}</p>
                  </div>
                  <div>
                    <p className="text-[#5E514F]">Digital ID Status</p>
                    <StatusText status={digitalIdStatus} />
                  </div>
                  <div>
                    <p className="text-[#5E514F]">Account Classification</p>
                    {accountState ? (
                      <StatusText status={accountState.accountClassification} />
                    ) : (
                      <p className="font-medium text-[#1E1617]">{ROLE_LABELS[role]}</p>
                    )}
                  </div>
                  <div>
                    <p className="text-[#5E514F]">Tier / Role</p>
                    <p className="font-medium text-[#1E1617]">
                      {membership.tier} · {ROLE_LABELS[role]}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#5E514F]">Joined / Valid Through</p>
                    <p className="font-mono tabular-nums">
                      {new Date(membership.joined_at).toLocaleDateString()} ·{' '}
                      {membership.expires_at
                        ? new Date(membership.expires_at).toLocaleDateString()
                        : 'Perpetual'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#5E514F]">Customer Entitlement</p>
                    <p className="font-medium text-[#1E1617]">
                      {accountState?.isGuestCustomer ? 'Guest Customer Active' : 'Standard'}
                    </p>
                  </div>
                  {departments.length > 0 && (
                    <div className="col-span-2">
                      <p className="text-[#5E514F]">Department(s)</p>
                      <p className="font-medium text-[#1E1617]">{departments.join(', ')}</p>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex justify-center sm:col-span-5 sm:justify-end">
                <QrCodeView
                  value={verifyUrl}
                  size={150}
                  fileName={`${membership.member_code}.png`}
                />
              </div>
            </div>
          </div>

          <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4 text-xs text-[#5E514F]">
            <span>Public verification link:</span>
            <Link
              href={`/verify/${encodeURIComponent(membership.member_code)}`}
              className="font-mono font-medium text-[#8A112C] hover:underline"
            >
              /verify/{membership.member_code}
            </Link>
          </div>

          {(feePolicy?.enabled || payments.length > 0) && (
            <section className="no-print rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2">
                  <CreditCard className="h-4 w-4 text-[#8A112C]" />
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#1E1617]">
                      {feePolicy?.purposeLabel || 'Membership Activation & Renewal Fee'}
                    </h2>
                    {feePolicy?.enabled && (
                      <p className="text-xs text-[#5E514F]">
                        Scheduled Fee:{' '}
                        <span className="font-mono font-semibold text-[#8A112C] tabular-nums">
                          {feePolicy.currency} {feePolicy.amount}
                        </span>
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {feePolicy?.enabled && feePolicy.instructions && (
                <p className="rounded-lg bg-[#FAF1DF] p-3 text-xs text-[#5E514F]">
                  {feePolicy.instructions}
                </p>
              )}

              {feePolicy?.enabled && role !== 'super_admin' && (
                <form onSubmit={handleSubmitMembershipFee} className="space-y-3 border-t border-[#E3D4B7] pt-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <select
                      value={payMethod}
                      onChange={(e) =>
                        setPayMethod(e.target.value as 'mobile_financial_service' | 'bank_transfer' | 'cash')
                      }
                      className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                    >
                      <option value="mobile_financial_service">Mobile Financial Service (bKash / Nagad)</option>
                      <option value="bank_transfer">Bank Transfer</option>
                      <option value="cash">In-Person Cash Receipt</option>
                    </select>
                    <input
                      required
                      value={txRef}
                      onChange={(e) => setTxRef(e.target.value)}
                      placeholder="Transaction / Receipt Reference #"
                      className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                    />
                  </div>
                  <input
                    value={payerNote}
                    onChange={(e) => setPayerNote(e.target.value)}
                    placeholder="Sender wallet / bank account note (optional)"
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs text-[#5E514F] hover:border-[#8A112C]">
                      <Upload className="h-3.5 w-3.5 text-[#8A112C]" />
                      <span>
                        {uploadingReceipt
                          ? 'Uploading receipt...'
                          : receiptPath
                            ? `Receipt attached: ${receiptPath.split('/').pop()}`
                            : 'Upload Receipt Image / PDF'}
                      </span>
                      <input
                        type="file"
                        accept=".pdf,image/jpeg,image/png,image/webp"
                        disabled={uploadingReceipt}
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleUploadReceipt(f);
                        }}
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={submittingPayment || uploadingReceipt}
                      className="rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
                    >
                      {submittingPayment ? 'Submitting...' : 'Submit Fee Receipt'}
                    </button>
                  </div>
                </form>
              )}

              {payments.length > 0 && (
                <div className="space-y-2 border-t border-[#E3D4B7] pt-3">
                  <p className="text-xs font-semibold text-[#1E1617]">Submitted Fee Records</p>
                  {payments.map((p) => {
                    const effStatus = p.effective_status || getEffectiveMembershipPaymentStatus(p);
                    const waived = isWaivedMembershipPayment(p) || effStatus === 'administratively_waived';
                    return (
                      <div
                        key={p.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#FAF1DF] px-3 py-2 text-xs"
                      >
                        <div>
                          {waived ? (
                            <>
                              <p className="font-medium text-[#1E1617] capitalize">
                                {p.purpose} ·{' '}
                                <span className="font-mono tabular-nums text-[#633056]">
                                  Collected: {p.currency} 0.00
                                </span>{' '}
                                (Waived Fee: {p.currency}{' '}
                                {Number(p.waived_amount ?? p.original_amount ?? 0).toFixed(2)})
                              </p>
                              <p className="text-[11px] text-[#5E514F]">
                                Administrative Waiver · {new Date(p.waived_at || p.submitted_at).toLocaleDateString()}
                              </p>
                              {(p.waiver_reason || p.verification_notes) && (
                                <p className="text-[11px] text-[#5E514F]">
                                  Note: {p.waiver_reason || p.verification_notes}
                                </p>
                              )}
                            </>
                          ) : (
                            <>
                              <p className="font-medium text-[#1E1617] capitalize">
                                {p.purpose} · <span className="font-mono tabular-nums">{p.currency} {p.amount}</span>
                              </p>
                              <p className="font-mono text-[11px] text-[#5E514F]">
                                Ref: {p.transaction_reference || '—'} · {new Date(p.submitted_at).toLocaleDateString()}
                              </p>
                              {p.verification_notes && (
                                <p className="text-[11px] text-[#5E514F]">Finance note: {p.verification_notes}</p>
                              )}
                            </>
                          )}
                        </div>
                        <StatusText status={effStatus} />
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </WorkspaceShell>
  );
}
