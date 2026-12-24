import { NextRequest } from 'next/server';
import { verifyFirebaseIdToken, type VerifiedFirebaseUser } from '@/lib/firebase/server-verify';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { deriveAccountStatusState, getRestrictionMessage } from '@/lib/account-status';
import {
  hasEffectivePermission,
  resolveHierarchicalPermissions,
  type DepartmentContextInput,
} from '@/lib/permissions';
import type {
  AccountStateSnapshot,
  AuditLogCategory,
  AuditOutcome,
  CustomRoleRecord,
  DepartmentPermissionRecord,
  DepartmentRolePermissionRecord,
  MembershipStatus,
  Profile,
  TemporaryPermissionGrantRecord,
  UserPermissionExceptionRecord,
  UserRoleType,
} from '@/lib/types';

export interface DepartmentMembershipInfo {
  id: string;
  department_id: string;
  role_title: string;
  joined_at: string;
  status?: 'active' | 'on_leave' | 'ended';
  is_primary?: boolean;
  department: { id: string; slug: string; name: string; status?: string } | null;
}

export interface HeadedDepartmentInfo {
  id: string;
  slug: string;
  name: string;
}

export interface AuthenticatedContext {
  firebaseUser: VerifiedFirebaseUser;
  profile: Profile | null;
  role: UserRoleType;
  membershipStatus: MembershipStatus | null;
  accountState: AccountStateSnapshot;
  permissions: string[];
  deniedPermissions: string[];
  permissionSources: Record<string, string[]>;
  assignedRoles: CustomRoleRecord[];
  departmentMemberships: DepartmentMembershipInfo[];
  headedDepartments: HeadedDepartmentInfo[];
  headedDepartmentIds: string[];
  isHrHead: boolean;
  activeTemporaryGrants: TemporaryPermissionGrantRecord[];
  hasPermission: (permCode: string) => boolean;
}

export class AuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.status = status;
  }
}

export function classifyAuditEvent(params: {
  action: string;
  entityType: string;
  outcome?: AuditOutcome;
  logCategory?: AuditLogCategory;
  isFinancialProtected?: boolean;
}): {
  logCategory: AuditLogCategory;
  isFinancialProtected: boolean;
  retentionDays: number;
} {
  const actionLower = (params.action || '').toLowerCase();
  const entityLower = (params.entityType || '').toLowerCase();

  const isFinancial =
    Boolean(params.isFinancialProtected) ||
    ['orders', 'payments', 'membership_payments', 'tickets', 'finance'].includes(entityLower) ||
    /payment|order|ticket|payout|refund|verify_payment/.test(actionLower);

  const isSecurityAction =
    params.logCategory === 'security' ||
    isFinancial ||
    params.outcome === 'denied' ||
    params.outcome === 'failure' ||
    [
      'user_roles',
      'roles',
      'department_permissions',
      'user_permission_exceptions',
      'temporary_permission_grants',
      'permission_change_history',
      'platform_settings',
      'audit_logs',
      'cleanup_execution_logs',
      'guest_customers',
      'membership_applications',
      'application_circulars',
      'membership_requests',
      'memberships',
      'task_credit_ledger',
      'attendance_point_ledger',
      'deletion_requests',
      'department_transfer_history',
    ].includes(entityLower) ||
    /role|perm|grant|exception|super_admin|suspend|ban|restrict|auth|security|setting|policy|cleanup|denied|unauthorized|approve|reject|delete|archive|restore|guest|transfer|purge|legal_hold|circular|credit|attendance_point|finalize/.test(
      actionLower
    );

  const logCategory: AuditLogCategory = params.logCategory
    ? params.logCategory
    : isSecurityAction
      ? 'security'
      : 'operational';

  const retentionDays = isFinancial ? 365 : logCategory === 'security' ? 90 : 7;

  return { logCategory, isFinancialProtected: isFinancial, retentionDays };
}

