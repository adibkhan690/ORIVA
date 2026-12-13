'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  ChevronDown,
  CreditCard,
  ExternalLink,
  Eye,
  FileCheck2,
  FileWarning,
  MoreVertical,
  RotateCcw,
  Search,
  Ticket,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { StatusText } from '@/components/ui/status-text';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import {
  getEffectiveMembershipPaymentStatus,
  getMembershipPaymentActionCapabilities,
  getOrderActionCapabilities,
  stripCancelledNotePrefix,
} from '@/lib/payments/helpers';
import type { MembershipPayment, OrderRecord } from '@/lib/types';

type PaymentManagementAction = 'approve' | 'reject' | 'cancel' | 'delete';
type AttachmentAction = 'verify_attachment' | 'flag_attachment' | 'reset_attachment';

interface ConfirmState {
  kind: 'order' | 'membership';
  targetId: string;
  label: string;
  action: PaymentManagementAction;
  hasReceipt?: boolean;
  checkedInCount?: number;
}

interface AttachmentModalState {
  kind: 'order' | 'membership';
  targetId: string;
  label: string;
  payerName: string;
  payerEmail: string;
  method: string;
  transactionReference: string;
  amountLabel: string;
  receiptPath: string;
  currentStatus: 'unverified' | 'verified' | 'flagged';
  verifiedByEmail?: string;
  verifiedAt?: string | null;
  note: string;
}

