import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  executeAuditCleanup,
  loadRetentionPolicy,
  normalizeRetentionPolicy,
} from '@/lib/audit/retention';
import {
  AuthError,
  classifyAuditEvent,
  logUnauthorizedAccess,
  requireAuth,
  writeAuditLog,
} from '@/lib/auth/server-auth';
import { paginateItems } from '@/lib/department-directory';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import type { AuditLogCategory, AuditLogRecord, AuditOutcome } from '@/lib/types';

const auditActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('toggle_investigation_hold'),
    logId: z.string().uuid(),
    underInvestigation: z.boolean(),
    reason: z.string().max(400).optional().default(''),
  }),
  z.object({
    action: z.literal('update_retention_policy'),
    operationalRetentionDays: z.number().int().min(1).max(365),
    securityRetentionDays: z.number().int().min(90).max(3650),
    batchSize: z.number().int().min(50).max(2000).optional().default(500),
  }),
  z.object({
    action: z.literal('run_cleanup_now'),
  }),
]);

function normalizeAuditLogRow(row: Record<string, unknown>): AuditLogRecord {
  const metadata =
    row.metadata && typeof row.metadata === 'object'
      ? (row.metadata as Record<string, unknown>)
      : {};
  const action = String(row.action || '');
  const entityType = String(row.entity_type || '');
  const rawOutcome = (row.outcome || metadata._outcome || 'success') as AuditOutcome;
  const classified = classifyAuditEvent({
    action,
    entityType,
    outcome: rawOutcome,
  });

  return {
    id: String(row.id || ''),
    actor_user_id: (row.actor_user_id as string) || null,
    actor_email: String(row.actor_email || 'System'),
    action,
    entity_type: entityType,
    entity_id: String(row.entity_id || ''),
    metadata,
    log_category:
      (row.log_category as AuditLogCategory) ||
      (metadata._log_category as AuditLogCategory) ||
      classified.logCategory,
    outcome: rawOutcome,
    is_financial_protected:
      row.is_financial_protected !== undefined
        ? Boolean(row.is_financial_protected)
        : classified.isFinancialProtected,
    under_investigation: Boolean(row.under_investigation),
    retention_days:
      typeof row.retention_days === 'number' ? row.retention_days : classified.retentionDays,
    target_summary: String(row.target_summary || ''),
    created_at: String(row.created_at || ''),
  };
}

