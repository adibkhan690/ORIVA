import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  AuthError,
  loadUserGovernanceData,
  requireAuth,
  writeAuditLog,
} from '@/lib/auth/server-auth';
import {
  DEPARTMENT_ROLE_DEFAULTS,
  OFFICIAL_DEPARTMENT_DEFAULTS,
  PERMISSION_MATRIX_SECTIONS,
  SUPER_ADMIN_ONLY_PERMISSIONS,
  canEditGuestRecords,
  canViewGuestDirectory,
  canViewMemberDetailsDrawer,
  computePermissionDiff,
  getTabAccessMap,
  resolveHierarchicalPermissions,
  sanitizePermissionsForNonSuperAdmin,
} from '@/lib/permissions';
import { createNotification } from '@/lib/notifications/server-notifications';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import type { DepartmentRoleKey, UserRoleType } from '@/lib/types';

const permissionActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('save_department_permissions'),
    departmentId: z.string().uuid(),
    permissions: z.array(z.string().max(80)),
    reason: z.string().max(500).optional().default(''),
  }),
  z.object({
    action: z.literal('reset_department_defaults'),
    departmentId: z.string().uuid(),
    reason: z.string().max(500).optional().default(''),
  }),
  z.object({
    action: z.literal('save_department_role_permissions'),
    departmentId: z.string().uuid(),
    roleSlug: z.enum(['member', 'department_head', 'hr_member', 'hr_head']),
    allowPermissions: z.array(z.string().max(80)),
    denyPermissions: z.array(z.string().max(80)).optional().default([]),
    reason: z.string().max(500).optional().default(''),
  }),
  z.object({
    action: z.literal('reset_department_role_defaults'),
    departmentId: z.string().uuid(),
    roleSlug: z.enum(['member', 'department_head', 'hr_member', 'hr_head']),
    reason: z.string().max(500).optional().default(''),
  }),
  z.object({
    action: z.literal('set_user_exception'),
    userId: z.string().min(1).max(128),
    departmentId: z.string().uuid().nullable().optional(),
    permissionCode: z.string().min(2).max(80),
    effect: z.enum(['allow', 'deny']),
    reason: z.string().min(3).max(500),
  }),
  z.object({
    action: z.literal('remove_user_exception'),
    exceptionId: z.string().uuid(),
  }),
  z.object({
    action: z.literal('grant_temporary_permission'),
    userId: z.string().min(1).max(128),
    departmentId: z.string().uuid().nullable().optional(),
    permissions: z.array(z.string().min(2).max(80)).min(1),
    startsAt: z.string().min(10).max(50).optional(),
    expiresAt: z.string().min(10).max(50),
    reason: z.string().min(3).max(500),
  }),
  z.object({
    action: z.literal('revoke_temporary_permission'),
    grantId: z.string().uuid(),
    reason: z.string().max(500).optional().default('Revoked by Super Admin'),
  }),
  z.object({
    action: z.literal('simulate_access'),
    mode: z.enum(['user', 'role_department']),
    userId: z.string().optional(),
    role: z
      .enum([
        'public_visitor',
        'applicant',
        'member',
        'guest_customer',
        'department_head',
        'administrator',
        'super_admin',
      ])
      .optional(),
    departmentIds: z.array(z.string().uuid()).optional().default([]),
    headedDepartmentIds: z.array(z.string().uuid()).optional().default([]),
    customRoleIds: z.array(z.string().uuid()).optional().default([]),
  }),
]);

