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
  ShieldCheck,
  Ticket,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { AutoResizeTextarea } from '@/components/ui/auto-resize-textarea';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { StatusText } from '@/components/ui/status-text';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import {
  getEffectiveMembershipPaymentStatus,
  getMembershipPaymentActionCapabilities,
  getOrderActionCapabilities,
  isWaivedMembershipPayment,
  stripCancelledNotePrefix,
} from '@/lib/payments/helpers';
import type { MembershipFeePolicySetting, MembershipPayment, OrderRecord } from '@/lib/types';

type PaymentManagementAction = 'approve' | 'reject' | 'cancel' | 'delete';
type AttachmentAction = 'verify_attachment' | 'flag_attachment' | 'reset_attachment';

interface MembershipPaymentSummary {
  collectedTotal: number;
  pendingTotal: number;
  waivedCount: number;
  waivedTotal: number;
}

interface EligibleWaiverMember {
  user_id: string;
  member_code: string;
  status: string;
  tier: string;
  full_name: string;
  email: string;
}

interface WaiverModalState {
  mode: 'payment_request' | 'direct_member';
  membershipPaymentId?: string;
  userId: string;
  memberName: string;
  memberEmail: string;
  memberCode: string;
  currentStanding: string;
  originalAmount: number;
  currency: string;
  purpose: 'activation' | 'renewal';
}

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
  const [memSummary, setMemSummary] = useState<MembershipPaymentSummary>({
    collectedTotal: 0,
    pendingTotal: 0,
    waivedCount: 0,
    waivedTotal: 0,
  });
  const [feePolicy, setFeePolicy] = useState<MembershipFeePolicySetting | null>(null);
  const [eligibleWaiverMembers, setEligibleWaiverMembers] = useState<EligibleWaiverMember[]>([]);
  const [notesByOrder, setNotesByOrder] = useState<Record<string, string>>({});
  const [notesByMemPay, setNotesByMemPay] = useState<Record<string, string>>({});
  const [processingKey, setProcessingKey] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  // Open dropdown state: e.g., "actions:order:<id>" or "attachment:membership:<id>"
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);

  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [waiverModal, setWaiverModal] = useState<WaiverModalState | null>(null);
  const [waiverReason, setWaiverReason] = useState('');
  const [waiverAmountInput, setWaiverAmountInput] = useState('0');
  const [waiverConfirmed, setWaiverConfirmed] = useState(false);
  const [submittingWaiver, setSubmittingWaiver] = useState(false);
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
        setWaiverModal(null);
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
      if (memData.summary) setMemSummary(memData.summary);
      if (memData.membershipFeePolicy) setFeePolicy(memData.membershipFeePolicy);
      if (Array.isArray(memData.eligibleMembersForWaiver)) {
        setEligibleWaiverMembers(memData.eligibleMembersForWaiver);
      }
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

  const openWaiverForRequest = (mp: MembershipPayment) => {
    if (!isSuperAdmin) return;
    setOpenMenuKey(null);
    const orig = Number(mp.original_amount ?? mp.amount ?? feePolicy?.amount ?? 0);
    setWaiverAmountInput(String(orig));
    setWaiverReason('');
    setWaiverConfirmed(false);
    setWaiverModal({
      mode: 'payment_request',
      membershipPaymentId: mp.id,
      userId: mp.user_id,
      memberName: mp.profile?.full_name || 'Member',
      memberEmail: mp.profile?.email || '',
      memberCode: mp.membership?.member_code || 'Pending ID',
      currentStanding: mp.membership?.status || 'applicant',
      originalAmount: orig,
      currency: mp.currency || feePolicy?.currency || 'BDT',
      purpose: mp.purpose,
    });
  };

  const openDirectMemberWaiver = () => {
    if (!isSuperAdmin) return;
    setOpenMenuKey(null);
    const first = eligibleWaiverMembers[0];
    const orig = Number(feePolicy?.amount ?? 0);
    setWaiverAmountInput(String(orig));
    setWaiverReason('');
    setWaiverConfirmed(false);
    setWaiverModal({
      mode: 'direct_member',
      userId: first?.user_id || '',
      memberName: first?.full_name || '',
      memberEmail: first?.email || '',
      memberCode: first?.member_code || '',
      currentStanding: first?.status || 'active',
      originalAmount: orig,
      currency: feePolicy?.currency || 'BDT',
      purpose:
        first?.status === 'pending_renewal' || first?.status === 'expired'
          ? 'renewal'
          : 'activation',
    });
  };

  const handleConfirmWaiver = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!waiverModal || !isSuperAdmin) return;
    if (!waiverModal.userId && !waiverModal.membershipPaymentId) {
      notify.warning('Member required', 'Select a member to issue an administrative fee waiver.');
      return;
    }
    if (waiverReason.trim().length < 5) {
      notify.warning('Waiver reason required', 'Enter a clear reason (at least 5 characters).');
      return;
    }
    if (!waiverConfirmed) {
      notify.warning('Confirmation required', 'Please check the confirmation checkbox to proceed.');
      return;
    }

    setSubmittingWaiver(true);
    try {
      const parsedAmt = Math.max(0, Number(waiverAmountInput || 0) || 0);
      const res = await authFetch('/api/admin/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'membership',
          action: 'waive_membership_fee',
          membershipPaymentId: waiverModal.membershipPaymentId,
          userId: waiverModal.userId,
          purpose: waiverModal.purpose,
          originalAmount: parsedAmt,
          reason: waiverReason.trim(),
          confirmed: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Fee waiver failed', data.error || 'Could not record administrative waiver.');
        return;
      }
      notify.success(
        'Membership fee administratively waived',
        'Digital ORIVA ID activated without recording monetary revenue.'
      );
      setWaiverModal(null);
      await loadPayments();
    } catch {
      notify.error('Network error', 'Could not reach payment verification service.');
    } finally {
      setSubmittingWaiver(false);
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
                <option value="verified">Verified Paid</option>
                <option value="administratively_waived">Administratively Waived</option>
                <option value="rejected">Rejected</option>
                <option value="cancelled">Cancelled</option>
              </select>
            )}
          </div>

          {activeTab === 'membership' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
                <p className="text-[11px] font-medium text-[#5E514F]">Collected Paid Fees</p>
                <p className="mt-1 font-mono text-lg font-bold text-[#166534] tabular-nums">
                  {feePolicy?.currency || 'BDT'} {memSummary.collectedTotal.toFixed(2)}
                </p>
                <p className="text-[11px] text-[#5E514F]">Verified receipts only</p>
              </div>
              <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
                <p className="text-[11px] font-medium text-[#5E514F]">Pending Verification</p>
                <p className="mt-1 font-mono text-lg font-bold text-[#8F6224] tabular-nums">
                  {feePolicy?.currency || 'BDT'} {memSummary.pendingTotal.toFixed(2)}
                </p>
                <p className="text-[11px] text-[#5E514F]">Awaiting finance review</p>
              </div>
              <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
                <p className="text-[11px] font-medium text-[#5E514F]">Administratively Waived</p>
                <p className="mt-1 font-mono text-lg font-bold text-[#633056] tabular-nums">
                  {memSummary.waivedCount} ({feePolicy?.currency || 'BDT'} {memSummary.waivedTotal.toFixed(2)})
                </p>
                <p className="text-[11px] text-[#5E514F]">Excluded from collected revenue</p>
              </div>
              <div className="flex flex-col justify-between rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4">
                <div>
                  <p className="text-[11px] font-medium text-[#5E514F]">Super Admin Fee Governance</p>
                  <p className="mt-0.5 text-[11px] text-[#5E514F]">
                    {isSuperAdmin
                      ? 'Bypass membership fees with mandatory audit reason.'
                      : 'Only Super Admin may waive membership fees.'}
                  </p>
                </div>
                {isSuperAdmin && (
                  <button
                    type="button"
                    disabled={eligibleWaiverMembers.length === 0}
                    onClick={openDirectMemberWaiver}
                    className="mt-2 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#633056] px-3 py-1.5 text-xs font-medium text-[#FAF1DF] hover:opacity-90 disabled:opacity-50"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>Direct Member Fee Waiver</span>
                  </button>
                )}
              </div>
            </div>
          )}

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
                  const caps = getMembershipPaymentActionCapabilities(mp, { isSuperAdmin });
                  const effStatus = mp.effective_status || caps.effectiveStatus;
                  const waived = isWaivedMembershipPayment(mp) || effStatus === 'administratively_waived';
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
                          {waived ? (
                            <p className="text-xs text-[#5E514F]">
                              <span className="font-mono font-semibold text-[#633056] tabular-nums">
                                Collected: {mp.currency} 0.00
                              </span>{' '}
                              · Waived Original Fee:{' '}
                              <span className="font-mono tabular-nums">
                                {mp.currency} {Number(mp.waived_amount ?? mp.original_amount ?? 0).toFixed(2)}
                              </span>{' '}
                              · Recorded {new Date(mp.waived_at || mp.submitted_at).toLocaleString()}
                            </p>
                          ) : (
                            <p className="text-xs text-[#5E514F]">
                              <span className="font-mono font-semibold text-[#1E1617] tabular-nums">
                                {mp.currency} {Number(mp.amount).toFixed(2)}
                              </span>{' '}
                              · Submitted {new Date(mp.submitted_at).toLocaleString()}
                            </p>
                          )}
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
                                className="absolute right-0 z-30 mt-1.5 w-64 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] py-1.5 text-xs shadow-lg"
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

                                {isSuperAdmin && caps.canWaive && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => openWaiverForRequest(mp)}
                                    className="flex w-full items-center gap-2 px-3.5 py-2 text-left font-medium text-[#633056] hover:bg-[#FAF1DF]"
                                  >
                                    <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                                    <span>Bypass Fee / Administratively Waive</span>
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
                                      method: waived ? 'Administrative Waiver' : mp.method.replace(/_/g, ' '),
                                      transactionReference:
                                        mp.transaction_reference || 'None (Administratively Waived)',
                                      amountLabel: waived
                                        ? `${mp.currency} 0.00 (Waived ${mp.currency} ${Number(
                                            mp.waived_amount ?? mp.original_amount ?? 0
                                          ).toFixed(2)})`
                                        : `${mp.currency} ${Number(mp.amount).toFixed(2)}`,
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

                                {canDelete && caps.canDelete && (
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
                          <span className="font-medium capitalize">
                            {waived ? 'Administrative Waiver' : mp.method.replace(/_/g, ' ')}
                          </span>
                        </p>
                        <p>
                          <span className="text-[#5E514F]">Reference: </span>
                          <span className="font-mono font-semibold">
                            {waived ? 'None (Fee Waived)' : mp.transaction_reference || '—'}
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

                      {waived ? (
                        <div className="rounded-lg border border-[#633056]/25 bg-[#633056]/5 p-3 text-xs text-[#1E1617] space-y-1">
                          <p className="font-semibold text-[#633056]">
                            Administratively Waived by {mp.waived_by_email || 'Super Admin'}
                          </p>
                          {mp.waiver_reason && (
                            <p className="text-[#5E514F]">Waiver Reason: {mp.waiver_reason}</p>
                          )}
                          <p className="text-[11px] text-[#5E514F]">
                            Excluded from collected revenue (BDT 0.00 collected).
                          </p>
                        </div>
                      ) : (
                        <>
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
                            {isSuperAdmin && caps.canWaive && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openWaiverForRequest(mp)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#633056]/40 bg-[#FFFDF8] px-3.5 py-1.5 text-xs font-medium text-[#633056] hover:bg-[#FAF1DF] disabled:opacity-60"
                              >
                                <ShieldCheck className="h-3.5 w-3.5" />
                                <span>Bypass Fee / Waive</span>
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
                            {canDelete && caps.canDelete && (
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
                        </>
                      )}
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

      {/* Super-Admin-Only Administrative Membership Fee Waiver Modal */}
      {isSuperAdmin && waiverModal && (
        <div
          className="fixed inset-0 z-[85] flex items-center justify-center bg-[#1E1617]/55 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submittingWaiver) setWaiverModal(null);
          }}
        >
          <form
            onSubmit={handleConfirmWaiver}
            className="w-full max-w-lg overflow-hidden rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-[#E3D4B7] bg-[#FAF1DF] px-6 py-4">
              <div>
                <p className="font-mono text-xs text-[#633056]">Super Admin Financial Governance</p>
                <h2 className="font-display text-lg font-semibold text-[#1E1617]">
                  Bypass Fee / Mark as Administratively Waived
                </h2>
              </div>
              <button
                type="button"
                disabled={submittingWaiver}
                onClick={() => setWaiverModal(null)}
                aria-label="Close fee waiver modal"
                className="rounded-lg p-1.5 text-[#5E514F] hover:bg-[#F3E7CE]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-[78vh] overflow-y-auto p-6 space-y-4 text-xs">
              {waiverModal.mode === 'direct_member' && (
                <div className="space-y-1">
                  <label className="block font-medium text-[#1E1617]">
                    Select Target Member <span className="text-[#B91C1C]">*</span>
                  </label>
                  <select
                    value={waiverModal.userId}
                    onChange={(e) => {
                      const chosen = eligibleWaiverMembers.find((m) => m.user_id === e.target.value);
                      if (!chosen) return;
                      setWaiverModal((prev) =>
                        prev
                          ? {
                              ...prev,
                              userId: chosen.user_id,
                              memberName: chosen.full_name,
                              memberEmail: chosen.email,
                              memberCode: chosen.member_code,
                              currentStanding: chosen.status,
                              purpose:
                                chosen.status === 'pending_renewal' || chosen.status === 'expired'
                                  ? 'renewal'
                                  : 'activation',
                            }
                          : null
                      );
                    }}
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2"
                  >
                    {eligibleWaiverMembers.map((m) => (
                      <option key={m.user_id} value={m.user_id}>
                        {m.full_name} ({m.member_code}) — {m.status}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF]/75 p-4 sm:grid-cols-2">
                <div>
                  <p className="text-[#5E514F]">Member Name</p>
                  <p className="font-semibold text-[#1E1617]">{waiverModal.memberName}</p>
                  {waiverModal.memberEmail && (
                    <p className="text-[11px] text-[#5E514F]">{waiverModal.memberEmail}</p>
                  )}
                </div>
                <div>
                  <p className="text-[#5E514F]">Digital ORIVA ID &amp; Standing</p>
                  <p className="font-mono font-semibold text-[#8A112C]">{waiverModal.memberCode}</p>
                  <div className="mt-0.5">
                    <StatusText status={waiverModal.currentStanding} />
                  </div>
                </div>
                <div>
                  <label className="block text-[#5E514F]">
                    Original Scheduled Fee ({waiverModal.currency})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={waiverAmountInput}
                    onChange={(e) => setWaiverAmountInput(e.target.value)}
                    className="mt-1 w-full rounded border border-[#E3D4B7] bg-[#FFFDF8] px-2.5 py-1.5 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <p className="text-[#5E514F]">Waiver Purpose</p>
                  <select
                    value={waiverModal.purpose}
                    onChange={(e) =>
                      setWaiverModal((prev) =>
                        prev
                          ? { ...prev, purpose: e.target.value as 'activation' | 'renewal' }
                          : null
                      )
                    }
                    disabled={waiverModal.mode === 'payment_request'}
                    className="mt-1 w-full rounded border border-[#E3D4B7] bg-[#FFFDF8] px-2.5 py-1.5 capitalize"
                  >
                    <option value="activation">Activation</option>
                    <option value="renewal">Renewal</option>
                  </select>
                </div>
              </div>

              <div className="rounded-lg border border-[#633056]/30 bg-[#633056]/5 p-3.5 text-[#1E1617]">
                <p className="font-semibold text-[#633056]">Financial Integrity Safeguard</p>
                <p className="mt-1 text-[#5E514F]">
                  No monetary payment was received. Collected revenue will remain unchanged (
                  <span className="font-mono font-semibold">{waiverModal.currency} 0.00</span>{' '}
                  recorded as collected), no fabricated transaction ID will be generated, and an immutable financial audit entry will be recorded.
                </p>
              </div>

              <div className="space-y-1">
                <label className="block font-medium text-[#1E1617]">
                  Mandatory Administrative Waiver Reason <span className="text-[#B91C1C]">*</span>
                </label>
                <AutoResizeTextarea
                  minRows={3}
                  required
                  value={waiverReason}
                  onChange={(e) => setWaiverReason(e.target.value)}
                  placeholder="State the institutional reason for bypassing this membership fee (e.g. founding executive exemption, approved scholarship waiver)..."
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 focus:border-[#8A112C] focus:outline-none"
                />
                <p className="text-[11px] text-[#5E514F]">
                  Minimum 5 characters ({waiverReason.trim().length}/5). Stored permanently in financial audit history.
                </p>
              </div>

              <label className="flex items-start gap-2.5 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF]/60 p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={waiverConfirmed}
                  onChange={(e) => setWaiverConfirmed(e.target.checked)}
                  className="mt-0.5 accent-[#633056]"
                />
                <span className="text-[#1E1617] leading-relaxed">
                  I confirm as Super Admin that this membership fee is administratively waived without collecting payment, and the member&apos;s Digital ORIVA ID should be activated.
                </span>
              </label>

              <div className="flex justify-end gap-2 pt-2 border-t border-[#E3D4B7]">
                <button
                  type="button"
                  disabled={submittingWaiver}
                  onClick={() => setWaiverModal(null)}
                  className="rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-4 py-2 font-medium text-[#1E1617] hover:bg-[#FAF1DF]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingWaiver || waiverReason.trim().length < 5 || !waiverConfirmed}
                  className="rounded-lg bg-[#633056] px-4 py-2 font-medium text-[#FAF1DF] hover:opacity-90 disabled:opacity-50"
                >
                  {submittingWaiver ? 'Recording Waiver...' : 'Confirm Administrative Waiver'}
                </button>
              </div>
            </div>
          </form>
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
