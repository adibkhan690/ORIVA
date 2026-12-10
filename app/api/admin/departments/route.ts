import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { computeDepartmentStatsMap } from '@/lib/department-stats';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const CORE_SLUGS = new Set([
  'research-and-development',
  'hr-and-administration',
  'sponsors-and-partnerships',
  'marketing-and-promotion',
]);

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

const deptActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('create_department'),
    name: z.string().min(2).max(120),
    description: z.string().min(5).max(1500),
    mandate: z.string().max(1500).optional().default(''),
    headUserId: z.string().nullable().optional(),
    status: z.enum(['active', 'inactive']).optional().default('active'),
  }),
  z.object({
    action: z.literal('update_department'),
    departmentId: z.string().uuid(),
    name: z.string().min(2).max(120),
    description: z.string().min(5).max(1500),
    mandate: z.string().max(1500).optional().default(''),
    headUserId: z.string().nullable().optional(),
    status: z.enum(['active', 'inactive', 'archived']),
  }),
  z.object({
    action: z.literal('archive_department'),
    departmentId: z.string().uuid(),
  }),
  z.object({
    action: z.literal('delete_department'),
    departmentId: z.string().uuid(),
  }),
  z.object({
    action: z.literal('assign_head'),
    departmentId: z.string().uuid(),
    headUserId: z.string().nullable(),
  }),
  z.object({
    action: z.literal('add_member'),
    departmentId: z.string().uuid(),
    userId: z.string().min(1),
    roleTitle: z.string().min(2).max(80).default('Member'),
  }),
  z.object({
    action: z.literal('transfer_member'),
    fromDepartmentId: z.string().uuid(),
    toDepartmentId: z.string().uuid(),
    userId: z.string().min(1),
    roleTitle: z.string().min(2).max(80).default('Member'),
  }),
  z.object({
    action: z.literal('remove_member'),
    departmentId: z.string().uuid(),
    userId: z.string().min(1),
  }),
  z.object({
    action: z.literal('create_task'),
    departmentId: z.string().uuid(),
    title: z.string().min(2).max(160),
    description: z.string().max(2000).optional().default(''),
    assignedTo: z.string().nullable().optional(),
    priority: z.enum(['low', 'medium', 'high']).default('medium'),
    dueDate: z.string().nullable().optional(),
  }),
  z.object({
    action: z.literal('update_task'),
    taskId: z.string().uuid(),
    status: z.enum(['todo', 'in_progress', 'in_review', 'completed']),
  }),
]);

