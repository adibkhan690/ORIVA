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
import { buildLeaderboardSnapshot, recordTaskCreditEntry } from '@/lib/workflows/circulars-credits';

const manualAdjustSchema = z.object({
  targetUserId: z.string().min(1),
  delta: z.coerce.number().int().min(-10).max(10).refine((v) => v !== 0, 'Delta cannot be 0'),
  reason: z.string().min(3).max(500),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const allowedRoles = new Set(['member', 'department_head', 'administrator', 'super_admin']);
    if (!allowedRoles.has(ctx.role) || !ctx.hasPermission('leaderboard.view')) {
      return NextResponse.json(
        { error: 'Task Credit Leaderboard is restricted to organizational members.' },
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

    const [rows, { data: depts }, { data: roles }, { data: myLedger }] = await Promise.all([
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
    ]);

    const myRank = rows.find((r) => r.user_id === ctx.firebaseUser.uid) || null;
    const canAdjustCredits =
      ctx.role === 'super_admin' ||
      ctx.hasPermission('leaderboard.edit') ||
      ctx.hasPermission('leaderboard.manage');

    return NextResponse.json({
      rows,
      myRank,
      myLedger: myLedger || [],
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
        { error: 'Only Super Admin or authorized credit managers may manually adjust credits.' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const parsed = manualAdjustSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Provide a valid non-zero credit delta and reason.' },
        { status: 400 }
      );
    }

    const { targetUserId, delta, reason } = parsed.data;
    if (targetUserId === ctx.firebaseUser.uid) {
      return NextResponse.json(
        { error: 'Self-credit modification is prohibited.' },
        { status: 403 }
      );
    }

    const supabase = getSupabaseAdminClient();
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

    return NextResponse.json({ adjusted: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
