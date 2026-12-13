import type { SupabaseClient } from '@supabase/supabase-js';
import { writeAuditLog } from '@/lib/auth/server-auth';
import type { DeletionLifecycleStatus, DeletionRequestRecord } from '@/lib/types';

export type RetentionEntityType = DeletionRequestRecord['entity_type'];
export type RetentionActionMode = DeletionRequestRecord['action_mode'];

export class RetentionGovernanceError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export interface DeletionImpactReport {
  entityType: RetentionEntityType;
  entityId: string;
  entityLabel: string;
  blockingFinancialRecords: number;
  legalHoldActive: boolean;
  dependencies: {
    ordersCount: number;
    paymentsCount: number;
    ticketsCount: number;
    tasksCount: number;
    headedDepartmentsCount: number;
    hasActiveMembership: boolean;
    activeAuditLogsCount: number;
  };
  impactSummary: string;
  recommendedMode: RetentionActionMode;
  canPurgeSafely: boolean;
}

export function canPurgeRecord(params: {
  entityType: RetentionEntityType;
  legalHold: boolean;
  hasFinancialRecords: boolean;
  lifecycleStatus?: DeletionLifecycleStatus;
}): {
  allowed: boolean;
  recommendedMode: RetentionActionMode;
  reason: string;
} {
  if (params.legalHold || params.lifecycleStatus === 'on_legal_hold') {
    return {
      allowed: false,
      recommendedMode: 'archive',
      reason: 'Record is protected under an active Legal Hold and cannot be anonymized or purged.',
    };
  }
  if (params.entityType === 'order') {
    return {
      allowed: false,
      recommendedMode: 'anonymize',
      reason: 'Financial orders must be retained for audit compliance and may only be anonymized after legal retention windows.',
    };
  }
  if (params.hasFinancialRecords) {
    return {
      allowed: false,
      recommendedMode: 'anonymize',
      reason: 'Account or entity has linked financial/ticket history; anonymization or archiving is required instead of hard purge.',
    };
  }
  return {
    allowed: true,
    recommendedMode: 'purge',
    reason: 'No blocking financial or legal hold dependencies detected.',
  };
}

