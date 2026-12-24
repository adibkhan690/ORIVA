import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedCronHeader } from '@/lib/auth/cron-auth';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { processPendingBackgroundJobs } from '@/lib/jobs/queue';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

async function authorizeCronOrSuperAdmin(req: NextRequest) {
  if (isAuthorizedCronHeader(req.headers.get('authorization'))) {
    return { mode: 'cron' as const, uid: null, email: 'cron@oriva.system' };
  }
  const ctx = await requireAuth(req, { requireSuperAdmin: true });
  return {
    mode: 'super_admin' as const,
    uid: ctx.firebaseUser.uid,
    email: ctx.firebaseUser.email,
  };
}

/**
 * GET /api/cron/jobs (Vercel Cron) or POST /api/cron/jobs (Super Admin manual trigger)
 * Processes pending and retry-eligible background jobs with exponential backoff.
 */
async function handleJobRun(req: NextRequest) {
  try {
    const actor = await authorizeCronOrSuperAdmin(req);
    const supabase = getSupabaseAdminClient();
    const result = await processPendingBackgroundJobs(supabase, 25);

    await writeAuditLog({
      actorUserId: actor.uid,
      actorEmail: actor.email,
      action: 'background_jobs_processed',
      entityType: 'background_jobs',
      entityId: actor.mode,
      metadata: result,
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('Background jobs trigger error:', err);
    return NextResponse.json({ error: 'Unable to process background jobs.' }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  return handleJobRun(req);
}

export async function POST(req: NextRequest) {
  return handleJobRun(req);
}
