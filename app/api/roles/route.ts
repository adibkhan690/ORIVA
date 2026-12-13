import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import {
  PERMISSION_MATRIX_SECTIONS,
  SUPER_ADMIN_ONLY_PERMISSIONS,
  sanitizePermissionsForNonSuperAdmin,
} from '@/lib/permissions';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

function slugifyRole(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

const createRoleSchema = z.object({
  name: z.string().min(2).max(100),
  description: z.string().max(600).optional().default(''),
  departmentId: z.string().uuid().nullable().optional(),
  status: z.enum(['active', 'inactive']).optional().default('active'),
  permissions: z.array(z.string().max(64)).optional().default([]),
});

const updateRoleSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(2).max(100),
  description: z.string().max(600).optional().default(''),
  departmentId: z.string().uuid().nullable().optional(),
  status: z.enum(['active', 'inactive']),
  permissions: z.array(z.string().max(64)).optional().default([]),
});

const FALLBACK_ROLES = [
  {
    id: 'fallback-super-admin',
    slug: 'super-admin',
    name: 'Super Admin',
    description: 'Full unrestricted organizational authority.',
    department_id: null,
    status: 'active',
    permissions: ['*'],
    is_system: true,
    is_protected: true,
    member_count: 1,
  },
  {
    id: 'fallback-department-head',
    slug: 'department-head',
    name: 'Department Head',
    description: 'Department leadership, task delegation, and member coordination.',
    department_id: null,
    status: 'active',
    permissions: ['command_centre.view', 'departments.view', 'tasks.view', 'tasks.create', 'tasks.edit'],
    is_system: true,
    is_protected: false,
    member_count: 0,
  },
  {
    id: 'fallback-member',
    slug: 'member',
    name: 'Member',
    description: 'Verified ORIVA member with workspace and task access.',
    department_id: null,
    status: 'active',
    permissions: ['command_centre.view', 'departments.view', 'tasks.view', 'tasks.edit'],
    is_system: true,
    is_protected: false,
    member_count: 0,
  },
];

