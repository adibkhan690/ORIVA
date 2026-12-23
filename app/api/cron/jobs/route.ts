import { NextRequest, NextResponse } from 'next/server';
import { isAuthorizedCronHeader } from '@/lib/auth/cron-auth';
import { AuthError, requireAuth } from '@/lib/auth/server-auth';
import { processPendingBackgroundJobs } from '@/lib/jobs/queue';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

async function authorizeCronOrSuperAdmin(req: NextRequest): Promise<boolean> {
  if (isAuthorizedCronHeader(req.headers.get('authorization'))) {
    return true;
  }
  try {
    await requireAuth(req, { requireSuperAdmin: true });
    return true;
  } catch (err) {
    if (err instanceof AuthError) return false;
    return false;
  }
}

/**
 * GET /api/cron/jobs (Vercel Cron) or POST /api/cron/jobs (Super Admin manual trigger)
 * Processes pending and retry-eligible background jobs with exponential backoff.
 */
export async function GET(req: NextRequest) {
  const allowed = await authorizeCronOrSuperAdmin(req);
  if (!allowed) {
    return NextResponse.json({ error: 'Unauthorized background job trigger.' }, { status: 401 });
  }
  const supabase = getSupabaseAdminClient();
  const result = await processPendingBackgroundJobs(supabase, 25);
  return NextResponse.json({ ok: true, ...result });
}

export async function POST(req: NextRequest) {
  const allowed = await authorizeCronOrSuperAdmin(req);
  if (!allowed) {
    return NextResponse.json({ error: 'Unauthorized background job trigger.' }, { status: 401 });
  }
  const supabase = getSupabaseAdminClient();
  const result = await processPendingBackgroundJobs(supabase, 25);
  return NextResponse.json({ ok: true, ...result });
}
