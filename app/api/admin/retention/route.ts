import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import {
  approveDeletionRequest,
  createDeletionRequest,
  executeDueDeletions,
  inspectDeletionImpact,
  RetentionGovernanceError,
  toggleDeletionLegalHold,
} from '@/lib/retention/deletion-lifecycle';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const entityTypes = [
  'user_account',
  'membership',
  'department',
  'event',
  'document',
  'guest_customer',
  'support_request',
  'order',
] as const;

const retentionActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('inspect_impact'),
    entityType: z.enum(entityTypes),
    entityId: z.string().min(1).max(160),
  }),
  z.object({
    action: z.literal('create_request'),
    entityType: z.enum(entityTypes),
    entityId: z.string().min(1).max(160),
    actionMode: z.enum(['archive', 'soft_delete', 'anonymize', 'purge']).default('anonymize'),
    reason: z.string().min(5).max(1000),
    gracePeriodDays: z.number().int().min(0).max(365).optional(),
  }),
  z.object({
    action: z.literal('toggle_legal_hold'),
    requestId: z.string().uuid(),
    legalHold: z.boolean(),
    legalHoldReason: z.string().max(500).optional().default(''),
  }),
  z.object({
    action: z.literal('approve_request'),
    requestId: z.string().uuid(),
    executeNow: z.boolean().optional().default(true),
  }),
  z.object({
    action: z.literal('cancel_request'),
    requestId: z.string().uuid(),
  }),
  z.object({
    action: z.literal('execute_due_now'),
    dryRun: z.boolean().optional().default(false),
  }),
]);

export async function GET(req: NextRequest) {
  try {
    await requireAuth(req, { requireSuperAdmin: true });
    const supabase = getSupabaseAdminClient();

    const inspectType = req.nextUrl.searchParams.get('inspectType');
    const inspectId = req.nextUrl.searchParams.get('inspectId');

    const [requestsRes, policyRes, impact] = await Promise.all([
      supabase
        .from('deletion_requests')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100),
      supabase
        .from('platform_settings')
        .select('value')
        .eq('key', 'deletion_retention_policy')
        .maybeSingle(),
      inspectType &&
      inspectId &&
      (entityTypes as readonly string[]).includes(inspectType)
        ? inspectDeletionImpact(supabase, {
            entityType: inspectType as (typeof entityTypes)[number],
            entityId: inspectId,
          })
        : Promise.resolve(null),
    ]);

    return NextResponse.json({
      requests: requestsRes.error ? [] : requestsRes.data || [],
      policy: policyRes.data?.value || {
        gracePeriodDays: 30,
        protectFinancialRecords: true,
        protectLegalHoldRecords: true,
      },
      impact,
      migrationPending: requestsRes.error?.code === '42P01',
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to load retention queue.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, { requireSuperAdmin: true });
    const body = await req.json();
    const parsed = retentionActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid retention governance payload.' },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const payload = parsed.data;

    if (payload.action === 'inspect_impact') {
      const impact = await inspectDeletionImpact(supabase, {
        entityType: payload.entityType,
        entityId: payload.entityId,
      });
      return NextResponse.json({ impact });
    }

    if (payload.action === 'create_request') {
      const created = await createDeletionRequest(supabase, {
        entityType: payload.entityType,
        entityId: payload.entityId,
        actionMode: payload.actionMode,
        reason: payload.reason,
        gracePeriodDays: payload.gracePeriodDays,
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
      });
      return NextResponse.json({ request: created }, { status: 201 });
    }

    if (payload.action === 'toggle_legal_hold') {
      const updated = await toggleDeletionLegalHold(supabase, {
        requestId: payload.requestId,
        legalHold: payload.legalHold,
        legalHoldReason: payload.legalHoldReason,
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
      });
      return NextResponse.json({ request: updated });
    }

    if (payload.action === 'approve_request') {
      const updated = await approveDeletionRequest(supabase, {
        requestId: payload.requestId,
        executeNow: payload.executeNow,
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
      });
      return NextResponse.json({ request: updated });
    }

    if (payload.action === 'cancel_request') {
      const { data: existing } = await supabase
        .from('deletion_requests')
        .select('*')
        .eq('id', payload.requestId)
        .maybeSingle();

      if (!existing) {
        return NextResponse.json({ error: 'Deletion request not found.' }, { status: 404 });
      }
      if (['anonymized', 'permanently_purged'].includes(existing.lifecycle_status)) {
        return NextResponse.json(
          { error: 'Executed retention actions cannot be cancelled.' },
          { status: 400 }
        );
      }

      const { data: updated } = await supabase
        .from('deletion_requests')
        .update({
          lifecycle_status: 'active',
          legal_hold: false,
          execution_note: `Cancelled by ${ctx.firebaseUser.email}`,
        })
        .eq('id', payload.requestId)
        .select('*')
        .single();

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'deletion_request_cancelled',
        entityType: 'deletion_requests',
        entityId: payload.requestId,
        logCategory: 'security',
      });

      return NextResponse.json({ request: updated });
    }

    const result = await executeDueDeletions(supabase, {
      dryRun: payload.dryRun,
      actorEmail: ctx.firebaseUser.email,
    });
    return NextResponse.json({ result });
  } catch (err) {
    if (err instanceof AuthError || err instanceof RetentionGovernanceError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Retention governance error.' }, { status: 500 });
  }
}
