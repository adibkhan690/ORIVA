import crypto from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { deriveAccountStatusState } from '@/lib/account-status';
import { writeAuditLog } from '@/lib/auth/server-auth';
import { deleteFirebaseAuthUser } from '@/lib/firebase/server-verify';
import type {
  AccountDeletionImpact,
  AccountDeletionOutcomeReport,
  UserRoleType,
} from '@/lib/types';

export class AccountDeletionError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function generateAnonymizedUserRef(userId: string): string {
  const hash = crypto.createHash('sha256').update(userId).digest('hex').slice(0, 10).toUpperCase();
  return `ANON-${hash}`;
}

export function hashEmailForTombstone(email: string): string {
  return crypto.createHash('sha256').update((email || '').trim().toLowerCase()).digest('hex');
}

const PERSONAL_STORAGE_BUCKETS = [
  'profile-avatars',
  'application-documents',
  'task-proofs',
] as const;

async function listUserBucketPaths(
  supabase: SupabaseClient,
  bucket: string,
  userId: string
): Promise<string[]> {
  try {
    const { data, error } = await supabase.storage.from(bucket).list(userId, { limit: 100 });
    if (error || !Array.isArray(data)) return [];
    return data
      .filter((item) => item.name && item.name !== '.emptyFolderPlaceholder')
      .map((item) => `${userId}/${item.name}`);
  } catch {
    return [];
  }
}

