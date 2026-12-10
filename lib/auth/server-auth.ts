import { NextRequest } from 'next/server';
import { verifyFirebaseIdToken, type VerifiedFirebaseUser } from '@/lib/firebase/server-verify';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import {
  hasEffectivePermission,
  resolveHierarchicalPermissions,
  type DepartmentContextInput,
} from '@/lib/permissions';
import type {
  AuditLogCategory,
  AuditOutcome,
  CustomRoleRecord,
  DepartmentPermissionRecord,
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
  department: { id: string; slug: string; name: string } | null;
}

export interface AuthenticatedContext {
  firebaseUser: VerifiedFirebaseUser;
  profile: Profile | null;
  role: UserRoleType;
  membershipStatus: MembershipStatus | null;
  permissions: string[];
  deniedPermissions: string[];
  permissionSources: Record<string, string[]>;
  assignedRoles: CustomRoleRecord[];
  departmentMemberships: DepartmentMembershipInfo[];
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
    ['orders', 'payments', 'tickets', 'finance'].includes(entityLower) ||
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
      'membership_requests',
      'memberships',
    ].includes(entityLower) ||
    /role|perm|grant|exception|super_admin|suspend|ban|auth|security|setting|policy|cleanup|denied|unauthorized|approve|reject|delete|archive|restore|guest/.test(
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
      // Fallback safely when migration 0005 has not been applied yet in Supabase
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
    { data: profile },
    { data: roleRow },
    { data: membershipRow },
    assignmentsRes,
    deptMembersRes,
    exceptionsRes,
    tempGrantsRes,
  ] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
    supabase.from('user_roles').select('*').eq('user_id', userId).maybeSingle(),
    supabase.from('memberships').select('status, member_code, tier').eq('user_id', userId).maybeSingle(),
    supabase.from('user_role_assignments').select('role:roles(*)').eq('user_id', userId),
    supabase
      .from('department_members')
      .select('id, department_id, role_title, joined_at, department:departments(id, slug, name)')
      .eq('user_id', userId),
    supabase.from('user_permission_exceptions').select('*').eq('user_id', userId),
    supabase
      .from('temporary_permission_grants')
      .select('*')
      .eq('user_id', userId)
      .is('revoked_at', null),
  ]);

  const departmentMemberships: DepartmentMembershipInfo[] = [];
  const deptInputs: DepartmentContextInput[] = [];
  if (!deptMembersRes.error && Array.isArray(deptMembersRes.data)) {
    for (const row of deptMembersRes.data) {
      const deptRaw = (row as { department?: { id: string; slug: string; name: string } | { id: string; slug: string; name: string }[] | null }).department;
      const dept = Array.isArray(deptRaw) ? deptRaw[0] : deptRaw;
      departmentMemberships.push({
        id: row.id as string,
        department_id: row.department_id as string,
        role_title: (row.role_title as string) || 'Member',
        joined_at: row.joined_at as string,
        department: dept || null,
      });
      if (dept) {
        deptInputs.push({ id: dept.id, slug: dept.slug, name: dept.name });
      }
    }
  }

  let departmentPermissions: Pick<DepartmentPermissionRecord, 'department_id' | 'permission_code' | 'effect'>[] = [];
  if (deptInputs.length > 0) {
    const deptIds = deptInputs.map((d) => d.id);
    const deptPermRes = await supabase
      .from('department_permissions')
      .select('department_id, permission_code, effect')
      .in('department_id', deptIds);
    if (!deptPermRes.error && Array.isArray(deptPermRes.data)) {
      departmentPermissions = deptPermRes.data as Pick<
        DepartmentPermissionRecord,
        'department_id' | 'permission_code' | 'effect'
      >[];
    }
  }

  const assignedRoles: CustomRoleRecord[] = [];
  if (!assignmentsRes.error && Array.isArray(assignmentsRes.data)) {
    for (const row of assignmentsRes.data) {
      const r = (row as { role?: CustomRoleRecord | CustomRoleRecord[] | null }).role;
      const roleObj = Array.isArray(r) ? r[0] : r;
      if (roleObj && roleObj.id) {
        assignedRoles.push(roleObj);
      }
    }
  }

  const userExceptions: UserPermissionExceptionRecord[] =
    !exceptionsRes.error && Array.isArray(exceptionsRes.data)
      ? (exceptionsRes.data as UserPermissionExceptionRecord[])
      : [];

  const nowMs = Date.now();
  const activeTemporaryGrants: TemporaryPermissionGrantRecord[] =
    !tempGrantsRes.error && Array.isArray(tempGrantsRes.data)
      ? (tempGrantsRes.data as TemporaryPermissionGrantRecord[]).filter((g) => {
          const s = new Date(g.starts_at).getTime();
          const e = new Date(g.expires_at).getTime();
          return !g.revoked_at && !Number.isNaN(s) && !Number.isNaN(e) && nowMs >= s && nowMs <= e;
        })
      : [];

  const role: UserRoleType = (roleRow?.role as UserRoleType) || 'applicant';
  const directPermissions: string[] = Array.isArray(roleRow?.granted_permissions)
    ? roleRow.granted_permissions
    : [];
  const membershipStatus = (membershipRow?.status as MembershipStatus) || null;

  const resolved = resolveHierarchicalPermissions({
    role,
    accountStatus: profile?.account_status || 'active',
    membershipStatus,
    departments: deptInputs,
    departmentPermissions,
    directPermissions,
    assignedRoles,
    userExceptions,
    temporaryGrants: activeTemporaryGrants,
  });

  return {
    profile: (profile as Profile) ?? null,
    role,
    membershipStatus,
    assignedRoles,
    departmentMemberships,
    activeTemporaryGrants,
    userExceptions,
    departmentPermissions,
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

  if (gov.profile?.account_status === 'suspended') {
    await logUnauthorizedAccess({
      actorUserId: firebaseUser.uid,
      actorEmail: firebaseUser.email,
      resource: req.nextUrl.pathname,
      reason: 'Suspended account attempted protected access',
    });
    throw new AuthError('Your ORIVA account is currently suspended.', 403);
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
    permissions: gov.effectivePermissions,
    deniedPermissions: gov.deniedPermissions,
    permissionSources: gov.permissionSources,
    assignedRoles: gov.assignedRoles,
    departmentMemberships: gov.departmentMemberships,
    activeTemporaryGrants: gov.activeTemporaryGrants,
    hasPermission: (permCode: string) =>
      hasEffectivePermission(gov.role, gov.effectivePermissions, permCode),
  };
}
