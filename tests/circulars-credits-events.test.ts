import assert from 'node:assert/strict';
import test from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getTabAccessMap,
  hasEffectivePermission,
  OFFICIAL_DEPARTMENT_DEFAULTS,
  resolveHierarchicalPermissions,
} from '../lib/permissions';
import { evaluateOverdueTaskCredits } from '../lib/reminders/engine';
import { checkMembershipApplicationEligibility } from '../lib/validation/membership';
import {
  buildLeaderboardSnapshot,
  expireEndedEventGuestCustomers,
  recordTaskCreditEntry,
  sortLeaderboardEntries,
  syncCircularSchedules,
} from '../lib/workflows/circulars-credits';

type Row = Record<string, unknown>;

interface MockDb {
  application_circulars: Row[];
  membership_applications: Row[];
  memberships: Row[];
  profiles: Row[];
  user_roles: Row[];
  roles: Row[];
  user_role_assignments: Row[];
  department_members: Row[];
  platform_settings: Row[];
  orders: Row[];
  tasks: Row[];
  task_assignments: Row[];
  task_submissions: Row[];
  task_credit_ledger: Row[];
  notifications: Row[];
  audit_logs: Row[];
}

function createMockSupabase(initial: Partial<MockDb>): { client: SupabaseClient; db: MockDb } {
  const db: MockDb = {
    application_circulars: initial.application_circulars || [],
    membership_applications: initial.membership_applications || [],
    memberships: initial.memberships || [],
    profiles: initial.profiles || [],
    user_roles: initial.user_roles || [],
    roles: initial.roles || [],
    user_role_assignments: initial.user_role_assignments || [],
    department_members: initial.department_members || [],
    platform_settings: initial.platform_settings || [],
    orders: initial.orders || [],
    tasks: initial.tasks || [],
    task_assignments: initial.task_assignments || [],
    task_submissions: initial.task_submissions || [],
    task_credit_ledger: initial.task_credit_ledger || [],
    notifications: initial.notifications || [],
    audit_logs: initial.audit_logs || [],
  };

  let idSeq = 1;

  class QueryBuilder {
    private table: string;
    private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
    private payload: Row | Row[] | null = null;
    private onConflictCols: string[] = [];
    private filters: ((row: Row) => boolean)[] = [];
    private orderBy: { col: string; ascending: boolean } | null = null;
    private limitCount: number | null = null;
    private mode: 'many' | 'single' | 'maybeSingle' = 'many';

    constructor(table: string) {
      this.table = table;
    }

    select() {
      return this;
    }

    insert(payload: Row | Row[]) {
      this.op = 'insert';
      this.payload = payload;
      return this;
    }

    update(payload: Row) {
      this.op = 'update';
      this.payload = payload;
      return this;
    }

    upsert(payload: Row | Row[], opts?: { onConflict?: string }) {
      this.op = 'upsert';
      this.payload = payload;
      this.onConflictCols = opts?.onConflict
        ? opts.onConflict.split(',').map((s) => s.trim())
        : [];
      return this;
    }

    delete() {
      this.op = 'delete';
      return this;
    }

    eq(col: string, val: unknown) {
      this.filters.push((r) => r[col] === val);
      return this;
    }

    neq(col: string, val: unknown) {
      this.filters.push((r) => r[col] !== val);
      return this;
    }

    in(col: string, vals: unknown[]) {
      this.filters.push((r) => vals.includes(r[col]));
      return this;
    }

    lte(col: string, val: string) {
      this.filters.push((r) => typeof r[col] === 'string' && String(r[col]) <= val);
      return this;
    }

    gte(col: string, val: string) {
      this.filters.push((r) => typeof r[col] === 'string' && String(r[col]) >= val);
      return this;
    }

    gt(col: string, val: string) {
      this.filters.push((r) => typeof r[col] === 'string' && String(r[col]) > val);
      return this;
    }

    lt(col: string, val: string) {
      this.filters.push((r) => typeof r[col] === 'string' && String(r[col]) < val);
      return this;
    }

    not(col: string, op: string, val: unknown) {
      if (op === 'is' && val === null) {
        this.filters.push((r) => r[col] !== null && r[col] !== undefined);
      } else if (op === 'in' && typeof val === 'string') {
        const cleaned = val
          .replace(/^\(/, '')
          .replace(/\)$/, '')
          .split(',')
          .map((s) => s.trim().replace(/^"|"$/g, ''));
        this.filters.push((r) => !cleaned.includes(String(r[col])));
      }
      return this;
    }

    order(col: string, opts?: { ascending?: boolean }) {
      this.orderBy = { col, ascending: opts?.ascending ?? true };
      return this;
    }

    limit(n: number) {
      this.limitCount = n;
      return this;
    }

    single() {
      this.mode = 'single';
      return this;
    }

    maybeSingle() {
      this.mode = 'maybeSingle';
      return this;
    }

    private execute(): { data: unknown; error: { code?: string; message: string } | null } {
      const store = db as unknown as Record<string, Row[]>;
      if (!(this.table in store)) store[this.table] = [];
      const list = store[this.table]!;
      const matches = (row: Row) => this.filters.every((fn) => fn(row));

      if (this.op === 'select') {
        let rows = list.filter(matches).map((r) => ({ ...r }));
        if (this.orderBy) {
          const { col, ascending } = this.orderBy;
          rows.sort((a, b) => {
            const av = String(a[col] ?? '');
            const bv = String(b[col] ?? '');
            return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
          });
        }
        if (this.limitCount !== null) {
          rows = rows.slice(0, this.limitCount);
        }
        if (this.mode === 'maybeSingle') return { data: rows[0] ?? null, error: null };
        if (this.mode === 'single') {
          return rows[0]
            ? { data: rows[0], error: null }
            : { data: null, error: { code: 'PGRST116', message: 'Not found' } };
        }
        return { data: rows, error: null };
      }

      if (this.op === 'insert') {
        const items = Array.isArray(this.payload) ? this.payload : [this.payload!];
        const inserted: Row[] = [];
        for (const item of items) {
          if (
            this.table === 'task_credit_ledger' &&
            item.idempotency_key &&
            list.some((r) => r.idempotency_key === item.idempotency_key)
          ) {
            return { data: null, error: { code: '23505', message: 'Duplicate idempotency_key' } };
          }
          const row: Row = {
            id: (item.id as string) || `${this.table}-${idSeq++}`,
            created_at: (item.created_at as string) || new Date().toISOString(),
            ...item,
          };
          list.push(row);
          inserted.push({ ...row });
        }
        if (this.mode === 'single' || this.mode === 'maybeSingle') {
          return { data: inserted[0] ?? null, error: null };
        }
        return { data: inserted, error: null };
      }

      if (this.op === 'upsert') {
        const items = Array.isArray(this.payload) ? this.payload : [this.payload!];
        const out: Row[] = [];
        for (const item of items) {
          const existing =
            this.onConflictCols.length > 0
              ? list.find((r) => this.onConflictCols.every((c) => r[c] === item[c]))
              : undefined;
          if (existing) {
            Object.assign(existing, item);
            out.push({ ...existing });
          } else {
            const row: Row = {
              id: (item.id as string) || `${this.table}-${idSeq++}`,
              created_at: (item.created_at as string) || new Date().toISOString(),
              ...item,
            };
            list.push(row);
            out.push({ ...row });
          }
        }
        if (this.mode === 'single' || this.mode === 'maybeSingle') {
          return { data: out[0] ?? null, error: null };
        }
        return { data: out, error: null };
      }

      if (this.op === 'update') {
        const updated: Row[] = [];
        for (const row of list) {
          if (matches(row)) {
            Object.assign(row, this.payload);
            updated.push({ ...row });
          }
        }
        if (this.mode === 'single') {
          return updated[0]
            ? { data: updated[0], error: null }
            : { data: null, error: { code: 'PGRST116', message: 'Not found' } };
        }
        if (this.mode === 'maybeSingle') return { data: updated[0] ?? null, error: null };
        return { data: updated, error: null };
      }

      if (this.op === 'delete') {
        for (let i = list.length - 1; i >= 0; i -= 1) {
          if (matches(list[i]!)) list.splice(i, 1);
        }
        return { data: null, error: null };
      }

      return { data: null, error: null };
    }

    then<TResult1 = unknown, TResult2 = never>(
      onfulfilled?: ((value: { data: unknown; error: { code?: string; message: string } | null }) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) {
      return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
    }
  }

  return {
    client: { from: (t: string) => new QueryBuilder(t) } as unknown as SupabaseClient,
    db,
  };
}

test('Application Circulars: syncCircularSchedules opens due scheduled circulars and closes expired ones', async () => {
  const past = new Date(Date.now() - 3600_000).toISOString();
  const future = new Date(Date.now() + 86400_000).toISOString();

  const { client, db } = createMockSupabase({
    application_circulars: [
      { id: 'c-due-open', status: 'scheduled', opens_at: past, closes_at: future },
      { id: 'c-future', status: 'scheduled', opens_at: future, closes_at: new Date(Date.now() + 172800_000).toISOString() },
      { id: 'c-expired', status: 'open', opens_at: new Date(Date.now() - 7200_000).toISOString(), closes_at: past },
    ],
  });

  const res = await syncCircularSchedules(client);
  assert.equal(res.opened, 1);
  assert.equal(res.closed, 1);
  assert.equal(db.application_circulars.find((c) => c.id === 'c-due-open')?.status, 'open');
  assert.equal(db.application_circulars.find((c) => c.id === 'c-future')?.status, 'scheduled');
  assert.equal(db.application_circulars.find((c) => c.id === 'c-expired')?.status, 'closed');
});

test('Membership Eligibility: enforces open circular gate, Guest Customer lock, and rejected applicant reapplication rules', async () => {
  const past = new Date(Date.now() - 3600_000).toISOString();
  const future = new Date(Date.now() + 86400_000).toISOString();

  // 1) No open circular -> blocked
  const noCircHarness = createMockSupabase({
    profiles: [{ id: 'u-vis', account_status: 'active', restriction_status: 'normal' }],
  });
  const noCircRes = await checkMembershipApplicationEligibility(noCircHarness.client, 'u-vis', 'public_visitor');
  assert.equal(noCircRes.eligibleForNewApplication, false);
  assert.equal(noCircRes.reasonCode, 'no_open_circular');

  // 2) Active guest customer holding non-ended event order -> blocked
  const guestHarness = createMockSupabase({
    profiles: [{ id: 'u-guest', account_status: 'active', restriction_status: 'normal', is_guest_customer: true }],
    application_circulars: [{ id: 'circ-1', status: 'open', opens_at: past, closes_at: future }],
    orders: [
      {
        id: 'ord-1',
        buyer_user_id: 'u-guest',
        status: 'verified',
        event: { id: 'ev-1', title: 'Upcoming Forum', end_at: future, is_cancelled: false },
      },
    ],
  });
  const guestRes = await checkMembershipApplicationEligibility(guestHarness.client, 'u-guest', 'guest_customer');
  assert.equal(guestRes.eligibleForNewApplication, false);
  assert.equal(guestRes.reasonCode, 'active_guest_customer');

  // 3) Rejected applicant under next_circular rule blocked until a new circular opens
  const reappHarness = createMockSupabase({
    profiles: [{ id: 'u-rej', account_status: 'active', restriction_status: 'normal' }],
    application_circulars: [{ id: 'circ-1', status: 'open', opens_at: past, closes_at: future }],
    membership_applications: [
      {
        id: 'app-rej',
        applicant_user_id: 'u-rej',
        status: 'rejected',
        circular_id: 'circ-1',
        reviewed_at: past,
        created_at: past,
      },
    ],
    platform_settings: [{ key: 'reapplication_policy', value: { mode: 'next_circular', cooldownDays: 30 } }],
  });
  const blockedSameCirc = await checkMembershipApplicationEligibility(reappHarness.client, 'u-rej', 'public_visitor');
  assert.equal(blockedSameCirc.eligibleForNewApplication, false);
  assert.equal(blockedSameCirc.reasonCode, 'reapplication_blocked');

  // Opening a second circular allows reapplication under next_circular
  reappHarness.db.application_circulars.push({
    id: 'circ-2',
    status: 'open',
    opens_at: past,
    closes_at: future,
  });
  const allowedNextCirc = await checkMembershipApplicationEligibility(reappHarness.client, 'u-rej', 'public_visitor');
  assert.equal(allowedNextCirc.eligibleForNewApplication, true);
  assert.equal(allowedNextCirc.reasonCode, 'eligible');

  // Cooldown mode blocks within window
  reappHarness.db.platform_settings[0] = {
    key: 'reapplication_policy',
    value: { mode: 'cooldown_days', cooldownDays: 14 },
  };
  const blockedCooldown = await checkMembershipApplicationEligibility(reappHarness.client, 'u-rej', 'public_visitor');
  assert.equal(blockedCooldown.eligibleForNewApplication, false);
  assert.equal(blockedCooldown.reasonCode, 'reapplication_blocked');
});

test('RBAC & Leaderboard Access: isolates HR vs R&D defaults, preserves Super Admin exclusive controls, and gates Leaderboard tab', () => {
  assert.equal(OFFICIAL_DEPARTMENT_DEFAULTS['hr-and-administration']?.includes('members.details'), true);
  assert.equal(OFFICIAL_DEPARTMENT_DEFAULTS['hr-and-administration']?.includes('guests.view'), true);
  assert.equal(OFFICIAL_DEPARTMENT_DEFAULTS['research-and-development']?.includes('members.details'), false);
  assert.equal(OFFICIAL_DEPARTMENT_DEFAULTS['research-and-development']?.includes('tasks.create'), false);

  const hrHeadPerms = resolveHierarchicalPermissions({
    role: 'department_head',
    membershipStatus: 'active',
    departments: [{ id: 'dept-hr', slug: 'hr-and-administration', name: 'HR and Administration' }],
  });

  // Super Admin only capabilities remain blocked even for HR Department Head
  assert.equal(hasEffectivePermission('department_head', hrHeadPerms.effectivePermissions, 'roles.edit'), false);
  assert.equal(hasEffectivePermission('department_head', hrHeadPerms.effectivePermissions, 'departments.create'), false);
  assert.equal(hasEffectivePermission('department_head', hrHeadPerms.effectivePermissions, 'settings.configure'), false);
  assert.equal(hasEffectivePermission('department_head', hrHeadPerms.effectivePermissions, 'audit.delete'), false);

  // Super Admin retains unrestricted supremacy
  assert.equal(hasEffectivePermission('super_admin', ['*'], 'roles.edit'), true);
  assert.equal(hasEffectivePermission('super_admin', ['*'], 'settings.configure'), true);

  // Leaderboard tab allowed for organizational member with leaderboard.view, hidden for visitors
  const memberTabs = getTabAccessMap('member', hrHeadPerms.effectivePermissions);
  assert.equal(memberTabs.find((t) => t.key === 'leaderboard')?.allowed, true);
  const guestTabs = getTabAccessMap('guest_customer', ['leaderboard.view']);
  assert.equal(guestTabs.find((t) => t.key === 'leaderboard')?.allowed, false);
});

test('Task Credit Ledger & Overdue Deductions: idempotent entries, grace period, on_leave/excused/extended exemptions, and cancelled exclusion', async () => {
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  const hoursAhead = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

  const { client, db } = createMockSupabase({
    memberships: [
      { user_id: 'u-due', status: 'active' },
      { user_id: 'u-leave', status: 'on_leave' },
      { user_id: 'u-excused', status: 'active' },
      { user_id: 'u-extended', status: 'active' },
      { user_id: 'u-submitted', status: 'active' },
    ],
    tasks: [
      { id: 't-overdue', title: 'Overdue Task', status: 'in_progress', due_date: hoursAgo(30), grace_period_hours: 24, assigned_to: null },
      { id: 't-grace', title: 'Within Grace', status: 'todo', due_date: hoursAgo(10), grace_period_hours: 24, assigned_to: 'u-due' },
      { id: 't-cancelled', title: 'Cancelled Task', status: 'cancelled', due_date: hoursAgo(40), grace_period_hours: 0, assigned_to: 'u-due' },
    ],
    task_assignments: [
      { task_id: 't-overdue', user_id: 'u-due' },
      { task_id: 't-overdue', user_id: 'u-leave' },
      { task_id: 't-overdue', user_id: 'u-excused' },
      { task_id: 't-overdue', user_id: 'u-extended' },
      { task_id: 't-overdue', user_id: 'u-submitted' },
    ],
    task_submissions: [
      { id: 'sub-exc', task_id: 't-overdue', user_id: 'u-excused', submission_state: 'excused', is_excused: true },
      { id: 'sub-ext', task_id: 't-overdue', user_id: 'u-extended', submission_state: 'pending', is_excused: false, extended_until: hoursAhead(12) },
      { id: 'sub-sub', task_id: 't-overdue', user_id: 'u-submitted', submission_state: 'submitted', is_excused: false },
    ],
  });

  // 1) Duplicate idempotent credit insert check
  const firstAward = await recordTaskCreditEntry(client, {
    userId: 'u-due',
    taskId: 't-manual',
    entryType: 'earned',
    delta: 1,
    reason: 'Approved proof',
    actorUserId: 'sa-1',
    actorEmail: 'sa@oriva.org',
    idempotencyKey: 'task_earned:t-manual:u-due',
  });
  const dupAward = await recordTaskCreditEntry(client, {
    userId: 'u-due',
    taskId: 't-manual',
    entryType: 'earned',
    delta: 1,
    reason: 'Approved proof duplicate',
    actorUserId: 'sa-1',
    actorEmail: 'sa@oriva.org',
    idempotencyKey: 'task_earned:t-manual:u-due',
  });
  assert.equal(firstAward.inserted, true);
  assert.equal(dupAward.inserted, false);
  assert.equal(dupAward.duplicate, true);

  // 2) Overdue scan only deducts u-due once for t-overdue (skips on_leave, excused, extended, submitted, within grace, and cancelled)
  const scan1 = await evaluateOverdueTaskCredits(client, { dryRun: false });
  assert.equal(scan1.deducted, 1);

  const overdueEntries = db.task_credit_ledger.filter((e) => e.entry_type === 'deducted');
  assert.equal(overdueEntries.length, 1);
  assert.equal(overdueEntries[0]?.user_id, 'u-due');
  assert.equal(overdueEntries[0]?.delta, -1);

  // Second scan must not double-deduct
  const scan2 = await evaluateOverdueTaskCredits(client, { dryRun: false });
  assert.equal(scan2.deducted, 0);
});

test('Task Credit Leaderboard: excludes visitors/applicants/guests, honors includeOnLeave, and applies deterministic tiebreakers', async () => {
  const { client } = createMockSupabase({
    profiles: [
      { id: 'u-a', full_name: 'Amina Rahman', email: 'amina@oriva.org', account_status: 'active', restriction_status: 'normal' },
      { id: 'u-b', full_name: 'Bilal Karim', email: 'bilal@oriva.org', account_status: 'active', restriction_status: 'normal' },
      { id: 'u-c', full_name: 'Cyrus Hossain', email: 'cyrus@oriva.org', account_status: 'active', restriction_status: 'normal' },
      { id: 'u-leave', full_name: 'Dina Leave', email: 'dina@oriva.org', account_status: 'active', restriction_status: 'normal' },
      { id: 'u-vis', full_name: 'Visitor Account', email: 'vis@oriva.org', account_status: 'active', restriction_status: 'normal' },
      { id: 'u-guest', full_name: 'Guest Buyer', email: 'guest@oriva.org', account_status: 'active', restriction_status: 'normal' },
    ],
    user_roles: [
      { user_id: 'u-a', role: 'member' },
      { user_id: 'u-b', role: 'member' },
      { user_id: 'u-c', role: 'department_head' },
      { user_id: 'u-leave', role: 'member' },
      { user_id: 'u-vis', role: 'public_visitor' },
      { user_id: 'u-guest', role: 'guest_customer' },
    ],
    memberships: [
      { user_id: 'u-a', status: 'active' },
      { user_id: 'u-b', status: 'active' },
      { user_id: 'u-c', status: 'active' },
      { user_id: 'u-leave', status: 'on_leave' },
    ],
    department_members: [
      { user_id: 'u-a', department_id: 'dept-1', status: 'active', is_primary: true, department: { id: 'dept-1', name: 'R&D', slug: 'research-and-development' } },
      { user_id: 'u-b', department_id: 'dept-1', status: 'active', is_primary: true, department: { id: 'dept-1', name: 'R&D', slug: 'research-and-development' } },
      { user_id: 'u-c', department_id: 'dept-2', status: 'active', is_primary: true, department: { id: 'dept-2', name: 'HR', slug: 'hr-and-administration' } },
      { user_id: 'u-leave', department_id: 'dept-1', status: 'on_leave', is_primary: true, department: { id: 'dept-1', name: 'R&D', slug: 'research-and-development' } },
    ],
    task_credit_ledger: [
      // u-b and u-c both have +2 total credit & 2 earned tasks; u-c achieved first -> ranks higher
      { user_id: 'u-b', entry_type: 'earned', delta: 1, created_at: '2026-10-05T10:00:00Z' },
      { user_id: 'u-b', entry_type: 'earned', delta: 1, created_at: '2026-10-06T10:00:00Z' },
      { user_id: 'u-c', entry_type: 'earned', delta: 1, created_at: '2026-10-01T10:00:00Z' },
      { user_id: 'u-c', entry_type: 'earned', delta: 1, created_at: '2026-10-02T10:00:00Z' },
      { user_id: 'u-a', entry_type: 'earned', delta: 1, created_at: '2026-10-03T10:00:00Z' },
      // Even if a visitor had rows, they must never appear
      { user_id: 'u-vis', entry_type: 'earned', delta: 99, created_at: '2026-10-01T00:00:00Z' },
    ],
  });

  const fullBoard = await buildLeaderboardSnapshot(client, { includeOnLeave: true });
  assert.deepEqual(
    fullBoard.map((r) => r.user_id),
    ['u-c', 'u-b', 'u-a', 'u-leave']
  );
  assert.equal(fullBoard[0]?.rank, 1);

  const noLeaveBoard = await buildLeaderboardSnapshot(client, { includeOnLeave: false });
  assert.deepEqual(
    noLeaveBoard.map((r) => r.user_id),
    ['u-c', 'u-b', 'u-a']
  );

  const manualSort = sortLeaderboardEntries([
    {
      user_id: '2',
      full_name: 'Zack',
      avatar_url: '',
      department_id: null,
      department_name: 'Org',
      primary_role_name: 'Member',
      membership_status: 'active',
      total_credit: 3,
      credits_earned: 3,
      credits_deducted: 0,
      approved_tasks_count: 2,
      earliest_achievement: '2026-10-02T00:00:00Z',
    },
    {
      user_id: '1',
      full_name: 'Amir',
      avatar_url: '',
      department_id: null,
      department_name: 'Org',
      primary_role_name: 'Member',
      membership_status: 'active',
      total_credit: 3,
      credits_earned: 3,
      credits_deducted: 0,
      approved_tasks_count: 3,
      earliest_achievement: '2026-10-09T00:00:00Z',
    },
  ]);
  assert.equal(manualSort[0]?.user_id, '1');
});

test('Guest Customer Lifecycle: reverts standalone ended-event guests to visitor while preserving members, ongoing guests, and historical orders', async () => {
  const past = new Date(Date.now() - 86400_000).toISOString();
  const future = new Date(Date.now() + 86400_000).toISOString();

  const { client, db } = createMockSupabase({
    profiles: [
      { id: 'g-ended', account_classification: 'guest_customer', is_guest_customer: true },
      { id: 'g-ongoing', account_classification: 'guest_customer', is_guest_customer: true },
      { id: 'm-ended', account_classification: 'guest_customer', is_guest_customer: true },
    ],
    user_roles: [
      { user_id: 'g-ended', role: 'guest_customer' },
      { user_id: 'g-ongoing', role: 'guest_customer' },
      { user_id: 'm-ended', role: 'member' },
    ],
    memberships: [
      { id: 'mem-1', user_id: 'm-ended', status: 'active' },
    ],
    orders: [
      { id: 'ord-ended', buyer_user_id: 'g-ended', status: 'verified', event: { id: 'ev-past', end_at: past, is_cancelled: false } },
      { id: 'ord-ongoing', buyer_user_id: 'g-ongoing', status: 'verified', event: { id: 'ev-future', end_at: future, is_cancelled: false } },
      { id: 'ord-mem', buyer_user_id: 'm-ended', status: 'verified', event: { id: 'ev-past', end_at: past, is_cancelled: false } },
    ],
  });

  const res = await expireEndedEventGuestCustomers(client);
  assert.equal(res.reverted, 1);

  assert.equal(db.profiles.find((p) => p.id === 'g-ended')?.account_classification, 'visitor');
  assert.equal(db.profiles.find((p) => p.id === 'g-ended')?.is_guest_customer, false);
  assert.equal(db.user_roles.find((r) => r.user_id === 'g-ended')?.role, 'public_visitor');

  // Historical orders preserved intact
  assert.equal(db.orders.length, 3);

  // Ongoing event guest & active org member stay untouched
  assert.equal(db.profiles.find((p) => p.id === 'g-ongoing')?.is_guest_customer, true);
  assert.equal(db.user_roles.find((r) => r.user_id === 'g-ongoing')?.role, 'guest_customer');
  assert.equal(db.user_roles.find((r) => r.user_id === 'm-ended')?.role, 'member');
  assert.equal(db.audit_logs.some((l) => l.action === 'guest_customer_reverted_to_visitor' && l.entity_id === 'g-ended'), true);
});
