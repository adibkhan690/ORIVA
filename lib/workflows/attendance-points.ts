import type { SupabaseClient } from '@supabase/supabase-js';
import { createNotification } from '@/lib/notifications/server-notifications';
import type {
  AttendancePointEntryType,
  AttendanceSessionLifecycleStatus,
  AttendanceStatus,
} from '@/lib/types';

export const ATTENDANCE_POINT_VALUES: Record<AttendanceStatus, number> = {
  present: 1,
  late: 0.5,
  absent: -1,
  excused: 0,
  not_recorded: 0,
};

export const DEFAULT_ATTENDANCE_SESSION_DURATION_MS = 2 * 60 * 60 * 1000;

export function roundAttendancePoints(value: number): number {
  return Math.round(value * 100) / 100;
}

export function getAttendancePointDelta(
  status: AttendanceStatus | string,
  isOnApprovedLeave = false
): number {
  if (isOnApprovedLeave) return 0;
  return ATTENDANCE_POINT_VALUES[status as AttendanceStatus] ?? 0;
}

export function formatPointDelta(value: number): string {
  const rounded = roundAttendancePoints(value);
  if (rounded > 0) return `+${rounded}`;
  return String(rounded);
}

export function getEffectiveSessionEndIso(session: {
  session_date: string;
  end_date?: string | null;
}): string {
  const startMs = new Date(session.session_date).getTime();
  if (session.end_date) {
    const endMs = new Date(session.end_date).getTime();
    if (!Number.isNaN(endMs) && (Number.isNaN(startMs) || endMs >= startMs)) {
      return new Date(endMs).toISOString();
    }
  }
  if (!Number.isNaN(startMs)) {
    return new Date(startMs + DEFAULT_ATTENDANCE_SESSION_DURATION_MS).toISOString();
  }
  return new Date().toISOString();
}

export function deriveAttendanceSessionLifecycle(
  session: {
    session_date: string;
    end_date?: string | null;
    finalized_at?: string | null;
    points_processed_at?: string | null;
  },
  nowMs = Date.now()
): AttendanceSessionLifecycleStatus {
  if (session.points_processed_at) return 'points_processed';
  if (session.finalized_at) return 'finalized';

  const startMs = new Date(session.session_date).getTime();
  const endMs = new Date(getEffectiveSessionEndIso(session)).getTime();

  if (!Number.isNaN(startMs) && nowMs < startMs) {
    return 'scheduled';
  }
  if (!Number.isNaN(endMs) && nowMs < endMs) {
    return 'in_progress';
  }
  return 'ended_pending_finalization';
}

export function canFinalizeOrProcessAttendanceSession(
  session: {
    session_date: string;
    end_date?: string | null;
    finalized_at?: string | null;
    points_processed_at?: string | null;
  },
  nowMs = Date.now()
): {
  allowed: boolean;
  lifecycle: AttendanceSessionLifecycleStatus;
  effectiveEndIso: string;
  reason?: string;
} {
  const effectiveEndIso = getEffectiveSessionEndIso(session);
  const lifecycle = deriveAttendanceSessionLifecycle(session, nowMs);

  if (lifecycle === 'scheduled') {
    return {
      allowed: false,
      lifecycle,
      effectiveEndIso,
      reason:
        'This attendance session has not started yet. Attendance finalization and point processing are permitted only after the session has ended.',
    };
  }

  if (lifecycle === 'in_progress') {
    return {
      allowed: false,
      lifecycle,
      effectiveEndIso,
      reason:
        'This attendance session is still in progress. Wait for the scheduled end time or end the session early before finalizing and processing attendance points.',
    };
  }

  return {
    allowed: true,
    lifecycle,
    effectiveEndIso,
  };
}

export async function recordAttendancePointEntry(
  supabase: SupabaseClient,
  params: {
    userId: string;
    sessionId?: string | null;
    attendanceRecordId?: string | null;
    entryType: AttendancePointEntryType;
    attendanceStatus: AttendanceStatus | string;
    delta: number;
    reason: string;
    actorUserId: string | null;
    actorEmail: string;
    idempotencyKey?: string;
  }
): Promise<{
  inserted: boolean;
  duplicate: boolean;
  migrationPending?: boolean;
  error?: string;
}> {
  const roundedDelta = roundAttendancePoints(params.delta);
  if (!roundedDelta || Math.abs(roundedDelta) < 0.001) {
    return { inserted: false, duplicate: false, error: 'Attendance point delta must be non-zero.' };
  }

  const { error } = await supabase.from('attendance_point_ledger').insert({
    user_id: params.userId,
    session_id: params.sessionId || null,
    attendance_record_id: params.attendanceRecordId || null,
    entry_type: params.entryType,
    attendance_status: params.attendanceStatus || '',
    delta: roundedDelta,
    reason: params.reason,
    actor_user_id: params.actorUserId,
    actor_email: params.actorEmail,
    idempotency_key: params.idempotencyKey || null,
  });

  if (error) {
    if (error.code === '42P01') {
      return {
        inserted: false,
        duplicate: false,
        migrationPending: true,
        error: 'Attendance point ledger table requires database migration 0009.',
      };
    }
    if (error.code === '23505') {
      return { inserted: false, duplicate: true };
    }
    return { inserted: false, duplicate: false, error: error.message };
  }

  return { inserted: true, duplicate: false };
}