export async function inspectDeletionImpact(
  supabase: SupabaseClient,
  params: { entityType: RetentionEntityType; entityId: string }
): Promise<DeletionImpactReport> {
  const { entityType, entityId } = params;
  let entityLabel = entityId;
  let ordersCount = 0;
  let paymentsCount = 0;
  let ticketsCount = 0;
  let tasksCount = 0;
  let headedDepartmentsCount = 0;
  let hasActiveMembership = false;
  let activeAuditLogsCount = 0;

  if (entityType === 'user_account' || entityType === 'membership') {
    const [{ data: prof }, { data: mem }, ordersRes, ticketsRes, tasksRes, deptHeadRes, auditRes] =
      await Promise.all([
        supabase.from('profiles').select('id, full_name, email').eq('id', entityId).maybeSingle(),
        supabase.from('memberships').select('id, member_code, status').eq('user_id', entityId).maybeSingle(),
        supabase.from('orders').select('id', { count: 'exact', head: true }).eq('buyer_user_id', entityId),
        supabase.from('tickets').select('id', { count: 'exact', head: true }).eq('holder_user_id', entityId),
        supabase.from('tasks').select('id', { count: 'exact', head: true }).eq('assigned_to', entityId),
        supabase.from('departments').select('id', { count: 'exact', head: true }).eq('head_user_id', entityId),
        supabase.from('audit_logs').select('id', { count: 'exact', head: true }).eq('actor_user_id', entityId),
      ]);

    entityLabel = prof
      ? `${prof.full_name || prof.email} (${prof.email})`
      : mem?.member_code || entityId;
    ordersCount = ordersRes.count || 0;
    ticketsCount = ticketsRes.count || 0;
    tasksCount = tasksRes.count || 0;
    headedDepartmentsCount = deptHeadRes.count || 0;
    hasActiveMembership = Boolean(mem && ['active', 'on_leave', 'resignation_pending'].includes(mem.status));
    activeAuditLogsCount = auditRes.count || 0;
  } else if (entityType === 'guest_customer') {
    const { data: guest } = await supabase
      .from('guest_customers')
      .select('id, full_name, email')
      .eq('id', entityId)
      .maybeSingle();
    if (guest) {
      entityLabel = `${guest.full_name} (${guest.email})`;
      const { count } = await supabase
        .from('orders')
        .select('id', { count: 'exact', head: true })
        .eq('buyer_email', guest.email.toLowerCase());
      ordersCount = count || 0;
    }
  } else if (entityType === 'order') {
    const { data: ord } = await supabase
      .from('orders')
      .select('id, order_number, buyer_email')
      .eq('id', entityId)
      .maybeSingle();
    entityLabel = ord ? `${ord.order_number} (${ord.buyer_email})` : entityId;
    ordersCount = 1;
    const { count } = await supabase
      .from('payments')
      .select('id', { count: 'exact', head: true })
      .eq('order_id', entityId);
    paymentsCount = count || 0;
  } else if (entityType === 'department') {
    const [{ data: dept }, { count: tCount }, { count: eCount }] = await Promise.all([
      supabase.from('departments').select('id, name, is_core').eq('id', entityId).maybeSingle(),
      supabase.from('tasks').select('id', { count: 'exact', head: true }).eq('department_id', entityId),
      supabase.from('events').select('id', { count: 'exact', head: true }).eq('department_id', entityId),
    ]);
    entityLabel = dept?.name || entityId;
    tasksCount = tCount || 0;
    ordersCount = eCount || 0;
  } else if (entityType === 'event') {
    const [{ data: ev }, { count: ordCount }] = await Promise.all([
      supabase.from('events').select('id, title').eq('id', entityId).maybeSingle(),
      supabase.from('orders').select('id', { count: 'exact', head: true }).eq('event_id', entityId),
    ]);
    entityLabel = ev?.title || entityId;
    ordersCount = ordCount || 0;
  } else if (entityType === 'document') {
    const { data: doc } = await supabase
      .from('documents')
      .select('id, title')
      .eq('id', entityId)
      .maybeSingle();
    entityLabel = doc?.title || entityId;
  } else if (entityType === 'support_request') {
    const { data: sup } = await supabase
      .from('support_requests')
      .select('id, ticket_code, subject')
      .eq('id', entityId)
      .maybeSingle();
    entityLabel = sup ? `${sup.ticket_code}: ${sup.subject}` : entityId;
  }

  const { data: existingHold } = await supabase
    .from('deletion_requests')
    .select('id')
    .eq('entity_type', entityType)
    .eq('entity_id', entityId)
    .eq('legal_hold', true)
    .limit(1);

  const legalHoldActive = Boolean(existingHold && existingHold.length > 0);
  const blockingFinancialRecords = ordersCount + paymentsCount + ticketsCount;
  const check = canPurgeRecord({
    entityType,
    legalHold: legalHoldActive,
    hasFinancialRecords: blockingFinancialRecords > 0,
  });

  const parts: string[] = [];
  if (blockingFinancialRecords > 0) parts.push(`${blockingFinancialRecords} financial/ticket link(s)`);
  if (headedDepartmentsCount > 0) parts.push(`${headedDepartmentsCount} department headship(s)`);
  if (hasActiveMembership) parts.push('active membership');
  if (tasksCount > 0) parts.push(`${tasksCount} task record(s)`);
  if (activeAuditLogsCount > 0) parts.push(`${activeAuditLogsCount} audit log(s)`);

  return {
    entityType,
    entityId,
    entityLabel,
    blockingFinancialRecords,
    legalHoldActive,
    dependencies: {
      ordersCount,
      paymentsCount,
      ticketsCount,
      tasksCount,
      headedDepartmentsCount,
      hasActiveMembership,
      activeAuditLogsCount,
    },
    impactSummary:
      parts.length > 0
        ? `Linked records detected: ${parts.join(', ')}. ${check.reason}`
        : check.reason,
    recommendedMode: check.recommendedMode,
    canPurgeSafely: check.allowed,
  };
}

