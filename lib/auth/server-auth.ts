import { NextRequest } from 'next/server';
import { verifyFirebaseIdToken, type VerifiedFirebaseUser } from '@/lib/firebase/server-verify';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import type { Profile, UserRoleType } from '@/lib/types';

export interface AuthenticatedContext {
  firebaseUser: VerifiedFirebaseUser;
  profile: Profile | null;
  role: UserRoleType;
  permissions: string[];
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
  const [{ data: profile }, { data: roleRow }] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', firebaseUser.uid).maybeSingle(),
    supabase.from('user_roles').select('*').eq('user_id', firebaseUser.uid).maybeSingle(),
  ]);

  if (profile?.account_status === 'suspended') {
    throw new AuthError('Your ORIVA account is currently suspended.', 403);
  }

  const role: UserRoleType = (roleRow?.role as UserRoleType) || 'applicant';
  const permissions: string[] = Array.isArray(roleRow?.granted_permissions)
    ? roleRow.granted_permissions
    : [];

  if (options?.allowedRoles && options.allowedRoles.length > 0) {
    const roleMatches = options.allowedRoles.includes(role);
    const permMatches =
      options.requiredPermission &&
      (role === 'super_admin' || permissions.includes(options.requiredPermission));

    if (!roleMatches && !permMatches) {
      throw new AuthError('Insufficient organizational permissions for this operation.', 403);
    }
  } else if (options?.requiredPermission) {
    if (role !== 'super_admin' && !permissions.includes(options.requiredPermission)) {
      throw new AuthError('Missing required permission: ' + options.requiredPermission, 403);
    }
  }

  return {
    firebaseUser,
    profile: (profile as Profile) ?? null,
    role,
    permissions,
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
