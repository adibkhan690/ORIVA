import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  AuthError,
  logUnauthorizedAccess,
  requireAuth,
  writeAuditLog,
} from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { createNotification } from '@/lib/notifications/server-notifications';
import { recordAttendancePointEntry } from '@/lib/workflows/attendance-points';
import { buildLeaderboardSnapshot, recordTaskCreditEntry } from '@/lib/workflows/circulars-credits';

const manualAdjustSchema = z.object({
  targetUserId: z.string().min(1),
  ledgerType: z.enum(['task', 'attendance']).optional().default('task'),
  delta: z.coerce.number().min(-10).max(10).refine((v) => v !== 0, 'Delta cannot be 0'),
  reason: z.string().min(3).max(500),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const allowedRoles = new Set(['member', 'department_head', 'administrator', 'super_admin']);
    if (!allowedRoles.has(ctx.role) || !ctx.hasPermission('leaderboard.view')) {
      return NextResponse.json(
        { error: 'ORIVA Performance Leaderboard is restricted to organizational members.' },
        { status: 403 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const departmentId = req.nextUrl.searchParams.get('departmentId') || undefined;
    const roleId = req.nextUrl.searchParams.get('roleId') || undefined;
    const rawPeriod = req.nextUrl.searchParams.get('period') || 'all';
    const period: 'all' | '30d' | '90d' =
      rawPeriod === '30d' || rawPeriod === '90d' ? rawPeriod : 'all';
    const includeOnLeave = req.nextUrl.searchParams.get('includeOnLeave') !== 'false';

    const [rows, { data: depts }, { data: roles }, { data: myLedger }, myAttLedgerRes] =
      await Promise.all([
        buildLeaderboardSnapshot(supabase, {
          departmentId,
          roleId,
          period,
          includeOnLeave,
        }),
        supabase.from('departments').select('id, name, slug').eq('status', 'active').order('name'),
        supabase.from('roles').select('id, name, slug').eq('status', 'active').order('name'),
        supabase
          .from('task_credit_ledger')
          .select('*, task:tasks(id, title)')
          .eq('user_id', ctx.firebaseUser.uid)
          .order('created_at', { ascending: false })
          .limit(40),
        (async () => {
          try {
            return await supabase
              .from('attendance_point_ledger')
              .select('*, session:attendance_sessions(id, title, session_date)')
              .eq('user_id', ctx.firebaseUser.uid)
              .order('created_at', { ascending: false })
              .limit(40);
          } catch {
            return { data: [], error: { code: '42P01' } };
          }
        })(),
      ]);

    const attendancePointsMigrationPending = myAttLedgerRes.error?.code === '42P01';
    const myAttendanceLedger = attendancePointsMigrationPending ? [] : myAttLedgerRes.data || [];

    const myRank = rows.find((r) => r.user_id === ctx.firebaseUser.uid) || null;
    const canAdjustCredits =
      ctx.role === 'super_admin' ||
      ctx.hasPermission('leaderboard.edit') ||
      ctx.hasPermission('leaderboard.manage');

    return NextResponse.json({
      rows,
      myRank,
      myLedger: myLedger || [],
      myAttendanceLedger,
      attendancePointsMigrationPending,
      departments: depts || [],
      roles: roles || [],
      canAdjustCredits,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const canAdjust =
      ctx.role === 'super_admin' ||
      ctx.hasPermission('leaderboard.edit') ||
      ctx.hasPermission('leaderboard.manage');

    if (!canAdjust) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/leaderboard (POST)',
        reason: 'Missing leaderboard credit adjustment permission',
      });
      return NextResponse.json(
        { error: 'Only Super Admin or authorized managers may manually adjust standings.' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const parsed = manualAdjustSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Provide a valid non-zero credit/point delta and reason.' },
        { status: 400 }
      );
    }

    const { targetUserId, ledgerType, delta, reason } = parsed.data;
    if (targetUserId === ctx.firebaseUser.uid) {
      return NextResponse.json(
        { error: 'Self-modification of leaderboard scores is prohibited.' },
        { status: 403 }
      );
    }

    if (ledgerType === 'task' && !Number.isInteger(delta)) {
      return NextResponse.json(
        { error: 'Task credit adjustments must use whole integer deltas.' },
        { status: 400 }
      );
    }

    if (ledgerType === 'attendance' && Math.round(delta * 2) !== delta * 2) {
      return NextResponse.json(
        { error: 'Attendance point adjustments must be in 0.5-point increments.' },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();

    if (ledgerType === 'attendance') {
      const attRes = await recordAttendancePointEntry(supabase, {
        userId: targetUserId,
        entryType: 'manual_adjustment',
        attendanceStatus: 'manual',
        delta,
        reason: reason.trim(),
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
      });

      if (!attRes.inserted) {
        return NextResponse.json(
          { error: attRes.error || 'Failed to record attendance point adjustment.' },
          { status: attRes.migrationPending ? 503 : 500 }
        );
      }

      await createNotification(supabase, {
        userId: targetUserId,
        category: 'attendance',
        title: `Attendance Point Adjustment (${delta > 0 ? `+${delta}` : delta})`,
        body: `Administration adjusted your attendance point balance (${delta > 0 ? `+${delta}` : delta}): ${reason.trim()}`,
        actionHref: '/dashboard/leaderboard',
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'leaderboard_manual_attendance_point_adjustment',
        entityType: 'attendance_point_ledger',
        entityId: targetUserId,
        logCategory: 'security',
        metadata: { targetUserId, delta, reason: reason.trim() },
      });

      return NextResponse.json({ adjusted: true, ledgerType: 'attendance' });
    }

    const res = await recordTaskCreditEntry(supabase, {
      userId: targetUserId,
      entryType: 'manual_adjustment',
      delta,
      reason: reason.trim(),
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
    });

    if (!res.inserted) {
      return NextResponse.json({ error: res.error || 'Failed to record credit adjustment.' }, { status: 500 });
    }

    await createNotification(supabase, {
      userId: targetUserId,
      category: 'task',
      title: `Task Credit Adjustment (${delta > 0 ? `+${delta}` : delta})`,
      body: `Administration adjusted your task credit balance (${delta > 0 ? `+${delta}` : delta}): ${reason.trim()}`,
      actionHref: '/dashboard/leaderboard',
    });

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'leaderboard_manual_credit_adjustment',
      entityType: 'task_credit_ledger',
      entityId: targetUserId,
      logCategory: 'security',
      metadata: { targetUserId, delta, reason: reason.trim() },
    });

    return NextResponse.json({ adjusted: true, ledgerType: 'task' });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
