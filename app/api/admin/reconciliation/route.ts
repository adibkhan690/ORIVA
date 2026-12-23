import { NextRequest, NextResponse } from 'next/server';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { runDataReconciliationCheck } from '@/lib/workflows/reconciliation';

/**
 * GET /api/admin/reconciliation — Super Admin-only recent reconciliation runs.
 * POST /api/admin/reconciliation — Execute a safe, idempotent reconciliation scan.
 */
export async function GET(req: NextRequest) {
  try {
    await requireAuth(req, { requireSuperAdmin: true });
    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase
      .from('reconciliation_runs')
      .select('*')
      .order('started_at', { ascending: false })
      .limit(20);

    if (error) {
      return NextResponse.json({ runs: [], migrationPending: true });
    }
    return NextResponse.json({ runs: data || [], migrationPending: false });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to load reconciliation history.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, { requireSuperAdmin: true });
    const supabase = getSupabaseAdminClient();
    const startedAt = new Date().toISOString();
    const report = await runDataReconciliationCheck(supabase);
    const completedAt = new Date().toISOString();

    // Persist run record if migration 0011 is applied
    await supabase
      .from('reconciliation_runs')
      .insert({
        triggered_by: 'manual_super_admin',
        actor_email: ctx.firebaseUser.email,
        status: 'completed',
        discrepancies_count: report.discrepanciesCount,
        summary: report.summary,
        findings: report.findings,
        started_at: startedAt,
        completed_at: completedAt,
      })
      .then(() => undefined, () => undefined);

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'reconciliation_scan_executed',
      entityType: 'reconciliation_runs',
      entityId: startedAt,
      logCategory: 'security',
      metadata: { discrepanciesCount: report.discrepanciesCount, summary: report.summary },
    });

    return NextResponse.json({ report });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('Reconciliation scan error:', err);
    return NextResponse.json({ error: 'Reconciliation scan failed.' }, { status: 500 });
  }
}