export async function writeAuditLog(params: {
  actorUserId: string | null;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId?: string;
  metadata?: Record<string, unknown>;
  logCategory?: AuditLogCategory;
  outcome?: AuditOutcome;
  isFinancialProtected?: boolean;
  underInvestigation?: boolean;
  retentionDays?: number;
  targetSummary?: string;
}) {
  try {
    const supabase = getSupabaseAdminClient();
    const outcome: AuditOutcome = params.outcome || 'success';
    const classified = classifyAuditEvent({
      action: params.action,
      entityType: params.entityType,
      outcome,
      logCategory: params.logCategory,
      isFinancialProtected: params.isFinancialProtected,
    });

    const fullPayload = {
      actor_user_id: params.actorUserId,
      actor_email: params.actorEmail,
      action: params.action,
      entity_type: params.entityType,
      entity_id: params.entityId || '',
      metadata: params.metadata || {},
      log_category: classified.logCategory,
      outcome,
      is_financial_protected: classified.isFinancialProtected,
      under_investigation: Boolean(params.underInvestigation),
      retention_days: params.retentionDays ?? classified.retentionDays,
      target_summary: params.targetSummary || '',
    };

    const { error } = await supabase.from('audit_logs').insert(fullPayload);
    if (error && (error.code === '42703' || /column|schema cache/i.test(error.message || ''))) {
      await supabase.from('audit_logs').insert({
        actor_user_id: params.actorUserId,
        actor_email: params.actorEmail,
        action: params.action,
        entity_type: params.entityType,
        entity_id: params.entityId || '',
        metadata: {
          ...(params.metadata || {}),
          _log_category: classified.logCategory,
          _outcome: outcome,
        },
      });
    }
  } catch (err) {
    console.error('Audit log write failed:', err);
  }
}

export async function logUnauthorizedAccess(params: {
  actorUserId: string | null;
  actorEmail: string;
  resource: string;
  reason: string;
  metadata?: Record<string, unknown>;
}) {
  await writeAuditLog({
    actorUserId: params.actorUserId,
    actorEmail: params.actorEmail,
    action: 'unauthorized_access_attempt',
    entityType: 'security',
    entityId: params.resource,
    logCategory: 'security',
    outcome: 'denied',
    targetSummary: params.resource,
    metadata: {
      reason: params.reason,
      ...(params.metadata || {}),
    },
  });
}

