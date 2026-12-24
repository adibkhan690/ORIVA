import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  AuthError,
  loadUserGovernanceData,
  logUnauthorizedAccess,
  requireAuth,
  writeAuditLog,
} from '@/lib/auth/server-auth';
import { getFirebaseAuthUserMetadata } from '@/lib/firebase/server-verify';
import { checkSharedRateLimit } from '@/lib/rate-limit';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const SENSITIVE_AUDIT_KEYS = /(password|secret|token|authorization|cookie|reset_link|oobcode|credential|private_key)/i;

function sanitizeAuditMetadata(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (SENSITIVE_AUDIT_KEYS.test(k)) continue;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = '[structured]';
    } else if (typeof v === 'string' && v.length > 240) {
      out[k] = `${v.slice(0, 240)}…`;
    } else {
      out[k] = v;
    }
  }
  return out;
}

const updateMemberDetailsSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(120).optional(),
  phone: z.string().trim().max(40).optional(),
  organizationTitle: z.string().trim().max(120).optional(),
  bio: z.string().trim().max(1000).optional(),
  tier: z.string().trim().min(2).max(80).optional(),
  reason: z.string().trim().min(5, 'Provide a clear reason (at least 5 characters).').max(400),
});

async function canInspectTargetUser(
  ctx: Awaited<ReturnType<typeof requireAuth>>,
  targetUserId: string
): Promise<{
  allowed: boolean;
  isSuperAdmin: boolean;
  isHrAuthorized: boolean;
  sharesHeadedDept: boolean;
  targetRole: string;
}> {
  const isSuperAdmin = ctx.role === 'super_admin';
  const isHrAuthorized =
    !isSuperAdmin &&
    (ctx.isHrHead ||
      ctx.role === 'administrator' ||
      ctx.hasPermission('roles.view') ||
      ctx.hasPermission('members.view'));

  const supabase = getSupabaseAdminClient();
  const [{ data: targetRoleRow }, { data: targetDeptRows }] = await Promise.all([
    supabase.from('user_roles').select('role').eq('user_id', targetUserId).maybeSingle(),
    supabase.from('department_members').select('department_id, status').eq('user_id', targetUserId),
  ]);

  const targetRole = targetRoleRow?.role || 'applicant';
  const targetActiveDeptIds = (targetDeptRows || [])
    .filter((d) => !d.status || d.status === 'active')
    .map((d) => d.department_id as string);
  const sharesHeadedDept =
    ctx.headedDepartmentIds.length > 0 &&
    targetActiveDeptIds.some((deptId) => ctx.headedDepartmentIds.includes(deptId));

  if (isSuperAdmin) {
    return { allowed: true, isSuperAdmin, isHrAuthorized: false, sharesHeadedDept, targetRole };
  }

  // Non-Super-Admin users cannot inspect Super Admin private security/administrative details
  if (targetRole === 'super_admin') {
    return { allowed: false, isSuperAdmin, isHrAuthorized, sharesHeadedDept, targetRole };
  }

  if (isHrAuthorized) {
    return { allowed: true, isSuperAdmin, isHrAuthorized, sharesHeadedDept, targetRole };
  }

  if (ctx.role === 'department_head' && sharesHeadedDept) {
    return { allowed: true, isSuperAdmin, isHrAuthorized: false, sharesHeadedDept, targetRole };
  }

  return { allowed: false, isSuperAdmin, isHrAuthorized, sharesHeadedDept, targetRole };
}