export async function createDeletionRequest(
  supabase: SupabaseClient,
  params: {
    entityType: RetentionEntityType;
    entityId: string;
    actionMode: RetentionActionMode;
    reason: string;
    gracePeriodDays?: number;
    actorUserId: string;
    actorEmail: string;
  }
): Promise<DeletionRequestRecord> {
  const trimmedReason = params.reason.trim();
  if (trimmedReason.length < 5) {
    throw new RetentionGovernanceError('A clear retention reason (min. 5 characters) is mandatory.', 400);
  }

  const impact = await inspectDeletionImpact(supabase, {
    entityType: params.entityType,
    entityId: params.entityId,
  });

  if (impact.legalHoldActive) {
    throw new RetentionGovernanceError(
      'This entity is currently on Legal Hold. Lift the legal hold before scheduling deletion.',
      409
    );
  }

  if (params.actionMode === 'purge' && !impact.canPurgeSafely) {
    throw new RetentionGovernanceError(
      `Hard purge is blocked: ${impact.impactSummary} Use '${impact.recommendedMode}' instead.`,
      409
    );
  }

  const graceDays = Math.max(0, Math.min(365, Math.floor(params.gracePeriodDays ?? 30)));
  const scheduledPurgeAt = new Date(Date.now() + graceDays * 24 * 60 * 60 * 1000).toISOString();

  const { data: created, error } = await supabase
    .from('deletion_requests')
    .insert({
      entity_type: params.entityType,
      entity_id: params.entityId,
      entity_label: impact.entityLabel,
      lifecycle_status: 'pending_deletion',
      action_mode: params.actionMode,
      reason: trimmedReason,
      legal_hold: false,
      impact_summary: { summary: impact.impactSummary, recommendedMode: impact.recommendedMode },
      dependency_checks: impact.dependencies,
      requested_by: params.actorUserId,
      requested_by_email: params.actorEmail,
      scheduled_purge_at: scheduledPurgeAt,
    })
    .select('*')
    .single();

  if (error || !created) {
    throw new RetentionGovernanceError(
      error?.code === '42P01'
        ? 'Apply migration 0006 in Supabase before using the retention deletion queue.'
        : 'Failed to create deletion lifecycle request.',
      error?.code === '42P01' ? 503 : 500
    );
  }

  await writeAuditLog({
    actorUserId: params.actorUserId,
    actorEmail: params.actorEmail,
    action: 'deletion_request_created',
    entityType: 'deletion_requests',
    entityId: created.id,
    logCategory: 'security',
    metadata: {
      target_entity_type: params.entityType,
      target_entity_id: params.entityId,
      action_mode: params.actionMode,
      scheduled_purge_at: scheduledPurgeAt,
      reason: trimmedReason,
    },
  });

  return created as DeletionRequestRecord;
}

export async function toggleDeletionLegalHold(
  supabase: SupabaseClient,
  params: {
    requestId: string;
    legalHold: boolean;
    legalHoldReason?: string;
    actorUserId: string;
    actorEmail: string;
  }
): Promise<DeletionRequestRecord> {
  const { data: existing } = await supabase
    .from('deletion_requests')
    .select('*')
    .eq('id', params.requestId)
    .maybeSingle();

  if (!existing) {
    throw new RetentionGovernanceError('Deletion request not found.', 404);
  }
  if (['anonymized', 'permanently_purged'].includes(existing.lifecycle_status)) {
    throw new RetentionGovernanceError(
      'Completed deletion requests cannot be placed on legal hold.',
      400
    );
  }

  const nextStatus: DeletionLifecycleStatus = params.legalHold
    ? 'on_legal_hold'
    : 'pending_deletion';

  const { data: updated, error } = await supabase
    .from('deletion_requests')
    .update({
      legal_hold: params.legalHold,
      legal_hold_reason: params.legalHold ? (params.legalHoldReason || 'Compliance review').trim() : '',
      lifecycle_status: nextStatus,
    })
    .eq('id', params.requestId)
    .select('*')
    .single();

  if (error || !updated) {
    throw new RetentionGovernanceError('Unable to update legal hold status.', 500);
  }

  await writeAuditLog({
    actorUserId: params.actorUserId,
    actorEmail: params.actorEmail,
    action: params.legalHold ? 'deletion_legal_hold_enabled' : 'deletion_legal_hold_released',
    entityType: 'deletion_requests',
    entityId: params.requestId,
    logCategory: 'security',
    metadata: {
      target_entity_id: existing.entity_id,
      legal_hold_reason: params.legalHoldReason || '',
    },
  });

  return updated as DeletionRequestRecord;
}