function escapeCsvCell(val: unknown): string {
  const str = String(val ?? '').replace(/\r?\n/g, ' ');
  if (str.includes(',') || str.includes('"')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, {
      requiredPermission: 'audit.view',
    });

    const isSuperAdmin = ctx.role === 'super_admin';
    const canExport = isSuperAdmin || ctx.hasPermission('audit.export');

    const { searchParams } = new URL(req.url);
    const page = Number(searchParams.get('page') || 1);
    const pageSize = Number(searchParams.get('pageSize') || 20);
    const category = searchParams.get('category') || 'all';
    const outcome = searchParams.get('outcome') || 'all';
    const entityType = searchParams.get('entityType') || 'all';
    const search = (searchParams.get('search') || '').trim().toLowerCase();
    const startDate = searchParams.get('startDate') || '';
    const endDate = searchParams.get('endDate') || '';
    const format = searchParams.get('format') || 'json';

    if (format === 'csv' && !canExport) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/admin/audit-logs (csv export)',
        reason: 'Missing audit.export permission',
      });
      return NextResponse.json(
        { error: 'Audit log export permission is required.' },
        { status: 403 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const nowIso = new Date().toISOString();
    const in48hIso = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();

    const [
      logsRes,
      retentionPolicy,
      cleanupRes,
      permHistoryRes,
      tempGrantsRes,
      suspensionsRes,
    ] = await Promise.all([
      supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(1000),
      loadRetentionPolicy(supabase),
      supabase
        .from('cleanup_execution_logs')
        .select('*')
        .order('executed_at', { ascending: false })
        .limit(10),
      supabase
        .from('permission_change_history')
        .select('id', { count: 'exact', head: true })
        .gte('created_at', sevenDaysAgo),
      supabase
        .from('temporary_permission_grants')
        .select('id, starts_at, expires_at')
        .is('revoked_at', null)
        .lte('starts_at', nowIso)
        .gte('expires_at', nowIso),
      supabase
        .from('membership_history')
        .select('id', { count: 'exact', head: true })
        .in('new_status', ['suspended', 'revoked'])
        .gte('created_at', sevenDaysAgo),
    ]);

    const migrationPending = Boolean(
      (cleanupRes.error && cleanupRes.error.code === '42P01') ||
        (permHistoryRes.error && permHistoryRes.error.code === '42P01')
    );

    const allLogs = (logsRes.data || []).map((row) =>
      normalizeAuditLogRow(row as Record<string, unknown>)
    );

    const entityTypes = Array.from(
      new Set(allLogs.map((l) => l.entity_type).filter(Boolean))
    ).sort();

    // Compute Security Monitor telemetry from authoritative DB records
    const activeGrants = (!tempGrantsRes.error && tempGrantsRes.data) || [];
    const expiringGrantsCount = activeGrants.filter(
      (g) => (g.expires_at as string) <= in48hIso
    ).length;

    const sevenDaysAgoMs = new Date(sevenDaysAgo).getTime();
    const recentLogs7d = allLogs.filter(
      (l) => new Date(l.created_at).getTime() >= sevenDaysAgoMs
    );

    const securityMonitor = {
      recentPermissionChangesCount: !permHistoryRes.error ? permHistoryRes.count || 0 : 0,
      activeTemporaryGrantsCount: activeGrants.length,
      expiringTemporaryGrantsCount: expiringGrantsCount,
      recentUnauthorizedCount: recentLogs7d.filter(
        (l) => l.outcome === 'denied' || l.action === 'unauthorized_access_attempt'
      ).length,
      recentFailureCount: recentLogs7d.filter((l) => l.outcome === 'failure').length,
      recentSuspensionsOrRevocationsCount: suspensionsRes.count || 0,
      totalProtectedFinancialLogs: allLogs.filter((l) => l.is_financial_protected).length,
      totalUnderInvestigationLogs: allLogs.filter((l) => l.under_investigation).length,
      lastCleanup:
        !cleanupRes.error && cleanupRes.data && cleanupRes.data.length > 0
          ? cleanupRes.data[0]
          : null,
    };

    const filtered = allLogs.filter((l) => {
      if (category !== 'all' && l.log_category !== category) return false;
      if (outcome !== 'all' && l.outcome !== outcome) return false;
      if (entityType !== 'all' && l.entity_type !== entityType) return false;
      if (startDate && l.created_at.slice(0, 10) < startDate) return false;
      if (endDate && l.created_at.slice(0, 10) > endDate) return false;
      if (!search) return true;
      return (
        l.action.toLowerCase().includes(search) ||
        l.actor_email.toLowerCase().includes(search) ||
        l.entity_type.toLowerCase().includes(search) ||
        l.entity_id.toLowerCase().includes(search) ||
        (l.target_summary || '').toLowerCase().includes(search) ||
        JSON.stringify(l.metadata || {}).toLowerCase().includes(search)
      );
    });

    if (format === 'csv') {
      const headers = [
        'Timestamp',
        'Category',
        'Outcome',
        'Actor',
        'Action',
        'Entity Type',
        'Entity ID',
        'Financial Protected',
        'Under Investigation',
        'Metadata',
      ];
      const lines = [
        headers.join(','),
        ...filtered.map((l) =>
          [
            escapeCsvCell(l.created_at),
            escapeCsvCell(l.log_category),
            escapeCsvCell(l.outcome),
            escapeCsvCell(l.actor_email),
            escapeCsvCell(l.action),
            escapeCsvCell(l.entity_type),
            escapeCsvCell(l.entity_id),
            escapeCsvCell(l.is_financial_protected ? 'YES' : 'NO'),
            escapeCsvCell(l.under_investigation ? 'YES' : 'NO'),
            escapeCsvCell(JSON.stringify(l.metadata || {})),
          ].join(',')
        ),
      ];
      return new NextResponse(lines.join('\n'), {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="oriva-audit-logs-${new Date().toISOString().slice(0, 10)}.csv"`,
        },
      });
    }

    const paged = paginateItems(filtered, page, pageSize);

    return NextResponse.json({
      logs: paged.items,
      pagination: {
        page: paged.page,
        pageSize: paged.pageSize,
        totalItems: paged.totalItems,
        totalPages: paged.totalPages,
      },
      entityTypes,
      retentionPolicy,
      cleanupLogs: !cleanupRes.error && cleanupRes.data ? cleanupRes.data : [],
      securityMonitor,
      canConfigure: isSuperAdmin,
      canExport,
      migrationPending,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to load audit logs.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, { requireSuperAdmin: true });

    const body = await req.json();
    const parsed = auditActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid audit governance request payload.' },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const payload = parsed.data;

    if (payload.action === 'toggle_investigation_hold') {
      const { error } = await supabase
        .from('audit_logs')
        .update({ under_investigation: payload.underInvestigation })
        .eq('id', payload.logId);

      if (error) {
        if (error.code === '42703') {
          return NextResponse.json(
            { error: 'Please apply migration 0005 before setting investigation holds.' },
            { status: 503 }
          );
        }
        return NextResponse.json({ error: 'Unable to update investigation hold.' }, { status: 400 });
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'audit_investigation_hold_updated',
        entityType: 'audit_logs',
        entityId: payload.logId,
        logCategory: 'security',
        underInvestigation: payload.underInvestigation,
        metadata: {
          under_investigation: payload.underInvestigation,
          reason: payload.reason,
        },
      });

      return NextResponse.json({ updated: true });
    }

    if (payload.action === 'update_retention_policy') {
      const normalized = normalizeRetentionPolicy({
        operationalRetentionDays: payload.operationalRetentionDays,
        securityRetentionDays: payload.securityRetentionDays,
        protectFinancialLogs: true,
        protectInvestigationLogs: true,
        batchSize: payload.batchSize,
      });

      await supabase.from('platform_settings').upsert(
        {
          key: 'audit_retention_policy',
          value: normalized,
          updated_by: ctx.firebaseUser.uid,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      );

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'audit_retention_policy_updated',
        entityType: 'platform_settings',
        entityId: 'audit_retention_policy',
        logCategory: 'security',
        metadata: { ...normalized },
      });

      return NextResponse.json({ retentionPolicy: normalized });
    }

    if (payload.action === 'run_cleanup_now') {
      const result = await executeAuditCleanup(supabase, {
        mode: 'super_admin',
        uid: ctx.firebaseUser.uid,
        email: ctx.firebaseUser.email,
      });
      return NextResponse.json(result, { status: result.status === 'failed' ? 500 : 200 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error updating audit settings.' }, { status: 500 });
  }
}
