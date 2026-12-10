import { NextRequest, NextResponse } from 'next/server';
import { executeAuditCleanup } from '@/lib/audit/retention';
import { AuthError, requireAuth } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

async function authorizeCronOrSuperAdmin(req: NextRequest) {
  const authHeader = req.headers.get('authorization') || '';
  const cronSecret = process.env.CRON_SECRET || '';

  if (cronSecret && authHeader === `Bearer ${cronSecret}`) {
    return { mode: 'cron' as const, uid: null, email: 'cron@oriva.system' };
  }

  // Fallback to strictly verified Super Admin session for manual triggers; missing/invalid headers return 401
  const ctx = await requireAuth(req, { requireSuperAdmin: true });
  return {
    mode: 'super_admin' as const,
    uid: ctx.firebaseUser.uid,
    email: ctx.firebaseUser.email,
  };
}

export async function GET(req: NextRequest) {
  try {
    const actor = await authorizeCronOrSuperAdmin(req);
    const supabase = getSupabaseAdminClient();
    const result = await executeAuditCleanup(supabase, actor);
    const statusCode = result.status === 'failed' ? 500 : 200;
    return NextResponse.json(result, { status: statusCode });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: 'Unable to execute scheduled audit cleanup.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  return GET(req);
}
