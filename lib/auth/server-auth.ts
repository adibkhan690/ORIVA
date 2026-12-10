import { NextRequest } from 'next/server';
import { verifyFirebaseIdToken, type VerifiedFirebaseUser } from '@/lib/firebase/server-verify';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { hasEffectivePermission, resolveEffectivePermissions } from '@/lib/permissions';
import type { CustomRoleRecord, Profile, UserRoleType } from '@/lib/types';

export interface AuthenticatedContext {
  firebaseUser: VerifiedFirebaseUser;
  profile: Profile | null;
  role: UserRoleType;
  permissions: string[];
  assignedRoles: CustomRoleRecord[];
  hasPermission: (permCode: string) => boolean;
}

export class AuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.status = status;
  }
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

  const supabase = getSupabaseAdminClient();
  const [{ data: profile }, { data: roleRow }, assignmentsRes] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', firebaseUser.uid).maybeSingle(),
    supabase.from('user_roles').select('*').eq('user_id', firebaseUser.uid).maybeSingle(),
    supabase
      .from('user_role_assignments')
      .select('role:roles(*)')
      .eq('user_id', firebaseUser.uid),
  ]);

  if (profile?.account_status === 'suspended') {
    throw new AuthError('Your ORIVA account is currently suspended.', 403);
  }

  const role: UserRoleType = (roleRow?.role as UserRoleType) || 'applicant';
  const directPermissions: string[] = Array.isArray(roleRow?.granted_permissions)
    ? roleRow.granted_permissions
    : [];

  // Gracefully ignore missing 0003 table before migration is run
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

  const effectivePermissions = resolveEffectivePermissions({
    role,
    directPermissions,
    assignedRoles,
  });

  if (options?.requireSuperAdmin && role !== 'super_admin') {
    throw new AuthError('Super Admin privileges are required for this operation.', 403);
  }

  if (options?.allowedRoles && options.allowedRoles.length > 0) {
    const roleMatches = options.allowedRoles.includes(role);
    const permMatches =
      options.requiredPermission &&
      hasEffectivePermission(role, effectivePermissions, options.requiredPermission);

    if (!roleMatches && !permMatches) {
      throw new AuthError('Insufficient organizational permissions for this operation.', 403);
    }
  } else if (options?.requiredPermission) {
    if (!hasEffectivePermission(role, effectivePermissions, options.requiredPermission)) {
      throw new AuthError('Access denied for this action.', 403);
    }
  }

  return {
    firebaseUser,
    profile: (profile as Profile) ?? null,
    role,
    permissions: effectivePermissions,
    assignedRoles,
    hasPermission: (permCode: string) =>
      hasEffectivePermission(role, effectivePermissions, permCode),
  };
}

export async function writeAuditLog(params: {
  actorUserId: string | null;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId?: string;
  metadata?: Record<string, unknown>;
}) {
  try {
    const supabase = getSupabaseAdminClient();
    await supabase.from('audit_logs').insert({
      actor_user_id: params.actorUserId,
      actor_email: params.actorEmail,
      action: params.action,
      entity_type: params.entityType,
      entity_id: params.entityId || '',
      metadata: params.metadata || {},
    });
  } catch (err) {
    console.error('Audit log write failed:', err);
  }
}
