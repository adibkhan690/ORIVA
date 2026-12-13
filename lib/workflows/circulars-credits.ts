import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthenticatedContext } from '@/lib/auth/server-auth';
import type { LeaderboardRow, MembershipStatus, TaskCreditEntryType } from '@/lib/types';

export function isHrDepartmentMember(ctx: AuthenticatedContext): boolean {
  return ctx.departmentMemberships.some(
    (dm) =>
      dm.status !== 'ended' &&
      dm.department?.slug === 'hr-and-administration' &&
      dm.department?.status !== 'archived'
  );
}

export async function isHrHeadUser(
  supabase: SupabaseClient,
  userId: string
): Promise<boolean> {
  const { data } = await supabase
    .from('departments')
    .select('id, head_user_id, status')
    .eq('slug', 'hr-and-administration')
    .maybeSingle();

  return Boolean(data && data.status === 'active' && data.head_user_id === userId);
}

/**
 * Automatically transitions scheduled/open circulars according to opens_at & closes_at.
 */
export async function syncCircularSchedules(supabase: SupabaseClient): Promise<{
  opened: number;
  closed: number;
}> {
  const nowIso = new Date().toISOString();
  let opened = 0;
  let closed = 0;

  try {
    const { data: toOpen } = await supabase
      .from('application_circulars')
      .update({ status: 'open', updated_at: nowIso })
      .eq('status', 'scheduled')
      .lte('opens_at', nowIso)
      .gt('closes_at', nowIso)
      .select('id');
    opened = toOpen?.length || 0;

    const { data: toClose } = await supabase
      .from('application_circulars')
      .update({ status: 'closed', updated_at: nowIso })
      .in('status', ['scheduled', 'open'])
      .lte('closes_at', nowIso)
      .select('id');
    closed = toClose?.length || 0;
  } catch {
    // Graceful fallback if migration 0007 has not been executed yet
  }

  return { opened, closed };
}

/**
 * Deterministic comparator for Task Credit Leaderboard rankings.
 * Sort order:
 *  1) Higher total_credit DESC
 *  2) Higher approved_tasks_count DESC
 *  3) Earlier earliest_achievement ASC (first to achieve score ranks higher; null sorts last)
 *  4) Alphabetical full_name ASC
 */
export function sortLeaderboardEntries(rows: Omit<LeaderboardRow, 'rank'>[]): LeaderboardRow[] {
  const sorted = [...rows].sort((a, b) => {
    if (b.total_credit !== a.total_credit) return b.total_credit - a.total_credit;
    if (b.approved_tasks_count !== a.approved_tasks_count) {
      return b.approved_tasks_count - a.approved_tasks_count;
    }
    const aTime = a.earliest_achievement ? new Date(a.earliest_achievement).getTime() : Number.MAX_SAFE_INTEGER;
    const bTime = b.earliest_achievement ? new Date(b.earliest_achievement).getTime() : Number.MAX_SAFE_INTEGER;
    if (aTime !== bTime) return aTime - bTime;
    return a.full_name.localeCompare(b.full_name);
  });

  return sorted.map((item, idx) => ({
    ...item,
    rank: idx + 1,
  }));
}

export async function recordTaskCreditEntry(
  supabase: SupabaseClient,
  params: {
    userId: string;
    taskId?: string | null;
    submissionId?: string | null;
    entryType: TaskCreditEntryType;
    delta: number;
    reason: string;
    actorUserId: string | null;
    actorEmail: string;
    idempotencyKey?: string;
  }
): Promise<{ inserted: boolean; duplicate: boolean; error?: string }> {
  if (!params.delta || params.delta === 0) {
    return { inserted: false, duplicate: false, error: 'Credit delta must be non-zero.' };
  }

  const { error } = await supabase.from('task_credit_ledger').insert({
    user_id: params.userId,
    task_id: params.taskId || null,
    submission_id: params.submissionId || null,
    entry_type: params.entryType,
    delta: params.delta,
    reason: params.reason,
    actor_user_id: params.actorUserId,
    actor_email: params.actorEmail,
    idempotency_key: params.idempotencyKey || null,
  });

  if (error) {
    if (error.code === '23505') {
      return { inserted: false, duplicate: true };
    }
    return { inserted: false, duplicate: false, error: error.message };
  }

  return { inserted: true, duplicate: false };
}

