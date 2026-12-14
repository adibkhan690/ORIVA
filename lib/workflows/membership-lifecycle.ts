import crypto from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { writeAuditLog } from '@/lib/auth/server-auth';
import {
  createNotification,
  recordMembershipTransition,
} from '@/lib/notifications/server-notifications';

export class LifecycleWorkflowError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function calculateThreeMonthHoldExpiry(fromDate: Date = new Date()): string {
  const target = new Date(fromDate.getTime());
  target.setMonth(target.getMonth() + 3);
  return target.toISOString();
}

export function isHoldWindowExpired(
  holdExpiresAt: string | null | undefined,
  now: Date = new Date()
): boolean {
  if (!holdExpiresAt) return false;
  const ms = new Date(holdExpiresAt).getTime();
  if (Number.isNaN(ms)) return false;
  return ms <= now.getTime();
}

export async function getPlatformToggle(
  supabase: SupabaseClient,
  key: 'membership_applications_enabled' | 'allow_multi_department_membership',
  defaultEnabled: boolean
): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from('platform_settings')
      .select('value')
      .eq('key', key)
      .maybeSingle();

    if (error || !data?.value) return defaultEnabled;
    const val = data.value as { enabled?: boolean | string };
    if (typeof val.enabled === 'boolean') return val.enabled;
    if (val.enabled === 'true') return true;
    if (val.enabled === 'false') return false;
    return defaultEnabled;
  } catch {
    return defaultEnabled;
  }
}

function isMissingRpcError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === '42883' ||
    Boolean(error.message && /could not find the function|does not exist/i.test(error.message))
  );
}

export interface AtomicApprovalResult {
  applicationId: string;
  applicantUserId: string;
  membershipId: string | null;
  memberCode: string;
  departmentId: string;
  departmentName: string;
  requestedDepartmentId: string | null;
  defaultRoleId: string | null;
  defaultRoleName: string;
}

