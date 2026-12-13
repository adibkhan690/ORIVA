import { NextRequest, NextResponse } from 'next/server';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { runAutomatedReminders } from '@/lib/reminders/engine';

async function authorizeCronOrSuperAdmin(req: NextRequest) {
  const authHeader = req.headers.get('authorization') || '';
  const cronSecret = process.env.CRON_SECRET || '';

  if (cronSecret && authHeader === `Bearer ${cronSecret}`) {
    return { mode: 'cron' as const, uid: null, email: 'cron@oriva.system' };
  }

  // Otherwise require authenticated Super Admin token
  const ctx = await requireAuth(req, { allowedRoles: ['super_admin'] });
  return { mode: 'super_admin' as const, uid: ctx.firebaseUser.uid, email: ctx.firebaseUser.email };
}

export async function GET(req: NextRequest) {
  try {
    const actor = await authorizeCronOrSuperAdmin(req);
    const dryRun = req.nextUrl.searchParams.get('dryRun') === 'true';
    const supabase = getSupabaseAdminClient();
    const result = await runAutomatedReminders(supabase, {
      dryRun,
      triggeredBy: actor.mode,
      actorEmail: actor.email,
    });

    await writeAuditLog({
      actorUserId: actor.uid,
      actorEmail: actor.email,
      action: dryRun ? 'automated_reminders_dry_run' : 'automated_reminders_executed',
      entityType: 'reminder_logs',
      entityId: actor.mode,
      metadata: result,
    });

    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to execute reminder scan.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  return GET(req);
}