export async function loadUserGovernanceData(userId: string) {
  const supabase = getSupabaseAdminClient();
  const [
    { data: profileRaw },
    { data: roleRow },
    { data: membershipRow },
    { data: latestApp },
    assignmentsRes,
    deptMembersRes,
    headedDeptsRes,
    tombstoneRes,
    exceptionsRes,
    tempGrantsRes,
    ordersCountRes,
    guestCountRes,
  ] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
    supabase.from('user_roles').select('*').eq('user_id', userId).maybeSingle(),
    supabase.from('memberships').select('*').eq('user_id', userId).maybeSingle(),
    supabase
      .from('membership_applications')
      .select('id, status')
      .eq('applicant_user_id', userId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('user_role_assignments')
      .select('*, role:roles(*)')
      .eq('user_id', userId),
    supabase
      .from('department_members')
      .select('*, department:departments(id, slug, name, status)')
      .eq('user_id', userId),
    supabase
      .from('departments')
      .select('id, slug, name, status')
      .eq('head_user_id', userId),
    supabase.from('deleted_account_tombstones').select('user_id, deleted_at').eq('user_id', userId).maybeSingle(),
    supabase.from('user_permission_exceptions').select('*').eq('user_id', userId),
    supabase
      .from('temporary_permission_grants')
      .select('*')
      .eq('user_id', userId)
      .is('revoked_at', null),
    supabase.from('orders').select('id', { count: 'exact', head: true }).eq('buyer_user_id', userId),
    supabase.from('guest_customers').select('id', { count: 'exact', head: true }).eq('user_id', userId),
  ]);

  const isDeletedTombstoned = Boolean(!tombstoneRes.error && tombstoneRes.data?.user_id);
  const headedDepartments: HeadedDepartmentInfo[] = [];
  if (!headedDeptsRes.error && Array.isArray(headedDeptsRes.data)) {
    for (const d of headedDeptsRes.data) {
      if (!d.status || d.status === 'active') {
        headedDepartments.push({ id: d.id as string, slug: d.slug as string, name: d.name as string });
      }
    }
  }
  const headedDepartmentIds = headedDepartments.map((d) => d.id);
  const isHrHead = headedDepartments.some((d) => d.slug === 'hr-and-administration');

  let profile = profileRaw as Profile | null;

  // Auto-lift expired temporary restriction transparently
  if (
    profile?.restriction_status === 'temporarily_restricted' &&
    profile.restriction_expires_at &&
    new Date(profile.restriction_expires_at).getTime() <= Date.now()
  ) {
    const { data: restored } = await supabase
      .from('profiles')
      .update({
        restriction_status: 'normal',
        restriction_reason: '',
        restriction_expires_at: null,
        account_status: profile.email_verified ? 'active' : 'pending_verification',
      })
      .eq('id', userId)
      .select('*')
      .maybeSingle();
    if (restored) {
      profile = restored as Profile;
    }
  }

  const departmentMemberships: DepartmentMembershipInfo[] = [];
  const deptInputs: DepartmentContextInput[] = [];
  if (!deptMembersRes.error && Array.isArray(deptMembersRes.data)) {
    for (const row of deptMembersRes.data) {
      const dmStatus = (row as { status?: string }).status || 'active';
      // Ended placements remain in history but no longer grant active operational dept access
      if (dmStatus === 'ended') continue;

      const deptRaw = (
        row as {
          department?:
            | { id: string; slug: string; name: string; status?: string }
            | { id: string; slug: string; name: string; status?: string }[]
            | null;
        }
      ).department;
      const dept = Array.isArray(deptRaw) ? deptRaw[0] : deptRaw;
      departmentMemberships.push({
        id: row.id as string,
        department_id: row.department_id as string,
        role_title: (row.role_title as string) || 'Member',
        joined_at: row.joined_at as string,
        status: dmStatus as 'active' | 'on_leave' | 'ended',
        is_primary: Boolean((row as { is_primary?: boolean }).is_primary ?? true),
        department: dept || null,
      });
      if (dept && (!dept.status || dept.status === 'active') && dmStatus === 'active') {
        deptInputs.push({ id: dept.id, slug: dept.slug, name: dept.name });
      }
    }
  }

  // Ensure headed active departments are also represented in deptInputs for hierarchy lookup
  for (const hd of headedDepartments) {
    if (!deptInputs.some((d) => d.id === hd.id)) {
      deptInputs.push(hd);
    }
  }

  let departmentPermissions: Pick<DepartmentPermissionRecord, 'department_id' | 'permission_code' | 'effect'>[] = [];
  let departmentRolePermissions: Pick<
    DepartmentRolePermissionRecord,
    'department_id' | 'role_slug' | 'permission_code' | 'effect'
  >[] = [];

  if (deptInputs.length > 0) {
    const deptIds = deptInputs.map((d) => d.id);
    const [deptPermRes, deptRolePermRes] = await Promise.all([
      supabase
        .from('department_permissions')
        .select('department_id, permission_code, effect')
        .in('department_id', deptIds),
      supabase
        .from('department_role_permissions')
        .select('department_id, role_slug, permission_code, effect')
        .in('department_id', deptIds),
    ]);
    if (!deptPermRes.error && Array.isArray(deptPermRes.data)) {
      departmentPermissions = deptPermRes.data as Pick<
        DepartmentPermissionRecord,
        'department_id' | 'permission_code' | 'effect'
      >[];
    }
    if (!deptRolePermRes.error && Array.isArray(deptRolePermRes.data)) {
      departmentRolePermissions = deptRolePermRes.data as Pick<
        DepartmentRolePermissionRecord,
        'department_id' | 'role_slug' | 'permission_code' | 'effect'
      >[];
    }
  }

  const nowMs = Date.now();
  const assignedRoles: (CustomRoleRecord & { assignment_status?: string; expires_at?: string | null })[] = [];
  const expiredAssignmentIds: string[] = [];
  if (!assignmentsRes.error && Array.isArray(assignmentsRes.data)) {
    for (const row of assignmentsRes.data) {
      const assignStatus = (row as { status?: string }).status || 'active';
      const expiresAt = (row as { expires_at?: string | null }).expires_at || null;
      if (assignStatus !== 'active') continue;
      if (expiresAt && new Date(expiresAt).getTime() <= nowMs) {
        expiredAssignmentIds.push(row.id as string);
        continue;
      }
      const r = (row as { role?: CustomRoleRecord | CustomRoleRecord[] | null }).role;
      const roleObj = Array.isArray(r) ? r[0] : r;
      if (roleObj && roleObj.id) {
        assignedRoles.push({
          ...roleObj,
          assignment_status: assignStatus,
          expires_at: expiresAt,
        });
      }
    }
  }
  if (expiredAssignmentIds.length > 0) {
    await supabase
      .from('user_role_assignments')
      .update({ status: 'expired' })
      .in('id', expiredAssignmentIds);
  }

  const userExceptions: UserPermissionExceptionRecord[] =
    !exceptionsRes.error && Array.isArray(exceptionsRes.data)
      ? (exceptionsRes.data as UserPermissionExceptionRecord[])
      : [];

  const activeTemporaryGrants: TemporaryPermissionGrantRecord[] =
    !tempGrantsRes.error && Array.isArray(tempGrantsRes.data)
      ? (tempGrantsRes.data as TemporaryPermissionGrantRecord[]).filter((g) => {
          const s = new Date(g.starts_at).getTime();
          const e = new Date(g.expires_at).getTime();
          return !g.revoked_at && !Number.isNaN(s) && !Number.isNaN(e) && nowMs >= s && nowMs <= e;
        })
      : [];

  const role: UserRoleType = (roleRow?.role as UserRoleType) || 'public_visitor';
  const directPermissions: string[] = Array.isArray(roleRow?.granted_permissions)
    ? roleRow.granted_permissions
    : [];
  const membershipStatus = (membershipRow?.status as MembershipStatus) || null;

  const accountState = deriveAccountStatusState({
    profile,
    systemRole: role,
    membership: membershipRow || null,
    latestApplication: latestApp || null,
    assignedRoles,
    hasOrdersOrGuestRecord: (ordersCountRes.count || 0) > 0 || (guestCountRes.count || 0) > 0,
  });

  const resolved = resolveHierarchicalPermissions({
    role,
    accountStatus: profile?.account_status || 'active',
    restrictionStatus: accountState.restrictionStatus,
    membershipStatus,
    departments: deptInputs,
    headedDepartmentIds,
    departmentPermissions,
    departmentRolePermissions,
    directPermissions,
    assignedRoles,
    userExceptions,
    temporaryGrants: activeTemporaryGrants,
  });

  return {
    profile,
    role,
    membershipStatus,
    accountState,
    assignedRoles,
    departmentMemberships,
    headedDepartments,
    headedDepartmentIds,
    isHrHead,
    isDeletedTombstoned,
    activeTemporaryGrants,
    userExceptions,
    departmentPermissions,
    departmentRolePermissions,
    effectivePermissions: resolved.effectivePermissions,
    deniedPermissions: resolved.deniedPermissions,
    permissionSources: resolved.sourcesByPermission,
  };
}