/**
 * GET /api/admin/users/[id]/details
 * Lazy-loaded, strictly authorized member details endpoint.
 * Never returns passwords, password hashes, tokens, or unauthorized fields.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireAuth(req);
    const { id: targetUserId } = await context.params;
    if (!targetUserId || targetUserId.length > 128) {
      return NextResponse.json({ error: 'Invalid user identifier.' }, { status: 400 });
    }

    const rl = await checkSharedRateLimit(`admin_user_details:${ctx.firebaseUser.uid}`, 90, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many member detail lookups. Please pause briefly.' },
        {
          status: 429,
          headers: rl.retryAfterSeconds > 0 ? { 'Retry-After': String(rl.retryAfterSeconds) } : undefined,
        }
      );
    }

    const access = await canInspectTargetUser(ctx, targetUserId);
    if (!access.allowed) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: `/api/admin/users/${targetUserId}/details`,
        reason: 'Insufficient authorization to inspect target member details',
      });
      return NextResponse.json(
        { error: 'You are not authorized to inspect this member profile.' },
        { status: 403 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const [
      gov,
      fbMeta,
      membershipRes,
      latestAppRes,
      memHistoryRes,
      exceptionsRes,
      roleRowRes,
      auditRes,
      permHistoryRes,
    ] = await Promise.all([
      loadUserGovernanceData(targetUserId),
      getFirebaseAuthUserMetadata(targetUserId),
      supabase.from('memberships').select('*').eq('user_id', targetUserId).maybeSingle(),
      supabase
        .from('membership_applications')
        .select('id, date_of_birth, status, created_at')
        .eq('applicant_user_id', targetUserId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from('membership_history')
        .select('id, previous_status, new_status, actor_email, reason, admin_note, created_at')
        .eq('user_id', targetUserId)
        .order('created_at', { ascending: false })
        .limit(15)
        .then((r) => (r.error ? { data: [] } : r)),
      supabase
        .from('user_permission_exceptions')
        .select('id, permission_code, effect, reason, created_at')
        .eq('user_id', targetUserId)
        .order('created_at', { ascending: false })
        .then((r) => (r.error ? { data: [] } : r)),
      supabase
        .from('user_roles')
        .select('role, granted_permissions, assigned_by, updated_at')
        .eq('user_id', targetUserId)
        .maybeSingle(),
      access.isSuperAdmin || ctx.hasPermission('audit.view')
        ? supabase
            .from('audit_logs')
            .select('id, action, entity_type, actor_user_id, actor_email, outcome, metadata, created_at')
            .eq('entity_id', targetUserId)
            .order('created_at', { ascending: false })
            .limit(15)
            .then((r) => (r.error ? { data: [] } : r))
        : Promise.resolve({ data: [] }),
      access.isSuperAdmin || ctx.hasPermission('roles.view')
        ? supabase
            .from('permission_change_history')
            .select('id, target_type, actor_email, reason, created_at')
            .eq('target_id', targetUserId)
            .order('created_at', { ascending: false })
            .limit(10)
            .then((r) => (r.error ? { data: [] } : r))
        : Promise.resolve({ data: [] }),
    ]);

    if (!gov.profile) {
      return NextResponse.json({ error: 'User profile not found.' }, { status: 404 });
    }

    const profile = gov.profile;
    const membership = membershipRes.data || null;
    const canSeePrivatePersonal =
      access.isSuperAdmin || access.isHrAuthorized || ctx.hasPermission('members.view');
    const canSeeAudit = access.isSuperAdmin || ctx.hasPermission('audit.view');
    const canSeePermissions =
      access.isSuperAdmin || access.isHrAuthorized || ctx.hasPermission('roles.view');

    const auditHistory = (auditRes.data || []).map((row) => ({
      id: row.id,
      action: row.action,
      entity_type: row.entity_type,
      actor_user_id: row.actor_user_id,
      actor_email: row.actor_email,
      outcome: row.outcome || 'success',
      metadata: sanitizeAuditMetadata(row.metadata),
      created_at: row.created_at,
    }));

    const latestAdminAudit = auditHistory[0] || null;
    const lastPermChange = (permHistoryRes.data || [])[0] || null;
    const lastAdminModifiedAt =
      latestAdminAudit?.created_at ||
      lastPermChange?.created_at ||
      profile.updated_at ||
      null;
    const lastAdminModifiedBy =
      latestAdminAudit?.actor_email || lastPermChange?.actor_email || null;

    const primaryDept =
      gov.departmentMemberships.find(
        (dm) => (!dm.status || dm.status === 'active') && dm.is_primary
      ) ||
      gov.departmentMemberships.find((dm) => !dm.status || dm.status === 'active') ||
      null;

    const canManageTarget =
      access.isSuperAdmin ||
      (!['super_admin', 'administrator'].includes(access.targetRole) &&
        (ctx.isHrHead || ctx.hasPermission('members.edit')));

    const capabilities = {
      canEditProfile: access.isSuperAdmin || (canManageTarget && ctx.hasPermission('members.edit')),
      canEditOrgInfo: access.isSuperAdmin || (canManageTarget && ctx.hasPermission('members.edit')),
      canChangeDepartment:
        access.isSuperAdmin || (canManageTarget && ctx.hasPermission('members.edit')),
      canChangeRole: access.isSuperAdmin,
      canManagePermissions: access.isSuperAdmin,
      canResetPassword:
        targetUserId !== ctx.firebaseUser.uid &&
        (access.isSuperAdmin || (ctx.isHrHead && !['super_admin', 'administrator'].includes(access.targetRole))),
      canSuspend:
        targetUserId !== ctx.firebaseUser.uid &&
        (access.isSuperAdmin || (ctx.isHrHead && !['super_admin', 'administrator'].includes(access.targetRole))),
      canRestore:
        targetUserId !== ctx.firebaseUser.uid &&
        (access.isSuperAdmin || (ctx.isHrHead && !['super_admin', 'administrator'].includes(access.targetRole))),
      canViewAudit: canSeeAudit,
      canDelete: targetUserId !== ctx.firebaseUser.uid && access.isSuperAdmin,
    };

    const passwordStatus = fbMeta.available
      ? fbMeta.passwordStatus
      : 'unavailable';

    return NextResponse.json({
      userId: targetUserId,
      personal: {
        fullName: profile.full_name || '',
        displayName: profile.full_name || '',
        avatarUrl: profile.avatar_url || '',
        email: profile.email || '',
        phone: canSeePrivatePersonal ? profile.phone || '' : null,
        dateOfBirth: canSeePrivatePersonal ? latestAppRes.data?.date_of_birth || null : null,
        bio: profile.bio || '',
        organizationTitle: profile.organization_title || '',
        privateFieldsMasked: !canSeePrivatePersonal,
      },
      account: {
        firebaseUid: profile.id,
        createdAt: fbMeta.creationTime || profile.created_at || null,
        updatedAt: profile.updated_at || null,
        lastSignInAt: fbMeta.lastSignInTime || null,
        authProviders: fbMeta.providers,
        firebaseDisabled: fbMeta.disabled,
        firebaseAdminAvailable: fbMeta.available,
        accountStatus: profile.account_status,
        emailVerified: fbMeta.available ? Boolean(fbMeta.emailVerified) : Boolean(profile.email_verified),
        passwordStatus,
        passwordStatusNote: fbMeta.note,
        restrictionStatus: gov.accountState.restrictionStatus,
        restrictionReason: gov.accountState.restrictionReason || '',
        restrictionExpiresAt: gov.accountState.restrictionExpiresAt || null,
        accountClassification: gov.accountState.accountClassification,
        isGuestCustomer: Boolean(gov.accountState.isGuestCustomer),
        registrationSource: 'Existing self-registration workflow',
      },
      organizational: {
        digitalIdCode: membership?.member_code || null,
        membershipId: membership?.id || null,
        membershipStatus: membership?.status || null,
        digitalIdStatus: membership?.digital_id_status || null,
        tier: membership?.tier || null,
        joinedAt: membership?.joined_at || null,
        expiresAt: membership?.expires_at || null,
        renewalEnabled: membership ? Boolean(membership.renewal_enabled) : null,
        onHoldStartedAt: membership?.on_hold_started_at || null,
        holdExpiresAt: membership?.hold_expires_at || null,
        retiredAt: membership?.retired_at || null,
        primaryDepartment: primaryDept
          ? {
              id: primaryDept.department_id,
              name: primaryDept.department?.name || 'Department',
              roleTitle: primaryDept.role_title,
              joinedAt: primaryDept.joined_at,
            }
          : null,
        departments: gov.departmentMemberships.map((dm) => ({
          id: dm.id,
          departmentId: dm.department_id,
          name: dm.department?.name || 'Department',
          slug: dm.department?.slug || '',
          roleTitle: dm.role_title,
          status: dm.status || 'active',
          isPrimary: Boolean(dm.is_primary),
          joinedAt: dm.joined_at,
        })),
        headedDepartments: gov.headedDepartments,
        designation: profile.organization_title || primaryDept?.role_title || null,
        primaryRole: gov.role,
        assignedRoles: gov.assignedRoles.map((r) => ({
          id: r.id,
          name: r.name,
          slug: r.slug,
          status: r.status,
          departmentId: r.department_id || null,
        })),
        membershipHistory: memHistoryRes.data || [],
      },
      permissions: canSeePermissions
        ? {
            restricted: false,
            primaryRole: gov.role,
            effectivePermissions: gov.effectivePermissions,
            deniedPermissions: gov.deniedPermissions,
            permissionSources: gov.permissionSources,
            directGrantedPermissions: (roleRowRes.data?.granted_permissions as string[]) || [],
            userExceptions: exceptionsRes.data || [],
            temporaryGrants: gov.activeTemporaryGrants,
          }
        : {
            restricted: true,
            primaryRole: gov.role,
            effectivePermissions: [],
            deniedPermissions: [],
            permissionSources: {},
            directGrantedPermissions: [],
            userExceptions: [],
            temporaryGrants: [],
          },
      administrative: {
        registrationChannel: 'Existing self-registration workflow',
        createdAt: profile.created_at || null,
        lastAdminModifiedAt,
        lastAdminModifiedBy,
        currentAccountStatus: profile.account_status,
        auditRestricted: !canSeeAudit,
        auditHistory,
        permissionChangeHistory: permHistoryRes.data || [],
      },
      capabilities,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('Admin user details GET error:', err);
    return NextResponse.json({ error: 'Unable to load member details.' }, { status: 500 });
  }
}

/**
 * PATCH /api/admin/users/[id]/details
 * Updates authorized personal/organizational profile fields WITHOUT altering
 * membership status, Digital ID status, roles, permissions, or passwords.
 */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireAuth(req);
    const { id: targetUserId } = await context.params;
    if (!targetUserId || targetUserId.length > 128) {
      return NextResponse.json({ error: 'Invalid user identifier.' }, { status: 400 });
    }

    const rl = await checkSharedRateLimit(`admin_user_profile_edit:${ctx.firebaseUser.uid}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many profile updates. Please wait briefly.' },
        {
          status: 429,
          headers: rl.retryAfterSeconds > 0 ? { 'Retry-After': String(rl.retryAfterSeconds) } : undefined,
        }
      );
    }

    const access = await canInspectTargetUser(ctx, targetUserId);
    const canEdit =
      access.isSuperAdmin ||
      (access.allowed &&
        !['super_admin', 'administrator'].includes(access.targetRole) &&
        ctx.hasPermission('members.edit'));

    if (!canEdit) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: `/api/admin/users/${targetUserId}/details (PATCH)`,
        reason: 'Insufficient authorization to edit target member profile',
      });
      return NextResponse.json(
        { error: 'You are not authorized to edit this member profile.' },
        { status: 403 }
      );
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }
    const parsed = updateMemberDetailsSchema.safeParse(body);
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message || 'Invalid profile update payload.';
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const { data: currentProfile } = await supabase
      .from('profiles')
      .select('id, email, full_name, phone, organization_title, bio')
      .eq('id', targetUserId)
      .maybeSingle();

    if (!currentProfile) {
      return NextResponse.json({ error: 'User profile not found.' }, { status: 404 });
    }

    const profileUpdate: Record<string, unknown> = {};
    if (parsed.data.fullName !== undefined) profileUpdate.full_name = parsed.data.fullName;
    if (parsed.data.phone !== undefined) profileUpdate.phone = parsed.data.phone;
    if (parsed.data.organizationTitle !== undefined) {
      profileUpdate.organization_title = parsed.data.organizationTitle;
    }
    if (parsed.data.bio !== undefined) profileUpdate.bio = parsed.data.bio;

    const changedFields: string[] = [];
    if (Object.keys(profileUpdate).length > 0) {
      profileUpdate.updated_at = new Date().toISOString();
      const { error: updErr } = await supabase
        .from('profiles')
        .update(profileUpdate)
        .eq('id', targetUserId);
      if (updErr) {
        return NextResponse.json({ error: 'Unable to update profile fields.' }, { status: 500 });
      }
      changedFields.push(...Object.keys(profileUpdate).filter((k) => k !== 'updated_at'));
    }

    if (parsed.data.tier !== undefined) {
      const { data: memRow } = await supabase
        .from('memberships')
        .select('id, tier')
        .eq('user_id', targetUserId)
        .maybeSingle();
      if (memRow) {
        const { error: tierErr } = await supabase
          .from('memberships')
          .update({ tier: parsed.data.tier, updated_at: new Date().toISOString() })
          .eq('id', memRow.id);
        if (tierErr) {
          return NextResponse.json({ error: 'Profile saved, but membership tier update failed.' }, { status: 500 });
        }
        changedFields.push('membership_tier');
      }
    }

    if (changedFields.length === 0) {
      return NextResponse.json({ error: 'No changes provided.' }, { status: 400 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'admin_member_profile_updated',
      entityType: 'profiles',
      entityId: targetUserId,
      logCategory: 'security',
      metadata: {
        targetEmail: currentProfile.email,
        changedFields,
        reason: parsed.data.reason,
      },
    });

    return NextResponse.json({ updated: true, changedFields });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('Admin user details PATCH error:', err);
    return NextResponse.json({ error: 'Unable to save member profile changes.' }, { status: 500 });
  }
}