export async function GET(req: NextRequest) {
  try {
    await requireAuth(req, { requireSuperAdmin: true });
    const supabase = getSupabaseAdminClient();

    const [
      deptsRes,
      deptPermsRes,
      deptRolePermsRes,
      rolesRes,
      exceptionsRes,
      tempGrantsRes,
      historyRes,
      profilesRes,
      userRolesRes,
      deptMembersRes,
    ] = await Promise.all([
      supabase.from('departments').select('id, slug, name, status, head_user_id').order('name'),
      supabase.from('department_permissions').select('*'),
      supabase.from('department_role_permissions').select('*'),
      supabase.from('roles').select('id, slug, name, status, department_id, permissions, is_protected').order('name'),
      supabase.from('user_permission_exceptions').select('*').order('updated_at', { ascending: false }),
      supabase.from('temporary_permission_grants').select('*').order('created_at', { ascending: false }).limit(120),
      supabase.from('permission_change_history').select('*').order('created_at', { ascending: false }).limit(120),
      supabase.from('profiles').select('id, full_name, email, account_status, organization_title').order('full_name'),
      supabase.from('user_roles').select('user_id, role'),
      supabase.from('department_members').select('user_id, department_id, role_title, status'),
    ]);

    const migrationPending =
      deptPermsRes.error?.code === '42P01' ||
      deptRolePermsRes.error?.code === '42P01' ||
      exceptionsRes.error?.code === '42P01' ||
      tempGrantsRes.error?.code === '42P01' ||
      historyRes.error?.code === '42P01';

    const departments = deptsRes.data || [];
    const profiles = profilesRes.data || [];
    const profileMap = new Map(profiles.map((p) => [p.id, p]));
    const deptMap = new Map(departments.map((d) => [d.id, d]));
    const userRoleMap = new Map((userRolesRes.data || []).map((r) => [r.user_id, r.role]));

    // Build effective department permissions map (using DB if rows exist, otherwise official defaults fallback)
    const rawDeptPerms = !deptPermsRes.error && Array.isArray(deptPermsRes.data) ? deptPermsRes.data : [];
    const rawDeptRolePerms =
      !deptRolePermsRes.error && Array.isArray(deptRolePermsRes.data) ? deptRolePermsRes.data : [];

    const departmentPermissionsByDeptId: Record<string, string[]> = {};
    const departmentRoleMatrix: Record<
      string,
      Partial<Record<DepartmentRoleKey, { allow: string[]; deny: string[] }>>
    > = {};

    for (const dept of departments) {
      const dbRows = rawDeptPerms.filter((r) => r.department_id === dept.id);
      if (dbRows.length > 0) {
        departmentPermissionsByDeptId[dept.id] = dbRows
          .filter((r) => r.effect === 'allow')
          .map((r) => r.permission_code);
      } else {
        departmentPermissionsByDeptId[dept.id] = OFFICIAL_DEPARTMENT_DEFAULTS[dept.slug] || [
          'command_centre.view',
          'departments.view',
          'tasks.view',
          'tasks.update',
          'calendar.view',
          'events.view',
          'support.view',
          'support.create',
        ];
      }

      const roleKeys: DepartmentRoleKey[] =
        dept.slug === 'hr-and-administration' ? ['hr_member', 'hr_head'] : ['member', 'department_head'];
      departmentRoleMatrix[dept.id] = {};
      for (const rk of roleKeys) {
        const rows = rawDeptRolePerms.filter(
          (r) => r.department_id === dept.id && r.role_slug === rk
        );
        if (rows.length > 0) {
          departmentRoleMatrix[dept.id][rk] = {
            allow: rows.filter((r) => r.effect === 'allow').map((r) => r.permission_code),
            deny: rows.filter((r) => r.effect === 'deny').map((r) => r.permission_code),
          };
        } else {
          departmentRoleMatrix[dept.id][rk] = {
            allow: DEPARTMENT_ROLE_DEFAULTS[dept.slug]?.[rk] || [],
            deny: [],
          };
        }
      }
    }

    const userDeptMap = new Map<string, string[]>();
    const activeDeptCounts: Record<string, { total: number; heads: number; members: number }> = {};
    for (const d of departments) {
      activeDeptCounts[d.id] = { total: 0, heads: 0, members: 0 };
    }
    for (const dm of deptMembersRes.data || []) {
      if (!userDeptMap.has(dm.user_id)) userDeptMap.set(dm.user_id, []);
      userDeptMap.get(dm.user_id)!.push(dm.department_id);

      if (!dm.status || dm.status === 'active') {
        const prof = profileMap.get(dm.user_id);
        const dept = deptMap.get(dm.department_id);
        if (prof && prof.account_status === 'active' && activeDeptCounts[dm.department_id]) {
          activeDeptCounts[dm.department_id].total += 1;
          const isHead =
            dept?.head_user_id === dm.user_id ||
            userRoleMap.get(dm.user_id) === 'department_head';
          if (isHead) activeDeptCounts[dm.department_id].heads += 1;
          else activeDeptCounts[dm.department_id].members += 1;
        }
      }
    }

    const users = profiles.map((p) => ({
      id: p.id,
      full_name: p.full_name,
      email: p.email,
      account_status: p.account_status,
      organization_title: p.organization_title,
      role: (userRoleMap.get(p.id) || 'applicant') as UserRoleType,
      departmentIds: userDeptMap.get(p.id) || [],
    }));

    const userExceptions = (!exceptionsRes.error && exceptionsRes.data ? exceptionsRes.data : []).map((exc) => ({
      ...exc,
      user_profile: profileMap.get(exc.user_id) || null,
      department: exc.department_id ? deptMap.get(exc.department_id) || null : null,
    }));

    const temporaryGrants = (!tempGrantsRes.error && tempGrantsRes.data ? tempGrantsRes.data : []).map((g) => ({
      ...g,
      user_profile: profileMap.get(g.user_id) || null,
      department: g.department_id ? deptMap.get(g.department_id) || null : null,
    }));

    return NextResponse.json({
      departments,
      departmentPermissionsByDeptId,
      departmentRoleMatrix,
      activeDeptCounts,
      roles: rolesRes.error ? [] : rolesRes.data || [],
      userExceptions,
      temporaryGrants,
      permissionHistory: historyRes.error ? [] : historyRes.data || [],
      users,
      sections: PERMISSION_MATRIX_SECTIONS,
      superAdminOnlyPermissions: Array.from(SUPER_ADMIN_ONLY_PERMISSIONS),
      officialDefaults: OFFICIAL_DEPARTMENT_DEFAULTS,
      departmentRoleDefaults: DEPARTMENT_ROLE_DEFAULTS,
      migrationPending,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to load centralized permissions console.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, { requireSuperAdmin: true });
    const body = await req.json();
    const parsed = permissionActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid permission control request.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const p = parsed.data;

    // 1. Read-Only Access Control Simulator (ZERO state or DB mutations)
    if (p.action === 'simulate_access') {
      if (p.mode === 'user') {
        if (!p.userId) {
          return NextResponse.json({ error: 'Select a user to simulate.' }, { status: 400 });
        }
        const gov = await loadUserGovernanceData(p.userId);
        const tabAccess = getTabAccessMap(gov.role, gov.effectivePermissions);
        return NextResponse.json({
          readOnlySimulation: true,
          mode: 'user',
          subject: {
            userId: p.userId,
            fullName: gov.profile?.full_name || p.userId,
            email: gov.profile?.email || '',
            accountStatus: gov.profile?.account_status || 'active',
            membershipStatus: gov.membershipStatus,
            role: gov.role,
            departments: gov.departmentMemberships.map((d) => ({
              id: d.department_id,
              name: d.department?.name || d.department_id,
              slug: d.department?.slug || '',
              roleTitle: d.role_title,
            })),
            assignedRoles: gov.assignedRoles.map((r) => ({ id: r.id, name: r.name, status: r.status })),
          },
          effectivePermissions: gov.effectivePermissions,
          deniedPermissions: gov.deniedPermissions,
          sourcesByPermission: gov.permissionSources,
          activeTemporaryGrants: gov.activeTemporaryGrants,
          tabAccess,
          fieldVisibility: {
            memberDetailDropdown: canViewMemberDetailsDrawer(gov.role, gov.effectivePermissions),
            guestDirectoryRead: canViewGuestDirectory(gov.role, gov.effectivePermissions),
            guestDirectoryEdit: canEditGuestRecords(gov.role, gov.effectivePermissions),
          },
        });
      }

      const simRole: UserRoleType = p.role || 'member';
      const [deptsRes, deptPermsRes, deptRolePermsRes, rolesRes] = await Promise.all([
        p.departmentIds.length > 0
          ? supabase.from('departments').select('id, slug, name').in('id', p.departmentIds)
          : Promise.resolve({ data: [] }),
        p.departmentIds.length > 0
          ? supabase.from('department_permissions').select('department_id, permission_code, effect').in('department_id', p.departmentIds)
          : Promise.resolve({ data: [], error: null }),
        p.departmentIds.length > 0
          ? supabase
              .from('department_role_permissions')
              .select('department_id, role_slug, permission_code, effect')
              .in('department_id', p.departmentIds)
          : Promise.resolve({ data: [], error: null }),
        p.customRoleIds.length > 0
          ? supabase.from('roles').select('id, name, slug, status, permissions').in('id', p.customRoleIds)
          : Promise.resolve({ data: [], error: null }),
      ]);

      const deptInputs = (deptsRes.data || []).map((d) => ({ id: d.id, slug: d.slug, name: d.name }));
      const deptPerms = !deptPermsRes.error && Array.isArray(deptPermsRes.data) ? deptPermsRes.data : [];
      const deptRolePerms =
        !deptRolePermsRes.error && Array.isArray(deptRolePermsRes.data) ? deptRolePermsRes.data : [];
      const customRoles = !rolesRes.error && Array.isArray(rolesRes.data) ? rolesRes.data : [];
      const simHeadedDeptIds =
        p.headedDepartmentIds && p.headedDepartmentIds.length > 0
          ? p.headedDepartmentIds
          : simRole === 'department_head'
            ? p.departmentIds
            : [];

      const resolved = resolveHierarchicalPermissions({
        role: simRole,
        accountStatus: 'active',
        membershipStatus: 'active',
        departments: deptInputs,
        headedDepartmentIds: simHeadedDeptIds,
        departmentPermissions: deptPerms,
        departmentRolePermissions: deptRolePerms,
        assignedRoles: customRoles,
      });

      const tabAccess = getTabAccessMap(simRole, resolved.effectivePermissions);
      return NextResponse.json({
        readOnlySimulation: true,
        mode: 'role_department',
        subject: {
          role: simRole,
          departments: deptInputs,
          assignedRoles: customRoles.map((r) => ({ id: r.id, name: r.name, status: r.status })),
        },
        effectivePermissions: resolved.effectivePermissions,
        deniedPermissions: resolved.deniedPermissions,
        sourcesByPermission: resolved.sourcesByPermission,
        activeTemporaryGrants: [],
        tabAccess,
        fieldVisibility: {
          memberDetailDropdown: canViewMemberDetailsDrawer(simRole, resolved.effectivePermissions),
          guestDirectoryRead: canViewGuestDirectory(simRole, resolved.effectivePermissions),
          guestDirectoryEdit: canEditGuestRecords(simRole, resolved.effectivePermissions),
        },
      });
    }

    // 2. Save Department Permissions Matrix
    if (p.action === 'save_department_permissions') {
      const { data: dept } = await supabase
        .from('departments')
        .select('id, name, slug')
        .eq('id', p.departmentId)
        .maybeSingle();

      if (!dept) {
        return NextResponse.json({ error: 'Department not found.' }, { status: 404 });
      }

      const safePerms = sanitizePermissionsForNonSuperAdmin(p.permissions);
      const { data: existingRows, error: readErr } = await supabase
        .from('department_permissions')
        .select('permission_code, effect')
        .eq('department_id', dept.id);

      if (readErr?.code === '42P01') {
        return NextResponse.json(
          { error: 'Please execute migration 0005 in Supabase SQL Editor first.' },
          { status: 503 }
        );
      }

      const previousPerms =
        existingRows && existingRows.length > 0
          ? existingRows.filter((r) => r.effect === 'allow').map((r) => r.permission_code)
          : OFFICIAL_DEPARTMENT_DEFAULTS[dept.slug] || [];

      await supabase.from('department_permissions').delete().eq('department_id', dept.id);

      const rowsToInsert =
        safePerms.length > 0
          ? safePerms.map((code) => ({
              department_id: dept.id,
              permission_code: code,
              effect: 'allow',
              updated_by: ctx.firebaseUser.uid,
            }))
          : [
              {
                department_id: dept.id,
                permission_code: 'command_centre.view',
                effect: 'deny',
                updated_by: ctx.firebaseUser.uid,
              },
            ];

      const { error: insErr } = await supabase.from('department_permissions').insert(rowsToInsert);
      if (insErr) {
        return NextResponse.json({ error: 'Failed to persist department permissions.' }, { status: 500 });
      }

      const diff = computePermissionDiff(previousPerms, safePerms);
      await supabase.from('permission_change_history').insert({
        target_type: 'department',
        target_id: dept.id,
        target_label: dept.name,
        actor_user_id: ctx.firebaseUser.uid,
        actor_email: ctx.firebaseUser.email,
        previous_state: { permissions: previousPerms },
        new_state: { permissions: safePerms, diff },
        reason: p.reason.trim() || 'Updated department permission matrix',
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'department_permissions_updated',
        entityType: 'department_permissions',
        entityId: dept.id,
        logCategory: 'security',
        targetSummary: dept.name,
        metadata: { departmentName: dept.name, diff, reason: p.reason },
      });

      return NextResponse.json({ saved: true, permissions: safePerms, diff });
    }

    // 3. Restore Official Department Defaults
    if (p.action === 'reset_department_defaults') {
      const { data: dept } = await supabase
        .from('departments')
        .select('id, name, slug')
        .eq('id', p.departmentId)
        .maybeSingle();

      if (!dept) {
        return NextResponse.json({ error: 'Department not found.' }, { status: 404 });
      }

      const defaults = OFFICIAL_DEPARTMENT_DEFAULTS[dept.slug] || [
        'command_centre.view',
        'departments.view',
        'attendance.view',
        'contributions.view',
        'calendar.view',
        'tasks.view',
        'tasks.update',
        'events.view',
        'knowledge.view',
        'analytics.view',
        'support.view',
        'support.create',
      ];

      const { data: existingRows, error: readErr } = await supabase
        .from('department_permissions')
        .select('permission_code, effect')
        .eq('department_id', dept.id);

      if (readErr?.code === '42P01') {
        return NextResponse.json(
          { error: 'Please execute migration 0005 in Supabase SQL Editor first.' },
          { status: 503 }
        );
      }

      const previousPerms = (existingRows || [])
        .filter((r) => r.effect === 'allow')
        .map((r) => r.permission_code);

      await supabase.from('department_permissions').delete().eq('department_id', dept.id);
      await supabase.from('department_permissions').insert(
        defaults.map((code) => ({
          department_id: dept.id,
          permission_code: code,
          effect: 'allow',
          updated_by: ctx.firebaseUser.uid,
        }))
      );

      await supabase.from('permission_change_history').insert({
        target_type: 'defaults_reset',
        target_id: dept.id,
        target_label: dept.name,
        actor_user_id: ctx.firebaseUser.uid,
        actor_email: ctx.firebaseUser.email,
        previous_state: { permissions: previousPerms },
        new_state: { permissions: defaults },
        reason: p.reason.trim() || `Restored default permission template for ${dept.name}`,
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'department_defaults_restored',
        entityType: 'department_permissions',
        entityId: dept.id,
        logCategory: 'security',
        targetSummary: dept.name,
        metadata: { departmentName: dept.name, count: defaults.length },
      });

      return NextResponse.json({ restored: true, permissions: defaults });
    }

    // 3b. Save Hierarchical Department Role Permissions (member, department_head, hr_member, hr_head)
    if (p.action === 'save_department_role_permissions') {
      const { data: dept } = await supabase
        .from('departments')
        .select('id, name, slug')
        .eq('id', p.departmentId)
        .maybeSingle();

      if (!dept) {
        return NextResponse.json({ error: 'Department not found.' }, { status: 404 });
      }

      const validForDept =
        dept.slug === 'hr-and-administration'
          ? ['hr_member', 'hr_head'].includes(p.roleSlug)
          : ['member', 'department_head'].includes(p.roleSlug);
      if (!validForDept) {
        return NextResponse.json(
          { error: `Role '${p.roleSlug}' does not belong to ${dept.name}.` },
          { status: 400 }
        );
      }

      const safeDeny = Array.from(
        new Set(p.denyPermissions.filter((c) => c !== '*' && !SUPER_ADMIN_ONLY_PERMISSIONS.has(c)))
      );
      const denySet = new Set(safeDeny);
      const safeAllow = sanitizePermissionsForNonSuperAdmin(p.allowPermissions).filter(
        (c) => !denySet.has(c)
      );

      const { data: existingRows, error: readErr } = await supabase
        .from('department_role_permissions')
        .select('permission_code, effect')
        .eq('department_id', dept.id)
        .eq('role_slug', p.roleSlug);

      if (readErr?.code === '42P01') {
        return NextResponse.json(
          { error: 'Please execute migration 0008 in Supabase SQL Editor first.' },
          { status: 503 }
        );
      }

      const prevAllow = (existingRows || [])
        .filter((r) => r.effect === 'allow')
        .map((r) => r.permission_code);
      const prevDeny = (existingRows || [])
        .filter((r) => r.effect === 'deny')
        .map((r) => r.permission_code);

      await supabase
        .from('department_role_permissions')
        .delete()
        .eq('department_id', dept.id)
        .eq('role_slug', p.roleSlug);

      const insertRows = [
        ...safeAllow.map((code) => ({
          department_id: dept.id,
          role_slug: p.roleSlug,
          permission_code: code,
          effect: 'allow',
          updated_by: ctx.firebaseUser.uid,
        })),
        ...safeDeny.map((code) => ({
          department_id: dept.id,
          role_slug: p.roleSlug,
          permission_code: code,
          effect: 'deny',
          updated_by: ctx.firebaseUser.uid,
        })),
      ];

      if (insertRows.length > 0) {
        const { error: insErr } = await supabase
          .from('department_role_permissions')
          .insert(insertRows);
        if (insErr) {
          return NextResponse.json(
            { error: 'Failed to save department role permissions.' },
            { status: 500 }
          );
        }
      }

      const allowDiff = computePermissionDiff(prevAllow, safeAllow);
      const denyDiff = computePermissionDiff(prevDeny, safeDeny);

      await supabase
        .from('permission_change_history')
        .insert({
          target_type: 'department_role',
          target_id: `${dept.id}:${p.roleSlug}`,
          target_label: `${dept.name} — ${p.roleSlug.replace('_', ' ')}`,
          actor_user_id: ctx.firebaseUser.uid,
          actor_email: ctx.firebaseUser.email,
          previous_state: { allow: prevAllow, deny: prevDeny },
          new_state: { allow: safeAllow, deny: safeDeny, allowDiff, denyDiff },
          reason: p.reason.trim() || `Updated ${p.roleSlug} permissions for ${dept.name}`,
        })
        .then(() => undefined);

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'department_role_permissions_updated',
        entityType: 'department_role_permissions',
        entityId: dept.id,
        logCategory: 'security',
        targetSummary: `${dept.name} (${p.roleSlug})`,
        metadata: {
          departmentName: dept.name,
          roleSlug: p.roleSlug,
          allowDiff,
          denyDiff,
          reason: p.reason,
        },
      });

      return NextResponse.json({
        saved: true,
        allow: safeAllow,
        deny: safeDeny,
        allowDiff,
        denyDiff,
      });
    }

    // 3c. Reset Department Role Defaults
    if (p.action === 'reset_department_role_defaults') {
      const { data: dept } = await supabase
        .from('departments')
        .select('id, name, slug')
        .eq('id', p.departmentId)
        .maybeSingle();

      if (!dept) {
        return NextResponse.json({ error: 'Department not found.' }, { status: 404 });
      }

      const defaults =
        DEPARTMENT_ROLE_DEFAULTS[dept.slug]?.[p.roleSlug] ||
        OFFICIAL_DEPARTMENT_DEFAULTS[dept.slug] ||
        [];

      const { error: delErr } = await supabase
        .from('department_role_permissions')
        .delete()
        .eq('department_id', dept.id)
        .eq('role_slug', p.roleSlug);

      if (delErr?.code === '42P01') {
        return NextResponse.json(
          { error: 'Please execute migration 0008 in Supabase SQL Editor first.' },
          { status: 503 }
        );
      }

      if (defaults.length > 0) {
        await supabase.from('department_role_permissions').insert(
          defaults.map((code) => ({
            department_id: dept.id,
            role_slug: p.roleSlug,
            permission_code: code,
            effect: 'allow',
            updated_by: ctx.firebaseUser.uid,
          }))
        );
      }

      await supabase
        .from('permission_change_history')
        .insert({
          target_type: 'department_role',
          target_id: `${dept.id}:${p.roleSlug}`,
          target_label: `${dept.name} — ${p.roleSlug.replace('_', ' ')}`,
          actor_user_id: ctx.firebaseUser.uid,
          actor_email: ctx.firebaseUser.email,
          previous_state: {},
          new_state: { allow: defaults, deny: [] },
          reason: p.reason.trim() || `Restored default ${p.roleSlug} permissions for ${dept.name}`,
        })
        .then(() => undefined);

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'department_role_defaults_restored',
        entityType: 'department_role_permissions',
        entityId: dept.id,
        logCategory: 'security',
        targetSummary: `${dept.name} (${p.roleSlug})`,
        metadata: { roleSlug: p.roleSlug, count: defaults.length },
      });

      return NextResponse.json({ restored: true, allow: defaults, deny: [] });
    }

    // 4. Individual User Permission Exception (Allow or Deny)
    if (p.action === 'set_user_exception') {
      if (SUPER_ADMIN_ONLY_PERMISSIONS.has(p.permissionCode)) {
        return NextResponse.json(
          { error: 'Super Admin-only permissions cannot be delegated via individual exceptions.' },
          { status: 403 }
        );
      }

      const { data: targetUserRole } = await supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', p.userId)
        .maybeSingle();

      if (targetUserRole?.role === 'super_admin') {
        return NextResponse.json(
          { error: 'Global Super Admin authority cannot be restricted or overridden via user exceptions.' },
          { status: 400 }
        );
      }

      const { data: targetProfile } = await supabase
        .from('profiles')
        .select('full_name, email')
        .eq('id', p.userId)
        .maybeSingle();

      const deptId = p.departmentId || null;

      // Remove matching existing global or dept exception first so partial unique indexes stay clean
      let delQuery = supabase
        .from('user_permission_exceptions')
        .delete()
        .eq('user_id', p.userId)
        .eq('permission_code', p.permissionCode);
      delQuery = deptId ? delQuery.eq('department_id', deptId) : delQuery.is('department_id', null);
      const delRes = await delQuery;
      if (delRes.error?.code === '42P01') {
        return NextResponse.json(
          { error: 'Please execute migration 0005 in Supabase SQL Editor first.' },
          { status: 503 }
        );
      }

      const { data: created, error: insErr } = await supabase
        .from('user_permission_exceptions')
        .insert({
          user_id: p.userId,
          department_id: deptId,
          permission_code: p.permissionCode,
          effect: p.effect,
          reason: p.reason.trim(),
          updated_by: ctx.firebaseUser.uid,
        })
        .select('*')
        .single();

      if (insErr) {
        return NextResponse.json({ error: 'Failed to save user permission exception.' }, { status: 500 });
      }

      await supabase.from('permission_change_history').insert({
        target_type: 'user_exception',
        target_id: p.userId,
        target_label: targetProfile?.full_name || targetProfile?.email || p.userId,
        actor_user_id: ctx.firebaseUser.uid,
        actor_email: ctx.firebaseUser.email,
        previous_state: {},
        new_state: { permission_code: p.permissionCode, effect: p.effect, department_id: deptId },
        reason: p.reason.trim(),
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: `user_permission_exception_${p.effect}`,
        entityType: 'user_permission_exceptions',
        entityId: created.id,
        logCategory: 'security',
        targetSummary: `${targetProfile?.email || p.userId}: ${p.permissionCode} (${p.effect})`,
        metadata: { userId: p.userId, permissionCode: p.permissionCode, effect: p.effect, reason: p.reason },
      });

      return NextResponse.json({ exception: created }, { status: 201 });
    }

    // 5. Remove User Exception
    if (p.action === 'remove_user_exception') {
      const { data: existing } = await supabase
        .from('user_permission_exceptions')
        .select('*')
        .eq('id', p.exceptionId)
        .maybeSingle();

      if (!existing) {
        return NextResponse.json({ error: 'Exception not found.' }, { status: 404 });
      }

      await supabase.from('user_permission_exceptions').delete().eq('id', p.exceptionId);

      await supabase.from('permission_change_history').insert({
        target_type: 'user_exception',
        target_id: existing.user_id,
        target_label: existing.permission_code,
        actor_user_id: ctx.firebaseUser.uid,
        actor_email: ctx.firebaseUser.email,
        previous_state: { permission_code: existing.permission_code, effect: existing.effect },
        new_state: { removed: true },
        reason: 'Removed individual user permission exception',
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'user_permission_exception_removed',
        entityType: 'user_permission_exceptions',
        entityId: p.exceptionId,
        logCategory: 'security',
        metadata: { userId: existing.user_id, permissionCode: existing.permission_code },
      });

      return NextResponse.json({ removed: true });
    }

    // 6. Grant Temporary Permission
    if (p.action === 'grant_temporary_permission') {
      const safePerms = sanitizePermissionsForNonSuperAdmin(p.permissions);
      if (safePerms.length === 0) {
        return NextResponse.json(
          { error: 'Provide at least one non-Super-Admin permission for temporary grant.' },
          { status: 400 }
        );
      }

      const startsAtDate = p.startsAt ? new Date(p.startsAt) : new Date();
      const expiresAtDate = new Date(p.expiresAt);
      if (
        Number.isNaN(startsAtDate.getTime()) ||
        Number.isNaN(expiresAtDate.getTime()) ||
        expiresAtDate.getTime() <= startsAtDate.getTime()
      ) {
        return NextResponse.json(
          { error: 'Expiry date/time must be strictly after start date/time.' },
          { status: 400 }
        );
      }

      const { data: targetProfile } = await supabase
        .from('profiles')
        .select('full_name, email')
        .eq('id', p.userId)
        .maybeSingle();

      const { data: grant, error: insErr } = await supabase
        .from('temporary_permission_grants')
        .insert({
          user_id: p.userId,
          department_id: p.departmentId || null,
          permissions: safePerms,
          starts_at: startsAtDate.toISOString(),
          expires_at: expiresAtDate.toISOString(),
          reason: p.reason.trim(),
          granted_by: ctx.firebaseUser.uid,
        })
        .select('*')
        .single();

      if (insErr) {
        if (insErr.code === '42P01') {
          return NextResponse.json(
            { error: 'Please execute migration 0005 in Supabase SQL Editor first.' },
            { status: 503 }
          );
        }
        return NextResponse.json({ error: 'Failed to create temporary permission grant.' }, { status: 500 });
      }

      await supabase.from('permission_change_history').insert({
        target_type: 'temporary_grant',
        target_id: p.userId,
        target_label: targetProfile?.full_name || targetProfile?.email || p.userId,
        actor_user_id: ctx.firebaseUser.uid,
        actor_email: ctx.firebaseUser.email,
        previous_state: {},
        new_state: {
          permissions: safePerms,
          starts_at: startsAtDate.toISOString(),
          expires_at: expiresAtDate.toISOString(),
        },
        reason: p.reason.trim(),
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'temporary_permission_granted',
        entityType: 'temporary_permission_grants',
        entityId: grant.id,
        logCategory: 'security',
        targetSummary: `${targetProfile?.email || p.userId}: ${safePerms.join(', ')}`,
        metadata: {
          userId: p.userId,
          permissions: safePerms,
          startsAt: startsAtDate.toISOString(),
          expiresAt: expiresAtDate.toISOString(),
          reason: p.reason,
        },
      });

      await createNotification(supabase, {
        userId: p.userId,
        category: 'system',
        title: 'Temporary Organizational Access Granted',
        body: `Super Admin granted temporary access (${safePerms.length} permission(s)) until ${expiresAtDate.toLocaleString()}. Reason: ${p.reason.trim()}`,
        actionHref: '/dashboard',
      });

      return NextResponse.json({ grant }, { status: 201 });
    }

    // 7. Immediate Revoke of Temporary Permission Grant
    if (p.action === 'revoke_temporary_permission') {
      const { data: grant } = await supabase
        .from('temporary_permission_grants')
        .select('*')
        .eq('id', p.grantId)
        .maybeSingle();

      if (!grant) {
        return NextResponse.json({ error: 'Temporary grant not found.' }, { status: 404 });
      }

      const nowIso = new Date().toISOString();
      await supabase
        .from('temporary_permission_grants')
        .update({ revoked_at: nowIso, revoked_by: ctx.firebaseUser.uid })
        .eq('id', p.grantId);

      await supabase.from('permission_change_history').insert({
        target_type: 'temporary_grant',
        target_id: grant.user_id,
        target_label: grant.user_id,
        actor_user_id: ctx.firebaseUser.uid,
        actor_email: ctx.firebaseUser.email,
        previous_state: { permissions: grant.permissions, active: true },
        new_state: { revoked_at: nowIso, active: false },
        reason: p.reason.trim() || 'Temporary permission immediately revoked by Super Admin',
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'temporary_permission_revoked',
        entityType: 'temporary_permission_grants',
        entityId: p.grantId,
        logCategory: 'security',
        metadata: { userId: grant.user_id, permissions: grant.permissions, reason: p.reason },
      });

      return NextResponse.json({ revoked: true });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error processing permissions.' }, { status: 500 });
  }
}
