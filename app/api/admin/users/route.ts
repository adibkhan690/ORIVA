import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { deriveAccountStatusState } from '@/lib/account-status';
import { setFirebaseCustomRoleClaim } from '@/lib/firebase/server-verify';
import { recordMembershipTransition } from '@/lib/notifications/server-notifications';
import { sanitizePermissionsForNonSuperAdmin } from '@/lib/permissions';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import type { UserRoleType } from '@/lib/types';

const updateUserRoleSchema = z.object({
  userId: z.string().min(1).max(128),
  role: z.enum([
    'public_visitor',
    'applicant',
    'member',
    'guest_customer',
    'department_head',
    'administrator',
    'super_admin',
  ]),
  grantedPermissions: z.array(z.string().max(60)).optional().default([]),
  customRoleIds: z.array(z.string().uuid()).optional(),
  roleAssignmentExpiries: z.record(z.string().uuid(), z.string().nullable()).optional(),
  accountStatus: z.enum(['active', 'suspended', 'pending_verification']).optional(),
  restrictionStatus: z
    .enum([
      'normal',
      'temporarily_restricted',
      'permanently_banned',
      'access_restricted',
      'email_blocked',
    ])
    .optional(),
  restrictionReason: z.string().max(500).optional(),
  restrictionExpiresAt: z.string().nullable().optional(),
  restoreMembershipOnUnban: z.boolean().optional().default(true),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    if (
      ctx.role !== 'super_admin' &&
      !ctx.hasPermission('roles.view') &&
      !ctx.hasPermission('members.view')
    ) {
      return NextResponse.json({ error: 'Access denied to Users & Access directory.' }, { status: 403 });
    }

    const supabase = getSupabaseAdminClient();
    const [
      { data: profiles },
      { data: roles },
      { data: permissions },
      { data: memberships },
      customRolesRes,
      assignmentsRes,
      appsRes,
      ordersRes,
      guestsRes,
      departmentsRes,
      deptMembersRes,
    ] = await Promise.all([
      supabase.from('profiles').select('*').order('created_at', { ascending: false }),
      supabase.from('user_roles').select('*'),
      supabase.from('permissions').select('*').order('category'),
      supabase.from('memberships').select('*'),
      supabase.from('roles').select('*').order('name'),
      supabase
        .from('user_role_assignments')
        .select('user_id, role_id, status, expires_at, department_id')
        .then(async (res) => {
          if (!res.error) return res;
          return supabase.from('user_role_assignments').select('user_id, role_id');
        }),
      supabase
        .from('membership_applications')
        .select('applicant_user_id, status, created_at')
        .order('created_at', { ascending: false }),
      supabase.from('orders').select('buyer_user_id'),
      supabase.from('guest_customers').select('user_id'),
      supabase.from('departments').select('id, name, slug, status').order('name'),
      supabase
        .from('department_members')
        .select('user_id, department_id, status')
        .then(async (res) => {
          if (!res.error) return res;
          return supabase.from('department_members').select('user_id, department_id');
        }),
    ]);

    const roleMap = new Map((roles || []).map((r) => [r.user_id, r]));
    const membershipMap = new Map((memberships || []).map((m) => [m.user_id, m]));
    const customRoleMap = new Map((customRolesRes.data || []).map((r) => [r.id, r]));

    const latestAppMap = new Map<string, { status: string }>();
    for (const a of appsRes.data || []) {
      if (a.applicant_user_id && !latestAppMap.has(a.applicant_user_id)) {
        latestAppMap.set(a.applicant_user_id, { status: a.status });
      }
    }

    const guestOrOrderUsers = new Set<string>();
    for (const o of ordersRes.data || []) {
      if (o.buyer_user_id) guestOrOrderUsers.add(o.buyer_user_id);
    }
    for (const g of guestsRes.data || []) {
      if (g.user_id) guestOrOrderUsers.add(g.user_id);
    }

    const nowMs = Date.now();
    const userCustomRoleMap = new Map<
      string,
      {
        id: string;
        name: string;
        slug: string;
        status: string;
        assignment_status: string;
        expires_at: string | null;
        department_id: string | null;
      }[]
    >();
    if (!assignmentsRes.error && Array.isArray(assignmentsRes.data)) {
      for (const a of assignmentsRes.data as {
        user_id: string;
        role_id: string;
        status?: string;
        expires_at?: string | null;
        department_id?: string | null;
      }[]) {
        const assignStatus = a.status || 'active';
        if (assignStatus === 'revoked' || assignStatus === 'expired') continue;
        if (a.expires_at && new Date(a.expires_at).getTime() <= nowMs) continue;
        const cr = customRoleMap.get(a.role_id);
        if (!cr) continue;
        if (!userCustomRoleMap.has(a.user_id)) {
          userCustomRoleMap.set(a.user_id, []);
        }
        userCustomRoleMap.get(a.user_id)!.push({
          id: cr.id,
          name: cr.name,
          slug: cr.slug,
          status: cr.status,
          assignment_status: assignStatus,
          expires_at: a.expires_at || null,
          department_id: a.department_id || null,
        });
      }
    }

    const deptList = ((departmentsRes.data || []) as { id: string; name: string; slug: string; status?: string }[])
      .filter((d) => !d.status || d.status === 'active');
    const deptNameMap = new Map(deptList.map((d) => [d.id, d.name]));
    const userDeptIdsMap = new Map<string, string[]>();
    for (const dm of (deptMembersRes.data || []) as { user_id: string; department_id: string; status?: string }[]) {
      if (dm.status && dm.status !== 'active') continue;
      const list = userDeptIdsMap.get(dm.user_id) || [];
      if (!list.includes(dm.department_id)) {
        list.push(dm.department_id);
      }
      userDeptIdsMap.set(dm.user_id, list);
    }

    const users = (profiles || []).map((p) => {
      const sysRole = (roleMap.get(p.id)?.role || 'applicant') as UserRoleType;
      const mem = membershipMap.get(p.id) || null;
      const assignedRoles = userCustomRoleMap.get(p.id) || [];
      const deptIds = userDeptIdsMap.get(p.id) || [];
      const accountState = deriveAccountStatusState({
        profile: p,
        systemRole: sysRole,
        membership: mem,
        latestApplication: latestAppMap.get(p.id) || null,
        assignedRoles,
        hasOrdersOrGuestRecord: guestOrOrderUsers.has(p.id),
      });

      return {
        ...p,
        role: sysRole,
        granted_permissions: roleMap.get(p.id)?.granted_permissions || [],
        assigned_roles: assignedRoles,
        department_ids: deptIds,
        department_names: deptIds.map((id) => deptNameMap.get(id)).filter((n): n is string => Boolean(n)),
        membership: mem,
        accountState,
      };
    });

    return NextResponse.json({
      users,
      departments: deptList,
      permissions: permissions || [],
      availableRoles: customRolesRes.error ? [] : customRolesRes.data || [],
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to load users directory.' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, {
      requireSuperAdmin: true,
    });

    const body = await req.json();
    const parsed = updateUserRoleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid role assignment payload.' }, { status: 400 });
    }

    const {
      userId,
      role,
      grantedPermissions,
      customRoleIds,
      roleAssignmentExpiries,
      accountStatus,
      restrictionStatus,
      restrictionReason,
      restrictionExpiresAt,
      restoreMembershipOnUnban,
    } = parsed.data;

    if (userId === ctx.firebaseUser.uid && role !== 'super_admin') {
      return NextResponse.json(
        { error: 'Super Admin cannot downgrade their own active Super Admin role.' },
        { status: 400 }
      );
    }

    const willRestrictTarget =
      (restrictionStatus && restrictionStatus !== 'normal') || accountStatus === 'suspended';

    if (userId === ctx.firebaseUser.uid && willRestrictTarget) {
      return NextResponse.json(
        { error: 'Super Admin cannot suspend or restrict their own active account.' },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();

    // Protect against removing or restricting the last active unrestricted Super Admin
    const [{ data: targetProfile }, { data: targetRoleRow }, { data: allSuperAdmins }] =
      await Promise.all([
        supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
        supabase.from('user_roles').select('*').eq('user_id', userId).maybeSingle(),
        supabase.from('user_roles').select('user_id').eq('role', 'super_admin'),
      ]);

    if (!targetProfile) {
      return NextResponse.json({ error: 'Target user profile not found.' }, { status: 404 });
    }

    const isCurrentlySuperAdmin = targetRoleRow?.role === 'super_admin';
    const isDowngradingSuperAdmin = isCurrentlySuperAdmin && role !== 'super_admin';
    if (isCurrentlySuperAdmin && (isDowngradingSuperAdmin || willRestrictTarget)) {
      const otherIds = (allSuperAdmins || [])
        .map((r) => r.user_id)
        .filter((id) => id !== userId);

      let remainingActiveSuperAdmins = 0;
      if (otherIds.length > 0) {
        const { data: otherProfiles } = await supabase
          .from('profiles')
          .select('id, account_status, restriction_status')
          .in('id', otherIds)
          .then(async (res) => {
            if (!res.error) return res;
            return supabase
              .from('profiles')
              .select('id, account_status')
              .in('id', otherIds);
          });
        remainingActiveSuperAdmins = (otherProfiles || []).filter(
          (p) =>
            p.account_status !== 'suspended' &&
            (!(p as { restriction_status?: string }).restriction_status ||
              (p as { restriction_status?: string }).restriction_status === 'normal')
        ).length;
      }

      if (remainingActiveSuperAdmins === 0) {
        return NextResponse.json(
          {
            error:
              'Cannot downgrade or restrict the last remaining active Super Admin account.',
          },
          { status: 409 }
        );
      }
    }

    const safePerms =
      role === 'super_admin'
        ? grantedPermissions
        : sanitizePermissionsForNonSuperAdmin(grantedPermissions);

    await supabase.from('user_roles').upsert(
      {
        user_id: userId,
        role,
        granted_permissions: safePerms,
        assigned_by: ctx.firebaseUser.uid,
      },
      { onConflict: 'user_id' }
    );

    const { data: targetMembership } = await supabase
      .from('memberships')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    const effectiveRestriction =
      restrictionStatus ||
      (accountStatus === 'suspended'
        ? 'temporarily_restricted'
        : accountStatus === 'active'
          ? 'normal'
          : undefined);

    if (effectiveRestriction !== undefined || accountStatus !== undefined) {
      const nextProfileUpdate: Record<string, unknown> = {};
      const nextRestriction = effectiveRestriction ?? (targetProfile.restriction_status || 'normal');
      const isNowRestricted = nextRestriction !== 'normal' || accountStatus === 'suspended';

      if (isNowRestricted) {
        nextProfileUpdate.account_status = 'suspended';
        nextProfileUpdate.restriction_status = nextRestriction === 'normal' ? 'temporarily_restricted' : nextRestriction;
        nextProfileUpdate.restriction_reason = (restrictionReason || targetProfile.restriction_reason || 'Restricted by Super Admin').trim();
        nextProfileUpdate.restriction_expires_at =
          nextRestriction === 'temporarily_restricted' ? restrictionExpiresAt || null : null;

        if (
          targetMembership &&
          ['active', 'on_leave', 'resignation_pending', 'pending_renewal'].includes(targetMembership.status)
        ) {
          nextProfileUpdate.prior_membership_status = targetMembership.status;
          await supabase
            .from('memberships')
            .update({ status: 'suspended', digital_id_status: 'suspended' })
            .eq('id', targetMembership.id)
            .then(async (res) => {
              if (res.error?.code === '42703') {
                await supabase
                  .from('memberships')
                  .update({ status: 'suspended' })
                  .eq('id', targetMembership.id);
              }
            });
          await recordMembershipTransition(supabase, {
            userId,
            membershipId: targetMembership.id,
            previousStatus: targetMembership.status,
            newStatus: 'suspended',
            actorUserId: ctx.firebaseUser.uid,
            actorEmail: ctx.firebaseUser.email,
            reason: `Account restricted (${nextProfileUpdate.restriction_status}): ${nextProfileUpdate.restriction_reason}`,
          });
        }
      } else {
        // Unban / lift restriction and restore valid standing cleanly
        const restoredAcctStatus =
          accountStatus || (targetProfile.email_verified ? 'active' : 'pending_verification');
        nextProfileUpdate.account_status = restoredAcctStatus;
        nextProfileUpdate.restriction_status = 'normal';
        nextProfileUpdate.restriction_reason = '';
        nextProfileUpdate.restriction_expires_at = null;

        if (restoreMembershipOnUnban && targetMembership && targetMembership.status === 'suspended') {
          const priorStatus = targetProfile.prior_membership_status || 'active';
          const restoredMemStatus = ['active', 'on_leave', 'resignation_pending', 'pending_renewal'].includes(
            priorStatus
          )
            ? priorStatus
            : 'active';
          const restoredDigitalIdStatus = restoredMemStatus === 'on_leave' ? 'on_leave' : 'active';

          await supabase
            .from('memberships')
            .update({
              status: restoredMemStatus,
              digital_id_status: restoredDigitalIdStatus,
            })
            .eq('id', targetMembership.id)
            .then(async (res) => {
              if (res.error?.code === '42703') {
                await supabase
                  .from('memberships')
                  .update({ status: restoredMemStatus })
                  .eq('id', targetMembership.id);
              }
            });

          await recordMembershipTransition(supabase, {
            userId,
            membershipId: targetMembership.id,
            previousStatus: 'suspended',
            newStatus: restoredMemStatus,
            actorUserId: ctx.firebaseUser.uid,
            actorEmail: ctx.firebaseUser.email,
            reason: 'Account restriction lifted and previous valid membership standing restored',
          });
        }
        nextProfileUpdate.prior_membership_status = '';
      }

      const { error: profErr } = await supabase
        .from('profiles')
        .update(nextProfileUpdate)
        .eq('id', userId);

      if (profErr?.code === '42703') {
        await supabase
          .from('profiles')
          .update({
            account_status: (nextProfileUpdate.account_status as string) || targetProfile.account_status,
          })
          .eq('id', userId);
      }
    }

    // Sync multi-role assignments cleanly with optional per-role expiry dates
    if (Array.isArray(customRoleIds)) {
      let filteredIds = customRoleIds;
      if (role !== 'super_admin') {
        const { data: protectedRoles } = await supabase
          .from('roles')
          .select('id')
          .eq('is_protected', true);
        const protectedSet = new Set((protectedRoles || []).map((r) => r.id));
        filteredIds = customRoleIds.filter((rid) => !protectedSet.has(rid));
      }

      const { data: existingAssigns, error: existingErr } = await supabase
        .from('user_role_assignments')
        .select('id, role_id, status')
        .eq('user_id', userId);

      const selectedSet = new Set(filteredIds);
      const nowIso = new Date().toISOString();

      if (!existingErr && Array.isArray(existingAssigns)) {
        const toRevokeIds = existingAssigns
          .filter((a) => !selectedSet.has(a.role_id) && a.status !== 'revoked')
          .map((a) => a.id);

        if (toRevokeIds.length > 0) {
          const revRes = await supabase
            .from('user_role_assignments')
            .update({
              status: 'revoked',
              revoked_at: nowIso,
              revoked_by: ctx.firebaseUser.uid,
            })
            .in('id', toRevokeIds);

          if (revRes.error?.code === '42703') {
            await supabase.from('user_role_assignments').delete().in('id', toRevokeIds);
          }
        }
      }

      for (const rid of filteredIds) {
        const expVal = roleAssignmentExpiries?.[rid] || null;
        const upsertRes = await supabase.from('user_role_assignments').upsert(
          {
            user_id: userId,
            role_id: rid,
            status: 'active',
            expires_at: expVal,
            revoked_at: null,
            revoked_by: null,
            assigned_by: ctx.firebaseUser.uid,
          },
          { onConflict: 'user_id,role_id' }
        );
        if (upsertRes.error?.code === '42703') {
          await supabase.from('user_role_assignments').upsert(
            {
              user_id: userId,
              role_id: rid,
              assigned_by: ctx.firebaseUser.uid,
            },
            { onConflict: 'user_id,role_id' }
          );
        }
      }
    }

    await setFirebaseCustomRoleClaim(userId, role).catch(() => false);

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'user_role_updated',
      entityType: 'user_roles',
      entityId: userId,
      logCategory: 'security',
      metadata: {
        role,
        grantedPermissions: safePerms,
        customRoleIds: customRoleIds || [],
        accountStatus,
        restrictionStatus,
        restrictionReason,
        restrictionExpiresAt,
      },
    });

    await supabase
      .from('permission_change_history')
      .insert({
        target_type: 'user_role',
        target_id: userId,
        target_label: targetProfile.full_name || targetProfile.email || userId,
        actor_user_id: ctx.firebaseUser.uid,
        actor_email: ctx.firebaseUser.email,
        previous_state: {
          role: targetRoleRow?.role,
          restriction_status: targetProfile.restriction_status || 'normal',
        },
        new_state: {
          role,
          grantedPermissions: safePerms,
          customRoleIds: customRoleIds || [],
          accountStatus,
          restrictionStatus,
        },
        reason: restrictionReason || 'Updated user system role, restriction state, and role assignments',
      })
      .then(() => undefined);

    return NextResponse.json({ updated: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to update user access.' }, { status: 500 });
  }
}
