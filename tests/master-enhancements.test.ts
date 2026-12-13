import assert from 'node:assert/strict';
import test from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { deriveAccountStatusState } from '../lib/account-status';
import { classifyAuditEvent } from '../lib/auth/server-auth';
import {
  computeCalendarCountdown,
  formatEventScheduleInTimezone,
  selectNearestUpcomingEvent,
} from '../lib/events/upcoming-popup';
import { inspectAccountDeletionImpact } from '../lib/retention/account-deletion';
import type { OrivaEvent } from '../lib/types';
import {
  canFinalizeOrProcessAttendanceSession,
  deriveAttendanceSessionLifecycle,
  getAttendancePointDelta,
  reconcileSessionAttendancePoints,
  roundAttendancePoints,
} from '../lib/workflows/attendance-points';
import { buildLeaderboardSnapshot, sortLeaderboardEntries } from '../lib/workflows/circulars-credits';

type Row = Record<string, unknown>;

function createMasterMockSupabase(initial: Record<string, Row[]> = {}): {
  client: SupabaseClient;
  db: Record<string, Row[]>;
} {
  const db: Record<string, Row[]> = {
    profiles: [],
    user_roles: [],
    memberships: [],
    department_members: [],
    departments: [],
    user_role_assignments: [],
    deletion_requests: [],
    membership_applications: [],
    membership_payments: [],
    orders: [],
    support_requests: [],
    tasks: [],
    task_assignments: [],
    task_submissions: [],
    task_credit_ledger: [],
    attendance_sessions: [],
    attendance_records: [],
    attendance_point_ledger: [],
    notifications: [],
    ...initial,
  };

  let idSeq = 1;

  class QueryBuilder {
    private table: string;
    private op: 'select' | 'insert' | 'update' = 'select';
    private payload: Row | Row[] | null = null;
    private filters: ((row: Row) => boolean)[] = [];
    private orderBy: { col: string; ascending: boolean } | null = null;
    private limitCount: number | null = null;
    private mode: 'many' | 'single' | 'maybeSingle' = 'many';
    private headOnly = false;

    constructor(table: string) {
      this.table = table;
    }

    select(_cols?: string, opts?: { count?: 'exact'; head?: boolean }) {
      if (opts?.head) this.headOnly = true;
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

    eq(col: string, val: unknown) {
      this.filters.push((r) => r[col] === val);
      return this;
    }

    in(col: string, vals: unknown[]) {
      this.filters.push((r) => vals.includes(r[col]));
      return this;
    }

    gte(col: string, val: string) {
      this.filters.push((r) => typeof r[col] === 'string' && String(r[col]) >= val);
      return this;
    }

    or(expr: string) {
      const clauses = expr.split(',').map((s) => s.trim());
      this.filters.push((r) =>
        clauses.some((clause) => {
          const [col, op, val] = clause.split('.');
          if (op === 'eq') return r[col] === val;
          return false;
        })
      );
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

    private execute() {
      if (!(this.table in db)) db[this.table] = [];
      const list = db[this.table]!;
      const matches = (r: Row) => this.filters.every((fn) => fn(r));

      if (this.op === 'select') {
        let rows = list.filter(matches).map((r) => ({ ...r }));
        const totalCount = rows.length;
        if (this.orderBy) {
          const { col, ascending } = this.orderBy;
          rows.sort((a, b) => {
            const av = String(a[col] ?? '');
            const bv = String(b[col] ?? '');
            return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
          });
        }
        if (this.limitCount !== null) rows = rows.slice(0, this.limitCount);
        if (this.headOnly) return { data: null, count: totalCount, error: null };
        if (this.mode === 'maybeSingle') return { data: rows[0] ?? null, error: null };
        if (this.mode === 'single') {
          return rows[0]
            ? { data: rows[0], error: null }
            : { data: null, error: { code: 'PGRST116', message: 'Not found' } };
        }
        return { data: rows, count: totalCount, error: null };
      }

      if (this.op === 'insert') {
        const items = Array.isArray(this.payload) ? this.payload : [this.payload!];
        const inserted: Row[] = [];
        for (const item of items) {
          if (
            this.table === 'attendance_point_ledger' &&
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

      if (this.op === 'update') {
        const updated: Row[] = [];
        for (const row of list) {
          if (matches(row)) {
            Object.assign(row, this.payload);
            updated.push({ ...row });
          }
        }
        return { data: updated, error: null };
      }

      return { data: null, error: null };
    }

    then<TResult1 = unknown, TResult2 = never>(
      onfulfilled?: ((value: unknown) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ) {
      return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
    }
  }

  const client = {
    from: (table: string) => new QueryBuilder(table),
    storage: {
      from: () => ({
        list: async () => ({ data: [], error: null }),
      }),
    },
  } as unknown as SupabaseClient;

  return { client, db };
}

function makeEvent(partial: Partial<OrivaEvent>): OrivaEvent {
  return {
    id: partial.id || 'ev-1',
    slug: partial.slug || 'event-1',
    title: partial.title || 'Sample Event',
    summary: '',
    description: '',
    category_id: null,
    department_id: null,
    venue_name: 'ORIVA Hall',
    venue_address: 'Dhaka',
    start_at: partial.start_at || new Date(Date.now() + 86400_000).toISOString(),
    end_at: partial.end_at || new Date(Date.now() + 90000_000).toISOString(),
    registration_deadline: partial.registration_deadline || new Date(Date.now() + 86000_000).toISOString(),
    total_capacity: 100,
    image_url: '',
    is_published: partial.is_published ?? true,
    is_cancelled: partial.is_cancelled ?? false,
    timezone: partial.timezone || 'Asia/Dhaka',
    created_by: partial.created_by ?? null,
    created_at: new Date().toISOString(),
  };
}

test('Upcoming Event Popup: selects nearest published non-cancelled upcoming event and computes calendar countdown', () => {
  const nowMs = Date.parse('2026-06-01T10:00:00.000Z');
  const events: OrivaEvent[] = [
    makeEvent({ id: 'past', start_at: '2026-05-20T10:00:00.000Z', is_published: true }),
    makeEvent({ id: 'draft', start_at: '2026-06-02T10:00:00.000Z', is_published: false }),
    makeEvent({ id: 'cancelled', start_at: '2026-06-03T10:00:00.000Z', is_published: true, is_cancelled: true }),
    makeEvent({ id: 'later', start_at: '2026-08-15T12:00:00.000Z', is_published: true }),
    makeEvent({ id: 'nearest', title: 'Leadership Assembly', start_at: '2026-07-04T15:30:45.000Z', is_published: true }),
  ];

  const nearest = selectNearestUpcomingEvent(events, nowMs);
  assert.equal(nearest?.id, 'nearest');

  const cd = computeCalendarCountdown(nearest!.start_at, nowMs);
  assert.equal(cd.expired, false);
  assert.equal(cd.months, 1);
  assert.equal(cd.days, 3);
  assert.equal(cd.hours, 5);
  assert.equal(cd.minutes, 30);
  assert.equal(cd.seconds, 45);

  // Stops cleanly at zero once start time is reached
  const expiredCd = computeCalendarCountdown(nearest!.start_at, Date.parse('2026-07-04T15:30:45.000Z'));
  assert.equal(expiredCd.expired, true);
  assert.equal(expiredCd.months, 0);
  assert.equal(expiredCd.seconds, 0);

  // Gracefully handles invalid/blank timezone falling back to Asia/Dhaka
  const formatted = formatEventScheduleInTimezone('2026-07-04T15:30:00.000Z', '');
  assert.equal(formatted.tzLabel, 'Asia/Dhaka');
  assert.ok(formatted.dateLabel.length > 0);
});

test('Attendance Points: enforces session end gate, calculates +1/+0.5/-1/0, protects leave, and creates compensating adjustments', async () => {
  assert.equal(getAttendancePointDelta('present', false), 1);
  assert.equal(getAttendancePointDelta('late', false), 0.5);
  assert.equal(getAttendancePointDelta('absent', false), -1);
  assert.equal(getAttendancePointDelta('excused', false), 0);
  assert.equal(getAttendancePointDelta('not_recorded', false), 0);
  // Approved leave overrides absent to prevent penalty
  assert.equal(getAttendancePointDelta('absent', true), 0);

  const now = Date.now();
  const futureSession = {
    session_date: new Date(now + 3600_000).toISOString(),
    end_date: new Date(now + 7200_000).toISOString(),
  };
  assert.equal(deriveAttendanceSessionLifecycle(futureSession, now), 'scheduled');
  assert.equal(canFinalizeOrProcessAttendanceSession(futureSession, now).allowed, false);

  const activeSession = {
    session_date: new Date(now - 1800_000).toISOString(),
    end_date: new Date(now + 1800_000).toISOString(),
  };
  assert.equal(deriveAttendanceSessionLifecycle(activeSession, now), 'in_progress');
  assert.equal(canFinalizeOrProcessAttendanceSession(activeSession, now).allowed, false);

  const endedSession = {
    session_date: new Date(now - 7200_000).toISOString(),
    end_date: new Date(now - 600_000).toISOString(),
  };
  assert.equal(deriveAttendanceSessionLifecycle(endedSession, now), 'ended_pending_finalization');
  assert.equal(canFinalizeOrProcessAttendanceSession(endedSession, now).allowed, true);

  // Mock database reconciliation test
  const { client, db } = createMasterMockSupabase({
    attendance_sessions: [
      { id: 'sess-1', title: 'Monthly All-Hands', ...endedSession },
    ],
    attendance_records: [
      { id: 'rec-1', session_id: 'sess-1', user_id: 'u-pres', status: 'present', is_on_approved_leave: false },
      { id: 'rec-2', session_id: 'sess-1', user_id: 'u-late', status: 'late', is_on_approved_leave: false },
      { id: 'rec-3', session_id: 'sess-1', user_id: 'u-abs', status: 'absent', is_on_approved_leave: false },
      { id: 'rec-4', session_id: 'sess-1', user_id: 'u-leave', status: 'absent', is_on_approved_leave: true },
    ],
  });

  const pass1 = await reconcileSessionAttendancePoints(client, {
    sessionId: 'sess-1',
    sessionTitle: 'Monthly All-Hands',
    actorUserId: 'admin-1',
    actorEmail: 'admin@oriva.org',
  });
  assert.equal(pass1.insertedCount, 3); // u-leave is 0 delta so no ledger row needed
  assert.equal(pass1.totalDelta, 0.5); // +1 + 0.5 - 1 = 0.5

  // Idempotent second run inserts 0 rows
  const pass2 = await reconcileSessionAttendancePoints(client, {
    sessionId: 'sess-1',
    sessionTitle: 'Monthly All-Hands',
    actorUserId: 'admin-1',
    actorEmail: 'admin@oriva.org',
  });
  assert.equal(pass2.insertedCount, 0);

  // Post-finalization correction: u-pres changed to absent (-1 - (+1) = -2 adjustment), u-abs changed to excused (0 - (-1) = +1 reversal)
  db.attendance_records[0]!.status = 'absent';
  db.attendance_records[2]!.status = 'excused';

  const pass3 = await reconcileSessionAttendancePoints(client, {
    sessionId: 'sess-1',
    sessionTitle: 'Monthly All-Hands',
    actorUserId: 'admin-1',
    actorEmail: 'admin@oriva.org',
  });
  assert.equal(pass3.insertedCount, 2);

  const presSum = roundAttendancePoints(
    db.attendance_point_ledger
      .filter((e) => e.user_id === 'u-pres')
      .reduce((acc, e) => acc + Number(e.delta || 0), 0)
  );
  const absSum = roundAttendancePoints(
    db.attendance_point_ledger
      .filter((e) => e.user_id === 'u-abs')
      .reduce((acc, e) => acc + Number(e.delta || 0), 0)
  );
  assert.equal(presSum, -1);
  assert.equal(absSum, 0);
  assert.equal(
    db.attendance_point_ledger.some((e) => e.user_id === 'u-pres' && e.entry_type === 'adjustment' && e.delta === -2),
    true
  );
  assert.equal(
    db.attendance_point_ledger.some((e) => e.user_id === 'u-abs' && e.entry_type === 'reversal' && e.delta === 1),
    true
  );
});

test('Combined Leaderboard: ranks by overall_score (task credits + attendance points) while preserving access exclusions', async () => {
  const { client } = createMasterMockSupabase({
    profiles: [
      { id: 'u-1', full_name: 'Nadia Islam', email: 'nadia@oriva.org', account_status: 'active', restriction_status: 'normal' },
      { id: 'u-2', full_name: 'Tariq Mahmud', email: 'tariq@oriva.org', account_status: 'active', restriction_status: 'normal' },
      { id: 'u-rest', full_name: 'Restricted User', email: 'rest@oriva.org', account_status: 'active', restriction_status: 'access_restricted' },
      { id: 'u-guest', full_name: 'Guest Customer', email: 'guest@oriva.org', account_status: 'active', restriction_status: 'normal' },
    ],
    user_roles: [
      { user_id: 'u-1', role: 'member' },
      { user_id: 'u-2', role: 'member' },
      { user_id: 'u-rest', role: 'member' },
      { user_id: 'u-guest', role: 'guest_customer' },
    ],
    memberships: [
      { user_id: 'u-1', status: 'active' },
      { user_id: 'u-2', status: 'active' },
      { user_id: 'u-rest', status: 'active' },
    ],
    task_credit_ledger: [
      // u-1 has +2 task credits, u-2 has +3 task credits
      { user_id: 'u-1', entry_type: 'earned', delta: 1, created_at: '2026-06-01T10:00:00Z' },
      { user_id: 'u-1', entry_type: 'earned', delta: 1, created_at: '2026-06-02T10:00:00Z' },
      { user_id: 'u-2', entry_type: 'earned', delta: 3, created_at: '2026-06-01T10:00:00Z' },
    ],
    attendance_point_ledger: [
      // u-1 attended 3 meetings (+2.5 pts -> overall 4.5); u-2 was absent (-1 pt -> overall 2)
      { user_id: 'u-1', session_id: 's1', entry_type: 'earned', delta: 1, created_at: '2026-06-03T10:00:00Z' },
      { user_id: 'u-1', session_id: 's2', entry_type: 'earned', delta: 1, created_at: '2026-06-04T10:00:00Z' },
      { user_id: 'u-1', session_id: 's3', entry_type: 'earned', delta: 0.5, created_at: '2026-06-05T10:00:00Z' },
      { user_id: 'u-2', session_id: 's1', entry_type: 'deducted', delta: -1, created_at: '2026-06-03T10:00:00Z' },
    ],
  });

  const board = await buildLeaderboardSnapshot(client);
  assert.deepEqual(
    board.map((r) => r.user_id),
    ['u-1', 'u-2']
  );
  assert.equal(board[0]?.overall_score, 4.5);
  assert.equal(board[0]?.attendance_points_balance, 2.5);
  assert.equal(board[0]?.attendance_sessions_counted, 3);
  assert.equal(board[1]?.overall_score, 2);

  // Tie-breaker: equal overall_score picks higher task credits first
  const tied = sortLeaderboardEntries([
    {
      user_id: 'att-heavy',
      full_name: 'Alpha',
      avatar_url: '',
      department_id: null,
      department_name: 'Org',
      primary_role_name: 'Member',
      membership_status: 'active',
      total_credit: 2,
      credits_earned: 2,
      credits_deducted: 0,
      attendance_points_balance: 3,
      overall_score: 5,
      approved_tasks_count: 2,
      earliest_achievement: '2026-06-01T00:00:00Z',
    },
    {
      user_id: 'task-heavy',
      full_name: 'Beta',
      avatar_url: '',
      department_id: null,
      department_name: 'Org',
      primary_role_name: 'Member',
      membership_status: 'active',
      total_credit: 4,
      credits_earned: 4,
      credits_deducted: 0,
      attendance_points_balance: 1,
      overall_score: 5,
      approved_tasks_count: 4,
      earliest_achievement: '2026-06-05T00:00:00Z',
    },
  ]);
  assert.equal(tied[0]?.user_id, 'task-heavy');
});

test('Account Restriction & Self-Service Deletion: expires temporary restrictions, blocks super_admin self-delete, permits member self-delete', async () => {
  const pastIso = new Date(Date.now() - 3600_000).toISOString();
  const futureIso = new Date(Date.now() + 3600_000).toISOString();

  const expiredRestriction = deriveAccountStatusState({
    profile: {
      id: 'u-temp',
      restriction_status: 'temporarily_restricted',
      restriction_expires_at: pastIso,
      email_verified: true,
    },
    systemRole: 'member',
    membership: { member_code: 'ORV-2026-0001', status: 'active' },
  });
  assert.equal(expiredRestriction.restrictionStatus, 'normal');

  const activeRestriction = deriveAccountStatusState({
    profile: {
      id: 'u-temp2',
      restriction_status: 'temporarily_restricted',
      restriction_expires_at: futureIso,
      restriction_reason: 'Under review',
      email_verified: true,
    },
    systemRole: 'member',
    membership: { member_code: 'ORV-2026-0002', status: 'active' },
  });
  assert.equal(activeRestriction.restrictionStatus, 'temporarily_restricted');
  assert.equal(activeRestriction.restrictionReason, 'Under review');

  const { client } = createMasterMockSupabase({
    profiles: [
      { id: 'sa-1', full_name: 'Root Admin', email: 'sa@oriva.org', email_verified: true },
      { id: 'mem-1', full_name: 'Regular Member', email: 'mem@oriva.org', email_verified: true },
    ],
    user_roles: [
      { user_id: 'sa-1', role: 'super_admin' },
      { user_id: 'mem-1', role: 'member' },
    ],
    memberships: [{ id: 'm1', user_id: 'mem-1', member_code: 'ORV-2026-0010', status: 'active' }],
  });

  const saImpact = await inspectAccountDeletionImpact(client, 'sa-1', 'sa-1', {
    allowSelfService: true,
  });
  assert.equal(saImpact.canDelete, false);
  assert.ok(saImpact.blockers.some((b) => /Super Admin/i.test(b)));

  const memImpact = await inspectAccountDeletionImpact(client, 'mem-1', 'mem-1', {
    allowSelfService: true,
  });
  assert.equal(memImpact.canDelete, true);

  const auditClass = classifyAuditEvent({
    action: 'attendance_points_processed',
    entityType: 'attendance_point_ledger',
  });
  assert.equal(auditClass.logCategory, 'security');
});
