import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const deptActionSchema = z.discriminatedUnion('action', [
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
    });

    const supabase = getSupabaseAdminClient();
    const [{ data: departments }, { data: members }, { data: tasks }, { data: profiles }] =
      await Promise.all([
        supabase
          .from('departments')
          .select('*, head_profile:profiles!departments_head_user_id_fkey(id, full_name, email, organization_title)')
          .order('name'),
        supabase
          .from('department_members')
          .select('*, profile:profiles(id, full_name, email, organization_title)'),
        supabase
          .from('tasks')
          .select('*, assignee:profiles!tasks_assigned_to_fkey(id, full_name, email)')
          .order('created_at', { ascending: false }),
        supabase
          .from('profiles')
          .select('id, full_name, email, organization_title')
          .eq('email_verified', true)
          .order('full_name'),
      ]);

    return NextResponse.json({
      departments: departments || [],
      departmentMembers: members || [],
      tasks: tasks || [],
      directoryProfiles: profiles || [],
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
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
      return NextResponse.json({ error: 'Invalid department action payload.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const payload = parsed.data;
    const isSuperOrAdmin = ctx.role === 'super_admin' || ctx.role === 'administrator';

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
        isSuperOrAdmin ||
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
      if (ctx.role !== 'super_admin' && !ctx.permissions.includes('manage_departments')) {
        return NextResponse.json({ error: 'Only Super Admin can assign department heads.' }, { status: 403 });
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

    // Check department head or admin permissions for member/task mutations
    const { data: dept } = await supabase
      .from('departments')
      .select('head_user_id')
      .eq('id', payload.departmentId)
      .maybeSingle();

    const canManageDept =
      isSuperOrAdmin ||
      ctx.permissions.includes('manage_departments') ||
      dept?.head_user_id === ctx.firebaseUser.uid;

    if (!canManageDept) {
      return NextResponse.json({ error: 'Department leadership permission required.' }, { status: 403 });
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
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