export async function GET(req: NextRequest) {
  try {
    await requireAuth(req, {
      allowedRoles: ['member', 'department_head', 'administrator', 'super_admin'],
      requiredPermission: 'departments.view',
    });

    const supabase = getSupabaseAdminClient();
    const [
      { data: departments },
      { data: members },
      { data: tasks },
      { data: profiles },
      { data: memberships },
      statsMap,
    ] = await Promise.all([
      supabase
        .from('departments')
        .select('*, head_profile:profiles!departments_head_user_id_fkey(id, full_name, email, organization_title)')
        .order('name'),
      supabase
        .from('department_members')
        .select('*, profile:profiles(id, full_name, email, organization_title, email_verified, account_status)'),
      supabase
        .from('tasks')
        .select('*, assignee:profiles!tasks_assigned_to_fkey(id, full_name, email)')
        .order('created_at', { ascending: false }),
      supabase
        .from('profiles')
        .select('id, full_name, email, organization_title, email_verified, account_status')
        .eq('email_verified', true)
        .order('full_name'),
      supabase.from('memberships').select('user_id, member_code, status'),
      computeDepartmentStatsMap(supabase),
    ]);

    const membershipMap = new Map<string, { status: string; member_code: string }>();
    for (const m of memberships || []) {
      membershipMap.set(m.user_id, { status: m.status, member_code: m.member_code });
    }

    const enrichedDepartments = (departments || []).map((d) => {
      const stats = statsMap.get(d.id);
      return {
        ...d,
        status: d.status || 'active',
        is_core: Boolean(d.is_core || CORE_SLUGS.has(d.slug)),
        member_count: stats?.active_member_count ?? 0,
        pending_assignments_count: stats?.pending_assignments_count ?? 0,
        total_tasks_count: stats?.total_tasks_count ?? 0,
        completed_tasks_count: stats?.completed_tasks_count ?? 0,
      };
    });

    const enrichedMembers = (members || []).map((m) => {
      const mem = membershipMap.get(m.user_id);
      const prof = m.profile as {
        email_verified?: boolean;
        account_status?: string;
      } | null;
      const isCountedActive =
        Boolean(prof?.email_verified) &&
        prof?.account_status === 'active' &&
        mem?.status === 'active';
      return {
        ...m,
        membership_status: mem?.status || 'none',
        member_code: mem?.member_code || null,
        is_counted_active: isCountedActive,
      };
    });

    const enrichedProfiles = (profiles || []).map((p) => {
      const mem = membershipMap.get(p.id);
      return {
        ...p,
        membership_status: mem?.status || 'none',
        member_code: mem?.member_code || null,
      };
    });

    return NextResponse.json({
      departments: enrichedDepartments,
      departmentMembers: enrichedMembers,
      tasks: tasks || [],
      directoryProfiles: enrichedProfiles,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to load departments at this time.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, {
      allowedRoles: ['member', 'department_head', 'administrator', 'super_admin'],
    });

    const body = await req.json();
    const parsed = deptActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Please check the department fields and try again.' },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const payload = parsed.data;
    const isSuperAdmin = ctx.role === 'super_admin';

    // Strict Super Admin-only department structural controls
    if (
      payload.action === 'create_department' ||
      payload.action === 'update_department' ||
      payload.action === 'archive_department' ||
      payload.action === 'delete_department'
    ) {
      if (!isSuperAdmin) {
        return NextResponse.json(
          { error: 'Only the Super Admin can create, modify, archive, or delete departments.' },
          { status: 403 }
        );
      }
    }

    if (payload.action === 'create_department') {
      const slug = slugify(payload.name) || `dept-${Date.now()}`;
      const { data: existingSlug } = await supabase
        .from('departments')
        .select('id')
        .eq('slug', slug)
        .maybeSingle();

      const finalSlug = existingSlug ? `${slug}-${Math.floor(100 + Math.random() * 900)}` : slug;

      const insertPayload: Record<string, unknown> = {
        slug: finalSlug,
        name: payload.name.trim(),
        description: payload.description.trim(),
        mandate: payload.mandate.trim(),
        head_user_id: payload.headUserId || null,
        image_url: '/images/hero-oriva.jpg',
        status: payload.status,
        is_core: false,
      };

      let { data: created, error } = await supabase
        .from('departments')
        .insert(insertPayload)
        .select('*')
        .single();

      // Fallback if 0003 columns (status/is_core) are not yet migrated
      if (error && (error.code === '42703' || error.message.includes('status'))) {
        delete insertPayload.status;
        delete insertPayload.is_core;
        const retry = await supabase
          .from('departments')
          .insert(insertPayload)
          .select('*')
          .single();
        created = retry.data;
        error = retry.error;
      }

      if (error || !created) {
        return NextResponse.json(
          { error: 'Could not create department. Ensure the department name is unique.' },
          { status: 400 }
        );
      }

      if (payload.headUserId) {
        await supabase.from('department_members').upsert(
          {
            department_id: created.id,
            user_id: payload.headUserId,
            role_title: 'Department Head',
          },
          { onConflict: 'department_id,user_id' }
        );
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'department_created',
        entityType: 'departments',
        entityId: created.id,
        metadata: { name: payload.name.trim(), status: payload.status },
      });

      return NextResponse.json({ department: created }, { status: 201 });
    }

    if (payload.action === 'update_department') {
      const { data: existing } = await supabase
        .from('departments')
        .select('*')
        .eq('id', payload.departmentId)
        .maybeSingle();

      if (!existing) {
        return NextResponse.json({ error: 'Department not found.' }, { status: 404 });
      }

      const isCore = Boolean(existing.is_core || CORE_SLUGS.has(existing.slug));
      if (isCore && payload.status === 'archived') {
        return NextResponse.json(
          { error: 'Official founding ORIVA departments cannot be archived.' },
          { status: 400 }
        );
      }

      const updateFields: Record<string, unknown> = {
        name: payload.name.trim(),
        description: payload.description.trim(),
        mandate: payload.mandate.trim(),
        head_user_id: payload.headUserId ?? null,
        status: payload.status,
      };

      let { data: updated, error } = await supabase
        .from('departments')
        .update(updateFields)
        .eq('id', payload.departmentId)
        .select('*')
        .single();

      if (error && error.code === '42703') {
        delete updateFields.status;
        const retry = await supabase
          .from('departments')
          .update(updateFields)
          .eq('id', payload.departmentId)
          .select('*')
          .single();
        updated = retry.data;
        error = retry.error;
      }

      if (error || !updated) {
        return NextResponse.json({ error: 'Failed to update department information.' }, { status: 400 });
      }

      if (payload.headUserId) {
        await supabase.from('department_members').upsert(
          {
            department_id: payload.departmentId,
            user_id: payload.headUserId,
            role_title: 'Department Head',
          },
          { onConflict: 'department_id,user_id' }
        );
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'department_updated',
        entityType: 'departments',
        entityId: payload.departmentId,
        metadata: {
          previous_name: existing.name,
          new_name: payload.name.trim(),
          status: payload.status,
          head_user_id: payload.headUserId ?? null,
        },
      });

      return NextResponse.json({ department: updated });
    }

    if (payload.action === 'archive_department') {
      const { data: existing } = await supabase
        .from('departments')
        .select('id, name, slug, is_core')
        .eq('id', payload.departmentId)
        .maybeSingle();

      if (!existing) {
        return NextResponse.json({ error: 'Department not found.' }, { status: 404 });
      }

      if (existing.is_core || CORE_SLUGS.has(existing.slug)) {
        return NextResponse.json(
          { error: 'Founding ORIVA departments cannot be archived.' },
          { status: 400 }
        );
      }

      const { error } = await supabase
        .from('departments')
        .update({ status: 'archived' })
        .eq('id', payload.departmentId);

      if (error) {
        return NextResponse.json(
          {
            error:
              error.code === '42703'
                ? 'Please apply the latest database schema update (0003) before archiving departments.'
                : 'Unable to archive department.',
          },
          { status: 400 }
        );
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'department_archived',
        entityType: 'departments',
        entityId: payload.departmentId,
        metadata: { name: existing.name },
      });

      return NextResponse.json({ archived: true });
    }

    if (payload.action === 'delete_department') {
      const { data: existing } = await supabase
        .from('departments')
        .select('id, name, slug, is_core')
        .eq('id', payload.departmentId)
        .maybeSingle();

      if (!existing) {
        return NextResponse.json({ error: 'Department not found.' }, { status: 404 });
      }

      if (existing.is_core || CORE_SLUGS.has(existing.slug)) {
        return NextResponse.json(
          { error: 'Core ORIVA departments are protected and cannot be deleted.' },
          { status: 400 }
        );
      }

      const [{ count: memberCount }, { count: taskCount }, { count: eventCount }] = await Promise.all([
        supabase
          .from('department_members')
          .select('*', { count: 'exact', head: true })
          .eq('department_id', payload.departmentId),
        supabase
          .from('tasks')
          .select('*', { count: 'exact', head: true })
          .eq('department_id', payload.departmentId),
        supabase
          .from('events')
          .select('*', { count: 'exact', head: true })
          .eq('department_id', payload.departmentId),
      ]);

      if ((memberCount || 0) > 0 || (taskCount || 0) > 0 || (eventCount || 0) > 0) {
        return NextResponse.json(
          {
            error:
              'This department has historical members, tasks, or events. Archive it instead to preserve audit integrity.',
          },
          { status: 400 }
        );
      }

      const { error } = await supabase
        .from('departments')
        .delete()
        .eq('id', payload.departmentId);

      if (error) {
        return NextResponse.json(
          { error: 'Could not delete department. Archive it instead to preserve historical records.' },
          { status: 400 }
        );
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'department_deleted',
        entityType: 'departments',
        entityId: payload.departmentId,
        metadata: { name: existing.name },
      });

      return NextResponse.json({ deleted: true });
    }

    if (payload.action === 'update_task') {
      const { data: task } = await supabase
        .from('tasks')
        .select('*')
        .eq('id', payload.taskId)
        .maybeSingle();

      if (!task) {
        return NextResponse.json({ error: 'Task not found.' }, { status: 404 });
      }

      const { data: dept } = await supabase
        .from('departments')
        .select('head_user_id')
        .eq('id', task.department_id)
        .maybeSingle();

      const canUpdate =
        isSuperAdmin ||
        ctx.hasPermission('tasks.edit') ||
        task.assigned_to === ctx.firebaseUser.uid ||
        dept?.head_user_id === ctx.firebaseUser.uid;

      if (!canUpdate) {
        return NextResponse.json({ error: 'Not authorized to update this task.' }, { status: 403 });
      }

      const { data: updated } = await supabase
        .from('tasks')
        .update({ status: payload.status })
        .eq('id', payload.taskId)
        .select('*')
        .single();

      return NextResponse.json({ task: updated });
    }

    if (payload.action === 'assign_head') {
      if (!isSuperAdmin) {
        return NextResponse.json(
          { error: 'Only the Super Admin can assign department heads.' },
          { status: 403 }
        );
      }

      await supabase
        .from('departments')
        .update({ head_user_id: payload.headUserId })
        .eq('id', payload.departmentId);

      if (payload.headUserId) {
        await supabase.from('department_members').upsert(
          {
            department_id: payload.departmentId,
            user_id: payload.headUserId,
            role_title: 'Department Head',
          },
          { onConflict: 'department_id,user_id' }
        );

        const { data: currentRole } = await supabase
          .from('user_roles')
          .select('role')
          .eq('user_id', payload.headUserId)
          .maybeSingle();

        if (!currentRole || ['applicant', 'member', 'guest_customer'].includes(currentRole.role)) {
          await supabase.from('user_roles').upsert(
            {
              user_id: payload.headUserId,
              role: 'department_head',
              assigned_by: ctx.firebaseUser.uid,
            },
            { onConflict: 'user_id' }
          );
        }
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'department_head_assigned',
        entityType: 'departments',
        entityId: payload.departmentId,
        metadata: { head_user_id: payload.headUserId },
      });

      return NextResponse.json({ updated: true });
    }

    if (payload.action === 'transfer_member') {
      if (!isSuperAdmin && !ctx.hasPermission('members.edit')) {
        return NextResponse.json(
          { error: 'Super Admin permission required to transfer members between departments.' },
          { status: 403 }
        );
      }

      if (payload.fromDepartmentId === payload.toDepartmentId) {
        return NextResponse.json(
          { error: 'Please select a different destination department.' },
          { status: 400 }
        );
      }

      await supabase
        .from('department_members')
        .delete()
        .eq('department_id', payload.fromDepartmentId)
        .eq('user_id', payload.userId);

      await supabase.from('department_members').upsert(
        {
          department_id: payload.toDepartmentId,
          user_id: payload.userId,
          role_title: payload.roleTitle,
        },
        { onConflict: 'department_id,user_id' }
      );

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'department_member_transferred',
        entityType: 'department_members',
        entityId: payload.userId,
        metadata: {
          from_department_id: payload.fromDepartmentId,
          to_department_id: payload.toDepartmentId,
          role_title: payload.roleTitle,
        },
      });

      return NextResponse.json({ transferred: true });
    }

    // Check Super Admin or department head for roster additions/removals
    const { data: dept } = await supabase
      .from('departments')
      .select('head_user_id')
      .eq('id', payload.departmentId)
      .maybeSingle();

    const canManageRoster =
      isSuperAdmin ||
      ctx.hasPermission('members.edit') ||
      dept?.head_user_id === ctx.firebaseUser.uid;

    if (!canManageRoster) {
      return NextResponse.json(
        { error: 'Department leadership or Super Admin permission required.' },
        { status: 403 }
      );
    }

    if (payload.action === 'add_member') {
      await supabase.from('department_members').upsert(
        {
          department_id: payload.departmentId,
          user_id: payload.userId,
          role_title: payload.roleTitle,
        },
        { onConflict: 'department_id,user_id' }
      );
      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'department_member_added',
        entityType: 'department_members',
        entityId: payload.departmentId,
        metadata: { user_id: payload.userId, role_title: payload.roleTitle },
      });
      return NextResponse.json({ added: true });
    }

    if (payload.action === 'remove_member') {
      await supabase
        .from('department_members')
        .delete()
        .eq('department_id', payload.departmentId)
        .eq('user_id', payload.userId);
      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'department_member_removed',
        entityType: 'department_members',
        entityId: payload.departmentId,
        metadata: { user_id: payload.userId },
      });
      return NextResponse.json({ removed: true });
    }

    if (payload.action === 'create_task') {
      const { data: task, error } = await supabase
        .from('tasks')
        .insert({
          department_id: payload.departmentId,
          title: payload.title,
          description: payload.description,
          assigned_to: payload.assignedTo || null,
          created_by: ctx.firebaseUser.uid,
          priority: payload.priority,
          due_date: payload.dueDate || null,
          status: 'todo',
        })
        .select('*')
        .single();

      if (error) {
        return NextResponse.json({ error: 'Failed to create task.' }, { status: 500 });
      }
      return NextResponse.json({ task }, { status: 201 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error processing department request.' }, { status: 500 });
  }
}
