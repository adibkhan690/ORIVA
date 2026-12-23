import type { SupabaseClient } from '@supabase/supabase-js';

export type LedgerEntryType =
  | 'submission'
  | 'verification'
  | 'collected'
  | 'rejection'
  | 'refund'
  | 'fee_waiver'
  | 'reversal'
  | 'adjustment';

export type LedgerSourceType = 'ticket_order' | 'membership_payment' | 'other';

export interface AppendLedgerEntryInput {
  entryType: LedgerEntryType;
  sourceType: LedgerSourceType;
  sourceId: string;
  amount: number;
  originalAmount?: number | null;
  currency?: string;
  status: string;
  transactionReference?: string | null;
  paymentMethodId?: string | null;
  actorUserId?: string | null;
  actorEmail?: string | null;
  reason?: string;
  idempotencyKey?: string;
  metadata?: Record<string, unknown>;
}

export interface RevenueBreakdown {
  collectedRevenue: number;
  pendingAmount: number;
  rejectedAmount: number;
  refundedAmount: number;
  waivedAmount: number;
  counts: {
    collected: number;
    pending: number;
    rejected: number;
    refunded: number;
    waived: number;
  };
}

/**
 * Pure helper separating financial records into distinct revenue categories.
 * Administratively waived fees are strictly excluded from collectedRevenue.
 */
export function categorizeRevenueEntries(
  entries: {
    status: string;
    amount: number | string | null;
    original_amount?: number | string | null;
    waived_amount?: number | string | null;
    is_administratively_waived?: boolean;
  }[]
): RevenueBreakdown {
  const result: RevenueBreakdown = {
    collectedRevenue: 0,
    pendingAmount: 0,
    rejectedAmount: 0,
    refundedAmount: 0,
    waivedAmount: 0,
    counts: {
      collected: 0,
      pending: 0,
      rejected: 0,
      refunded: 0,
      waived: 0,
    },
  };

  for (const row of entries) {
    const amount = Number(row.amount || 0);
    const original = Number(row.original_amount ?? row.waived_amount ?? amount);
    const status = String(row.status || '').toLowerCase();

    if (row.is_administratively_waived || status === 'administratively_waived' || status === 'waived') {
      result.waivedAmount += Number(row.waived_amount ?? original);
      result.counts.waived += 1;
    } else if (status === 'verified' || status === 'collected' || status === 'paid') {
      result.collectedRevenue += amount;
      result.counts.collected += 1;
    } else if (status === 'pending' || status === 'pending_review' || status === 'submitted') {
      result.pendingAmount += amount;
      result.counts.pending += 1;
    } else if (status === 'refunded' || status === 'reversal') {
      result.refundedAmount += amount;
      result.counts.refunded += 1;
    } else if (status === 'rejected' || status === 'cancelled') {
      result.rejectedAmount += amount;
      result.counts.rejected += 1;
    }
  }

  return result;
}

/**
 * Normalize transaction references for duplicate detection (case-insensitive, stripped spaces).
 */
export function normalizeTransactionReference(raw: string | null | undefined): string {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, '')
    .toUpperCase();
}

/**
 * Detect duplicate transaction references across payments & membership_payments.
 */
export function findDuplicateReferences(
  records: { id: string; source: 'ticket_order' | 'membership_payment'; reference?: string | null; status?: string }[]
): { reference: string; occurrences: { id: string; source: string; status: string }[] }[] {
  const map = new Map<string, { id: string; source: string; status: string }[]>();

  for (const r of records) {
    const status = String(r.status || '').toLowerCase();
    // Ignore cancelled/rejected items only when looking for live collisions? No, report all non-empty duplicates.
    const norm = normalizeTransactionReference(r.reference);
    if (!norm || norm === 'WAIVED' || norm === 'N/A' || norm === 'NONE') continue;
    const list = map.get(norm) || [];
    list.push({ id: r.id, source: r.source, status });
    map.set(norm, list);
  }

  const duplicates: { reference: string; occurrences: { id: string; source: string; status: string }[] }[] = [];
  for (const [reference, occurrences] of map.entries()) {
    if (occurrences.length > 1) {
      duplicates.push({ reference, occurrences });
    }
  }
  return duplicates;
}

/**
 * Allowed explicit payment state transitions.
 */
const PAYMENT_STATE_TRANSITIONS: Record<string, Set<string>> = {
  pending: new Set(['verified', 'rejected', 'cancelled', 'administratively_waived']),
  verified: new Set(['refunded', 'reversed']),
  rejected: new Set(['pending']),
  cancelled: new Set([]),
  refunded: new Set([]),
  administratively_waived: new Set([]),
};

export function canTransitionPaymentStatus(fromStatus: string, toStatus: string): boolean {
  const from = String(fromStatus || '').toLowerCase();
  const to = String(toStatus || '').toLowerCase();
  if (from === to) return true;
  const allowed = PAYMENT_STATE_TRANSITIONS[from];
  return allowed ? allowed.has(to) : false;
}

/**
 * Append-only ledger write helper. Gracefully handles environments where
 * migration 0011 has not yet been executed (never breaks caller workflows).
 */
export async function appendFinancialLedgerEntry(
  supabase: SupabaseClient,
  input: AppendLedgerEntryInput
): Promise<{ recorded: boolean; skippedReason?: string }> {
  try {
    const payload = {
      entry_type: input.entryType,
      source_type: input.sourceType,
      source_id: input.sourceId,
      amount: input.amount,
      original_amount: input.originalAmount ?? null,
      currency: input.currency || 'BDT',
      status: input.status,
      transaction_reference: input.transactionReference
        ? normalizeTransactionReference(input.transactionReference)
        : null,
      payment_method_id: input.paymentMethodId || null,
      actor_user_id: input.actorUserId || null,
      actor_email: input.actorEmail || null,
      reason: input.reason || '',
      idempotency_key: input.idempotencyKey || null,
      metadata: input.metadata || {},
    };

    const { error } = await supabase.from('financial_ledger_entries').insert(payload);
    if (error) {
      if (error.code === '23505') {
        return { recorded: false, skippedReason: 'duplicate_idempotency_key' };
      }
      return { recorded: false, skippedReason: error.message };
    }
    return { recorded: true };
  } catch (err) {
    return {
      recorded: false,
      skippedReason: err instanceof Error ? err.message : 'ledger_unavailable',
    };
  }
}
