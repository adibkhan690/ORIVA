import type {
  AttachmentVerificationInfo,
  AuditLogRecord,
  MembershipPaymentRecord,
  OrderRecord,
  PaymentRecord,
} from '@/lib/types';

export const CANCELLED_NOTE_PREFIX = '[CANCELLED]';

export function normalizeOrderPayment(
  rawPayment: PaymentRecord | PaymentRecord[] | null | undefined
): PaymentRecord | null {
  if (!rawPayment) return null;
  if (Array.isArray(rawPayment)) return rawPayment[0] || null;
  return rawPayment;
}

export function isCancelledMembershipPaymentNote(notes: string | null | undefined): boolean {
  return String(notes || '').trimStart().startsWith(CANCELLED_NOTE_PREFIX);
}

export function stripCancelledNotePrefix(notes: string | null | undefined): string {
  const raw = String(notes || '').trim();
  if (!raw.startsWith(CANCELLED_NOTE_PREFIX)) return raw;
  return raw.slice(CANCELLED_NOTE_PREFIX.length).trim();
}

export function isWaivedMembershipPayment(
  mp: Pick<MembershipPaymentRecord, 'status' | 'is_administratively_waived'>
): boolean {
  return mp.status === 'administratively_waived' || Boolean(mp.is_administratively_waived);
}

export function getEffectiveMembershipPaymentStatus(
  mp: Pick<MembershipPaymentRecord, 'status' | 'is_administratively_waived'> & {
    verification_notes?: string | null;
  }
): 'pending' | 'verified' | 'rejected' | 'cancelled' | 'administratively_waived' {
  if (isWaivedMembershipPayment(mp)) {
    return 'administratively_waived';
  }
  if (mp.status === 'rejected' && isCancelledMembershipPaymentNote(mp.verification_notes)) {
    return 'cancelled';
  }
  return mp.status;
}

/**
 * Administratively waived, cancelled, rejected, and pending records NEVER count as collected revenue.
 */
export function isMembershipPaymentRevenueExcluded(
  mp: Pick<MembershipPaymentRecord, 'status' | 'is_administratively_waived'> & {
    verification_notes?: string | null;
  }
): boolean {
  const effective = getEffectiveMembershipPaymentStatus(mp);
  return effective !== 'verified';
}

export function extractAttachmentVerificationMap(
  logs: Pick<AuditLogRecord, 'entity_type' | 'entity_id' | 'action' | 'actor_email' | 'metadata' | 'created_at'>[]
): Map<string, AttachmentVerificationInfo> {
  const map = new Map<string, AttachmentVerificationInfo>();
  // Logs ordered newest-first; only store the latest decision per entity_type:entity_id
  for (const log of logs) {
    const key = `${log.entity_type}:${log.entity_id}`;
    if (map.has(key)) continue;

    let status: AttachmentVerificationInfo['status'] = 'unverified';
    if (log.action === 'payment_attachment_verified') {
      status = 'verified';
    } else if (log.action === 'payment_attachment_flagged') {
      status = 'flagged';
    } else if (log.action === 'payment_attachment_reset') {
      status = 'unverified';
    } else {
      continue;
    }

    const note =
      typeof log.metadata?.note === 'string'
        ? log.metadata.note
        : typeof log.metadata?.verificationNotes === 'string'
          ? log.metadata.verificationNotes
          : '';

    map.set(key, {
      status,
      verifiedByEmail: log.actor_email || '',
      verifiedAt: log.created_at,
      note,
    });
  }
  return map;
}

export function getOrderActionCapabilities(order: Pick<OrderRecord, 'status' | 'tickets'>) {
  const checkedInCount = (order.tickets || []).filter((t) => t.status === 'checked_in').length;
  const canApprove = order.status !== 'verified';
  const canReject = order.status === 'pending_payment' || order.status === 'payment_submitted';
  const canCancel = order.status !== 'cancelled' && checkedInCount === 0;
  const canDelete = checkedInCount === 0;
  return {
    checkedInCount,
    canApprove,
    canReject,
    canCancel,
    canDelete,
  };
}

export function getMembershipPaymentActionCapabilities(
  mp: Pick<MembershipPaymentRecord, 'status' | 'is_administratively_waived'> & {
    verification_notes?: string | null;
  },
  options: { isSuperAdmin?: boolean } = {}
) {
  const effectiveStatus = getEffectiveMembershipPaymentStatus(mp);
  const isFinalizedPaidOrWaived =
    effectiveStatus === 'verified' || effectiveStatus === 'administratively_waived';
  return {
    effectiveStatus,
    canApprove: !isFinalizedPaidOrWaived,
    canReject: effectiveStatus === 'pending',
    canCancel: effectiveStatus !== 'cancelled' && !isFinalizedPaidOrWaived,
    canWaive: Boolean(options.isSuperAdmin) && !isFinalizedPaidOrWaived,
    canDelete: effectiveStatus !== 'administratively_waived',
  };
}
