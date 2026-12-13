import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CANCELLED_NOTE_PREFIX,
  extractAttachmentVerificationMap,
  getEffectiveMembershipPaymentStatus,
  getMembershipPaymentActionCapabilities,
  getOrderActionCapabilities,
  normalizeOrderPayment,
  stripCancelledNotePrefix,
} from '../lib/payments/helpers';
import type { PaymentRecord } from '../lib/types';

test('Order Payment Normalization: unwraps array, single object, and null cleanly', () => {
  const sample: PaymentRecord = {
    id: 'pay-1',
    order_id: 'ord-1',
    method: 'bank_transfer',
    amount: 500,
    transaction_reference: 'TRX-100',
    payer_account_note: '',
    receipt_path: 'ord-1/receipt.png',
    status: 'pending',
    verification_notes: '',
    verified_by: null,
    verified_at: null,
    submitted_at: '2026-12-12T00:00:00Z',
  };

  assert.equal(normalizeOrderPayment(null), null);
  assert.equal(normalizeOrderPayment(undefined), null);
  assert.equal(normalizeOrderPayment([])?.id, undefined);
  assert.equal(normalizeOrderPayment([sample])?.id, 'pay-1');
  assert.equal(normalizeOrderPayment(sample)?.transaction_reference, 'TRX-100');
});

test('Membership Payment Status & Cancelled Marker Helpers', () => {
  assert.equal(
    getEffectiveMembershipPaymentStatus({
      status: 'rejected',
      verification_notes: `${CANCELLED_NOTE_PREFIX} Requested by member`,
    }),
    'cancelled'
  );
  assert.equal(
    getEffectiveMembershipPaymentStatus({
      status: 'rejected',
      verification_notes: 'Invalid transaction reference',
    }),
    'rejected'
  );
  assert.equal(
    stripCancelledNotePrefix(`${CANCELLED_NOTE_PREFIX} Duplicate request`),
    'Duplicate request'
  );
});

test('Attachment Verification Map: keeps latest audit entry per entity', () => {
  const map = extractAttachmentVerificationMap([
    {
      entity_type: 'orders',
      entity_id: 'ord-1',
      action: 'payment_attachment_verified',
      actor_email: 'finance@oriva.org',
      metadata: { note: 'Matched bank slip' },
      created_at: '2026-12-12T12:00:00Z',
    },
    {
      entity_type: 'orders',
      entity_id: 'ord-1',
      action: 'payment_attachment_flagged',
      actor_email: 'old@oriva.org',
      metadata: { note: 'Blurry image' },
      created_at: '2026-12-12T10:00:00Z',
    },
    {
      entity_type: 'membership_payments',
      entity_id: 'mp-1',
      action: 'payment_attachment_flagged',
      actor_email: 'finance@oriva.org',
      metadata: { note: 'Cropped screenshot' },
      created_at: '2026-12-12T11:00:00Z',
    },
    {
      entity_type: 'membership_payments',
      entity_id: 'mp-2',
      action: 'payment_attachment_reset',
      actor_email: 'finance@oriva.org',
      metadata: {},
      created_at: '2026-12-12T11:30:00Z',
    },
  ]);

  assert.equal(map.get('orders:ord-1')?.status, 'verified');
  assert.equal(map.get('orders:ord-1')?.note, 'Matched bank slip');
  assert.equal(map.get('membership_payments:mp-1')?.status, 'flagged');
  assert.equal(map.get('membership_payments:mp-2')?.status, 'unverified');
});

test('Order & Membership Action Capabilities: protects checked-in orders and exposes approve/cancel/delete', () => {
  const pendingCaps = getOrderActionCapabilities({ status: 'pending_payment', tickets: [] });
  assert.equal(pendingCaps.canApprove, true);
  assert.equal(pendingCaps.canReject, true);
  assert.equal(pendingCaps.canCancel, true);
  assert.equal(pendingCaps.canDelete, true);

  const verifiedUnscannedCaps = getOrderActionCapabilities({
    status: 'verified',
    tickets: [
      {
        id: 't1',
        ticket_number: 'T1',
        qr_token: 'QR1',
        order_id: 'o1',
        event_id: 'e1',
        ticket_type_id: 'tt1',
        holder_user_id: null,
        holder_name: 'Alice',
        holder_email: 'a@oriva.org',
        status: 'valid',
        issued_at: '2026-12-12T00:00:00Z',
      },
    ],
  });
  assert.equal(verifiedUnscannedCaps.canApprove, false);
  assert.equal(verifiedUnscannedCaps.canReject, false);
  assert.equal(verifiedUnscannedCaps.canCancel, true);
  assert.equal(verifiedUnscannedCaps.canDelete, true);

  const checkedInCaps = getOrderActionCapabilities({
    status: 'verified',
    tickets: [
      {
        id: 't1',
        ticket_number: 'T1',
        qr_token: 'QR1',
        order_id: 'o1',
        event_id: 'e1',
        ticket_type_id: 'tt1',
        holder_user_id: null,
        holder_name: 'Alice',
        holder_email: 'a@oriva.org',
        status: 'checked_in',
        issued_at: '2026-12-12T00:00:00Z',
      },
    ],
  });
  assert.equal(checkedInCaps.canCancel, false);
  assert.equal(checkedInCaps.canDelete, false);

  const mpPending = getMembershipPaymentActionCapabilities({
    status: 'pending',
    verification_notes: '',
  });
  assert.equal(mpPending.canApprove, true);
  assert.equal(mpPending.canReject, true);
  assert.equal(mpPending.canCancel, true);
  assert.equal(mpPending.canDelete, true);

  const mpCancelled = getMembershipPaymentActionCapabilities({
    status: 'rejected',
    verification_notes: `${CANCELLED_NOTE_PREFIX} Cancelled`,
  });
  assert.equal(mpCancelled.effectiveStatus, 'cancelled');
  assert.equal(mpCancelled.canApprove, true);
  assert.equal(mpCancelled.canCancel, false);
  assert.equal(mpCancelled.canDelete, true);
});