export async function inspectAccountDeletionImpact(
  supabase: SupabaseClient,
  actorUid: string,
  targetUserId: string,
  options?: { allowSelfService?: boolean }
): Promise<AccountDeletionImpact> {
  const [
    { data: profile },
    { data: roleRow },
    { data: membership },
    { data: deptMemberRows },
    { data: headedDepts },
    { data: legalHoldRows },
    { data: allSuperAdmins },
    { data: latestApp },
    tasksRes,
    taskAssignRes,
    taskSubsRes,
    attRes,
    appsRes,
    paymentsRes,
    ordersRes,
    supportRes,
    avatarPaths,
    appDocPaths,
    taskProofPaths,
  ] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', targetUserId).maybeSingle(),
    supabase.from('user_roles').select('*').eq('user_id', targetUserId).maybeSingle(),
    supabase.from('memberships').select('*').eq('user_id', targetUserId).maybeSingle(),
    supabase
      .from('department_members')
      .select('id, status, department:departments(id, name)')
      .eq('user_id', targetUserId),
    supabase.from('departments').select('id, name, slug').eq('head_user_id', targetUserId),
    supabase
      .from('deletion_requests')
      .select('id, legal_hold_reason')
      .eq('entity_id', targetUserId)
      .eq('legal_hold', true)
      .limit(1),
    supabase.from('user_roles').select('user_id').eq('role', 'super_admin'),
    supabase
      .from('membership_applications')
      .select('id, status')
      .eq('applicant_user_id', targetUserId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('tasks')
      .select('id', { count: 'exact', head: true })
      .or(`created_by.eq.${targetUserId},assigned_to.eq.${targetUserId}`),
    supabase.from('task_assignments').select('id', { count: 'exact', head: true }).eq('user_id', targetUserId),
    supabase.from('task_submissions').select('id', { count: 'exact', head: true }).eq('user_id', targetUserId),
    supabase.from('attendance_records').select('id', { count: 'exact', head: true }).eq('user_id', targetUserId),
    supabase
      .from('membership_applications')
      .select('id', { count: 'exact', head: true })
      .eq('applicant_user_id', targetUserId),
    supabase
      .from('membership_payments')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', targetUserId),
    supabase.from('orders').select('id', { count: 'exact', head: true }).eq('buyer_user_id', targetUserId),
    supabase
      .from('support_requests')
      .select('id', { count: 'exact', head: true })
      .eq('requester_user_id', targetUserId),
    listUserBucketPaths(supabase, 'profile-avatars', targetUserId),
    listUserBucketPaths(supabase, 'application-documents', targetUserId),
    listUserBucketPaths(supabase, 'task-proofs', targetUserId),
  ]);

  if (!profile) {
    throw new AccountDeletionError('Target user account was not found in ORIVA directory.', 404);
  }

  const systemRole = ((roleRow?.role as UserRoleType) || 'public_visitor') as UserRoleType;
  const accountState = deriveAccountStatusState({
    profile,
    systemRole,
    membership: membership || null,
    latestApplication: latestApp || null,
    hasOrdersOrGuestRecord: (ordersRes.count || 0) > 0,
  });

  const deptNames = new Set<string>();
  for (const dm of deptMemberRows || []) {
    if ((dm as { status?: string }).status === 'ended') continue;
    const deptRaw = (dm as { department?: { name: string } | { name: string }[] | null }).department;
    const dept = Array.isArray(deptRaw) ? deptRaw[0] : deptRaw;
    if (dept?.name) deptNames.add(dept.name);
  }
  for (const hd of headedDepts || []) {
    if (hd.name) deptNames.add(`${hd.name} (Head)`);
  }

  const storageFiles = avatarPaths.length + appDocPaths.length + taskProofPaths.length;
  const tasksCreatedOrAssigned = (tasksRes.count || 0) + (taskAssignRes.count || 0);
  const taskSubmissions = taskSubsRes.count || 0;
  const attendanceRecords = attRes.count || 0;
  const membershipApplications = appsRes.count || 0;
  const membershipPayments = paymentsRes.count || 0;
  const eventOrders = ordersRes.count || 0;
  const supportRequests = supportRes.count || 0;

  const blockers: string[] = [];
  if (targetUserId === actorUid) {
    if (!options?.allowSelfService) {
      blockers.push('You cannot permanently delete your own Super Admin account from User Management.');
    } else if (systemRole === 'super_admin') {
      blockers.push(
        'Super Admin accounts cannot be self-deleted. Transfer Super Admin stewardship to another administrator first.'
      );
    }
  }
  if (legalHoldRows && legalHoldRows.length > 0) {
    const holdReason = legalHoldRows[0]?.legal_hold_reason;
    blockers.push(
      `Account is protected by an active Legal Hold${holdReason ? ` (${holdReason})` : ''}. Release the hold before deleting.`
    );
  }

  if (systemRole === 'super_admin') {
    const otherIds = (allSuperAdmins || []).map((r) => r.user_id).filter((id) => id !== targetUserId);
    let remainingActive = 0;
    if (otherIds.length > 0) {
      const { data: otherProfiles } = await supabase
        .from('profiles')
        .select('id, account_status, restriction_status')
        .in('id', otherIds);
      remainingActive = (otherProfiles || []).filter(
        (p) =>
          p.account_status !== 'suspended' &&
          (!(p as { restriction_status?: string }).restriction_status ||
            (p as { restriction_status?: string }).restriction_status === 'normal')
      ).length;
    }
    if (remainingActive === 0) {
      blockers.push('Cannot permanently delete the last remaining active unrestricted Super Admin account.');
    }
  }

  const pendingWorkflowWarnings: string[] = [];
  if ((headedDepts || []).length > 0) {
    pendingWorkflowWarnings.push(
      `Assigned as Department Head for ${(headedDepts || []).map((d) => d.name).join(', ')}. Leadership assignment will be cleared.`
    );
  }
  if (membership && ['active', 'on_leave', 'resignation_pending', 'pending_renewal'].includes(membership.status)) {
    pendingWorkflowWarnings.push(
      `Holds ${membership.status.replace(/_/g, ' ')} membership (${membership.member_code}). Digital ORIVA ID will be permanently revoked.`
    );
  }
  if (latestApp && ['submitted', 'under_review'].includes(latestApp.status)) {
    pendingWorkflowWarnings.push('Has an open membership application under review that will be permanently removed.');
  }
  if (membershipPayments > 0 || eventOrders > 0 || supportRequests > 0) {
    pendingWorkflowWarnings.push(
      `Financial payments (${membershipPayments}), event orders (${eventOrders}), credit ledger entries, and audit history will be anonymized and retained for compliance.`
    );
  }

  return {
    userId: targetUserId,
    fullName: profile.full_name || profile.email || targetUserId,
    email: profile.email || '',
    memberCode: membership?.member_code || null,
    accountClassification: accountState.accountClassification,
    membershipStatus: accountState.membershipStatus,
    systemRole,
    departments: Array.from(deptNames),
    counts: {
      tasksCreatedOrAssigned,
      taskSubmissions,
      attendanceRecords,
      membershipApplications,
      membershipPayments,
      eventOrders,
      supportRequests,
      storageFiles,
    },
    pendingWorkflowWarnings,
    blockers,
    canDelete: blockers.length === 0,
  };
}