export default function AdminPaymentsPage() {
  const { authFetch, role, firebaseUser, hasPermission, loading: authLoading } = useAuth();
  const notify = useNotify();

  const [activeTab, setActiveTab] = useState<'orders' | 'membership'>('orders');
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [membershipPayments, setMembershipPayments] = useState<MembershipPayment[]>([]);
  const [notesByOrder, setNotesByOrder] = useState<Record<string, string>>({});
  const [notesByMemPay, setNotesByMemPay] = useState<Record<string, string>>({});
  const [processingKey, setProcessingKey] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  // Open dropdown state: e.g., "actions:order:<id>" or "attachment:membership:<id>"
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);

  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [attachmentModal, setAttachmentModal] = useState<AttachmentModalState | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewExt, setPreviewExt] = useState<string>('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [attachmentNoteInput, setAttachmentNoteInput] = useState('');
  const [attachmentDecisionChoice, setAttachmentDecisionChoice] =
    useState<AttachmentAction>('verify_attachment');

  const isSuperAdmin = role === 'super_admin';
  const canVerify =
    isSuperAdmin ||
    hasPermission('finance.view') ||
    hasPermission('finance.edit') ||
    hasPermission('finance.approve') ||
    hasPermission('finance.verify') ||
    hasPermission('verify_payments');

  const canApprove =
    isSuperAdmin ||
    hasPermission('finance.verify') ||
    hasPermission('finance.approve') ||
    hasPermission('verify_payments');

  const canRejectOrCancel =
    isSuperAdmin ||
    hasPermission('finance.verify') ||
    hasPermission('finance.reject') ||
    hasPermission('finance.edit') ||
    hasPermission('verify_payments');

  const canDelete =
    isSuperAdmin ||
    hasPermission('finance.delete') ||
    hasPermission('finance.verify') ||
    hasPermission('finance.edit') ||
    hasPermission('verify_payments');

  const canVerifyAttachment =
    isSuperAdmin ||
    hasPermission('finance.verify') ||
    hasPermission('finance.approve') ||
    hasPermission('finance.edit') ||
    hasPermission('verify_payments');

  useEffect(() => {
    const handleDocClick = () => setOpenMenuKey(null);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenuKey(null);
        setAttachmentModal(null);
      }
    };
    document.addEventListener('click', handleDocClick);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('click', handleDocClick);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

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
      const effStatus = p.effective_status || getEffectiveMembershipPaymentStatus(p);
      if (statusFilter !== 'all' && effStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        (p.profile?.full_name || '').toLowerCase().includes(q) ||
        (p.profile?.email || '').toLowerCase().includes(q) ||
        (p.membership?.member_code || '').toLowerCase().includes(q) ||
        p.transaction_reference.toLowerCase().includes(q)
      );
    });
  }, [membershipPayments, search, statusFilter]);

  const openAttachmentModal = async (modalData: AttachmentModalState) => {
    setOpenMenuKey(null);
    setAttachmentModal(modalData);
    setAttachmentNoteInput(modalData.note || '');
    setAttachmentDecisionChoice(
      modalData.currentStatus === 'flagged' ? 'flag_attachment' : 'verify_attachment'
    );
    setPreviewUrl(null);
    setPreviewExt('');
    setPreviewError(null);

    if (!modalData.receiptPath) {
      setPreviewError('No receipt file has been uploaded for this request.');
      return;
    }

    setPreviewLoading(true);
    try {
      const res = await authFetch('/api/storage/signed-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bucket: 'payment-receipts', path: modalData.receiptPath }),
      });
      const data = await res.json();
      if (!res.ok || !data.signedUrl) {
        setPreviewError(data.error || 'Could not load private receipt preview.');
      } else {
        setPreviewUrl(data.signedUrl);
        setPreviewExt(
          String(
            data.extension || modalData.receiptPath.split('.').pop() || ''
          ).toLowerCase()
        );
      }
    } catch {
      setPreviewError('Network error loading payment receipt.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const runAttachmentAction = async (
    kind: 'order' | 'membership',
    targetId: string,
    action: AttachmentAction,
    noteText = ''
  ) => {
    setOpenMenuKey(null);
    setProcessingKey(`${kind}:${targetId}`);
    try {
      const res = await authFetch('/api/admin/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind,
          targetId,
          action,
          notes: noteText.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Attachment verification failed', data.error || 'Unable to update attachment status.');
        return;
      }
      if (action === 'verify_attachment') {
        notify.success('Attachment verified', 'Receipt attachment marked as verified.');
      } else if (action === 'flag_attachment') {
        notify.warning('Attachment flagged', 'Receipt attachment flagged as unclear or invalid.');
      } else {
        notify.info('Attachment check reset', 'Attachment status returned to unverified.');
      }
      if (attachmentModal && attachmentModal.targetId === targetId) {
        setAttachmentModal((prev) =>
          prev
            ? {
                ...prev,
                currentStatus:
                  action === 'verify_attachment'
                    ? 'verified'
                    : action === 'flag_attachment'
                      ? 'flagged'
                      : 'unverified',
                note: noteText.trim(),
              }
            : null
        );
      }
      await loadPayments();
    } catch {
      notify.error('Network error', 'Could not reach payment verification service.');
    } finally {
      setProcessingKey(null);
    }
  };

  const openConfirmAction = (nextState: ConfirmState) => {
    setOpenMenuKey(null);
    if (nextState.kind === 'membership' && nextState.action === 'reject') {
      const note = (notesByMemPay[nextState.targetId] || '').trim();
      if (note.length < 3) {
        notify.warning(
          'Rejection note required',
          'Enter at least 3 characters in the review note field before rejecting a membership fee.'
        );
        return;
      }
    }
    setConfirmState(nextState);
  };

  const runPaymentAction = async (
    kind: 'order' | 'membership',
    targetId: string,
    action: PaymentManagementAction
  ) => {
    const note =
      kind === 'order' ? (notesByOrder[targetId] || '').trim() : (notesByMemPay[targetId] || '').trim();

    if (kind === 'membership' && action === 'reject' && note.length < 3) {
      notify.warning(
        'Rejection note required',
        'Enter at least 3 characters in the note field before rejecting a membership fee.'
      );
      return;
    }

    setProcessingKey(`${kind}:${targetId}`);
    try {
      const res = await authFetch('/api/admin/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind,
          targetId,
          action,
          notes: note,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Action failed', data.error || 'Could not process payment request action.');
        return;
      }

      if (action === 'approve') {
        notify.success(
          kind === 'order' ? 'Order approved & QR tickets issued' : 'Membership fee approved',
          kind === 'order'
            ? `${data.tickets?.length || 0} unique QR ticket(s) ready for attendee.`
            : 'Member notified and Digital ORIVA ID validity updated for 12 months.'
        );
      } else if (action === 'reject') {
        notify.info(
          'Payment rejected',
          kind === 'order'
            ? 'Order marked rejected and attendee notified.'
            : 'Membership payment marked rejected with feedback.'
        );
      } else if (action === 'cancel') {
        notify.info(
          'Request cancelled',
          kind === 'order'
            ? 'Order request cancelled and any unredeemed ticket capacity restored.'
            : 'Membership fee payment request marked cancelled.'
        );
      } else if (action === 'delete') {
        notify.success(
          'Request deleted',
          'Payment request permanently deleted and logged in audit history.'
        );
      }

      await loadPayments();
    } catch {
      notify.error('Network connection error', 'Unable to reach payment verification service.');
    } finally {
      setProcessingKey(null);
    }
  };

  const toggleMenu = (e: React.MouseEvent, key: string) => {
    e.stopPropagation();
    setOpenMenuKey((prev) => (prev === key ? null : key));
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
                setOpenMenuKey(null);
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
                setOpenMenuKey(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium transition-colors ${
                activeTab === 'membership'
                  ? 'bg-[#8A112C] text-[#FAF1DF]'
                  : 'border border-[#E3D4B7] bg-[#FFFDF8] text-[#1E1617]'
              }`}
            >
              <CreditCard className="h-3.5 w-3.5" />
              <span>
                Membership Activation &amp; Renewal (
                {
                  membershipPayments.filter(
                    (p) => (p.effective_status || getEffectiveMembershipPaymentStatus(p)) === 'pending'
                  ).length
                }{' '}
                Pending)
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
                <option value="pending_payment">Pending Submission</option>
                <option value="verified">Verified</option>
                <option value="rejected">Rejected</option>
                <option value="cancelled">Cancelled</option>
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
                <option value="cancelled">Cancelled</option>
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
                filteredOrders.map((ord) => {
                  const caps = getOrderActionCapabilities(ord);
                  const attachStatus =
                    ord.attachment_verification?.status ||
                    ord.payment?.attachment_verification?.status ||
                    'unverified';
                  const attachMeta = ord.attachment_verification || ord.payment?.attachment_verification;
                  const isBusy = processingKey === `order:${ord.id}`;
                  const actionsMenuKey = `actions:order:${ord.id}`;
                  const attachMenuKey = `attachment:order:${ord.id}`;

                  return (
                    <div
                      key={ord.id}
                      className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E3D4B7] pb-3">
                        <div className="space-y-0.5">
                          <p className="font-mono text-xs text-[#8A112C]">{ord.order_number}</p>
                          <h2 className="font-display text-base font-semibold text-[#1E1617]">
                            {ord.buyer_name} ({ord.buyer_email})
                          </h2>
                          <p className="text-xs text-[#5E514F]">
                            {ord.event?.title || 'Event'} · {ord.ticket_type?.name || 'Ticket'} ×{' '}
                            <span className="font-mono tabular-nums">{ord.quantity}</span> ·{' '}
                            <span className="font-mono font-semibold text-[#1E1617] tabular-nums">
                              {ord.currency} {Number(ord.total_amount).toFixed(2)}
                            </span>
                          </p>
                        </div>

                        <div className="flex items-center gap-3">
                          <StatusText status={ord.status} />

                          {/* Per-Request Actions Dropdown Button */}
                          <div className="relative" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={(e) => toggleMenu(e, actionsMenuKey)}
                              aria-haspopup="menu"
                              aria-expanded={openMenuKey === actionsMenuKey}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs font-medium text-[#1E1617] hover:bg-[#F3E7CE] disabled:opacity-60"
                            >
                              <MoreVertical className="h-3.5 w-3.5 text-[#8A112C]" />
                              <span>{isBusy ? 'Working...' : 'Request Actions'}</span>
                              <ChevronDown className="h-3.5 w-3.5 text-[#5E514F]" />
                            </button>

                            {openMenuKey === actionsMenuKey && (
                              <div
                                role="menu"
                                className="absolute right-0 z-30 mt-1.5 w-60 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] py-1.5 text-xs shadow-lg"
                              >
                                {canApprove && caps.canApprove && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuKey(null);
                                      openConfirmAction({
                                        kind: 'order',
                                        targetId: ord.id,
                                        label: ord.order_number,
                                        action: 'approve',
                                      });
                                    }}
                                    className="flex w-full items-center gap-2 px-3.5 py-2 text-left font-medium text-[#166534] hover:bg-[#FAF1DF]"
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                    <span>Approve &amp; Issue QR Tickets</span>
                                  </button>
                                )}

                                {canRejectOrCancel && caps.canReject && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuKey(null);
                                      openConfirmAction({
                                        kind: 'order',
                                        targetId: ord.id,
                                        label: ord.order_number,
                                        action: 'reject',
                                      });
                                    }}
                                    className="flex w-full items-center gap-2 px-3.5 py-2 text-left font-medium text-[#B91C1C] hover:bg-[#FAF1DF]"
                                  >
                                    <XCircle className="h-3.5 w-3.5 shrink-0" />
                                    <span>Reject Payment</span>
                                  </button>
                                )}

                                {canRejectOrCancel && caps.canCancel && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuKey(null);
                                      openConfirmAction({
                                        kind: 'order',
                                        targetId: ord.id,
                                        label: ord.order_number,
                                        action: 'cancel',
                                      });
                                    }}
                                    className="flex w-full items-center gap-2 px-3.5 py-2 text-left font-medium text-[#8F6224] hover:bg-[#FAF1DF]"
                                  >
                                    <Ban className="h-3.5 w-3.5 shrink-0" />
                                    <span>Cancel Request</span>
                                  </button>
                                )}

                                <div className="my-1 border-t border-[#E3D4B7]" />

                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() =>
                                    void openAttachmentModal({
                                      kind: 'order',
                                      targetId: ord.id,
                                      label: ord.order_number,
                                      payerName: ord.buyer_name,
                                      payerEmail: ord.buyer_email,
                                      method: ord.payment?.method?.replace(/_/g, ' ') || 'Not submitted',
                                      transactionReference:
                                        ord.payment?.transaction_reference || 'Not submitted',
                                      amountLabel: `${ord.currency} ${Number(ord.total_amount).toFixed(2)}`,
                                      receiptPath: ord.payment?.receipt_path || '',
                                      currentStatus: attachStatus,
                                      verifiedByEmail: attachMeta?.verifiedByEmail,
                                      verifiedAt: attachMeta?.verifiedAt,
                                      note: attachMeta?.note || '',
                                    })
                                  }
                                  className="flex w-full items-center gap-2 px-3.5 py-2 text-left font-medium text-[#1E1617] hover:bg-[#FAF1DF]"
                                >
                                  <Eye className="h-3.5 w-3.5 shrink-0 text-[#8A112C]" />
                                  <span>Inspect &amp; Verify Attachment</span>
                                </button>

                                {canVerifyAttachment && (
                                  <>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() =>
                                        void runAttachmentAction(
                                          'order',
                                          ord.id,
                                          'verify_attachment',
                                          notesByOrder[ord.id] || ''
                                        )
                                      }
                                      className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-[#166534] hover:bg-[#FAF1DF]"
                                    >
                                      <FileCheck2 className="h-3.5 w-3.5 shrink-0" />
                                      <span>Mark Attachment Verified</span>
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() =>
                                        void runAttachmentAction(
                                          'order',
                                          ord.id,
                                          'flag_attachment',
                                          notesByOrder[ord.id] || ''
                                        )
                                      }
                                      className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-[#8F6224] hover:bg-[#FAF1DF]"
                                    >
                                      <FileWarning className="h-3.5 w-3.5 shrink-0" />
                                      <span>Flag Attachment Unclear</span>
                                    </button>
                                  </>
                                )}

                                {canDelete && (
                                  <>
                                    <div className="my-1 border-t border-[#E3D4B7]" />
                                    <button
                                      type="button"
                                      role="menuitem"
                                      disabled={!caps.canDelete}
                                      onClick={() => {
                                        setOpenMenuKey(null);
                                        openConfirmAction({
                                          kind: 'order',
                                          targetId: ord.id,
                                          label: ord.order_number,
                                          action: 'delete',
                                          hasReceipt: Boolean(ord.payment?.receipt_path),
                                          checkedInCount: caps.checkedInCount,
                                        });
                                      }}
                                      className="flex w-full items-center gap-2 px-3.5 py-2 text-left font-medium text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-40"
                                    >
                                      <Trash2 className="h-3.5 w-3.5 shrink-0" />
                                      <span>
                                        {caps.canDelete
                                          ? 'Delete Request'
                                          : 'Delete Blocked (Checked In)'}
                                      </span>
                                    </button>
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-3 text-xs">
                        <div className="grid grid-cols-1 gap-3 rounded-lg bg-[#FAF1DF] p-3.5 md:grid-cols-4 md:items-center">
                          <p>
                            <span className="text-[#5E514F]">Method: </span>
                            <span className="font-medium capitalize">
                              {ord.payment ? ord.payment.method.replace(/_/g, ' ') : 'Awaiting submission'}
                            </span>
                          </p>
                          <p>
                            <span className="text-[#5E514F]">Reference: </span>
                            <span className="font-mono font-semibold">
                              {ord.payment?.transaction_reference || '—'}
                            </span>
                          </p>
                          <div>
                            <StatusText
                              status={
                                attachStatus === 'verified'
                                  ? 'attachment_verified'
                                  : attachStatus === 'flagged'
                                    ? 'attachment_flagged'
                                    : 'attachment_unverified'
                              }
                            />
                            {attachMeta?.verifiedByEmail && attachStatus !== 'unverified' && (
                              <p className="mt-0.5 text-[11px] text-[#5E514F]">
                                By {attachMeta.verifiedByEmail}
                              </p>
                            )}
                          </div>

                          {/* Dedicated Attachment Verification Dropdown Button */}
                          <div className="flex flex-wrap items-center justify-start gap-2 md:justify-end">
                            <div className="relative" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={(e) => toggleMenu(e, attachMenuKey)}
                                aria-haspopup="menu"
                                aria-expanded={openMenuKey === attachMenuKey}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 font-medium text-[#8A112C] hover:bg-[#F3E7CE] disabled:opacity-60"
                              >
                                <FileCheck2 className="h-3.5 w-3.5" />
                                <span>
                                  {ord.payment?.receipt_path ? 'Verify Attachment' : 'Attachment Check'}
                                </span>
                                <ChevronDown className="h-3.5 w-3.5" />
                              </button>

                              {openMenuKey === attachMenuKey && (
                                <div
                                  role="menu"
                                  className="absolute right-0 z-30 mt-1.5 w-56 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] py-1.5 text-xs shadow-lg"
                                >
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() =>
                                      void openAttachmentModal({
                                        kind: 'order',
                                        targetId: ord.id,
                                        label: ord.order_number,
                                        payerName: ord.buyer_name,
                                        payerEmail: ord.buyer_email,
                                        method:
                                          ord.payment?.method?.replace(/_/g, ' ') || 'Not submitted',
                                        transactionReference:
                                          ord.payment?.transaction_reference || 'Not submitted',
                                        amountLabel: `${ord.currency} ${Number(ord.total_amount).toFixed(2)}`,
                                        receiptPath: ord.payment?.receipt_path || '',
                                        currentStatus: attachStatus,
                                        verifiedByEmail: attachMeta?.verifiedByEmail,
                                        verifiedAt: attachMeta?.verifiedAt,
                                        note: attachMeta?.note || '',
                                      })
                                    }
                                    className="flex w-full items-center gap-2 px-3.5 py-2 text-left font-medium text-[#1E1617] hover:bg-[#FAF1DF]"
                                  >
                                    <ExternalLink className="h-3.5 w-3.5 text-[#8A112C]" />
                                    <span>Inspect Receipt File</span>
                                  </button>
                                  {canVerifyAttachment && (
                                    <>
                                      <button
                                        type="button"
                                        role="menuitem"
                                        onClick={() =>
                                          void runAttachmentAction(
                                            'order',
                                            ord.id,
                                            'verify_attachment',
                                            notesByOrder[ord.id] || ''
                                          )
                                        }
                                        className="flex w-full items-center gap-2 px-3.5 py-2 text-left font-medium text-[#166534] hover:bg-[#FAF1DF]"
                                      >
                                        <CheckCircle2 className="h-3.5 w-3.5" />
                                        <span>Mark Attachment Verified</span>
                                      </button>
                                      <button
                                        type="button"
                                        role="menuitem"
                                        onClick={() =>
                                          void runAttachmentAction(
                                            'order',
                                            ord.id,
                                            'flag_attachment',
                                            notesByOrder[ord.id] || ''
                                          )
                                        }
                                        className="flex w-full items-center gap-2 px-3.5 py-2 text-left font-medium text-[#B91C1C] hover:bg-[#FAF1DF]"
                                      >
                                        <FileWarning className="h-3.5 w-3.5" />
                                        <span>Flag Attachment Invalid</span>
                                      </button>
                                      {attachStatus !== 'unverified' && (
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() =>
                                            void runAttachmentAction('order', ord.id, 'reset_attachment')
                                          }
                                          className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-[#5E514F] hover:bg-[#FAF1DF]"
                                        >
                                          <RotateCcw className="h-3.5 w-3.5" />
                                          <span>Reset Attachment Status</span>
                                        </button>
                                      )}
                                    </>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>

                        {ord.payment?.payer_account_note && (
                          <p className="text-[#5E514F]">Sender note: {ord.payment.payer_account_note}</p>
                        )}
                        {ord.payment?.verification_notes && (
                          <p className="text-[#5E514F]">
                            Verification note: {ord.payment.verification_notes}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-2.5 pt-1">
                          <input
                            value={notesByOrder[ord.id] || ''}
                            onChange={(e) =>
                              setNotesByOrder((prev) => ({ ...prev, [ord.id]: e.target.value }))
                            }
                            placeholder="Review, rejection, cancellation, or attachment note..."
                            className="flex-1 min-w-[210px] rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
                          />
                          {canApprove && caps.canApprove && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                openConfirmAction({
                                  kind: 'order',
                                  targetId: ord.id,
                                  label: ord.order_number,
                                  action: 'approve',
                                })
                              }
                              className="rounded-lg bg-[#166534] px-3.5 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-60"
                            >
                              Approve &amp; Issue Tickets
                            </button>
                          )}
                          {canRejectOrCancel && caps.canReject && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                openConfirmAction({
                                  kind: 'order',
                                  targetId: ord.id,
                                  label: ord.order_number,
                                  action: 'reject',
                                })
                              }
                              className="rounded-lg bg-[#B91C1C] px-3.5 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-60"
                            >
                              Reject
                            </button>
                          )}
                          {canRejectOrCancel && caps.canCancel && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                openConfirmAction({
                                  kind: 'order',
                                  targetId: ord.id,
                                  label: ord.order_number,
                                  action: 'cancel',
                                })
                              }
                              className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs font-medium text-[#8F6224] hover:bg-[#F3E7CE] disabled:opacity-60"
                            >
                              Cancel Request
                            </button>
                          )}
                          {canDelete && caps.canDelete && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                openConfirmAction({
                                  kind: 'order',
                                  targetId: ord.id,
                                  label: ord.order_number,
                                  action: 'delete',
                                  hasReceipt: Boolean(ord.payment?.receipt_path),
                                  checkedInCount: caps.checkedInCount,
                                })
                              }
                              className="rounded-lg border border-[#B91C1C]/30 bg-[#FFFDF8] px-3 py-1.5 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-60"
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {filteredMembershipPayments.length === 0 ? (
                <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-8 text-center text-sm text-[#5E514F]">
                  No membership fee payments match your filter.
                </div>
              ) : (
                filteredMembershipPayments.map((mp) => {
                  const caps = getMembershipPaymentActionCapabilities(mp);
                  const effStatus = mp.effective_status || caps.effectiveStatus;
                  const attachStatus = mp.attachment_verification?.status || 'unverified';
                  const attachMeta = mp.attachment_verification;
                  const label = mp.membership?.member_code || mp.profile?.full_name || 'Member';
                  const isBusy = processingKey === `membership:${mp.id}`;
                  const actionsMenuKey = `actions:membership:${mp.id}`;
                  const attachMenuKey = `attachment:membership:${mp.id}`;
                  const cleanNote = stripCancelledNotePrefix(mp.verification_notes);

                  return (
                    <div
                      key={mp.id}
                      className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E3D4B7] pb-3">
                        <div className="space-y-0.5">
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

                        <div className="flex items-center gap-3">
                          <StatusText status={effStatus} />

                          {/* Per-Request Actions Dropdown Button */}
                          <div className="relative" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={(e) => toggleMenu(e, actionsMenuKey)}
                              aria-haspopup="menu"
                              aria-expanded={openMenuKey === actionsMenuKey}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs font-medium text-[#1E1617] hover:bg-[#F3E7CE] disabled:opacity-60"
                            >
                              <MoreVertical className="h-3.5 w-3.5 text-[#8A112C]" />
                              <span>{isBusy ? 'Working...' : 'Request Actions'}</span>
                              <ChevronDown className="h-3.5 w-3.5 text-[#5E514F]" />
                            </button>

                            {openMenuKey === actionsMenuKey && (
                              <div
                                role="menu"
                                className="absolute right-0 z-30 mt-1.5 w-60 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] py-1.5 text-xs shadow-lg"
                              >
                                {canApprove && caps.canApprove && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuKey(null);
                                      openConfirmAction({
                                        kind: 'membership',
                                        targetId: mp.id,
                                        label,
                                        action: 'approve',
                                      });
                                    }}
                                    className="flex w-full items-center gap-2 px-3.5 py-2 text-left font-medium text-[#166534] hover:bg-[#FAF1DF]"
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                    <span>Approve &amp; Activate Validity</span>
                                  </button>
                                )}

                                {canRejectOrCancel && caps.canReject && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuKey(null);
                                      openConfirmAction({
                                        kind: 'membership',
                                        targetId: mp.id,
                                        label,
                                        action: 'reject',
                                      });
                                    }}
                                    className="flex w-full items-center gap-2 px-3.5 py-2 text-left font-medium text-[#B91C1C] hover:bg-[#FAF1DF]"
                                  >
                                    <XCircle className="h-3.5 w-3.5 shrink-0" />
                                    <span>Reject Payment</span>
                                  </button>
                                )}

                                {canRejectOrCancel && caps.canCancel && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuKey(null);
                                      openConfirmAction({
                                        kind: 'membership',
                                        targetId: mp.id,
                                        label,
                                        action: 'cancel',
                                      });
                                    }}
                                    className="flex w-full items-center gap-2 px-3.5 py-2 text-left font-medium text-[#8F6224] hover:bg-[#FAF1DF]"
                                  >
                                    <Ban className="h-3.5 w-3.5 shrink-0" />
                                    <span>Cancel Request</span>
                                  </button>
                                )}

                                <div className="my-1 border-t border-[#E3D4B7]" />

                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() =>
                                    void openAttachmentModal({
                                      kind: 'membership',
                                      targetId: mp.id,
                                      label,
                                      payerName: mp.profile?.full_name || label,
                                      payerEmail: mp.profile?.email || '',
                                      method: mp.method.replace(/_/g, ' '),
                                      transactionReference: mp.transaction_reference,
                                      amountLabel: `${mp.currency} ${Number(mp.amount).toFixed(2)}`,
                                      receiptPath: mp.receipt_path || '',
                                      currentStatus: attachStatus,
                                      verifiedByEmail: attachMeta?.verifiedByEmail,
                                      verifiedAt: attachMeta?.verifiedAt,
                                      note: attachMeta?.note || '',
                                    })
                                  }
                                  className="flex w-full items-center gap-2 px-3.5 py-2 text-left font-medium text-[#1E1617] hover:bg-[#FAF1DF]"
                                >
                                  <Eye className="h-3.5 w-3.5 shrink-0 text-[#8A112C]" />
                                  <span>Inspect &amp; Verify Attachment</span>
                                </button>

                                {canVerifyAttachment && (
                                  <>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() =>
                                        void runAttachmentAction(
                                          'membership',
                                          mp.id,
                                          'verify_attachment',
                                          notesByMemPay[mp.id] || ''
                                        )
                                      }
                                      className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-[#166534] hover:bg-[#FAF1DF]"
                                    >
                                      <FileCheck2 className="h-3.5 w-3.5 shrink-0" />
                                      <span>Mark Attachment Verified</span>
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() =>
                                        void runAttachmentAction(
                                          'membership',
                                          mp.id,
                                          'flag_attachment',
                                          notesByMemPay[mp.id] || ''
                                        )
                                      }
                                      className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-[#8F6224] hover:bg-[#FAF1DF]"
                                    >
                                      <FileWarning className="h-3.5 w-3.5 shrink-0" />
                                      <span>Flag Attachment Unclear</span>
                                    </button>
                                  </>
                                )}

                                {canDelete && (
                                  <>
                                    <div className="my-1 border-t border-[#E3D4B7]" />
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setOpenMenuKey(null);
                                        openConfirmAction({
                                          kind: 'membership',
                                          targetId: mp.id,
                                          label,
                                          action: 'delete',
                                          hasReceipt: Boolean(mp.receipt_path),
                                        });
                                      }}
                                      className="flex w-full items-center gap-2 px-3.5 py-2 text-left font-medium text-[#B91C1C] hover:bg-[#FEF2F2]"
                                    >
                                      <Trash2 className="h-3.5 w-3.5 shrink-0" />
                                      <span>Delete Request</span>
                                    </button>
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-3 rounded-lg bg-[#FAF1DF] p-3.5 text-xs md:grid-cols-4 md:items-center">
                        <p>
                          <span className="text-[#5E514F]">Method: </span>
                          <span className="font-medium capitalize">{mp.method.replace(/_/g, ' ')}</span>
                        </p>
                        <p>
                          <span className="text-[#5E514F]">Reference: </span>
                          <span className="font-mono font-semibold">{mp.transaction_reference}</span>
                        </p>
                        <div>
                          <StatusText
                            status={
                              attachStatus === 'verified'
                                ? 'attachment_verified'
                                : attachStatus === 'flagged'
                                  ? 'attachment_flagged'
                                  : 'attachment_unverified'
                            }
                          />
                          {attachMeta?.verifiedByEmail && attachStatus !== 'unverified' && (
                            <p className="mt-0.5 text-[11px] text-[#5E514F]">
                              By {attachMeta.verifiedByEmail}
                            </p>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center justify-start gap-2 md:justify-end">
                          <div className="relative" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={(e) => toggleMenu(e, attachMenuKey)}
                              aria-haspopup="menu"
                              aria-expanded={openMenuKey === attachMenuKey}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 font-medium text-[#8A112C] hover:bg-[#F3E7CE] disabled:opacity-60"
                            >
                              <FileCheck2 className="h-3.5 w-3.5" />
                              <span>{mp.receipt_path ? 'Verify Attachment' : 'Attachment Check'}</span>
                              <ChevronDown className="h-3.5 w-3.5" />
                            </button>

                            {openMenuKey === attachMenuKey && (
                              <div
                                role="menu"
                                className="absolute right-0 z-30 mt-1.5 w-56 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] py-1.5 text-xs shadow-lg"
                              >
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() =>
                                    void openAttachmentModal({
                                      kind: 'membership',
                                      targetId: mp.id,
                                      label,
                                      payerName: mp.profile?.full_name || label,
                                      payerEmail: mp.profile?.email || '',
                                      method: mp.method.replace(/_/g, ' '),
                                      transactionReference: mp.transaction_reference,
                                      amountLabel: `${mp.currency} ${Number(mp.amount).toFixed(2)}`,
                                      receiptPath: mp.receipt_path || '',
                                      currentStatus: attachStatus,
                                      verifiedByEmail: attachMeta?.verifiedByEmail,
                                      verifiedAt: attachMeta?.verifiedAt,
                                      note: attachMeta?.note || '',
                                    })
                                  }
                                  className="flex w-full items-center gap-2 px-3.5 py-2 text-left font-medium text-[#1E1617] hover:bg-[#FAF1DF]"
                                >
                                  <ExternalLink className="h-3.5 w-3.5 text-[#8A112C]" />
                                  <span>Inspect Receipt File</span>
                                </button>
                                {canVerifyAttachment && (
                                  <>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() =>
                                        void runAttachmentAction(
                                          'membership',
                                          mp.id,
                                          'verify_attachment',
                                          notesByMemPay[mp.id] || ''
                                        )
                                      }
                                      className="flex w-full items-center gap-2 px-3.5 py-2 text-left font-medium text-[#166534] hover:bg-[#FAF1DF]"
                                    >
                                      <CheckCircle2 className="h-3.5 w-3.5" />
                                      <span>Mark Attachment Verified</span>
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() =>
                                        void runAttachmentAction(
                                          'membership',
                                          mp.id,
                                          'flag_attachment',
                                          notesByMemPay[mp.id] || ''
                                        )
                                      }
                                      className="flex w-full items-center gap-2 px-3.5 py-2 text-left font-medium text-[#B91C1C] hover:bg-[#FAF1DF]"
                                    >
                                      <FileWarning className="h-3.5 w-3.5" />
                                      <span>Flag Attachment Invalid</span>
                                    </button>
                                    {attachStatus !== 'unverified' && (
                                      <button
                                        type="button"
                                        role="menuitem"
                                        onClick={() =>
                                          void runAttachmentAction('membership', mp.id, 'reset_attachment')
                                        }
                                        className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-[#5E514F] hover:bg-[#FAF1DF]"
                                      >
                                        <RotateCcw className="h-3.5 w-3.5" />
                                        <span>Reset Attachment Status</span>
                                      </button>
                                    )}
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        {mp.payer_account_note && (
                          <p className="md:col-span-4 text-[#5E514F]">
                            Sender note: {mp.payer_account_note}
                          </p>
                        )}
                      </div>

                      {cleanNote && (
                        <p className="text-xs text-[#5E514F]">Verification note: {cleanNote}</p>
                      )}

                      <div className="flex flex-wrap items-center gap-2.5">
                        <input
                          value={notesByMemPay[mp.id] || ''}
                          onChange={(e) =>
                            setNotesByMemPay((prev) => ({ ...prev, [mp.id]: e.target.value }))
                          }
                          placeholder="Review note (required when rejecting)..."
                          className="flex-1 min-w-[210px] rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs"
                        />
                        {canApprove && caps.canApprove && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              openConfirmAction({
                                kind: 'membership',
                                targetId: mp.id,
                                label,
                                action: 'approve',
                              })
                            }
                            className="rounded-lg bg-[#166534] px-3.5 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-60"
                          >
                            Approve &amp; Activate
                          </button>
                        )}
                        {canRejectOrCancel && caps.canReject && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              openConfirmAction({
                                kind: 'membership',
                                targetId: mp.id,
                                label,
                                action: 'reject',
                              })
                            }
                            className="rounded-lg bg-[#B91C1C] px-3.5 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-60"
                          >
                            Reject
                          </button>
                        )}
                        {canRejectOrCancel && caps.canCancel && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              openConfirmAction({
                                kind: 'membership',
                                targetId: mp.id,
                                label,
                                action: 'cancel',
                              })
                            }
                            className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-1.5 text-xs font-medium text-[#8F6224] hover:bg-[#F3E7CE] disabled:opacity-60"
                          >
                            Cancel Request
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              openConfirmAction({
                                kind: 'membership',
                                targetId: mp.id,
                                label,
                                action: 'delete',
                                hasReceipt: Boolean(mp.receipt_path),
                              })
                            }
                            className="rounded-lg border border-[#B91C1C]/30 bg-[#FFFDF8] px-3 py-1.5 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-60"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}

      {/* Attachment Inspection & Verification Modal */}
      {attachmentModal && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-[#1E1617]/55 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAttachmentModal(null);
          }}
        >
          <div className="w-full max-w-2xl overflow-hidden rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E3D4B7] bg-[#FAF1DF] px-6 py-4">
              <div>
                <p className="font-mono text-xs text-[#8A112C]">{attachmentModal.label}</p>
                <h2 className="font-display text-lg font-semibold text-[#1E1617]">
                  Inspect &amp; Verify Payment Attachment
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setAttachmentModal(null)}
                aria-label="Close attachment verification modal"
                className="rounded-lg p-1.5 text-[#5E514F] hover:bg-[#F3E7CE]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-[80vh] overflow-y-auto p-6 space-y-5 text-xs">
              <div className="grid grid-cols-1 gap-3 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF]/70 p-4 sm:grid-cols-2">
                <p>
                  <span className="text-[#5E514F]">Payer: </span>
                  <span className="font-medium text-[#1E1617]">
                    {attachmentModal.payerName}
                    {attachmentModal.payerEmail ? ` (${attachmentModal.payerEmail})` : ''}
                  </span>
                </p>
                <p>
                  <span className="text-[#5E514F]">Amount: </span>
                  <span className="font-mono font-semibold text-[#1E1617] tabular-nums">
                    {attachmentModal.amountLabel}
                  </span>
                </p>
                <p>
                  <span className="text-[#5E514F]">Method: </span>
                  <span className="font-medium capitalize">{attachmentModal.method}</span>
                </p>
                <p>
                  <span className="text-[#5E514F]">Reference: </span>
                  <span className="font-mono font-semibold">{attachmentModal.transactionReference}</span>
                </p>
                <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E3D4B7]/70">
                  <StatusText
                    status={
                      attachmentModal.currentStatus === 'verified'
                        ? 'attachment_verified'
                        : attachmentModal.currentStatus === 'flagged'
                          ? 'attachment_flagged'
                          : 'attachment_unverified'
                    }
                  />
                  {attachmentModal.verifiedByEmail && attachmentModal.currentStatus !== 'unverified' && (
                    <span className="text-[11px] text-[#5E514F]">
                      Reviewed by {attachmentModal.verifiedByEmail}
                    </span>
                  )}
                </div>
              </div>

              {/* File Preview Area */}
              <div className="rounded-xl border border-[#E3D4B7] bg-[#FAF1DF]/40 p-4 space-y-3">
                {previewLoading ? (
                  <p className="py-10 text-center text-[#5E514F]">Loading secure receipt preview...</p>
                ) : previewError ? (
                  <p className="py-8 text-center text-[#5E514F]">{previewError}</p>
                ) : previewUrl ? (
                  <>
                    {previewExt === 'pdf' ? (
                      <iframe
                        src={previewUrl}
                        title="Payment Receipt PDF"
                        className="h-[360px] w-full rounded-lg border border-[#E3D4B7] bg-white"
                      />
                    ) : (
                      <div className="overflow-hidden rounded-lg border border-[#E3D4B7] bg-white p-2 text-center">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={previewUrl}
                          alt={`Payment receipt for ${attachmentModal.label}`}
                          referrerPolicy="no-referrer"
                          className="mx-auto max-h-[360px] w-auto object-contain"
                        />
                      </div>
                    )}
                    <div className="flex justify-end">
                      <a
                        href={previewUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 font-medium text-[#8A112C] hover:underline"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>Open Full Receipt in New Tab</span>
                      </a>
                    </div>
                  </>
                ) : null}
              </div>

              {canVerifyAttachment && (
                <div className="space-y-3 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
                  <label className="block font-medium text-[#1E1617]">
                    Attachment Verification Decision &amp; Note
                  </label>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <select
                      value={attachmentDecisionChoice}
                      onChange={(e) =>
                        setAttachmentDecisionChoice(e.target.value as AttachmentAction)
                      }
                      className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs font-medium text-[#1E1617]"
                    >
                      <option value="verify_attachment">Mark Attachment Verified</option>
                      <option value="flag_attachment">Flag Attachment Invalid / Unclear</option>
                      <option value="reset_attachment">Reset to Unverified</option>
                    </select>
                    <input
                      value={attachmentNoteInput}
                      onChange={(e) => setAttachmentNoteInput(e.target.value)}
                      placeholder="Optional receipt inspection note..."
                      className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs"
                    />
                  </div>
                  <div className="flex flex-wrap justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setAttachmentModal(null)}
                      className="rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-4 py-2 text-xs font-medium text-[#1E1617] hover:bg-[#FAF1DF]"
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      disabled={
                        processingKey === `${attachmentModal.kind}:${attachmentModal.targetId}`
                      }
                      onClick={() =>
                        void runAttachmentAction(
                          attachmentModal.kind,
                          attachmentModal.targetId,
                          attachmentDecisionChoice,
                          attachmentNoteInput
                        )
                      }
                      className="rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
                    >
                      Save Attachment Verification
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {confirmState && (
        <ConfirmDialog
          open={Boolean(confirmState)}
          title={
            confirmState.action === 'approve'
              ? `Approve Payment (${confirmState.label})`
              : confirmState.action === 'reject'
                ? `Reject Payment (${confirmState.label})`
                : confirmState.action === 'cancel'
                  ? `Cancel Request (${confirmState.label})`
                  : `Delete Request (${confirmState.label})`
          }
          description={
            confirmState.action === 'approve'
              ? confirmState.kind === 'order'
                ? 'Approving this order will immediately mark the payment verified and issue cryptographic QR event tickets.'
                : 'Approving this membership fee will activate or renew the member Digital ORIVA ID validity for 12 months.'
              : confirmState.action === 'reject'
                ? confirmState.kind === 'order'
                  ? 'Rejecting this payment marks the order rejected and notifies the attendee.'
                  : 'Rejecting this membership fee notifies the member with your verification feedback.'
                : confirmState.action === 'cancel'
                  ? confirmState.kind === 'order'
                    ? 'Cancelling this order marks it cancelled and restores any unredeemed ticket capacity back to inventory.'
                    : 'Cancelling this membership fee request marks it cancelled and notifies the member.'
                  : confirmState.kind === 'order'
                    ? 'Permanently deleting this order removes the order, payment record, unredeemed tickets, and any uploaded receipt file.'
                    : 'Permanently deleting this membership payment request removes the payment record and any uploaded receipt file.'
          }
          impactNote={
            confirmState.action === 'delete'
              ? confirmState.hasReceipt
                ? 'Uploaded receipt attachment in private storage will also be deleted. This action is logged in immutable audit records.'
                : 'This request will be permanently removed and recorded in immutable financial audit logs.'
              : undefined
          }
          confirmLabel={
            confirmState.action === 'approve'
              ? confirmState.kind === 'order'
                ? 'Approve & Issue Tickets'
                : 'Approve & Activate'
              : confirmState.action === 'reject'
                ? 'Reject Payment'
                : confirmState.action === 'cancel'
                  ? 'Cancel Request'
                  : 'Delete Request'
          }
          variant={
            confirmState.action === 'approve'
              ? 'primary'
              : confirmState.action === 'cancel'
                ? 'warning'
                : 'danger'
          }
          onConfirm={() =>
            runPaymentAction(confirmState.kind, confirmState.targetId, confirmState.action)
          }
          onClose={() => setConfirmState(null)}
        />
      )}
    </WorkspaceShell>
  );
}