export async function approveApplicationAtomically(
  supabase: SupabaseClient,
  params: {
    applicationId: string;
    approvedDepartmentId: string;
    reviewerId: string;
    reviewerEmail: string;
    reviewNotes?: string;
    tier?: string;
  }
): Promise<AtomicApprovalResult> {
  const {
    applicationId,
    approvedDepartmentId,
    reviewerId,
    reviewerEmail,
    reviewNotes = '',
    tier = 'Standard Member',
  } = params;

  const year = new Date().getUTCFullYear();
  const generatedCode = `ORV-MEM-${year}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  // 1. Prefer PostgreSQL atomic transactional RPC from migration 0006
  const { data: rpcData, error: rpcErr } = await supabase.rpc(
    'approve_membership_application_tx',
    {
      p_application_id: applicationId,
      p_approved_department_id: approvedDepartmentId,
      p_reviewer_id: reviewerId,
      p_reviewer_email: reviewerEmail,
      p_review_notes: reviewNotes,
      p_tier: tier,
      p_member_code: generatedCode,
    }
  );

  if (!rpcErr && rpcData) {
    const res = rpcData as AtomicApprovalResult;
    await createNotification(supabase, {
      userId: res.applicantUserId,
      category: 'membership',
      title: 'ORIVA Membership Approved',
      body: `Your membership has been approved and assigned to ${res.departmentName}. Digital ORIVA ID: ${res.memberCode}.`,
      actionHref: '/dashboard/id-card',
      metadata: {
        applicationId,
        memberCode: res.memberCode,
        departmentId: res.departmentId,
        defaultRoleName: res.defaultRoleName,
      },
    });
    return res;
  }

  if (rpcErr && !isMissingRpcError(rpcErr)) {
    throw new LifecycleWorkflowError(
      rpcErr.message || 'Failed to approve membership application.',
      400
    );
  }

  // 2. Compensating rollback fallback for pre-0006 schemas
  const [{ data: app }, { data: dept }] = await Promise.all([
    supabase.from('membership_applications').select('*').eq('id', applicationId).maybeSingle(),
    supabase.from('departments').select('*').eq('id', approvedDepartmentId).maybeSingle(),
  ]);

  if (!app) throw new LifecycleWorkflowError('Application not found.', 404);
  if (app.status === 'withdrawn') {
    throw new LifecycleWorkflowError('Withdrawn applications cannot be reviewed.', 400);
  }
  if (app.status === 'approved') {
    throw new LifecycleWorkflowError('This application has already been approved.', 409);
  }
  if (!dept || (dept.status && dept.status !== 'active')) {
    throw new LifecycleWorkflowError('Select an active department before approving membership.', 400);
  }

  const allowMulti = await getPlatformToggle(
    supabase,
    'allow_multi_department_membership',
    false
  );

  const { data: otherDepts } = await supabase
    .from('department_members')
    .select('id, department_id, status')
    .eq('user_id', app.applicant_user_id)
    .neq('department_id', approvedDepartmentId);

  const activeOthers = (otherDepts || []).filter((d) => d.status !== 'ended');
  if (activeOthers.length > 0 && !allowMulti) {
    throw new LifecycleWorkflowError(
      'Applicant already has an active department placement while multi-department membership is disabled.',
      409
    );
  }

  const { data: existingMembership } = await supabase
    .from('memberships')
    .select('*')
    .eq('user_id', app.applicant_user_id)
    .maybeSingle();

  const now = new Date().toISOString();
  const prevAppSnapshot = {
    status: app.status,
    review_notes: app.review_notes,
    reviewed_by: app.reviewed_by,
    reviewed_at: app.reviewed_at,
    preferred_department_id: app.preferred_department_id,
  };

  let createdMembershipId: string | null = null;
  let finalMemberCode = existingMembership?.member_code || generatedCode;
  let membershipId: string | null = existingMembership?.id || null;

  try {
    const appUpdatePayload: Record<string, unknown> = {
      status: 'approved',
      review_notes: reviewNotes,
      reviewed_by: reviewerId,
      reviewed_at: now,
      preferred_department_id: approvedDepartmentId,
    };

    const { error: appUpdErr } = await supabase
      .from('membership_applications')
      .update({
        ...appUpdatePayload,
        requested_department_id: app.requested_department_id || app.preferred_department_id,
        approved_department_id: approvedDepartmentId,
      })
      .eq('id', applicationId);

    if (appUpdErr?.code === '42703') {
      const retry = await supabase
        .from('membership_applications')
        .update(appUpdatePayload)
        .eq('id', applicationId);
      if (retry.error) throw new Error(retry.error.message);
    } else if (appUpdErr) {
      throw new Error(appUpdErr.message);
    }

    if (!existingMembership) {
      const expiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
      const { data: insertedMem, error: memErr } = await supabase
        .from('memberships')
        .insert({
          user_id: app.applicant_user_id,
          member_code: finalMemberCode,
          status: 'active',
          tier,
          joined_at: now,
          expires_at: expiresAt,
          renewal_enabled: true,
          approved_by: reviewerId,
        })
        .select('id, member_code')
        .single();
      if (memErr || !insertedMem) throw new Error(memErr?.message || 'Failed to issue Digital ID');
      createdMembershipId = insertedMem.id;
      membershipId = insertedMem.id;
      finalMemberCode = insertedMem.member_code;
    } else {
      const { error: memUpdErr } = await supabase
        .from('memberships')
        .update({ status: 'active', tier, approved_by: reviewerId })
        .eq('id', existingMembership.id);
      if (memUpdErr) throw new Error(memUpdErr.message);
    }

    const { data: currentRoleRow } = await supabase
      .from('user_roles')
      .select('role')
      .eq('user_id', app.applicant_user_id)
      .maybeSingle();

    if (
      !currentRoleRow ||
      ['public_visitor', 'applicant', 'guest_customer'].includes(currentRoleRow.role)
    ) {
      await supabase.from('user_roles').upsert(
        {
          user_id: app.applicant_user_id,
          role: 'member',
          assigned_by: reviewerId,
        },
        { onConflict: 'user_id' }
      );
    }

    const dmPrimaryUpsert = await supabase.from('department_members').upsert(
      {
        department_id: approvedDepartmentId,
        user_id: app.applicant_user_id,
        role_title: 'Member',
        status: 'active',
        is_primary: true,
        assigned_by: reviewerId,
        approved_by: reviewerId,
      },
      { onConflict: 'department_id,user_id' }
    );
    if (dmPrimaryUpsert.error?.code === '42703') {
      const dmLegacy = await supabase.from('department_members').upsert(
        {
          department_id: approvedDepartmentId,
          user_id: app.applicant_user_id,
          role_title: 'Member',
        },
        { onConflict: 'department_id,user_id' }
      );
      if (dmLegacy.error) throw new Error(dmLegacy.error.message);
    } else if (dmPrimaryUpsert.error) {
      throw new Error(dmPrimaryUpsert.error.message);
    }

    let defaultRoleName = '';
    const defaultRoleId: string | null = dept.default_role_id || null;
    if (defaultRoleId) {
      const { data: roleObj } = await supabase
        .from('roles')
        .select('id, name, status, is_protected')
        .eq('id', defaultRoleId)
        .maybeSingle();

      if (roleObj && roleObj.status === 'active' && !roleObj.is_protected) {
        defaultRoleName = roleObj.name;
        const uraRes = await supabase.from('user_role_assignments').upsert(
          {
            user_id: app.applicant_user_id,
            role_id: roleObj.id,
            department_id: approvedDepartmentId,
            status: 'active',
            assigned_by: reviewerId,
          },
          { onConflict: 'user_id,role_id' }
        );
        if (uraRes.error?.code === '42703') {
          await supabase.from('user_role_assignments').upsert(
            {
              user_id: app.applicant_user_id,
              role_id: roleObj.id,
              assigned_by: reviewerId,
            },
            { onConflict: 'user_id,role_id' }
          );
        }
      }
    }

    await recordMembershipTransition(supabase, {
      userId: app.applicant_user_id,
      membershipId,
      previousStatus: existingMembership?.status || 'applicant',
      newStatus: 'active',
      actorUserId: reviewerId,
      actorEmail: reviewerEmail,
      reason: `Membership application approved and assigned to ${dept.name}`,
      adminNote: reviewNotes,
    });

    await createNotification(supabase, {
      userId: app.applicant_user_id,
      category: 'membership',
      title: 'ORIVA Membership Approved',
      body: `Your membership has been approved and assigned to ${dept.name}. Your Digital ORIVA ID is ${finalMemberCode}.`,
      actionHref: '/dashboard/id-card',
      metadata: { applicationId, memberCode: finalMemberCode, departmentId: approvedDepartmentId },
    });

    return {
      applicationId,
      applicantUserId: app.applicant_user_id,
      membershipId,
      memberCode: finalMemberCode,
      departmentId: approvedDepartmentId,
      departmentName: dept.name,
      requestedDepartmentId: app.requested_department_id || app.preferred_department_id || null,
      defaultRoleId,
      defaultRoleName,
    };
  } catch (err) {
    // Compensating rollback to avoid partial placement state
    await supabase
      .from('membership_applications')
      .update(prevAppSnapshot)
      .eq('id', applicationId)
      .then(() => undefined);

    if (createdMembershipId) {
      await supabase.from('memberships').delete().eq('id', createdMembershipId).then(() => undefined);
    } else if (existingMembership) {
      await supabase
        .from('memberships')
        .update({
          status: existingMembership.status,
          tier: existingMembership.tier,
          approved_by: existingMembership.approved_by,
        })
        .eq('id', existingMembership.id)
        .then(() => undefined);
    }

    throw new LifecycleWorkflowError(
      err instanceof Error ? err.message : 'Atomic approval workflow failed and was rolled back.',
      500
    );
  }
}

export async function transferMemberAtomically(
  supabase: SupabaseClient,
  params: {
    userId: string;
    fromDepartmentId: string;
    toDepartmentId: string;
    roleTitle: string;
    actorUserId: string;
    actorEmail: string;
    transferReason?: string;
  }
): Promise<{
  transferred: boolean;
  fromDepartmentName: string;
  toDepartmentName: string;
  defaultRoleName: string;
}> {
  const {
    userId,
    fromDepartmentId,
    toDepartmentId,
    roleTitle,
    actorUserId,
    actorEmail,
    transferReason = 'Department transfer',
  } = params;

  if (fromDepartmentId === toDepartmentId) {
    throw new LifecycleWorkflowError(
      'Destination department must differ from the source department.',
      400
    );
  }

  const { data: rpcData, error: rpcErr } = await supabase.rpc('transfer_department_member_tx', {
    p_user_id: userId,
    p_from_department_id: fromDepartmentId,
    p_to_department_id: toDepartmentId,
    p_role_title: roleTitle,
    p_actor_user_id: actorUserId,
    p_actor_email: actorEmail,
    p_transfer_reason: transferReason,
  });

  if (!rpcErr && rpcData) {
    const res = rpcData as {
      transferred: boolean;
      fromDepartmentName: string;
      toDepartmentName: string;
      defaultRoleName: string;
    };
    await createNotification(supabase, {
      userId,
      category: 'membership',
      title: 'Department Assignment Updated',
      body: `You have been transferred from ${res.fromDepartmentName || 'previous department'} to ${res.toDepartmentName}.`,
      actionHref: '/dashboard/departments',
    });
    return res;
  }

  if (rpcErr && !isMissingRpcError(rpcErr)) {
    throw new LifecycleWorkflowError(rpcErr.message || 'Department transfer failed.', 400);
  }

  // Fallback for pre-0006 schemas
  const [{ data: fromDept }, { data: toDept }, { data: existingFrom }] = await Promise.all([
    supabase.from('departments').select('*').eq('id', fromDepartmentId).maybeSingle(),
    supabase.from('departments').select('*').eq('id', toDepartmentId).maybeSingle(),
    supabase
      .from('department_members')
      .select('*')
      .eq('department_id', fromDepartmentId)
      .eq('user_id', userId)
      .maybeSingle(),
  ]);

  if (!toDept || (toDept.status && toDept.status !== 'active')) {
    throw new LifecycleWorkflowError('Select an active destination department.', 400);
  }
  if (!existingFrom || existingFrom.status === 'ended') {
    throw new LifecycleWorkflowError(
      'Member does not hold an active placement in the source department.',
      404
    );
  }

  const now = new Date().toISOString();
  const { error: endErr } = await supabase
    .from('department_members')
    .update({
      status: 'ended',
      is_primary: false,
      ended_at: now,
      end_reason: `Transferred to ${toDept.name}`,
      transfer_reason: transferReason,
    })
    .eq('id', existingFrom.id);

  if (endErr?.code === '42703') {
    await supabase
      .from('department_members')
      .delete()
      .eq('department_id', fromDepartmentId)
      .eq('user_id', userId);
  } else if (endErr) {
    throw new LifecycleWorkflowError('Failed to close source department membership.', 500);
  }

  const { error: upsertErr } = await supabase.from('department_members').upsert(
    {
      department_id: toDepartmentId,
      user_id: userId,
      role_title: roleTitle.trim() || 'Member',
    },
    { onConflict: 'department_id,user_id' }
  );

  if (upsertErr) {
    throw new LifecycleWorkflowError('Failed to create destination department placement.', 500);
  }

  await writeAuditLog({
    actorUserId,
    actorEmail,
    action: 'department_member_transferred',
    entityType: 'department_members',
    entityId: userId,
    logCategory: 'security',
    metadata: {
      from_department_id: fromDepartmentId,
      to_department_id: toDepartmentId,
      role_title: roleTitle,
      transfer_reason: transferReason,
    },
  });

  await createNotification(supabase, {
    userId,
    category: 'membership',
    title: 'Department Assignment Updated',
    body: `You have been transferred from ${fromDept?.name || 'previous department'} to ${toDept.name}.`,
    actionHref: '/dashboard/departments',
  });

  return {
    transferred: true,
    fromDepartmentName: fromDept?.name || '',
    toDepartmentName: toDept.name,
    defaultRoleName: '',
  };
}

export async function retireExpiredHoldIds(
  supabase: SupabaseClient,
  options: { dryRun?: boolean; now?: Date } = {}
): Promise<{
  scannedCount: number;
  retiredCount: number;
  retiredMemberCodes: string[];
}> {
  const { dryRun = false, now = new Date() } = options;
  const nowIso = now.toISOString();

  const { data: candidates, error } = await supabase
    .from('memberships')
    .select('id, user_id, member_code, status, digital_id_status, hold_expires_at')
    .in('digital_id_status', ['on_hold', 'rejoining_pending'])
    .not('hold_expires_at', 'is', null)
    .lte('hold_expires_at', nowIso);

  if (error || !candidates) {
    return { scannedCount: 0, retiredCount: 0, retiredMemberCodes: [] };
  }

  const retiredCodes: string[] = [];
  for (const m of candidates) {
    retiredCodes.push(m.member_code);
    if (dryRun) continue;

    await supabase
      .from('memberships')
      .update({
        status: 'former_member',
        digital_id_status: 'retired',
        retired_at: nowIso,
      })
      .eq('id', m.id);

    // Close any unapproved rejoining request once the 3-month hold lapses
    await supabase
      .from('membership_requests')
      .update({
        status: 'rejected',
        reviewed_at: nowIso,
        decision_note: '3-month Digital ORIVA ID hold expired prior to rejoining approval.',
      })
      .eq('user_id', m.user_id)
      .eq('request_type', 'rejoining')
      .eq('status', 'pending_review');

    await recordMembershipTransition(supabase, {
      userId: m.user_id,
      membershipId: m.id,
      previousStatus: m.status,
      newStatus: 'former_member',
      actorUserId: null,
      actorEmail: 'cron@oriva.system',
      reason: `Digital ORIVA ID ${m.member_code} retired after 3-month post-resignation hold expiry.`,
    });

    await writeAuditLog({
      actorUserId: null,
      actorEmail: 'cron@oriva.system',
      action: 'digital_id_retired',
      entityType: 'memberships',
      entityId: m.id,
      logCategory: 'security',
      metadata: { userId: m.user_id, memberCode: m.member_code, holdExpiresAt: m.hold_expires_at },
    });

    await createNotification(supabase, {
      userId: m.user_id,
      category: 'membership',
      title: 'Digital ORIVA ID Retired',
      body: `Your 3-month post-resignation ID hold (${m.member_code}) has ended and this Digital ORIVA ID is now retired. Historical membership records remain archived.`,
      actionHref: '/dashboard/id-card',
    });
  }

  return {
    scannedCount: candidates.length,
    retiredCount: dryRun ? 0 : retiredCodes.length,
    retiredMemberCodes: retiredCodes,
  };
}
