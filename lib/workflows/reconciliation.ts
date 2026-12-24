import type { SupabaseClient } from '@supabase/supabase-js';
import { findDuplicateReferences } from '@/lib/payments/ledger';

export interface ReconciliationFinding {
  checkKey: string;
  severity: 'info' | 'warning' | 'critical';
  count: number;
  summary: string;
  sampleIds: string[];
}

export interface ReconciliationReport {
  runAt: string;
  discrepanciesCount: number;
  findings: ReconciliationFinding[];
  summary: Record<string, number>;
}

/**
 * Idempotent, read-only data consistency scanner checking all 11 ORIVA integrity invariants.
 * Never silently rewrites or deletes historical records.
 */
export async function runDataReconciliationCheck(
  supabase: SupabaseClient
): Promise<ReconciliationReport> {
  const nowIso = new Date().toISOString();
  const findings: ReconciliationFinding[] = [];
  const summary: Record<string, number> = {};

  const [
    membershipsRes,
    deptMembersRes,
    ordersRes,
    ticketsRes,
    paymentsRes,
    memPaymentsRes,
    attendancePointsRes,
    profilesRes,
    jobsRes,
    fileScansRes,
    notificationsRes,
  ] = await Promise.all([
    supabase.from('memberships').select('id, user_id, member_code, status'),
    supabase.from('department_members').select('id, user_id, department_id, status'),
    supabase.from('orders').select('id, status, order_number'),
    supabase.from('tickets').select('id, order_id, status'),
    supabase.from('payments').select('id, order_id, transaction_reference, status'),
    supabase.from('membership_payments').select('id, transaction_reference, status'),
    supabase
      .from('attendance_point_ledger')
      .select('id, user_id, session_id, entry_type')
      .then((r) => (r.error ? { data: [] } : r)),
    supabase
      .from('profiles')
      .select('id, account_status, restriction_status, restriction_expires_at')
      .then((r) => (r.error ? { data: [] } : r)),
    supabase.from('background_jobs').select('id, status, attempts, updated_at').then((r) => (r.error ? { data: [] } : r)),
    supabase.from('file_scan_records').select('id, bucket, object_path, scan_status').then((r) => (r.error ? { data: [] } : r)),
    supabase.from('notifications').select('id, created_at, is_read').limit(500).then((r) => (r.error ? { data: [] } : r)),
  ]);

  const memberships = (membershipsRes.data || []) as { id: string; user_id: string; member_code: string | null; status: string }[];
  const deptMembers = (deptMembersRes.data || []) as { id: string; user_id: string; department_id: string; status?: string }[];
  const orders = (ordersRes.data || []) as { id: string; status: string; order_number?: string }[];
  const tickets = (ticketsRes.data || []) as { id: string; order_id: string; status: string }[];
  const payments = (paymentsRes.data || []) as { id: string; order_id: string; transaction_reference?: string | null; status: string }[];
  const memPayments = (memPaymentsRes.data || []) as { id: string; transaction_reference?: string | null; status: string }[];
  const attendancePointEntries = (attendancePointsRes.data || []) as {
    id: string;
    user_id: string | null;
    session_id: string | null;
    entry_type: string;
  }[];
  const profiles = (profilesRes.data || []) as { id: string; account_status: string; restriction_status?: string; restriction_expires_at?: string | null }[];
  const jobs = (jobsRes.data || []) as { id: string; status: string; attempts: number; updated_at: string }[];
  const fileScans = (fileScansRes.data || []) as { id: string; bucket: string; object_path: string; scan_status: string }[];
  const notifications = (notificationsRes.data || []) as { id: string; created_at: string; is_read?: boolean }[];

  // 1. Active members without any active department membership
  const activeDeptUsers = new Set(
    deptMembers.filter((dm) => !dm.status || dm.status === 'active').map((dm) => dm.user_id)
  );
  const activeMembersNoDept = memberships.filter(
    (m) => m.status === 'active' && !activeDeptUsers.has(m.user_id)
  );
  summary.active_members_without_dept = activeMembersNoDept.length;
  if (activeMembersNoDept.length > 0) {
    findings.push({
      checkKey: 'active_members_without_dept',
      severity: 'warning',
      count: activeMembersNoDept.length,
      summary: `${activeMembersNoDept.length} active member(s) have no active department assignment.`,
      sampleIds: activeMembersNoDept.slice(0, 5).map((m) => m.id),
    });
  }

  // 2. Duplicate Digital ORIVA IDs
  const codeCounts = new Map<string, string[]>();
  for (const m of memberships) {
    const code = String(m.member_code || '').trim().toUpperCase();
    if (!code) continue;
    const list = codeCounts.get(code) || [];
    list.push(m.id);
    codeCounts.set(code, list);
  }
  const dupCodes = Array.from(codeCounts.entries()).filter(([, ids]) => ids.length > 1);
  summary.duplicate_digital_ids = dupCodes.length;
  if (dupCodes.length > 0) {
    findings.push({
      checkKey: 'duplicate_digital_ids',
      severity: 'critical',
      count: dupCodes.length,
      summary: `${dupCodes.length} duplicate Digital ORIVA ID code(s) detected.`,
      sampleIds: dupCodes.slice(0, 5).map(([code]) => code),
    });
  }

  // 3. Paid/verified orders without issued tickets
  const ticketOrderIds = new Set(tickets.map((t) => t.order_id));
  const paidOrdersNoTicket = orders.filter(
    (o) => ['verified', 'paid', 'completed'].includes(o.status) && !ticketOrderIds.has(o.id)
  );
  summary.paid_orders_without_tickets = paidOrdersNoTicket.length;
  if (paidOrdersNoTicket.length > 0) {
    findings.push({
      checkKey: 'paid_orders_without_tickets',
      severity: 'critical',
      count: paidOrdersNoTicket.length,
      summary: `${paidOrdersNoTicket.length} verified/paid order(s) have no issued ticket.`,
      sampleIds: paidOrdersNoTicket.slice(0, 5).map((o) => o.order_number || o.id),
    });
  }

  // 4. Tickets without a verified payment
  const verifiedPaymentOrderIds = new Set(
    payments.filter((p) => p.status === 'verified').map((p) => p.order_id)
  );
  const orderStatusMap = new Map(orders.map((o) => [o.id, o.status]));
  const unbackedTickets = tickets.filter(
    (t) =>
      t.status !== 'cancelled' &&
      !verifiedPaymentOrderIds.has(t.order_id) &&
      orderStatusMap.get(t.order_id) !== 'verified'
  );
  summary.tickets_without_verified_payment = unbackedTickets.length;
  if (unbackedTickets.length > 0) {
    findings.push({
      checkKey: 'tickets_without_verified_payment',
      severity: 'critical',
      count: unbackedTickets.length,
      summary: `${unbackedTickets.length} active ticket(s) lack a verified payment record.`,
      sampleIds: unbackedTickets.slice(0, 5).map((t) => t.id),
    });
  }

  // 5. Duplicate automatic attendance point ledger entries per (user_id, session_id)
  const attCreditMap = new Map<string, string[]>();
  for (const c of attendancePointEntries) {
    if (!c.user_id || !c.session_id) continue;
    if (c.entry_type !== 'earned' && c.entry_type !== 'deducted') continue;
    const key = `${c.user_id}:${c.session_id}`;
    const list = attCreditMap.get(key) || [];
    list.push(c.id);
    attCreditMap.set(key, list);
  }
  const dupCredits = Array.from(attCreditMap.entries()).filter(([, ids]) => ids.length > 1);
  summary.duplicate_attendance_points = dupCredits.length;
  if (dupCredits.length > 0) {
    findings.push({
      checkKey: 'duplicate_attendance_points',
      severity: 'warning',
      count: dupCredits.length,
      summary: `${dupCredits.length} duplicate attendance point ledger entry group(s) detected.`,
      sampleIds: dupCredits.slice(0, 5).map(([k]) => k),
    });
  }

  // 6. Expired restrictions not lifted
  const nowMs = Date.now();
  const expiredRestrictions = profiles.filter(
    (p) =>
      p.restriction_status &&
      p.restriction_status !== 'normal' &&
      p.restriction_expires_at &&
      new Date(p.restriction_expires_at).getTime() <= nowMs
  );
  summary.expired_restrictions_unreleased = expiredRestrictions.length;
  if (expiredRestrictions.length > 0) {
    findings.push({
      checkKey: 'expired_restrictions_unreleased',
      severity: 'warning',
      count: expiredRestrictions.length,
      summary: `${expiredRestrictions.length} account(s) have expired restrictions pending lift.`,
      sampleIds: expiredRestrictions.slice(0, 5).map((p) => p.id),
    });
  }

  // 7. Stale or dead-letter background jobs
  const staleCutoffMs = nowMs - 30 * 60 * 1000;
  const problemJobs = jobs.filter(
    (j) =>
      j.status === 'dead_letter' ||
      j.status === 'failed' ||
      (j.status === 'processing' && new Date(j.updated_at).getTime() < staleCutoffMs)
  );
  summary.failed_or_stale_jobs = problemJobs.length;
  if (problemJobs.length > 0) {
    findings.push({
      checkKey: 'failed_or_stale_jobs',
      severity: 'warning',
      count: problemJobs.length,
      summary: `${problemJobs.length} background job(s) are failed, dead-lettered, or stuck processing.`,
      sampleIds: problemJobs.slice(0, 5).map((j) => j.id),
    });
  }

  // 8. Duplicate transaction references across orders & membership payments
  const dupRefs = findDuplicateReferences([
    ...payments.map((p) => ({
      id: p.id,
      source: 'ticket_order' as const,
      reference: p.transaction_reference,
      status: p.status,
    })),
    ...memPayments.map((mp) => ({
      id: mp.id,
      source: 'membership_payment' as const,
      reference: mp.transaction_reference,
      status: mp.status,
    })),
  ]);
  summary.duplicate_payment_references = dupRefs.length;
  if (dupRefs.length > 0) {
    findings.push({
      checkKey: 'duplicate_payment_references',
      severity: 'critical',
      count: dupRefs.length,
      summary: `${dupRefs.length} duplicate payment transaction reference(s) detected.`,
      sampleIds: dupRefs.slice(0, 5).map((d) => d.reference),
    });
  }

  // 9. Inconsistent membership vs active department placement (former/suspended member still active in dept)
  const inactiveUsers = new Set(
    memberships
      .filter((m) => ['suspended', 'former_member', 'revoked', 'expired', 'rejected'].includes(m.status))
      .map((m) => m.user_id)
  );
  const inconsistentPlacements = deptMembers.filter(
    (dm) => (!dm.status || dm.status === 'active') && inactiveUsers.has(dm.user_id)
  );
  summary.inconsistent_membership_dept_status = inconsistentPlacements.length;
  if (inconsistentPlacements.length > 0) {
    findings.push({
      checkKey: 'inconsistent_membership_dept_status',
      severity: 'warning',
      count: inconsistentPlacements.length,
      summary: `${inconsistentPlacements.length} active department placement(s) belong to suspended/former/revoked members.`,
      sampleIds: inconsistentPlacements.slice(0, 5).map((dm) => dm.id),
    });
  }

  // 10. Quarantined or failed file scans
  const problemFiles = fileScans.filter((f) =>
    ['infected', 'scan_failed'].includes(f.scan_status)
  );
  summary.quarantined_or_failed_files = problemFiles.length;
  if (problemFiles.length > 0) {
    findings.push({
      checkKey: 'quarantined_or_failed_files',
      severity: 'critical',
      count: problemFiles.length,
      summary: `${problemFiles.length} uploaded file(s) are flagged infected or failed malware scanning.`,
      sampleIds: problemFiles.slice(0, 5).map((f) => f.object_path),
    });
  }

  // 11. Old unread notifications (info health signal)
  const oldCutoffMs = nowMs - 30 * 24 * 60 * 60 * 1000;
  const oldUnreadCount = notifications.filter(
    (n) => !n.is_read && new Date(n.created_at).getTime() < oldCutoffMs
  ).length;
  summary.stale_unread_notifications = oldUnreadCount;
  if (oldUnreadCount > 25) {
    findings.push({
      checkKey: 'stale_unread_notifications',
      severity: 'info',
      count: oldUnreadCount,
      summary: `${oldUnreadCount} unread notifications are older than 30 days.`,
      sampleIds: [],
    });
  }

  const discrepanciesCount = findings.reduce((s, f) => s + f.count, 0);

  return {
    runAt: nowIso,
    discrepanciesCount,
    findings,
    summary,
  };
}
