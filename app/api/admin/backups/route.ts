import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import {
  DEFAULT_BACKUP_FRESHNESS_THRESHOLDS,
  evaluateBackupVerificationRecords,
  type BackupVerificationRecord,
} from '@/lib/integrations/backups';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const createVerificationSchema = z.object({
  verificationType: z.enum(['db_backup', 'storage_backup', 'restore_drill']),
  verifiedAt: z.string().refine((val) => !Number.isNaN(Date.parse(val)), {
    message: 'Provide a valid verification date and time.',
  }),
  backupReference: z
    .string()
    .trim()
    .min(3, 'Provide a backup ID, snapshot reference, or evidence link (at least 3 characters).')
    .max(240),
  scope: z
    .string()
    .trim()
    .min(2, 'Specify the backup or restore scope (e.g., PostgreSQL production, Storage buckets).')
    .max(240),
  result: z.enum(['succeeded', 'failed']),
  notes: z
    .string()
    .trim()
    .min(5, 'Provide verification notes summarizing how this was confirmed (at least 5 characters).')
    .max(2000),
});

/**
 * GET /api/admin/backups
 * Strictly Super Admin-only. Returns immutable backup/restore verification history
 * and evaluated freshness status per verification type.
 */
export async function GET(req: NextRequest) {
  try {
    await requireAuth(req, { requireSuperAdmin: true });
    const supabase = getSupabaseAdminClient();

    const { data, error } = await supabase
      .from('system_backup_verifications')
      .select(
        'id, verification_type, verified_at, verified_by, verified_by_email, backup_reference, scope, result, notes, created_at'
      )
      .order('verified_at', { ascending: false })
      .limit(100);

    if (error) {
      if (error.code === '42P01') {
        return NextResponse.json({
          migrationPending: true,
          records: [],
          report: evaluateBackupVerificationRecords([]),
          thresholds: DEFAULT_BACKUP_FRESHNESS_THRESHOLDS,
        });
      }
      return NextResponse.json({ error: 'Unable to load backup verification history.' }, { status: 500 });
    }

    const records = (data || []) as BackupVerificationRecord[];
    return NextResponse.json({
      migrationPending: false,
      records,
      report: evaluateBackupVerificationRecords(records),
      thresholds: DEFAULT_BACKUP_FRESHNESS_THRESHOLDS,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error loading backup verifications.' }, { status: 500 });
  }
}

/**
 * POST /api/admin/backups
 * Strictly Super Admin-only. Appends an immutable verification record with
 * server-derived actor identity and mandatory evidence reference and notes.
 */
export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, { requireSuperAdmin: true });
    const body = await req.json();
    const parsed = createVerificationSchema.safeParse(body);
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message || 'Invalid backup verification payload.';
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    const verifiedMs = Date.parse(parsed.data.verifiedAt);
    const maxAllowedMs = Date.now() + 5 * 60 * 1000;
    if (verifiedMs > maxAllowedMs) {
      return NextResponse.json(
        { error: 'Verification timestamp cannot be in the future.' },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const verifiedAtIso = new Date(verifiedMs).toISOString();

    const { data: created, error } = await supabase
      .from('system_backup_verifications')
      .insert({
        verification_type: parsed.data.verificationType,
        verified_at: verifiedAtIso,
        verified_by: ctx.firebaseUser.uid,
        verified_by_email: ctx.firebaseUser.email || '',
        backup_reference: parsed.data.backupReference,
        scope: parsed.data.scope,
        result: parsed.data.result,
        notes: parsed.data.notes,
      })
      .select(
        'id, verification_type, verified_at, verified_by, verified_by_email, backup_reference, scope, result, notes, created_at'
      )
      .single();

    if (error || !created) {
      if (error?.code === '42P01') {
        return NextResponse.json(
          { error: 'Apply migration 0012_oriva_backup_verifications.sql before recording verifications.' },
          { status: 503 }
        );
      }
      return NextResponse.json({ error: 'Unable to save verification record.' }, { status: 500 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'backup_verification_recorded',
      entityType: 'system_backup_verifications',
      entityId: created.id,
      logCategory: 'security',
      metadata: {
        verification_type: created.verification_type,
        result: created.result,
        backup_reference: created.backup_reference,
        scope: created.scope,
        verified_at: created.verified_at,
      },
    });

    return NextResponse.json({ record: created }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error saving verification record.' }, { status: 500 });
  }
}
