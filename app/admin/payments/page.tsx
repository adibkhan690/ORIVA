'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CreditCard, ExternalLink, Search, Ticket } from 'lucide-react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { StatusText } from '@/components/ui/status-text';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type { MembershipPayment, OrderRecord } from '@/lib/types';

export default function AdminPaymentsPage() {
  const { authFetch, firebaseUser, hasPermission, loading: authLoading } = useAuth();
  const notify = useNotify();

  const [activeTab, setActiveTab] = useState<'orders' | 'membership'>('orders');
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [membershipPayments, setMembershipPayments] = useState<MembershipPayment[]>([]);
  const [notesByOrder, setNotesByOrder] = useState<Record<string, string>>({});
  const [notesByMemPay, setNotesByMemPay] = useState<Record<string, string>>({});
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [confirmState, setConfirmState] = useState<{
    kind: 'order' | 'membership';
    paymentId: string;
    orderId?: string;
    label: string;
    decision: 'verified' | 'rejected';
  } | null>(null);

  const canVerify =
    hasPermission('finance.view') ||
    hasPermission('finance.edit') ||
    hasPermission('finance.verify');

  const loadPayments = useCallback(async () => {
    const [ordRes, memRes] = await Promise.all([
      authFetch('/api/orders'),
      authFetch('/api/membership/payments'),
    ]);
    const [ordData, memData] = await Promise.all([
      ordRes.json().catch(() => ({})),
      memRes.json().catch(() => ({})),
    ]);
    if (ordRes.ok) {
      setOrders(ordData.orders || []);
    } else {
      notify.error('Access error', ordData.error || 'Could not load payment queue.');
    }
    if (memRes.ok && Array.isArray(memData.payments)) {
      setMembershipPayments(memData.payments);
    }
  }, [authFetch, notify]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && canVerify) {
      const timer = window.setTimeout(() => {
        void loadPayments();
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [firebaseUser, canVerify, loadPayments]);

  useOrivaRealtime(
    ['orders', 'payments', 'membership_payments'],
    loadPayments,
    Boolean(firebaseUser?.emailVerified && canVerify)
  );

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter !== 'all' && o.status !== statusFilter) return false;
      if (!q) return true;
      return (
        o.order_number.toLowerCase().includes(q) ||
        o.buyer_name.toLowerCase().includes(q) ||
        o.buyer_email.toLowerCase().includes(q) ||
        (o.payment?.transaction_reference || '').toLowerCase().includes(q)
      );
    });
  }, [orders, search, statusFilter]);

  const filteredMembershipPayments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return membershipPayments.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (p.profile?.full_name || '').toLowerCase().includes(q) ||
        (p.profile?.email || '').toLowerCase().includes(q) ||
        (p.membership?.member_code || '').toLowerCase().includes(q) ||
        p.transaction_reference.toLowerCase().includes(q)
      );
    });
  }, [membershipPayments, search, statusFilter]);

  const openReceipt = async (path: string) => {
    const res = await authFetch('/api/storage/signed-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bucket: 'payment-receipts', path }),
    });
    const data = await res.json();
    if (res.ok && data.signedUrl) {
      const a = document.createElement('a');
      a.href = data.signedUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
    } else {
      notify.error('Receipt unavailable', 'Could not open payment receipt.');
    }
  };

  const handleVerifyOrder = async (
    paymentId: string,
    orderId: string,
    decision: 'verified' | 'rejected'
  ) => {
    setProcessingId(paymentId);
    try {
      const res = await authFetch(`/api/payments/${paymentId}/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          decision,
          verificationNotes: notesByOrder[orderId] || '',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Payment verification failed', data.error || 'Unable to verify payment.');
      } else {
        if (decision === 'verified') {
          notify.success(
            'Payment verified successfully',
            `${data.tickets?.length || 0} unique QR ticket(s) issued to the attendee.`
          );
        } else {
          notify.info('Payment rejected', 'Order marked rejected and excluded from revenue.');
        }
        await loadPayments();
      }
    } catch {
      notify.error('Network connection error', 'Unable to reach payment verification service.');
    } finally {
      setProcessingId(null);
    }
  };

  const handleVerifyMembershipFee = async (
    paymentId: string,
    decision: 'verified' | 'rejected'
  ) => {
    const note = (notesByMemPay[paymentId] || '').trim();
    if (decision === 'rejected' && note.length < 3) {
      notify.warning('Rejection note required', 'Enter a short explanation before rejecting a membership fee.');
      return;
    }
    setProcessingId(paymentId);
    try {
      const res = await authFetch('/api/membership/payments', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: paymentId,
          decision,
          verificationNotes: note,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Verification failed', data.error || 'Could not update membership payment.');
      } else {
        notify.success(
          decision === 'verified' ? 'Membership fee verified' : 'Membership fee rejected',
          decision === 'verified'
            ? 'Member notified and Digital ORIVA ID validity updated.'
            : 'Member notified with verification feedback.'
        );
        await loadPayments();
      }
    } finally {
      setProcessingId(null);
    }
  };

  return (
    <WorkspaceShell title="Manual Payment Verification" breadcrumb="ORIVA / Admin / Payments">
      {!authLoading && !canVerify ? (
        <AccessDeniedPanel message="Finance and payment verification permissions are required to review receipts and issue event tickets." />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setActiveTab('orders');
                setStatusFilter('all');
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium transition-colors ${
                activeTab === 'orders'
                  ? 'bg-[#8A112C] text-[#FAF1DF]'
                  : 'border border-[#E3D4B7] bg-[#FFFDF8] text-[#1E1617]'
              }`}
            >
              <Ticket className="h-3.5 w-3.5" />
              <span>Event Ticket Orders ({orders.length})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('membership');
                setStatusFilter('all');
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium transition-colors ${
                activeTab === 'membership'
                  ? 'bg-[#8A112C] text-[#FAF1DF]'
                  : 'border border-[#E3D4B7] bg-[#FFFDF8] text-[#1E1617]'
              }`}
            >
              <CreditCard className="h-3.5 w-3.5" />
              <span>
                Membership Activation &amp; Renewal ({membershipPayments.filter((p) => p.status === 'pending').length} Pending)
              </span>
            </button>
          </div>

          <div className="flex flex-col gap-3 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#5E514F]" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search order #, member, email, or reference..."
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] pl-8 pr-3 py-1.5 text-xs"
              />
            </div>
            {activeTab === 'orders' ? (
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
              >
                <option value="all">All Orders ({orders.length})</option>
                <option value="payment_submitted">Awaiting Verification</option>
                <option value="verified">Verified</option>
                <option value="rejected">Rejected</option>
                <option value="pending_payment">Pending Submission</option>
              </select>
            ) : (
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
              >
                <option value="all">All Membership Payments ({membershipPayments.length})</option>
                <option value="pending">Pending Review</option>
                <option value="verified">Verified</option>
                <option value="rejected">Rejected</option>
              </select>
            )}
          </div>

          {activeTab === 'orders' ? (
            <div className="space-y-4">
              {filteredOrders.length === 0 ? (
                <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-8 text-center text-sm text-[#5E514F]">
                  No ticket orders match your filter.
                </div>
              ) : (
                filteredOrders.map((ord) => (
                  <div key={ord.id} className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E3D4B7] pb-3">
                      <div>
                        <p className="font-mono text-xs text-[#8A112C]">{ord.order_number}</p>
                        <h2 className="font-display text-base font-semibold text-[#1E1617]">
                          {ord.buyer_name} ({ord.buyer_email})
                        </h2>
                        <p className="text-xs text-[#5E514F]">
                          {ord.event?.title} · {ord.ticket_type?.name} × {ord.quantity} ·{' '}
                          <span className="font-mono font-semibold text-[#1E1617] tabular-nums">
                            {ord.currency} {Number(ord.total_amount).toFixed(2)}
                          </span>
                        </p>
                      </div>
                      <StatusText status={ord.status} />
                    </div>

                    {ord.payment ? (
                      <div className="space-y-3 text-xs">
                        <div className="grid grid-cols-1 gap-2 rounded-lg bg-[#FAF1DF] p-3.5 sm:grid-cols-3">
                          <p>
                            <span className="text-[#5E514F]">Method: </span>
                            <span className="font-medium capitalize">
                              {ord.payment.method.replace(/_/g, ' ')}
                            </span>
                          </p>
                          <p>
                            <span className="text-[#5E514F]">Reference: </span>
                            <span className="font-mono font-semibold">
                              {ord.payment.transaction_reference}
                            </span>
                          </p>
                          <div>
                            {ord.payment.receipt_path ? (
                              <button
                                type="button"
                                onClick={() => openReceipt(ord.payment!.receipt_path)}
                                className="inline-flex items-center gap-1 font-medium text-[#8A112C] hover:underline"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                                <span>Inspect Private Receipt</span>
                              </button>
                            ) : (
                              <span className="text-[#5E514F]">No receipt uploaded</span>
                            )}
                          </div>
                        </div>

                        {ord.payment.status === 'pending' && (
                          <div className="flex flex-wrap items-center gap-3">
                            <input
                              value={notesByOrder[ord.id] || ''}
                              onChange={(e) =>
                                setNotesByOrder((prev) => ({ ...prev, [ord.id]: e.target.value }))
                              }
                              placeholder="Verification note (optional)..."
                              className="flex-1 min-w-[200px] rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
                            />
                            <button
                              type="button"
                              disabled={processingId === ord.payment.id}
                              onClick={() =>
                                setConfirmState({
                                  kind: 'order',
                                  paymentId: ord.payment!.id,
                                  orderId: ord.id,
                                  label: ord.order_number,
                                  decision: 'verified',
                                })
                              }
                              className="rounded-lg bg-[#166534] px-4 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-60"
                            >
                              Verify &amp; Issue QR Tickets
                            </button>
                            <button
                              type="button"
                              disabled={processingId === ord.payment.id}
                              onClick={() =>
                                setConfirmState({
                                  kind: 'order',
                                  paymentId: ord.payment!.id,
                                  orderId: ord.id,
                                  label: ord.order_number,
                                  decision: 'rejected',
                                })
                              }
                              className="rounded-lg bg-[#B91C1C] px-4 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-60"
                            >
                              Reject Payment
                            </button>
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-[#5E514F]">
                        Customer has not submitted a manual payment reference yet.
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {filteredMembershipPayments.length === 0 ? (
                <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-8 text-center text-sm text-[#5E514F]">
                  No membership fee payments match your filter.
                </div>
              ) : (
                filteredMembershipPayments.map((mp) => (
                  <div key={mp.id} className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E3D4B7] pb-3">
                      <div>
                        <p className="font-mono text-xs text-[#8A112C]">
                          {mp.membership?.member_code || mp.tier_name} · {mp.purpose.toUpperCase()}
                        </p>
                        <h2 className="font-display text-base font-semibold text-[#1E1617]">
                          {mp.profile?.full_name || mp.user_id} ({mp.profile?.email || '—'})
                        </h2>
                        <p className="text-xs text-[#5E514F]">
                          <span className="font-mono font-semibold text-[#1E1617] tabular-nums">
                            {mp.currency} {Number(mp.amount).toFixed(2)}
                          </span>{' '}
                          · Submitted {new Date(mp.submitted_at).toLocaleString()}
                        </p>
                      </div>
                      <StatusText status={mp.status} />
                    </div>

                    <div className="grid grid-cols-1 gap-2 rounded-lg bg-[#FAF1DF] p-3.5 text-xs sm:grid-cols-3">
                      <p>
                        <span className="text-[#5E514F]">Method: </span>
                        <span className="font-medium capitalize">{mp.method.replace(/_/g, ' ')}</span>
                      </p>
                      <p>
                        <span className="text-[#5E514F]">Reference: </span>
                        <span className="font-mono font-semibold">{mp.transaction_reference}</span>
                      </p>
                      <div>
                        {mp.receipt_path ? (
                          <button
                            type="button"
                            onClick={() => openReceipt(mp.receipt_path)}
                            className="inline-flex items-center gap-1 font-medium text-[#8A112C] hover:underline"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            <span>Inspect Receipt</span>
                          </button>
                        ) : (
                          <span className="text-[#5E514F]">No receipt attached</span>
                        )}
                      </div>
                      {mp.payer_account_note && (
                        <p className="sm:col-span-3 text-[#5E514F]">
                          Sender note: {mp.payer_account_note}
                        </p>
                      )}
                    </div>

                    {mp.status === 'pending' ? (
                      <div className="flex flex-wrap items-center gap-3">
                        <input
                          value={notesByMemPay[mp.id] || ''}
                          onChange={(e) =>
                            setNotesByMemPay((prev) => ({ ...prev, [mp.id]: e.target.value }))
                          }
                          placeholder="Verification note (required when rejecting)..."
                          className="flex-1 min-w-[200px] rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
                        />
                        <button
                          type="button"
                          disabled={processingId === mp.id}
                          onClick={() =>
                            setConfirmState({
                              kind: 'membership',
                              paymentId: mp.id,
                              label: mp.membership?.member_code || mp.profile?.full_name || 'Member',
                              decision: 'verified',
                            })
                          }
                          className="rounded-lg bg-[#166534] px-4 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-60"
                        >
                          Verify &amp; Activate Validity
                        </button>
                        <button
                          type="button"
                          disabled={processingId === mp.id}
                          onClick={() =>
                            setConfirmState({
                              kind: 'membership',
                              paymentId: mp.id,
                              label: mp.membership?.member_code || mp.profile?.full_name || 'Member',
                              decision: 'rejected',
                            })
                          }
                          className="rounded-lg bg-[#B91C1C] px-4 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-60"
                        >
                          Reject Payment
                        </button>
                      </div>
                    ) : (
                      mp.verification_notes && (
                        <p className="text-xs text-[#5E514F]">
                          Verification note: {mp.verification_notes}
                        </p>
                      )
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}

      {confirmState && (
        <ConfirmDialog
          open={Boolean(confirmState)}
          title={
            confirmState.decision === 'verified'
              ? `Verify Payment (${confirmState.label})`
              : `Reject Payment (${confirmState.label})`
          }
          description={
            confirmState.kind === 'order'
              ? confirmState.decision === 'verified'
                ? 'Confirming this payment will immediately issue cryptographic QR event tickets and add the amount to confirmed revenue.'
                : 'Rejecting this payment will cancel ticket issuance for this order.'
              : confirmState.decision === 'verified'
                ? 'Confirming this membership fee will activate or renew the member Digital ORIVA ID validity for 12 months.'
                : 'Rejecting this membership fee notifies the member with your verification feedback.'
          }
          confirmLabel={
            confirmState.decision === 'verified'
              ? confirmState.kind === 'order'
                ? 'Verify & Issue Tickets'
                : 'Verify & Activate'
              : 'Reject Payment'
          }
          variant={confirmState.decision === 'verified' ? 'primary' : 'danger'}
          onConfirm={() =>
            confirmState.kind === 'order'
              ? handleVerifyOrder(confirmState.paymentId, confirmState.orderId!, confirmState.decision)
              : handleVerifyMembershipFee(confirmState.paymentId, confirmState.decision)
          }
          onClose={() => setConfirmState(null)}
        />
      )}
    </WorkspaceShell>
  );
}