export async function buildLeaderboardSnapshot(
  supabase: SupabaseClient,
  filters?: {
    departmentId?: string;
    roleId?: string;
    period?: 'all' | '30d' | '90d';
    includeOnLeave?: boolean;
  }
): Promise<LeaderboardRow[]> {
  const [
    { data: profiles },
    { data: userRoles },
    { data: memberships },
    { data: deptMembers },
    { data: roleAssignments },
    ledgerRes,
  ] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, full_name, email, avatar_url, account_status, account_classification, restriction_status')
      .eq('account_status', 'active'),
    supabase.from('user_roles').select('user_id, role'),
    supabase.from('memberships').select('user_id, status'),
    supabase
      .from('department_members')
      .select('user_id, department_id, status, is_primary, department:departments(id, name, slug)')
      .in('status', ['active', 'on_leave']),
    supabase
      .from('user_role_assignments')
      .select('user_id, role_id, status, role:roles(id, name, slug)')
      .eq('status', 'active'),
    (() => {
      let query = supabase
        .from('task_credit_ledger')
        .select('user_id, task_id, entry_type, delta, created_at');
      if (filters?.period === '30d') {
        const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
        query = query.gte('created_at', since);
      } else if (filters?.period === '90d') {
        const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
        query = query.gte('created_at', since);
      }
      return query;
    })(),
  ]);

  const roleByUser = new Map<string, string>();
  for (const ur of userRoles || []) {
    roleByUser.set(ur.user_id, ur.role);
  }

  const membershipByUser = new Map<string, MembershipStatus>();
  for (const m of memberships || []) {
    membershipByUser.set(m.user_id, m.status as MembershipStatus);
  }

  const deptByUser = new Map<string, { id: string; name: string }>();
  for (const dm of deptMembers || []) {
    const deptRaw = (dm as { department?: { id: string; name: string } | { id: string; name: string }[] | null }).department;
    const dept = Array.isArray(deptRaw) ? deptRaw[0] : deptRaw;
    if (!dept) continue;
    const existing = deptByUser.get(dm.user_id);
    if (!existing || dm.is_primary) {
      deptByUser.set(dm.user_id, { id: dept.id, name: dept.name });
    }
  }

  const rolesByUser = new Map<string, { id: string; name: string }[]>();
  for (const ra of roleAssignments || []) {
    const rRaw = (ra as { role?: { id: string; name: string } | { id: string; name: string }[] | null }).role;
    const roleObj = Array.isArray(rRaw) ? rRaw[0] : rRaw;
    if (!roleObj) continue;
    const list = rolesByUser.get(ra.user_id) || [];
    list.push({ id: roleObj.id, name: roleObj.name });
    rolesByUser.set(ra.user_id, list);
  }

  const ledgerByUser = new Map<
    string,
    {
      total: number;
      earned: number;
      deducted: number;
      approvedCount: number;
      earliestAchievement: string | null;
    }
  >();

  for (const entry of ledgerRes.data || []) {
    const current = ledgerByUser.get(entry.user_id) || {
      total: 0,
      earned: 0,
      deducted: 0,
      approvedCount: 0,
      earliestAchievement: null,
    };
    current.total += entry.delta;
    if (entry.delta > 0) {
      current.earned += entry.delta;
    } else if (entry.delta < 0) {
      current.deducted += Math.abs(entry.delta);
    }
    if (entry.entry_type === 'earned') {
      current.approvedCount += 1;
      if (
        !current.earliestAchievement ||
        new Date(entry.created_at).getTime() < new Date(current.earliestAchievement).getTime()
      ) {
        current.earliestAchievement = entry.created_at;
      }
    }
    ledgerByUser.set(entry.user_id, current);
  }

  const allowedSystemRoles = new Set(['member', 'department_head', 'administrator', 'super_admin']);
  const includeOnLeave = filters?.includeOnLeave ?? true;
  const rows: Omit<LeaderboardRow, 'rank'>[] = [];

  for (const prof of profiles || []) {
    if (prof.restriction_status && prof.restriction_status !== 'normal') continue;
    const sysRole = roleByUser.get(prof.id) || 'public_visitor';
    const memStatus = membershipByUser.get(prof.id) || 'not_applied';

    // Strictly exclude Visitors, Applicants, and standalone Guest Customers
    if (!allowedSystemRoles.has(sysRole)) continue;
    if (['former_member', 'revoked', 'rejected', 'suspended', 'retired'].includes(memStatus)) continue;
    if (!includeOnLeave && memStatus === 'on_leave') continue;

    const dept = deptByUser.get(prof.id) || null;
    if (filters?.departmentId && dept?.id !== filters.departmentId) continue;

    const assignedRoles = rolesByUser.get(prof.id) || [];
    if (filters?.roleId && !assignedRoles.some((r) => r.id === filters.roleId)) continue;

    const stats = ledgerByUser.get(prof.id) || {
      total: 0,
      earned: 0,
      deducted: 0,
      approvedCount: 0,
      earliestAchievement: null,
    };

    const primaryRoleName =
      assignedRoles[0]?.name ||
      (sysRole === 'super_admin'
        ? 'Super Admin'
        : sysRole === 'department_head'
          ? 'Department Head'
          : sysRole === 'administrator'
            ? 'Administrator'
            : 'Member');

    rows.push({
      user_id: prof.id,
      full_name: prof.full_name || prof.email,
      avatar_url: prof.avatar_url || '',
      email: prof.email,
      department_id: dept?.id || null,
      department_name: dept?.name || 'Organization Wide',
      primary_role_name: primaryRoleName,
      membership_status: memStatus,
      total_credit: stats.total,
      credits_earned: stats.earned,
      credits_deducted: stats.deducted,
      approved_tasks_count: stats.approvedCount,
      earliest_achievement: stats.earliestAchievement,
    });
  }

  return sortLeaderboardEntries(rows);
}