async function applyDeletionExecution(
  supabase: SupabaseClient,
  reqRow: DeletionRequestRecord,
  actorEmail: string
): Promise<{ resultStatus: DeletionLifecycleStatus; note: string }> {
  const now = new Date().toISOString();
  const mode = reqRow.action_mode;

  if (mode === 'archive') {
    if (reqRow.entity_type === 'department') {
      await supabase.from('departments').update({ status: 'archived' }).eq('id', reqRow.entity_id);
    } else if (reqRow.entity_type === 'guest_customer') {
      await supabase.from('guest_customers').update({ status: 'archived' }).eq('id', reqRow.entity_id);
    } else if (reqRow.entity_type === 'event') {
      await supabase.from('events').update({ is_published: false }).eq('id', reqRow.entity_id);
    } else if (reqRow.entity_type === 'support_request') {
      await supabase.from('support_requests').update({ status: 'closed' }).eq('id', reqRow.entity_id);
    }
    return { resultStatus: 'archived', note: `Archived by ${actorEmail}` };
  }

  if (mode === 'soft_delete') {
    if (reqRow.entity_type === 'user_account') {
      await supabase
        .from('profiles')
        .update({
          account_status: 'suspended',
          restriction_status: 'access_restricted',
          restriction_reason: `Soft-deleted: ${reqRow.reason}`,
        })
        .eq('id', reqRow.entity_id);
    } else if (reqRow.entity_type === 'event') {
      await supabase.from('events').update({ is_published: false }).eq('id', reqRow.entity_id);
    }
    return { resultStatus: 'soft_deleted', note: `Soft-deleted by ${actorEmail}` };
  }

  if (mode === 'anonymize') {
    const anonSuffix = reqRow.entity_id.slice(0, 8);
    if (reqRow.entity_type === 'user_account') {
      await supabase
        .from('profiles')
        .update({
          full_name: `Anonymized User (${anonSuffix})`,
          phone: '',
          avatar_url: '',
          bio: '',
          account_status: 'suspended',
          restriction_status: 'access_restricted',
          restriction_reason: 'Account anonymized under data retention policy',
        })
        .eq('id', reqRow.entity_id);
    } else if (reqRow.entity_type === 'guest_customer') {
      await supabase
        .from('guest_customers')
        .update({
          full_name: `Anonymized Guest (${anonSuffix})`,
          phone: '',
          organization_affiliation: '',
          notes: '',
          status: 'archived',
        })
        .eq('id', reqRow.entity_id);
    } else if (reqRow.entity_type === 'support_request') {
      await supabase
        .from('support_requests')
        .update({
          requester_name: 'Anonymized Requester',
          requester_email: `redacted-${anonSuffix}@oriva.invalid`,
          status: 'closed',
        })
        .eq('id', reqRow.entity_id);
    } else if (reqRow.entity_type === 'order') {
      await supabase
        .from('orders')
        .update({
          buyer_name: `Anonymized Buyer (${anonSuffix})`,
          buyer_phone: '',
        })
        .eq('id', reqRow.entity_id);
    }
    return { resultStatus: 'anonymized', note: `Anonymized (financial/audit ledger preserved) on ${now}` };
  }

  // Purge mode (only allowed when impact check has zero financial/legal blocks)
  if (reqRow.entity_type === 'document') {
    await supabase.from('documents').delete().eq('id', reqRow.entity_id);
  } else if (reqRow.entity_type === 'support_request') {
    await supabase.from('support_requests').delete().eq('id', reqRow.entity_id);
  } else if (reqRow.entity_type === 'guest_customer') {
    await supabase.from('guest_customers').delete().eq('id', reqRow.entity_id);
  } else if (reqRow.entity_type === 'department') {
    await supabase.from('departments').update({ status: 'archived' }).eq('id', reqRow.entity_id);
  } else if (reqRow.entity_type === 'user_account') {
    await supabase
      .from('profiles')
      .update({
        full_name: `Purged Account (${reqRow.entity_id.slice(0, 8)})`,
        phone: '',
        bio: '',
        avatar_url: '',
        account_status: 'suspended',
        restriction_status: 'access_restricted',
        restriction_reason: 'Permanently deactivated & scrubbed by retention purge',
      })
      .eq('id', reqRow.entity_id);
  }

  return { resultStatus: 'permanently_purged', note: `Purged by ${actorEmail} at ${now}` };
}

