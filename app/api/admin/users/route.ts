import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { setFirebaseCustomRoleClaim } from '@/lib/firebase/server-verify';
import { sanitizePermissionsForNonSuperAdmin } from '@/lib/permissions';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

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
  accountStatus: z.enum(['active', 'suspended', 'pending_verification']).optional(),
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
    ] = await Promise.all([
      supabase.from('profiles').select('*').order('created_at', { ascending: false }),
      supabase.from('user_roles').select('*'),
      supabase.from('permissions').select('*').order('category'),
      supabase.from('memberships').select('*'),
      supabase.from('roles').select('*').order('name'),
      supabase.from('user_role_assignments').select('user_id, role_id'),
    ]);

    const roleMap = new Map((roles || []).map((r) => [r.user_id, r]));
    const membershipMap = new Map((memberships || []).map((m) => [m.user_id, m]));
    const customRoleMap = new Map((customRolesRes.data || []).map((r) => [r.id, r]));

    const userCustomRoleMap = new Map<string, { id: string; name: string; slug: string; status: string }[]>();
    if (!assignmentsRes.error && Array.isArray(assignmentsRes.data)) {
      for (const a of assignmentsRes.data) {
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
        });
      }
    }

    const users = (profiles || []).map((p) => ({
      ...p,
      role: roleMap.get(p.id)?.role || 'applicant',
      granted_permissions: roleMap.get(p.id)?.granted_permissions || [],
      assigned_roles: userCustomRoleMap.get(p.id) || [],
      membership: membershipMap.get(p.id) || null,
    }));

    return NextResponse.json({
      users,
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

    const { userId, role, grantedPermissions, customRoleIds, accountStatus } = parsed.data;
    if (userId === ctx.firebaseUser.uid && role !== 'super_admin') {
      return NextResponse.json(
        { error: 'Super Admin cannot downgrade their own active Super Admin role.' },
        { status: 400 }
      );
    }

    const safePerms =
      role === 'super_admin'
        ? grantedPermissions
        : sanitizePermissionsForNonSuperAdmin(grantedPermissions);

    const supabase = getSupabaseAdminClient();
    await supabase.from('user_roles').upsert(
      {
        user_id: userId,
        role,
        granted_permissions: safePerms,
        assigned_by: ctx.firebaseUser.uid,
      },
      { onConflict: 'user_id' }
    );

    if (accountStatus) {
      await supabase
        .from('profiles')
        .update({ account_status: accountStatus })
        .eq('id', userId);
    }

    // Sync multi-role assignments if provided
    if (Array.isArray(customRoleIds)) {
      // Strip super-admin protected custom role from non-super-admin users
      let filteredIds = customRoleIds;
      if (role !== 'super_admin') {
        const { data: protectedRoles } = await supabase
          .from('roles')
          .select('id')
          .eq('is_protected', true);
        const protectedSet = new Set((protectedRoles || []).map((r) => r.id));
        filteredIds = customRoleIds.filter((rid) => !protectedSet.has(rid));
      }

      const delRes = await supabase.from('user_role_assignments').delete().eq('user_id', userId);
      if (!delRes.error && filteredIds.length > 0) {
        await supabase.from('user_role_assignments').insert(
          filteredIds.map((rid) => ({
            user_id: userId,
            role_id: rid,
            assigned_by: ctx.firebaseUser.uid,
          }))
        );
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
      },
    });

    await supabase
      .from('permission_change_history')
      .insert({
        target_type: 'user_role',
        target_id: userId,
        target_label: userId,
        actor_user_id: ctx.firebaseUser.uid,
        actor_email: ctx.firebaseUser.email,
        previous_state: {},
        new_state: { role, grantedPermissions: safePerms, customRoleIds: customRoleIds || [], accountStatus },
        reason: 'Updated user system role and role assignments',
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