/**
 * Reverts standalone Guest Customer accounts back to Visitor classification once ALL
 * events they purchased tickets for have ended (or were cancelled).
 * Preserves ALL historical orders, payments, tickets, and guest_customers records.
 * Existing organizational members / department members keep full membership & dept access.
 */
export async function expireEndedEventGuestCustomers(supabase: SupabaseClient): Promise<{
  evaluated: number;
  reverted: number;
}> {
  const { data: guestRoles } = await supabase
    .from('user_roles')
    .select('user_id, role')
    .eq('role', 'guest_customer');

  const { data: guestProfiles } = await supabase
    .from('profiles')
    .select('id, account_classification, is_guest_customer')
    .eq('account_classification', 'guest_customer');

  const candidateIds = new Set<string>();
  for (const r of guestRoles || []) candidateIds.add(r.user_id);
  for (const p of guestProfiles || []) candidateIds.add(p.id);

  let evaluated = 0;
  let reverted = 0;
  const nowMs = Date.now();

  for (const uid of candidateIds) {
    evaluated += 1;

    const [{ data: membership }, { data: deptMem }, { data: pendingApps }, { data: userRoleRow }, { data: orders }] =
      await Promise.all([
        supabase
          .from('memberships')
          .select('id, status')
          .eq('user_id', uid)
          .in('status', ['active', 'on_leave', 'resignation_pending', 'pending_renewal', 'rejoining_pending'])
          .maybeSingle(),
        supabase
          .from('department_members')
          .select('id')
          .eq('user_id', uid)
          .in('status', ['active', 'on_leave'])
          .limit(1)
          .maybeSingle(),
        supabase
          .from('membership_applications')
          .select('id')
          .eq('applicant_user_id', uid)
          .in('status', ['submitted', 'under_review'])
          .limit(1)
          .maybeSingle(),
        supabase.from('user_roles').select('role').eq('user_id', uid).maybeSingle(),
        supabase
          .from('orders')
          .select('id, status, event:events(id, end_at, is_cancelled)')
          .eq('buyer_user_id', uid)
          .in('status', ['pending_payment', 'payment_submitted', 'verified']),
      ]);

    // Never touch organizational members, department members, or pending applicants
    const currentSysRole = userRoleRow?.role || 'public_visitor';
    if (
      membership ||
      deptMem ||
      ['member', 'department_head', 'administrator', 'super_admin', 'applicant'].includes(currentSysRole) ||
      pendingApps
    ) {
      continue;
    }

    const hasUpcomingOrOngoingEvent = (orders || []).some((ord) => {
      const evtRaw = (ord as { event?: { end_at?: string; is_cancelled?: boolean } | { end_at?: string; is_cancelled?: boolean }[] | null }).event;
      const evt = Array.isArray(evtRaw) ? evtRaw[0] : evtRaw;
      if (!evt || evt.is_cancelled) return false;
      return evt.end_at ? new Date(evt.end_at).getTime() > nowMs : false;
    });

    if (hasUpcomingOrOngoingEvent) {
      continue;
    }

    await supabase
      .from('profiles')
      .update({
        account_classification: 'visitor',
        is_guest_customer: false,
      })
      .eq('id', uid);

    if (currentSysRole === 'guest_customer') {
      await supabase
        .from('user_roles')
        .update({ role: 'public_visitor' })
        .eq('user_id', uid);
    }

    await supabase.from('audit_logs').insert({
      actor_user_id: null,
      actor_email: 'cron@oriva.system',
      action: 'guest_customer_reverted_to_visitor',
      entity_type: 'guest_customers',
      entity_id: uid,
      log_category: 'security',
      outcome: 'success',
      target_summary: 'Purchased event(s) ended; temporary guest_customer access reverted',
      metadata: { user_id: uid, previous_role: currentSysRole },
    });

    reverted += 1;
  }

  return { evaluated, reverted };
}