export async function GET(req: NextRequest) {
  try {
    await requireAuth(req, {
      allowedRoles: ['member', 'department_head', 'administrator', 'super_admin'],
    });

    const supabase = getSupabaseAdminClient();
    const [rolesRes, assignmentsRes, deptsRes] = await Promise.all([
      supabase
        .from('roles')
        .select('*, department:departments(id, name, slug)')
        .order('is_protected', { ascending: false })
        .order('name'),
      supabase.from('user_role_assignments').select('role_id, status'),
      supabase.from('departments').select('id, name, slug, status').order('name'),
    ]);

    if (rolesRes.error && rolesRes.error.code === '42P01') {
      return NextResponse.json({
        roles: FALLBACK_ROLES,
        departments: deptsRes.data || [],
        sections: PERMISSION_MATRIX_SECTIONS,
        superAdminOnlyPermissions: Array.from(SUPER_ADMIN_ONLY_PERMISSIONS),
        migrationRequired: true,
      });
    }

    const counts = new Map<string, number>();
    for (const row of assignmentsRes.data || []) {
      if (row.status && row.status !== 'active') continue;
      counts.set(row.role_id, (counts.get(row.role_id) || 0) + 1);
    }

    const enrichedRoles = (rolesRes.data || []).map((r) => ({
      ...r,
      member_count: counts.get(r.id) || 0,
    }));

    return NextResponse.json({
      roles: enrichedRoles,
      departments: deptsRes.data || [],
      sections: PERMISSION_MATRIX_SECTIONS,
      superAdminOnlyPermissions: Array.from(SUPER_ADMIN_ONLY_PERMISSIONS),
      migrationRequired: false,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to load roles.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, { requireSuperAdmin: true });
    const body = await req.json();
    const parsed = createRoleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Please check the role fields and try again.' }, { status: 400 });
    }

    const { name, description, departmentId, status, permissions } = parsed.data;
    const baseSlug = slugifyRole(name) || `role-${Date.now()}`;
    const safePerms = sanitizePermissionsForNonSuperAdmin(permissions);

    const supabase = getSupabaseAdminClient();
    const { data: existingSlug, error: lookupErr } = await supabase
      .from('roles')
      .select('id')
      .eq('slug', baseSlug)
      .maybeSingle();

    if (lookupErr && lookupErr.code === '42P01') {
      return NextResponse.json(
        { error: 'Please run database migration 0003 in Supabase before creating custom roles.' },
        { status: 400 }
      );
    }

    const finalSlug = existingSlug ? `${baseSlug}-${Math.floor(100 + Math.random() * 900)}` : baseSlug;

    const { data: created, error } = await supabase
      .from('roles')
      .insert({
        slug: finalSlug,
        name: name.trim(),
        description: description.trim(),
        department_id: departmentId || null,
        status,
        permissions: safePerms,
        is_system: false,
        is_protected: false,
        created_by: ctx.firebaseUser.uid,
      })
      .select('*, department:departments(id, name, slug)')
      .single();

    if (error || !created) {
      return NextResponse.json({ error: 'Could not create role. Ensure the name is unique.' }, { status: 400 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'custom_role_created',
      entityType: 'roles',
      entityId: created.id,
      logCategory: 'security',
      metadata: { name: created.name, status: created.status, permissions: safePerms },
    });

    await supabase
      .from('permission_change_history')
      .insert({
        target_type: 'role',
        target_id: created.id,
        target_label: created.name,
        actor_user_id: ctx.firebaseUser.uid,
        actor_email: ctx.firebaseUser.email,
        previous_state: {},
        new_state: { status: created.status, permissions: safePerms },
        reason: 'Created organizational role',
      })
      .then(() => undefined);

    return NextResponse.json({ role: created }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error creating role.' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, { requireSuperAdmin: true });
    const body = await req.json();
    const parsed = updateRoleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid role update submission.' }, { status: 400 });
    }

    const { id, name, description, departmentId, status, permissions } = parsed.data;
    const supabase = getSupabaseAdminClient();

    const { data: existing } = await supabase.from('roles').select('*').eq('id', id).maybeSingle();
    if (!existing) {
      return NextResponse.json({ error: 'Role not found.' }, { status: 404 });
    }

    if (existing.is_protected) {
      return NextResponse.json(
        { error: 'The protected Super Admin role cannot be modified or deactivated.' },
        { status: 403 }
      );
    }

    const safePerms = sanitizePermissionsForNonSuperAdmin(permissions);
    const { data: updated, error } = await supabase
      .from('roles')
      .update({
        name: name.trim(),
        description: description.trim(),
        department_id: departmentId || null,
        status,
        permissions: safePerms,
      })
      .eq('id', id)
      .select('*, department:departments(id, name, slug)')
      .single();

    if (error || !updated) {
      return NextResponse.json({ error: 'Unable to update role permissions.' }, { status: 400 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'custom_role_updated',
      entityType: 'roles',
      entityId: id,
      logCategory: 'security',
      metadata: {
        name: updated.name,
        status: updated.status,
        permissions: safePerms,
      },
    });

    await supabase
      .from('permission_change_history')
      .insert({
        target_type: 'role',
        target_id: id,
        target_label: updated.name,
        actor_user_id: ctx.firebaseUser.uid,
        actor_email: ctx.firebaseUser.email,
        previous_state: { status: existing.status, permissions: existing.permissions || [] },
        new_state: { status: updated.status, permissions: safePerms },
        reason: 'Updated organizational role permissions',
      })
      .then(() => undefined);

    return NextResponse.json({ role: updated });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error updating role.' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, { requireSuperAdmin: true });
    const roleId = req.nextUrl.searchParams.get('id') || '';
    if (!roleId) {
      return NextResponse.json({ error: 'Role ID is required.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const { data: existing } = await supabase.from('roles').select('*').eq('id', roleId).maybeSingle();
    if (!existing) {
      return NextResponse.json({ error: 'Role not found.' }, { status: 404 });
    }

    if (existing.is_protected || existing.is_system) {
      return NextResponse.json(
        { error: 'Protected and core system roles cannot be deleted. You may deactivate non-protected roles.' },
        { status: 400 }
      );
    }

    const [{ data: activeAssigns }, { count: deptDefaultCount }] = await Promise.all([
      supabase
        .from('user_role_assignments')
        .select('id, status')
        .eq('role_id', roleId),
      supabase
        .from('departments')
        .select('*', { count: 'exact', head: true })
        .eq('default_role_id', roleId),
    ]);

    const activeCount = (activeAssigns || []).filter((a) => !a.status || a.status === 'active').length;
    if (activeCount > 0) {
      return NextResponse.json(
        {
          error:
            `${activeCount} active member(s) are currently assigned to this role. Reassign them or set this role to Inactive before deleting.`,
        },
        { status: 409 }
      );
    }

    if ((deptDefaultCount || 0) > 0) {
      return NextResponse.json(
        {
          error:
            'This role is currently linked as a default department role. Update the department configuration before deleting.',
        },
        { status: 409 }
      );
    }

    await supabase.from('roles').delete().eq('id', roleId);
    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'custom_role_deleted',
      entityType: 'roles',
      entityId: roleId,
      metadata: { name: existing.name },
    });

    return NextResponse.json({ deleted: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error deleting role.' }, { status: 500 });
  }
}