export async function approveDeletionRequest(
  supabase: SupabaseClient,
  params: {
    requestId: string;
    executeNow?: boolean;
    actorUserId: string;
    actorEmail: string;
  }
): Promise<DeletionRequestRecord> {
  const { data: existing } = await supabase
    .from('deletion_requests')
    .select('*')
    .eq('id', params.requestId)
    .maybeSingle();

  if (!existing) {
    throw new RetentionGovernanceError('Deletion request not found.', 404);
  }
  if (existing.legal_hold || existing.lifecycle_status === 'on_legal_hold') {
    throw new RetentionGovernanceError(
      'Cannot approve or execute deletion while Legal Hold is active.',
      409
    );
  }

  const now = new Date().toISOString();
  let nextStatus: DeletionLifecycleStatus = existing.lifecycle_status as DeletionLifecycleStatus;
  let note = existing.execution_note || '';
  let executedAt: string | null = existing.executed_at;

  if (params.executeNow) {
    const execRes = await applyDeletionExecution(
      supabase,
      existing as DeletionRequestRecord,
      params.actorEmail
    );
    nextStatus = execRes.resultStatus;
    note = execRes.note;
    executedAt = now;
  }

  const { data: updated, error } = await supabase
    .from('deletion_requests')
    .update({
      approved_by: params.actorUserId,
      approved_at: now,
      lifecycle_status: nextStatus,
      executed_at: executedAt,
      execution_note: note,
    })
    .eq('id', params.requestId)
    .select('*')
    .single();

  if (error || !updated) {
    throw new RetentionGovernanceError('Unable to finalize deletion request.', 500);
  }

  await writeAuditLog({
    actorUserId: params.actorUserId,
    actorEmail: params.actorEmail,
    action: params.executeNow ? 'deletion_request_executed' : 'deletion_request_approved',
    entityType: 'deletion_requests',
    entityId: params.requestId,
    logCategory: 'security',
    metadata: {
      target_entity_type: existing.entity_type,
      target_entity_id: existing.entity_id,
      result_status: nextStatus,
    },
  });

  return updated as DeletionRequestRecord;
}

export async function executeDueDeletions(
  supabase: SupabaseClient,
  options: { dryRun?: boolean; actorEmail?: string; now?: Date } = {}
): Promise<{
  scannedCount: number;
  executedCount: number;
  skippedLegalHoldCount: number;
}> {
  const { dryRun = false, actorEmail = 'cron@oriva.system', now = new Date() } = options;
  const nowIso = now.toISOString();

  const { data: rows, error } = await supabase
    .from('deletion_requests')
    .select('*')
    .in('lifecycle_status', ['pending_deletion', 'soft_deleted'])
    .not('approved_at', 'is', null)
    .not('scheduled_purge_at', 'is', null)
    .lte('scheduled_purge_at', nowIso);

  if (error || !rows) {
    return { scannedCount: 0, executedCount: 0, skippedLegalHoldCount: 0 };
  }

  let executedCount = 0;
  let skippedLegalHoldCount = 0;

  for (const r of rows) {
    const reqRow = r as DeletionRequestRecord;
    if (reqRow.legal_hold) {
      skippedLegalHoldCount += 1;
      continue;
    }
    if (dryRun) {
      executedCount += 1;
      continue;
    }

    const res = await applyDeletionExecution(supabase, reqRow, actorEmail);
    await supabase
      .from('deletion_requests')
      .update({
        lifecycle_status: res.resultStatus,
        executed_at: nowIso,
        execution_note: res.note,
      })
      .eq('id', reqRow.id);

    await writeAuditLog({
      actorUserId: null,
      actorEmail,
      action: 'scheduled_retention_executed',
      entityType: 'deletion_requests',
      entityId: reqRow.id,
      logCategory: 'security',
      metadata: {
        target_entity_type: reqRow.entity_type,
        target_entity_id: reqRow.entity_id,
        result_status: res.resultStatus,
      },
    });
    executedCount += 1;
  }

  return {
    scannedCount: rows.length,
    executedCount,
    skippedLegalHoldCount,
  };
}