export async function requireAuth(
  req: NextRequest,
  options?: {
    requireVerifiedEmail?: boolean;
    allowedRoles?: UserRoleType[];
    requiredPermission?: string;
    requireSuperAdmin?: boolean;
  }
): Promise<AuthenticatedContext> {
  const authHeader = req.headers.get('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    throw new AuthError('Missing authorization token.', 401);
  }

  const token = authHeader.slice(7).trim();
  let firebaseUser: VerifiedFirebaseUser;
  try {
    firebaseUser = await verifyFirebaseIdToken(token);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid authentication token.';
    throw new AuthError(msg, 401);
  }

  const requireVerified = options?.requireVerifiedEmail ?? true;
  if (requireVerified && !firebaseUser.emailVerified) {
    throw new AuthError('Email verification is required before accessing protected resources.', 403);
  }

  const gov = await loadUserGovernanceData(firebaseUser.uid);

  if (gov.isDeletedTombstoned) {
    throw new AuthError('This ORIVA account has been permanently deleted and is blocked from platform access.', 403);
  }

  if (
    gov.profile?.account_status === 'suspended' ||
    gov.accountState.restrictionStatus !== 'normal'
  ) {
    const reasonMsg =
      getRestrictionMessage(gov.accountState.restrictionStatus, gov.accountState.restrictionReason) ||
      'Your ORIVA account is currently suspended or restricted.';
    await logUnauthorizedAccess({
      actorUserId: firebaseUser.uid,
      actorEmail: firebaseUser.email,
      resource: req.nextUrl.pathname,
      reason: `Restricted account (${gov.accountState.restrictionStatus}) attempted protected access`,
    });
    throw new AuthError(reasonMsg, 403);
  }

  if (options?.requireSuperAdmin && gov.role !== 'super_admin') {
    await logUnauthorizedAccess({
      actorUserId: firebaseUser.uid,
      actorEmail: firebaseUser.email,
      resource: req.nextUrl.pathname,
      reason: 'Super Admin required',
    });
    throw new AuthError('Super Admin privileges are required for this operation.', 403);
  }

  if (options?.allowedRoles && options.allowedRoles.length > 0) {
    const roleMatches = options.allowedRoles.includes(gov.role);
    const permMatches =
      options.requiredPermission &&
      hasEffectivePermission(gov.role, gov.effectivePermissions, options.requiredPermission);

    if (!roleMatches && !permMatches) {
      await logUnauthorizedAccess({
        actorUserId: firebaseUser.uid,
        actorEmail: firebaseUser.email,
        resource: req.nextUrl.pathname,
        reason: `Requires role [${options.allowedRoles.join(', ')}] or permission ${options.requiredPermission || 'none'}`,
      });
      throw new AuthError('Insufficient organizational permissions for this operation.', 403);
    }
  } else if (options?.requiredPermission) {
    if (!hasEffectivePermission(gov.role, gov.effectivePermissions, options.requiredPermission)) {
      await logUnauthorizedAccess({
        actorUserId: firebaseUser.uid,
        actorEmail: firebaseUser.email,
        resource: req.nextUrl.pathname,
        reason: `Missing required permission ${options.requiredPermission}`,
      });
      throw new AuthError('Access denied for this action.', 403);
    }
  }

  return {
    firebaseUser,
    profile: gov.profile,
    role: gov.role,
    membershipStatus: gov.membershipStatus,
    accountState: gov.accountState,
    permissions: gov.effectivePermissions,
    deniedPermissions: gov.deniedPermissions,
    permissionSources: gov.permissionSources,
    assignedRoles: gov.assignedRoles,
    departmentMemberships: gov.departmentMemberships,
    headedDepartments: gov.headedDepartments,
    headedDepartmentIds: gov.headedDepartmentIds,
    isHrHead: gov.isHrHead,
    activeTemporaryGrants: gov.activeTemporaryGrants,
    hasPermission: (permCode: string) =>
      hasEffectivePermission(gov.role, gov.effectivePermissions, permCode),
  };
}