export interface ReconcileSessionPointsResult {
  processedCount: number;
  insertedCount: number;
  totalDelta: number;
  affectedUserIds: string[];
  migrationPending: boolean;
}

export async function reconcileSessionAttendancePoints(
  supabase: SupabaseClient,
  params: {
    sessionId: string;
    sessionTitle?: string;
    actorUserId: string | null;
    actorEmail: string;
    notifyMembers?: boolean;
  }
): Promise<ReconcileSessionPointsResult> {
  let resolvedTitle = params.sessionTitle || 'Attendance Session';
  if (!params.sessionTitle) {
    const { data: sessionRow } = await supabase
      .from('attendance_sessions')
      .select('id, title')
      .eq('id', params.sessionId)
      .maybeSingle();
    if (sessionRow?.title) resolvedTitle = sessionRow.title;
  }

  const [{ data: records }, ledgerRes] = await Promise.all([
    supabase
      .from('attendance_records')
      .select('id, user_id, status, is_on_approved_leave')
      .eq('session_id', params.sessionId),
    supabase
      .from('attendance_point_ledger')
      .select('user_id, delta')
      .eq('session_id', params.sessionId),
  ]);

  if (ledgerRes.error?.code === '42P01') {
    return {
      processedCount: 0,
      insertedCount: 0,
      totalDelta: 0,
      affectedUserIds: [],
      migrationPending: true,
    };
  }

  const existingByUser = new Map<string, { net: number; count: number }>();
  for (const row of ledgerRes.data || []) {
    if (!row.user_id) continue;
    const prev = existingByUser.get(row.user_id) || { net: 0, count: 0 };
    prev.net = roundAttendancePoints(prev.net + Number(row.delta || 0));
    prev.count += 1;
    existingByUser.set(row.user_id, prev);
  }

  let insertedCount = 0;
  let totalDelta = 0;
  const affectedUserIds: string[] = [];

  for (const rec of records || []) {
    const existing = existingByUser.get(rec.user_id) || { net: 0, count: 0 };
    const desired = getAttendancePointDelta(rec.status, Boolean(rec.is_on_approved_leave));
    const diff = roundAttendancePoints(desired - existing.net);

    if (Math.abs(diff) < 0.001) {
      continue;
    }

    let entryType: AttendancePointEntryType;
    if (existing.count === 0) {
      entryType = diff > 0 ? 'earned' : 'deducted';
    } else if (desired === 0) {
      entryType = 'reversal';
    } else {
      entryType = 'adjustment';
    }

    const idempotencyKey =
      existing.count === 0
        ? `att_init:${params.sessionId}:${rec.user_id}`
        : `att_adj:${params.sessionId}:${rec.user_id}:${desired}:${existing.count}`;

    const reason =
      existing.count === 0
        ? rec.is_on_approved_leave
          ? `Approved leave / excused for "${resolvedTitle}" (0 points)`
          : `Attendance marked "${rec.status}" for "${resolvedTitle}" (${formatPointDelta(diff)} pts)`
        : `Post-finalization attendance update ("${rec.status}") for "${resolvedTitle}" (net adjustment ${formatPointDelta(diff)} pts)`;

    const insertRes = await recordAttendancePointEntry(supabase, {
      userId: rec.user_id,
      sessionId: params.sessionId,
      attendanceRecordId: rec.id,
      entryType,
      attendanceStatus: rec.status,
      delta: diff,
      reason,
      actorUserId: params.actorUserId,
      actorEmail: params.actorEmail,
      idempotencyKey,
    });

    if (insertRes.migrationPending) {
      return {
        processedCount: (records || []).length,
        insertedCount,
        totalDelta: roundAttendancePoints(totalDelta),
        affectedUserIds,
        migrationPending: true,
      };
    }

    if (insertRes.inserted) {
      insertedCount += 1;
      totalDelta = roundAttendancePoints(totalDelta + diff);
      affectedUserIds.push(rec.user_id);

      if (params.notifyMembers !== false) {
        await createNotification(supabase, {
          userId: rec.user_id,
          category: 'attendance',
          title: `Attendance Points ${diff > 0 ? 'Awarded' : 'Updated'} (${formatPointDelta(diff)})`,
          body: `${resolvedTitle}: recorded as ${rec.status.replace('_', ' ')} (${formatPointDelta(diff)} attendance points).`,
          actionHref: '/dashboard/leaderboard',
        });
      }
    }
  }

  return {
    processedCount: (records || []).length,
    insertedCount,
    totalDelta: roundAttendancePoints(totalDelta),
    affectedUserIds,
    migrationPending: false,
  };
}