async function safeDeleteCount(
  supabase: SupabaseClient,
  table: string,
  column: string,
  userId: string
): Promise<number> {
  try {
    const { data, error } = await supabase.from(table).delete().eq(column, userId).select('id');
    if (error) return 0;
    return Array.isArray(data) ? data.length : 0;
  } catch {
    return 0;
  }
}

async function safeUnlink(
  supabase: SupabaseClient,
  table: string,
  column: string,
  userId: string
): Promise<void> {
  try {
    await supabase.from(table).update({ [column]: null }).eq(column, userId);
  } catch {
    // Ignore missing tables or columns across schema versions
  }
}

export async function executePermanentAccountDeletion(
  supabase: SupabaseClient,
  params: {
    actorUid: string;
    actorEmail: string;
    targetUserId: string;
    reason: string;
    allowSelfService?: boolean;
  }
): Promise<AccountDeletionOutcomeReport> {
  const { actorUid, actorEmail, targetUserId, reason, allowSelfService } = params;
  const trimmedReason = reason.trim();
  if (trimmedReason.length < 5) {
    throw new AccountDeletionError('A clear deletion reason (min. 5 characters) is mandatory.', 400);
  }

  const impact = await inspectAccountDeletionImpact(supabase, actorUid, targetUserId, {
    allowSelfService,
  });
  if (!impact.canDelete) {
    throw new AccountDeletionError(impact.blockers[0] || 'Account deletion is currently blocked.', 409);
  }

  const anonymizedRef = generateAnonymizedUserRef(targetUserId);
  const emailHash = hashEmailForTombstone(impact.email);
  const nowIso = new Date().toISOString();

  // Create deletion request audit record first
  let deletionRequestId = crypto.randomUUID();
  const { data: drCreated, error: drInsertErr } = await supabase
    .from('deletion_requests')
    .insert({
      entity_type: 'user_account',
      entity_id: targetUserId,
      entity_label: `${impact.fullName} (${impact.email})`,
      lifecycle_status: 'processing',
      action_mode: 'purge',
      reason: trimmedReason,
      legal_hold: false,
      impact_summary: {
        counts: impact.counts,
        departments: impact.departments,
        anonymizedRef,
      },
      dependency_checks: impact.counts,
      requested_by: actorUid,
      requested_by_email: actorEmail,
      approved_by: actorUid,
      approved_at: nowIso,
    })
    .select('id')
    .single();

  if (!drInsertErr && drCreated?.id) {
    deletionRequestId = drCreated.id;
  }

  const outcomes: AccountDeletionOutcomeReport['outcomes'] = [];

  try {
    // 1. Anonymize & preserve protected financial, payment, credit, ticket & support records
    const anonymizedEmail = `${anonymizedRef.toLowerCase()}@anonymized.oriva.local`;

    const ordersRes = await supabase
      .from('orders')
      .update({
        buyer_user_id: null,
        buyer_name: 'Anonymized Account',
        buyer_email: anonymizedEmail,
        buyer_phone: '',
        anonymized_user_ref: anonymizedRef,
      })
      .eq('buyer_user_id', targetUserId)
      .select('id');
    const ordersCount = ordersRes.error
      ? (
          await supabase
            .from('orders')
            .update({
              buyer_user_id: null,
              buyer_name: 'Anonymized Account',
              buyer_email: anonymizedEmail,
              buyer_phone: '',
            })
            .eq('buyer_user_id', targetUserId)
            .select('id')
        ).data?.length || 0
      : ordersRes.data?.length || 0;
    outcomes.push({
      category: 'Event Orders & Payment Receipts',
      disposition: ordersCount > 0 ? 'anonymized' : 'skipped',
      count: ordersCount,
      note: ordersCount > 0 ? `Anonymized under ${anonymizedRef} and retained for financial compliance.` : 'No order records.',
    });

    const ticketsRes = await supabase
      .from('tickets')
      .update({
        holder_user_id: null,
        holder_name: 'Anonymized Account',
        holder_email: anonymizedEmail,
        anonymized_user_ref: anonymizedRef,
      })
      .eq('holder_user_id', targetUserId)
      .select('id');
    const ticketsCount = ticketsRes.error
      ? (
          await supabase
            .from('tickets')
            .update({
              holder_user_id: null,
              holder_name: 'Anonymized Account',
              holder_email: anonymizedEmail,
            })
            .eq('holder_user_id', targetUserId)
            .select('id')
        ).data?.length || 0
      : ticketsRes.data?.length || 0;
    outcomes.push({
      category: 'Event Tickets',
      disposition: ticketsCount > 0 ? 'anonymized' : 'skipped',
      count: ticketsCount,
      note: ticketsCount > 0 ? `Ticket holder PII scrubbed (${anonymizedRef}).` : 'No ticket records.',
    });

    const memPayRes = await supabase
      .from('membership_payments')
      .update({
        user_id: null,
        anonymized_user_ref: anonymizedRef,
      })
      .eq('user_id', targetUserId)
      .select('id');
    const memPayCount = !memPayRes.error ? memPayRes.data?.length || 0 : 0;
    outcomes.push({
      category: 'Membership Financial Ledger',
      disposition: memPayCount > 0 ? 'anonymized' : 'skipped',
      count: memPayCount,
      note:
        memPayCount > 0
          ? `Retained without user PII under ${anonymizedRef}.`
          : memPayRes.error
            ? 'Requires migration 0008 for nullable membership_payments user_id.'
            : 'No membership payment records.',
    });

    const creditRes = await supabase
      .from('task_credit_ledger')
      .update({
        user_id: null,
        anonymized_user_ref: anonymizedRef,
      })
      .eq('user_id', targetUserId)
      .select('id');
    const creditCount = !creditRes.error ? creditRes.data?.length || 0 : 0;
    outcomes.push({
      category: 'Task Credit Ledger',
      disposition: creditCount > 0 ? 'anonymized' : 'skipped',
      count: creditCount,
      note: creditCount > 0 ? `Credit audit trail retained under ${anonymizedRef}.` : 'No credit ledger records.',
    });

    const attPointRes = await supabase
      .from('attendance_point_ledger')
      .update({
        user_id: null,
        anonymized_user_ref: anonymizedRef,
      })
      .eq('user_id', targetUserId)
      .select('id');
    const attPointCount = !attPointRes.error ? attPointRes.data?.length || 0 : 0;
    outcomes.push({
      category: 'Attendance Point Ledger',
      disposition: attPointCount > 0 ? 'anonymized' : 'skipped',
      count: attPointCount,
      note:
        attPointCount > 0
          ? `Attendance point audit trail retained under ${anonymizedRef}.`
          : 'No attendance point ledger records.',
    });

    const supportRes = await supabase
      .from('support_requests')
      .update({
        requester_user_id: null,
        requester_name: 'Anonymized Account',
        requester_email: anonymizedEmail,
        anonymized_user_ref: anonymizedRef,
      })
      .eq('requester_user_id', targetUserId)
      .select('id');
    const supportCount = supportRes.error
      ? (
          await supabase
            .from('support_requests')
            .update({
              requester_user_id: null,
              requester_name: 'Anonymized Account',
              requester_email: anonymizedEmail,
            })
            .eq('requester_user_id', targetUserId)
            .select('id')
        ).data?.length || 0
      : supportRes.data?.length || 0;
    outcomes.push({
      category: 'Support Requests',
      disposition: supportCount > 0 ? 'anonymized' : 'skipped',
      count: supportCount,
      note: supportCount > 0 ? `Requester PII scrubbed (${anonymizedRef}).` : 'No support requests.',
    });

    const auditAnonRes = await supabase
      .from('audit_logs')
      .update({
        actor_user_id: null,
        actor_email: anonymizedRef,
        anonymized_user_ref: anonymizedRef,
      })
      .eq('actor_user_id', targetUserId)
      .select('id');
    const auditCount = auditAnonRes.error
      ? (
          await supabase
            .from('audit_logs')
            .update({
              actor_user_id: null,
              actor_email: anonymizedRef,
            })
            .eq('actor_user_id', targetUserId)
            .select('id')
        ).data?.length || 0
      : auditAnonRes.data?.length || 0;
    outcomes.push({
      category: 'Security & Operational Audit Logs',
      disposition: auditCount > 0 ? 'retained' : 'skipped',
      count: auditCount,
      note: auditCount > 0 ? `Audit trail preserved with ${anonymizedRef}.` : 'No historical actor logs.',
    });

    // 2. Unlink structural/authorship references cleanly
    await Promise.all([
      safeUnlink(supabase, 'departments', 'head_user_id', targetUserId),
      safeUnlink(supabase, 'attendance_sessions', 'created_by', targetUserId),
      safeUnlink(supabase, 'attendance_sessions', 'finalized_by', targetUserId),
      safeUnlink(supabase, 'attendance_sessions', 'points_processed_by', targetUserId),
      safeUnlink(supabase, 'attendance_records', 'recorded_by', targetUserId),
      safeUnlink(supabase, 'attendance_point_ledger', 'actor_user_id', targetUserId),
      safeUnlink(supabase, 'tasks', 'created_by', targetUserId),
      safeUnlink(supabase, 'tasks', 'assigned_to', targetUserId),
      safeUnlink(supabase, 'tasks', 'assigned_by', targetUserId),
      safeUnlink(supabase, 'tasks', 'approved_by', targetUserId),
      safeUnlink(supabase, 'task_submissions', 'reviewed_by', targetUserId),
      safeUnlink(supabase, 'task_credit_ledger', 'actor_user_id', targetUserId),
      safeUnlink(supabase, 'documents', 'uploaded_by', targetUserId),
      safeUnlink(supabase, 'calendar_events', 'created_by', targetUserId),
      safeUnlink(supabase, 'events', 'created_by', targetUserId),
      safeUnlink(supabase, 'announcements', 'author_id', targetUserId),
      safeUnlink(supabase, 'event_checkins', 'checked_in_by', targetUserId),
      safeUnlink(supabase, 'orders', 'verified_by', targetUserId),
      safeUnlink(supabase, 'membership_payments', 'verified_by', targetUserId),
      safeUnlink(supabase, 'membership_applications', 'reviewed_by', targetUserId),
      safeUnlink(supabase, 'memberships', 'approved_by', targetUserId),
      safeUnlink(supabase, 'membership_requests', 'reviewed_by', targetUserId),
      safeUnlink(supabase, 'membership_requests', 'return_confirmed_by', targetUserId),
      safeUnlink(supabase, 'support_requests', 'assigned_to', targetUserId),
      safeUnlink(supabase, 'application_circulars', 'created_by', targetUserId),
      safeUnlink(supabase, 'application_circulars', 'updated_by', targetUserId),
      safeUnlink(supabase, 'roles', 'created_by', targetUserId),
      safeUnlink(supabase, 'department_permissions', 'updated_by', targetUserId),
      safeUnlink(supabase, 'department_role_permissions', 'updated_by', targetUserId),
      safeUnlink(supabase, 'user_permission_exceptions', 'updated_by', targetUserId),
      safeUnlink(supabase, 'temporary_permission_grants', 'granted_by', targetUserId),
      safeUnlink(supabase, 'temporary_permission_grants', 'revoked_by', targetUserId),
      safeUnlink(supabase, 'permission_change_history', 'actor_user_id', targetUserId),
      safeUnlink(supabase, 'department_transfer_history', 'actor_user_id', targetUserId),
      safeUnlink(supabase, 'deletion_requests', 'requested_by', targetUserId),
      safeUnlink(supabase, 'deletion_requests', 'approved_by', targetUserId),
      safeUnlink(supabase, 'site_cms_state', 'updated_by', targetUserId),
      safeUnlink(supabase, 'site_cms_pages', 'updated_by', targetUserId),
      safeUnlink(supabase, 'site_cms_versions', 'actor_user_id', targetUserId),
      safeUnlink(supabase, 'site_media_assets', 'uploaded_by', targetUserId),
    ]);

    // 3. Remove personal Storage files across personal buckets
    let storageObjectsDeleted = 0;
    for (const bucket of PERSONAL_STORAGE_BUCKETS) {
      const paths = await listUserBucketPaths(supabase, bucket, targetUserId);
      if (paths.length > 0) {
        const { error: remErr } = await supabase.storage.from(bucket).remove(paths);
        if (!remErr) {
          storageObjectsDeleted += paths.length;
        }
      }
    }
    outcomes.push({
      category: 'Personal Storage Objects',
      disposition: storageObjectsDeleted > 0 ? 'deleted' : 'skipped',
      count: storageObjectsDeleted,
      note:
        storageObjectsDeleted > 0
          ? 'Deleted user avatars, application files, and task proof uploads.'
          : 'No personal storage objects found.',
    });

    // 4. Delete personal & account tables in dependency order
    const docAckDeleted = await safeDeleteCount(supabase, 'document_acknowledgements', 'user_id', targetUserId);
    const taskSubsDeleted = await safeDeleteCount(supabase, 'task_submissions', 'user_id', targetUserId);
    const taskAssignDeleted = await safeDeleteCount(supabase, 'task_assignments', 'user_id', targetUserId);
    const attDeleted = await safeDeleteCount(supabase, 'attendance_records', 'user_id', targetUserId);
    const contribDeleted = await safeDeleteCount(supabase, 'member_contributions', 'user_id', targetUserId);
    const notifDeleted = await safeDeleteCount(supabase, 'notifications', 'user_id', targetUserId);
    await safeDeleteCount(supabase, 'notifications', 'target_user_id', targetUserId);
    const memReqDeleted = await safeDeleteCount(supabase, 'membership_requests', 'user_id', targetUserId);
    const memHistDeleted = await safeDeleteCount(supabase, 'membership_history', 'user_id', targetUserId);
    const memAppsDeleted = await safeDeleteCount(supabase, 'membership_applications', 'applicant_user_id', targetUserId);
    const deptTransDeleted = await safeDeleteCount(supabase, 'department_transfer_history', 'user_id', targetUserId);
    const deptMemDeleted = await safeDeleteCount(supabase, 'department_members', 'user_id', targetUserId);
    const roleAssignDeleted = await safeDeleteCount(supabase, 'user_role_assignments', 'user_id', targetUserId);
    const permExcDeleted = await safeDeleteCount(supabase, 'user_permission_exceptions', 'user_id', targetUserId);
    const tempGrantsDeleted = await safeDeleteCount(supabase, 'temporary_permission_grants', 'user_id', targetUserId);
    const guestCustDeleted = await safeDeleteCount(supabase, 'guest_customers', 'user_id', targetUserId);
    const membershipsDeleted = await safeDeleteCount(supabase, 'memberships', 'user_id', targetUserId);
    const userRolesDeleted = await safeDeleteCount(supabase, 'user_roles', 'user_id', targetUserId);

    // Delete root profile row
    const { error: profileDeleteErr } = await supabase.from('profiles').delete().eq('id', targetUserId);
    if (profileDeleteErr) {
      throw new AccountDeletionError(
        profileDeleteErr.code === '23503'
          ? 'Foreign-key dependency prevented final profile purge. Apply migration 0008 in Supabase SQL Editor and retry.'
          : `Failed to purge root profile: ${profileDeleteErr.message}`,
        profileDeleteErr.code === '23503' ? 503 : 500
      );
    }

    outcomes.push(
      {
        category: 'Profile, Role & Digital ORIVA ID',
        disposition: 'deleted',
        count: 1 + userRolesDeleted + membershipsDeleted + roleAssignDeleted,
        note: 'Root profile, primary role, custom role assignments, and Digital ORIVA ID removed.',
      },
      {
        category: 'Department Placements & Transfers',
        disposition: deptMemDeleted + deptTransDeleted > 0 ? 'deleted' : 'skipped',
        count: deptMemDeleted + deptTransDeleted,
        note: 'Department memberships and transfer logs removed.',
      },
      {
        category: 'Membership Applications & Requests',
        disposition: memAppsDeleted + memReqDeleted + memHistDeleted > 0 ? 'deleted' : 'skipped',
        count: memAppsDeleted + memReqDeleted + memHistDeleted,
        note: 'Applications, leave/resignation requests, and lifecycle transitions deleted.',
      },
      {
        category: 'Attendance, Task Proofs & Activity Records',
        disposition:
          attDeleted + taskSubsDeleted + taskAssignDeleted + contribDeleted + docAckDeleted > 0
            ? 'deleted'
            : 'skipped',
        count: attDeleted + taskSubsDeleted + taskAssignDeleted + contribDeleted + docAckDeleted,
        note: 'Attendance records, task submissions/assignments, contributions, and acknowledgements deleted.',
      },
      {
        category: 'Notifications, Guest Profile & Permission Exceptions',
        disposition:
          notifDeleted + guestCustDeleted + permExcDeleted + tempGrantsDeleted > 0 ? 'deleted' : 'skipped',
        count: notifDeleted + guestCustDeleted + permExcDeleted + tempGrantsDeleted,
        note: 'Notifications, guest CRM record, permission exceptions, and temporary grants purged.',
      }
    );

    // 5. Delete / revoke Firebase Authentication account
    const fbRes = await deleteFirebaseAuthUser(targetUserId);

    // 6. Write deletion tombstone to permanently block session reuse
    await supabase.from('deleted_account_tombstones').upsert(
      {
        user_id: targetUserId,
        email_hash: emailHash,
        deleted_by: actorUid,
        deleted_by_email: actorEmail,
        reason: trimmedReason,
        firebase_deleted: fbRes.deleted,
        retention_report: {
          anonymizedRef,
          outcomes,
          storageObjectsDeleted,
        },
        deleted_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' }
    );

    const completedAt = new Date().toISOString();

    // 7. Update deletion_requests record & write immutable audit log
    await supabase
      .from('deletion_requests')
      .update({
        lifecycle_status: 'completed',
        executed_at: completedAt,
        storage_objects_deleted: storageObjectsDeleted,
        retention_report: {
          anonymizedRef,
          firebaseDeleted: fbRes.deleted,
          firebaseStatusNote: fbRes.note,
          outcomes,
        },
        execution_note: `Permanently purged by ${actorEmail}. ${fbRes.note}`,
      })
      .eq('id', deletionRequestId);

    await writeAuditLog({
      actorUserId: actorUid,
      actorEmail,
      action: 'account_permanently_deleted',
      entityType: 'user_account',
      entityId: targetUserId,
      logCategory: 'security',
      isFinancialProtected: true,
      targetSummary: `${impact.fullName} (${anonymizedRef})`,
      metadata: {
        deletionRequestId,
        anonymizedRef,
        reason: trimmedReason,
        firebaseDeleted: fbRes.deleted,
        storageObjectsDeleted,
        outcomes,
      },
    });

    return {
      deletionRequestId,
      targetUserId,
      anonymizedRef,
      status: 'completed',
      firebaseDeleted: fbRes.deleted,
      firebaseStatusNote: fbRes.note,
      storageObjectsDeleted,
      outcomes,
      completedAt,
    };
  } catch (err) {
    await supabase
      .from('deletion_requests')
      .update({
        lifecycle_status: 'failed',
        execution_note: err instanceof Error ? err.message : 'Account deletion execution failed.',
      })
      .eq('id', deletionRequestId)
      .then(() => undefined);

    if (err instanceof AccountDeletionError) {
      throw err;
    }
    throw new AccountDeletionError(
      err instanceof Error ? err.message : 'Permanent account deletion failed.',
      500
    );
  }
}
