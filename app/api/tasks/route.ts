import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, logUnauthorizedAccess, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { createNotificationsBulk } from '@/lib/notifications/server-notifications';
import {
  canManageDepartmentScopedTask,
  resolveTaskAuthority,
} from '@/lib/workflows/department-authority';
import {
  TASK_PRESET_CATEGORIES,
  validateScopedCategoryInput,
} from '@/lib/validation/scoped-category';

const TASK_PRESET_LABELS = TASK_PRESET_CATEGORIES.map((c) => c.label);

const createTaskSchema = z.object({
  title: z.string().min(2).max(160),
  description: z.string().max(4000).optional().default(''),
  priority: z.enum(['low', 'medium', 'high']).default('medium'),
  status: z.enum(['todo', 'in_progress', 'in_review', 'completed', 'cancelled']).default('todo'),
  presetCategory: z.string().max(80).nullable().optional(),
  customCategory: z.string().max(80).nullable().optional(),
  startDate: z.string().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  gracePeriodHours: z.number().int().min(0).max(720).optional().default(24),
  departmentIds: z.array(z.string().uuid()).min(1),
  assignedUserIds: z.array(z.string()).optional().default([]),
  roleIds: z.array(z.string()).optional().default([]),
  includeDepartmentMembers: z.boolean().optional().default(false),
  additionalInstructions: z.string().max(4000).optional().default(''),
  attachmentPaths: z.array(z.string().max(300)).optional().default([]),
});

const patchTaskSchema = z.object({
  taskId: z.string().uuid(),
  status: z.enum(['todo', 'in_progress', 'in_review', 'completed', 'cancelled']).optional(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  presetCategory: z.string().max(80).nullable().optional(),
  customCategory: z.string().max(80).nullable().optional(),
  title: z.string().min(2).max(160).optional(),
  description: z.string().max(4000).optional(),
  startDate: z.string().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  gracePeriodHours: z.number().int().min(0).max(720).optional(),
  additionalInstructions: z.string().max(4000).optional(),
  departmentIds: z.array(z.string().uuid()).min(1).optional(),
  assignedUserIds: z.array(z.string()).optional(),
  roleIds: z.array(z.string()).optional(),
  includeDepartmentMembers: z.boolean().optional(),
});

async function resolveDeduplicatedRecipients(params: {
  supabase: ReturnType<typeof getSupabaseAdminClient>;
  departmentIds: string[];
  assignedUserIds: string[];
  roleIds: string[];
  includeDepartmentMembers: boolean;
  restrictToSelectedDepartments: boolean;
}) {
  const {
    supabase,
    departmentIds,
    assignedUserIds,
    roleIds,
    includeDepartmentMembers,
    restrictToSelectedDepartments,
  } = params;
  const recipientMap = new Map<
    string,
    { user_id: string; assigned_via_type: 'direct' | 'role' | 'department'; assigned_via_id: string }
  >();

  const [{ data: profiles }, { data: memberships }, { data: dmRowsAll }, { data: userRolesRes }] =
    await Promise.all([
      supabase
        .from('profiles')
        .select('id, email_verified, account_status, restriction_status'),
      supabase.from('memberships').select('user_id, status'),
      supabase
        .from('department_members')
        .select('department_id, user_id, status')
        .in('status', ['active', 'on_leave']),
      supabase.from('user_roles').select('user_id, role'),
    ]);

  const roleByUid = new Map((userRolesRes || []).map((r) => [r.user_id, r.role]));
  const activeUsers = new Set(
    (profiles || [])
      .filter((p) => {
        if (!p.email_verified || p.account_status !== 'active') return false;
        if (p.restriction_status && p.restriction_status !== 'normal') return false;
        const sysRole = roleByUid.get(p.id);
        if (sysRole && ['public_visitor', 'guest_customer', 'applicant'].includes(sysRole)) {
          return false;
        }
        return true;
      })
      .map((p) => p.id)
  );

  const activeMembershipUsers = new Set(
    (memberships || [])
      .filter((m) => m.status === 'active' || m.status === 'resignation_pending')
      .map((m) => m.user_id)
  );

  const selectedDeptSet = new Set(departmentIds);
  const usersInSelectedDepartments = new Set<string>();
  const dmByDept = new Map<string, string[]>();
  for (const dm of dmRowsAll || []) {
    if (selectedDeptSet.has(dm.department_id)) {
      usersInSelectedDepartments.add(dm.user_id);
      if (!dmByDept.has(dm.department_id)) dmByDept.set(dm.department_id, []);
      dmByDept.get(dm.department_id)!.push(dm.user_id);
    }
  }

  const isEligibleRecipient = (uid: string) => {
    if (!uid || !activeUsers.has(uid) || !activeMembershipUsers.has(uid)) return false;
    if (restrictToSelectedDepartments && !usersInSelectedDepartments.has(uid)) return false;
    return true;
  };

  // Validate explicit direct members when department-scoped
  if (restrictToSelectedDepartments) {
    const outOfScopeDirect = assignedUserIds.filter((uid) => !isEligibleRecipient(uid));
    if (outOfScopeDirect.length > 0) {
      throw new AuthError(
        'Selected assignees must be active, verified members belonging to your department.',
        403
      );
    }
  }

  // 1. Direct individual assignments
  for (const uid of assignedUserIds) {
    if (uid && activeUsers.has(uid) && (!restrictToSelectedDepartments || usersInSelectedDepartments.has(uid))) {
      recipientMap.set(uid, {
        user_id: uid,
        assigned_via_type: 'direct',
        assigned_via_id: uid,
      });
    }
  }

  // 2. Role-based assignments (scoped cleanly when restrictToSelectedDepartments is enabled)
  if (roleIds.length > 0) {
    const [roleRowsRes, roleAssignRes] = await Promise.all([
      supabase.from('roles').select('id, slug, status, department_id').in('id', roleIds),
      supabase.from('user_role_assignments').select('user_id, role_id, status').in('role_id', roleIds),
    ]);

    const activeRoles = (roleRowsRes.data || []).filter((r) => r.status === 'active');
    if (restrictToSelectedDepartments) {
      const invalidDeptRole = activeRoles.find(
        (r) => r.department_id && !selectedDeptSet.has(r.department_id)
      );
      if (invalidDeptRole) {
        throw new AuthError(
          'You cannot assign tasks using roles belonging to another department.',
          403
        );
      }
    }

    const activeRoleIds = new Set(activeRoles.map((r) => r.id));
    const activeSlugs = new Set(activeRoles.map((r) => r.slug));

    if (!roleAssignRes.error && Array.isArray(roleAssignRes.data)) {
      for (const ra of roleAssignRes.data) {
        if (ra.status && ra.status !== 'active') continue;
        if (!activeRoleIds.has(ra.role_id)) continue;
        if (!isEligibleRecipient(ra.user_id)) continue;
        if (!recipientMap.has(ra.user_id)) {
          recipientMap.set(ra.user_id, {
            user_id: ra.user_id,
            assigned_via_type: 'role',
            assigned_via_id: ra.role_id,
          });
        }
      }
    }

    const slugToSystemRole: Record<string, string> = {
      'super-admin': 'super_admin',
      'department-head': 'department_head',
      administrator: 'administrator',
      member: 'member',
    };

    const matchingSystemRoles = new Set<string>();
    for (const [slug, sysRole] of Object.entries(slugToSystemRole)) {
      if (activeSlugs.has(slug)) matchingSystemRoles.add(sysRole);
    }

    for (const ur of userRolesRes || []) {
      if (!matchingSystemRoles.has(ur.role)) continue;
      if (!isEligibleRecipient(ur.user_id)) continue;
      if (!recipientMap.has(ur.user_id)) {
        recipientMap.set(ur.user_id, {
          user_id: ur.user_id,
          assigned_via_type: 'role',
          assigned_via_id: ur.role,
        });
      }
    }
  }

  // 3. Department-wide assignments
  if (includeDepartmentMembers || (assignedUserIds.length === 0 && roleIds.length === 0)) {
    for (const deptId of departmentIds) {
      for (const uid of dmByDept.get(deptId) || []) {
        if (!activeUsers.has(uid) || !activeMembershipUsers.has(uid)) continue;
        if (!recipientMap.has(uid)) {
          recipientMap.set(uid, {
            user_id: uid,
            assigned_via_type: 'department',
            assigned_via_id: deptId,
          });
        }
      }
    }
  }

  return Array.from(recipientMap.values());
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, {
      requiredPermission: 'tasks.view',
    });

    const supabase = getSupabaseAdminClient();
    const scope = resolveTaskAuthority(ctx);
    const taskId = req.nextUrl.searchParams.get('taskId');

    if (taskId) {
      const [taskRes, assignRes, historyRes, subRes] = await Promise.all([
        supabase
          .from('tasks')
          .select(
            '*, department:departments(id, name, slug), assignee:profiles!tasks_assigned_to_fkey(id, full_name, email)'
          )
          .eq('id', taskId)
          .maybeSingle(),
        supabase
          .from('task_assignments')
          .select('*, profile:profiles(id, full_name, email)')
          .eq('task_id', taskId),
        supabase
          .from('task_history')
          .select('*')
          .eq('task_id', taskId)
          .order('created_at', { ascending: false }),
        supabase
          .from('task_submissions')
          .select('*, profile:profiles!task_submissions_user_id_fkey(id, full_name, email)')
          .eq('task_id', taskId),
      ]);

      if (!taskRes.data) {
        return NextResponse.json({ error: 'Task not found.' }, { status: 404 });
      }

      const taskDeptIds =
        Array.isArray(taskRes.data.target_department_ids) && taskRes.data.target_department_ids.length > 0
          ? taskRes.data.target_department_ids
          : [taskRes.data.department_id];

      const canVerifyThisTask =
        scope.canVerifyGlobally ||
        (scope.canVerifyProofs &&
          taskDeptIds.every((did: string) => scope.allowedDepartmentIds.includes(did)));

      const submissionsRaw = subRes.error ? [] : subRes.data || [];
      const submissions = canVerifyThisTask
        ? submissionsRaw
        : submissionsRaw.filter((s) => s.user_id === ctx.firebaseUser.uid);

      return NextResponse.json({
        task: {
          ...taskRes.data,
          can_edit_task: canManageDepartmentScopedTask(scope, taskRes.data.department_id, taskDeptIds),
          can_verify_task: canVerifyThisTask,
          assignments: assignRes.error ? [] : assignRes.data || [],
          submissions,
        },
        history: historyRes.error ? [] : historyRes.data || [],
        canCreateTasks: scope.canCreate,
        canEditTasks: scope.canEdit,
        canDeleteTasks: scope.canDelete,
        canVerifyProofs: canVerifyThisTask,
        canExtendTasks: scope.canExtend,
        canExcuseTasks: scope.canExcuse,
        isGlobalAuthority: scope.isGlobalAuthority,
        isDepartmentScopedHead: scope.isDepartmentScopedHead,
        allowedDepartmentIds: scope.allowedDepartmentIds,
      });
    }

    const [tasksRes, assignmentsRes, submissionsRes, deptsRes, profilesRes, rolesRes, deptMembersRes, membershipsRes, userRolesRes] =
      await Promise.all([
        supabase
          .from('tasks')
          .select(
            '*, department:departments(id, name, slug), assignee:profiles!tasks_assigned_to_fkey(id, full_name, email)'
          )
          .order('created_at', { ascending: false }),
        supabase.from('task_assignments').select('*, profile:profiles(id, full_name, email)'),
        supabase
          .from('task_submissions')
          .select('*, profile:profiles!task_submissions_user_id_fkey(id, full_name, email)'),
        supabase.from('departments').select('id, name, slug, status').order('name'),
        supabase
          .from('profiles')
          .select('id, full_name, email, organization_title, email_verified, account_status, restriction_status')
          .eq('email_verified', true)
          .eq('account_status', 'active')
          .order('full_name'),
        supabase.from('roles').select('id, slug, name, status, department_id').order('name'),
        supabase
          .from('department_members')
          .select('user_id, department_id, status')
          .in('status', ['active', 'on_leave']),
        supabase
          .from('memberships')
          .select('user_id, status')
          .in('status', ['active', 'resignation_pending']),
        supabase.from('user_roles').select('user_id, role'),
      ]);

    const activeMembershipSet = new Set((membershipsRes.data || []).map((m) => m.user_id));
    const userRoleMap = new Map((userRolesRes.data || []).map((r) => [r.user_id, r.role]));
    const deptsByUser = new Map<string, string[]>();
    for (const dm of deptMembersRes.data || []) {
      if (!deptsByUser.has(dm.user_id)) deptsByUser.set(dm.user_id, []);
      deptsByUser.get(dm.user_id)!.push(dm.department_id);
    }

    // Filter eligible active members cleanly (and restrict to allowed departments for dept-scoped heads)
    const eligibleProfiles = (profilesRes.data || [])
      .filter((p) => {
        if (p.restriction_status && p.restriction_status !== 'normal') return false;
        if (!activeMembershipSet.has(p.id)) return false;
        const sysRole = userRoleMap.get(p.id);
        if (sysRole && ['public_visitor', 'guest_customer', 'applicant'].includes(sysRole)) {
          return false;
        }
        if (!scope.isGlobalAuthority && scope.allowedDepartmentIds.length > 0) {
          const userDepts = deptsByUser.get(p.id) || [];
          return userDepts.some((did) => scope.allowedDepartmentIds.includes(did));
        }
        return true;
      })
      .map((p) => ({
        ...p,
        department_ids: deptsByUser.get(p.id) || [],
      }));

    const assignMap = new Map<string, unknown[]>();
    if (!assignmentsRes.error && Array.isArray(assignmentsRes.data)) {
      for (const a of assignmentsRes.data) {
        if (!assignMap.has(a.task_id)) assignMap.set(a.task_id, []);
        assignMap.get(a.task_id)!.push(a);
      }
    }

    const subMap = new Map<string, unknown[]>();
    const rawTasks = tasksRes.data || [];
    const taskDeptById = new Map<string, string[]>(
      rawTasks.map((t) => [
        t.id,
        Array.isArray(t.target_department_ids) && t.target_department_ids.length > 0
          ? t.target_department_ids
          : [t.department_id],
      ])
    );

    if (!submissionsRes.error && Array.isArray(submissionsRes.data)) {
      for (const s of submissionsRes.data) {
        const tDepts = taskDeptById.get(s.task_id) || [];
        const canVerifyTask =
          scope.canVerifyGlobally ||
          (scope.canVerifyProofs &&
            tDepts.every((did) => scope.allowedDepartmentIds.includes(did)));
        if (!canVerifyTask && s.user_id !== ctx.firebaseUser.uid) continue;
        if (!subMap.has(s.task_id)) subMap.set(s.task_id, []);
        subMap.get(s.task_id)!.push(s);
      }
    }

    const tasks = rawTasks
      .filter((t) => {
        if (scope.isGlobalAuthority) return true;
        const tDepts: string[] =
          Array.isArray(t.target_department_ids) && t.target_department_ids.length > 0
            ? t.target_department_ids
            : [t.department_id];
        const isAssigned =
          t.assigned_to === ctx.firebaseUser.uid ||
          ((assignMap.get(t.id) as { user_id: string }[] | undefined) || []).some(
            (a) => a.user_id === ctx.firebaseUser.uid
          );
        const inAllowedDept = tDepts.some((did) => scope.allowedDepartmentIds.includes(did));
        return isAssigned || inAllowedDept;
      })
      .map((t) => {
        const tDepts: string[] =
          Array.isArray(t.target_department_ids) && t.target_department_ids.length > 0
            ? t.target_department_ids
            : [t.department_id];
        return {
          ...t,
          grace_period_hours: typeof t.grace_period_hours === 'number' ? t.grace_period_hours : 24,
          target_department_ids: tDepts,
          target_role_ids: Array.isArray(t.target_role_ids) ? t.target_role_ids : [],
          can_edit_task: canManageDepartmentScopedTask(scope, t.department_id, tDepts),
          can_delete_task: scope.canDelete && canManageDepartmentScopedTask(scope, t.department_id, tDepts),
          can_verify_task:
            scope.canVerifyGlobally ||
            (scope.canVerifyProofs && tDepts.every((did) => scope.allowedDepartmentIds.includes(did))),
          assignments: assignMap.get(t.id) || [],
          submissions: subMap.get(t.id) || [],
        };
      });

    const allDepts = deptsRes.data || [];
    const allowedDepartments = scope.isGlobalAuthority
      ? allDepts
      : allDepts.filter((d) => scope.allowedDepartmentIds.includes(d.id));

    const allRoles = rolesRes.error ? [] : rolesRes.data || [];
    const scopedRoles = scope.isGlobalAuthority
      ? allRoles
      : allRoles.filter(
          (r) => !r.department_id || scope.allowedDepartmentIds.includes(r.department_id)
        );

    return NextResponse.json({
      tasks,
      departments: allDepts,
      allowedDepartments,
      directoryProfiles: eligibleProfiles,
      roles: scopedRoles,
      canCreateTasks: scope.canCreate,
      canEditTasks: scope.canEdit,
      canDeleteTasks: scope.canDelete,
      canVerifyProofs: scope.canVerifyProofs,
      canVerifyGlobally: scope.canVerifyGlobally,
      canExtendTasks: scope.canExtend,
      canExcuseTasks: scope.canExcuse,
      isGlobalAuthority: scope.isGlobalAuthority,
      isDepartmentScopedHead: scope.isDepartmentScopedHead,
      allowedDepartmentIds: scope.allowedDepartmentIds,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to load tasks.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const scope = resolveTaskAuthority(ctx);

    if (!scope.canCreate) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/tasks (POST)',
        reason: 'Only Super Admin, HR Head, Department Heads (own department), or authorized members may create tasks.',
      });
      return NextResponse.json(
        { error: 'You do not have permission to create tasks.' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const parsed = createTaskSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Please review task details and try again.' }, { status: 400 });
    }

    const p = parsed.data;
    if (!scope.isGlobalAuthority) {
      const unauthorizedDept = p.departmentIds.find(
        (did) => !scope.allowedDepartmentIds.includes(did)
      );
      if (unauthorizedDept) {
        await logUnauthorizedAccess({
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          resource: '/api/tasks (POST)',
          reason: `Cross-department task creation blocked for department ${unauthorizedDept}`,
          metadata: { allowedDepartmentIds: scope.allowedDepartmentIds },
        });
        return NextResponse.json(
          { error: 'Department Heads can create and assign tasks exclusively for their own department.' },
          { status: 403 }
        );
      }
    }

    const supabase = getSupabaseAdminClient();
    const recipients = await resolveDeduplicatedRecipients({
      supabase,
      departmentIds: p.departmentIds,
      assignedUserIds: p.assignedUserIds,
      roleIds: p.roleIds,
      includeDepartmentMembers: p.includeDepartmentMembers,
      restrictToSelectedDepartments: !scope.isGlobalAuthority,
    });

    let storedTaskCategory: string | null = null;
    if (p.customCategory && p.customCategory.trim()) {
      const catCheck = validateScopedCategoryInput({
        customCategory: p.customCategory,
        presetLabels: TASK_PRESET_LABELS,
      });
      if (!catCheck.valid) {
        return NextResponse.json(
          { error: catCheck.error || 'Invalid custom task category.' },
          { status: 400 }
        );
      }
      storedTaskCategory = catCheck.value || null;
    } else if (p.presetCategory && TASK_PRESET_LABELS.includes(p.presetCategory as (typeof TASK_PRESET_LABELS)[number])) {
      storedTaskCategory = p.presetCategory;
    }

    const primaryAssignee = recipients[0]?.user_id || p.assignedUserIds[0] || null;
    const insertPayload: Record<string, unknown> = {
      title: p.title.trim(),
      description: p.description.trim(),
      department_id: p.departmentIds[0],
      assigned_to: primaryAssignee,
      created_by: ctx.firebaseUser.uid,
      status: p.status,
      priority: p.priority,
      custom_category: storedTaskCategory,
      due_date: p.dueDate ? new Date(p.dueDate).toISOString() : null,
      start_date: p.startDate ? new Date(p.startDate).toISOString() : null,
      grace_period_hours: p.gracePeriodHours,
      additional_instructions: p.additionalInstructions.trim(),
      attachment_paths: p.attachmentPaths,
      target_department_ids: p.departmentIds,
      target_role_ids: p.roleIds,
    };

    let { data: created, error } = await supabase
      .from('tasks')
      .insert(insertPayload)
      .select('*')
      .single();

    if (error && error.code === '42703') {
      delete insertPayload.custom_category;
      delete insertPayload.grace_period_hours;
      delete insertPayload.start_date;
      delete insertPayload.additional_instructions;
      delete insertPayload.attachment_paths;
      delete insertPayload.target_department_ids;
      delete insertPayload.target_role_ids;
      const retry = await supabase.from('tasks').insert(insertPayload).select('*').single();
      created = retry.data;
      error = retry.error;
    }

    if (error || !created) {
      return NextResponse.json({ error: 'Could not create task.' }, { status: 500 });
    }

    if (recipients.length > 0) {
      await supabase
        .from('task_assignments')
        .upsert(
          recipients.map((r) => ({
            task_id: created.id,
            user_id: r.user_id,
            assigned_via_type: r.assigned_via_type,
            assigned_via_id: r.assigned_via_id,
          })),
          { onConflict: 'task_id,user_id' }
        )
        .then(() => undefined);

      await supabase
        .from('task_submissions')
        .upsert(
          recipients.map((r) => ({
            task_id: created.id,
            user_id: r.user_id,
            submission_state: 'pending',
          })),
          { onConflict: 'task_id,user_id' }
        )
        .then(() => undefined);

      await createNotificationsBulk(
        supabase,
        recipients.map((r) => ({
          userId: r.user_id,
          category: 'task',
          title: `New Task Assigned: ${created.title}`,
          body: created.due_date
            ? `Priority: ${created.priority}. Due ${new Date(created.due_date).toLocaleDateString()}.`
            : `Priority: ${created.priority}. View details in Task Management.`,
          actionHref: '/dashboard/tasks',
          metadata: { taskId: created.id },
        }))
      );
    }

    await supabase
      .from('task_history')
      .insert({
        task_id: created.id,
        actor_user_id: ctx.firebaseUser.uid,
        actor_email: ctx.firebaseUser.email,
        event_type: 'created',
        previous_value: '',
        new_value: p.status,
        note: `Task created and assigned to ${recipients.length} unique recipient(s) across ${p.departmentIds.length} department(s).`,
      })
      .then(() => undefined);

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'task_created',
      entityType: 'tasks',
      entityId: created.id,
      metadata: {
        title: created.title,
        departmentIds: p.departmentIds,
        roleIds: p.roleIds,
        gracePeriodHours: p.gracePeriodHours,
        recipientCount: recipients.length,
        scopedByDepartmentHead: scope.isDepartmentScopedHead,
      },
    });

    return NextResponse.json(
      { task: created, recipientCount: recipients.length },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error creating task.' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const scope = resolveTaskAuthority(ctx);

    const body = await req.json();
    const parsed = patchTaskSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid task update submission.' }, { status: 400 });
    }

    const p = parsed.data;
    const supabase = getSupabaseAdminClient();

    const [{ data: existing }, { data: assignRow }] = await Promise.all([
      supabase.from('tasks').select('*').eq('id', p.taskId).maybeSingle(),
      supabase
        .from('task_assignments')
        .select('id')
        .eq('task_id', p.taskId)
        .eq('user_id', ctx.firebaseUser.uid)
        .maybeSingle(),
    ]);

    if (!existing) {
      return NextResponse.json({ error: 'Task not found.' }, { status: 404 });
    }

    const existingDepts: string[] =
      Array.isArray(existing.target_department_ids) && existing.target_department_ids.length > 0
        ? existing.target_department_ids
        : [existing.department_id];

    const isAssignee =
      existing.assigned_to === ctx.firebaseUser.uid || Boolean(assignRow);
    const canEditFull =
      scope.canEdit && canManageDepartmentScopedTask(scope, existing.department_id, existingDepts);

    const canUpdateAssignedStatus =
      isAssignee &&
      (ctx.hasPermission('tasks.update') ||
        (ctx.hasPermission('tasks.view') && !ctx.deniedPermissions.includes('tasks.update')));

    if (!canEditFull && !canUpdateAssignedStatus) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/tasks (PATCH)',
        reason: 'Cross-department or unauthorized task update blocked',
        metadata: { taskId: p.taskId, taskDepartments: existingDepts },
      });
      return NextResponse.json({ error: 'Access denied for updating this task.' }, { status: 403 });
    }

    if (!scope.isGlobalAuthority && p.departmentIds) {
      const invalidDept = p.departmentIds.find(
        (did) => !scope.allowedDepartmentIds.includes(did)
      );
      if (invalidDept) {
        return NextResponse.json(
          { error: 'Department Heads cannot move or assign tasks to another department.' },
          { status: 403 }
        );
      }
    }

    if (!canEditFull && p.status === 'cancelled') {
      return NextResponse.json(
        { error: 'Only Super Admin, HR Head, or authorized department leadership can cancel tasks.' },
        { status: 403 }
      );
    }

    if (!canEditFull && existing.status === 'cancelled') {
      return NextResponse.json(
        { error: 'Cancelled tasks cannot be modified by assignees.' },
        { status: 400 }
      );
    }

    const updates: Record<string, unknown> = {};
    const historyEvents: { event_type: string; previous_value: string; new_value: string; note: string }[] = [];

    if (p.status && p.status !== existing.status) {
      updates.status = p.status;
      historyEvents.push({
        event_type: 'status_changed',
        previous_value: existing.status,
        new_value: p.status,
        note: `Status updated from ${existing.status.replace('_', ' ')} to ${p.status.replace('_', ' ')}.`,
      });
    }

    if (canEditFull) {
      if (p.title && p.title.trim() !== existing.title) {
        updates.title = p.title.trim();
        historyEvents.push({
          event_type: 'edited',
          previous_value: existing.title,
          new_value: p.title.trim(),
          note: 'Task title updated.',
        });
      }
      if (p.description !== undefined) updates.description = p.description.trim();
      if (p.priority) updates.priority = p.priority;
      if (p.customCategory !== undefined || p.presetCategory !== undefined) {
        if (p.customCategory && p.customCategory.trim()) {
          const catCheck = validateScopedCategoryInput({
            customCategory: p.customCategory,
            presetLabels: TASK_PRESET_LABELS,
          });
          if (!catCheck.valid) {
            return NextResponse.json(
              { error: catCheck.error || 'Invalid custom task category.' },
              { status: 400 }
            );
          }
          updates.custom_category = catCheck.value || null;
        } else if (
          p.presetCategory &&
          TASK_PRESET_LABELS.includes(p.presetCategory as (typeof TASK_PRESET_LABELS)[number])
        ) {
          updates.custom_category = p.presetCategory;
        } else {
          updates.custom_category = null;
        }
      }
      if (p.startDate !== undefined) {
        updates.start_date = p.startDate ? new Date(p.startDate).toISOString() : null;
      }
      if (p.dueDate !== undefined) {
        updates.due_date = p.dueDate ? new Date(p.dueDate).toISOString() : null;
      }
      if (p.gracePeriodHours !== undefined) {
        updates.grace_period_hours = p.gracePeriodHours;
      }
      if (p.additionalInstructions !== undefined) {
        updates.additional_instructions = p.additionalInstructions.trim();
      }
      if (p.departmentIds && p.departmentIds.length > 0) {
        updates.department_id = p.departmentIds[0];
        updates.target_department_ids = p.departmentIds;
      }
      if (p.roleIds) {
        updates.target_role_ids = p.roleIds;
      }

      if (p.departmentIds || p.assignedUserIds || p.roleIds) {
        const recipients = await resolveDeduplicatedRecipients({
          supabase,
          departmentIds: p.departmentIds || [existing.department_id],
          assignedUserIds: p.assignedUserIds || [],
          roleIds: p.roleIds || [],
          includeDepartmentMembers: Boolean(p.includeDepartmentMembers),
          restrictToSelectedDepartments: !scope.isGlobalAuthority,
        });

        updates.assigned_to = recipients[0]?.user_id || p.assignedUserIds?.[0] || null;
        await supabase.from('task_assignments').delete().eq('task_id', p.taskId);
        if (recipients.length > 0) {
          await supabase.from('task_assignments').upsert(
            recipients.map((r) => ({
              task_id: p.taskId,
              user_id: r.user_id,
              assigned_via_type: r.assigned_via_type,
              assigned_via_id: r.assigned_via_id,
            })),
            { onConflict: 'task_id,user_id' }
          );
          await supabase
            .from('task_submissions')
            .upsert(
              recipients.map((r) => ({
                task_id: p.taskId,
                user_id: r.user_id,
                submission_state: 'pending',
              })),
              { onConflict: 'task_id,user_id', ignoreDuplicates: true }
            )
            .then(() => undefined);
          await createNotificationsBulk(
            supabase,
            recipients.map((r) => ({
              userId: r.user_id,
              category: 'task',
              title: `Task Updated / Assigned: ${p.title || existing.title}`,
              body: 'You have been assigned to this organizational task.',
              actionHref: '/dashboard/tasks',
              metadata: { taskId: p.taskId },
            }))
          );
        }
        historyEvents.push({
          event_type: 'reassigned',
          previous_value: String(existing.assigned_to || 'unassigned'),
          new_value: `${recipients.length} recipient(s)`,
          note: `Task reassigned to ${recipients.length} deduplicated recipient(s).`,
        });
      }
    }

    if (Object.keys(updates).length > 0) {
      const { error } = await supabase.from('tasks').update(updates).eq('id', p.taskId);
      if (error && error.code === '42703') {
        delete updates.custom_category;
        delete updates.grace_period_hours;
        delete updates.start_date;
        delete updates.additional_instructions;
        delete updates.target_department_ids;
        delete updates.target_role_ids;
        await supabase.from('tasks').update(updates).eq('id', p.taskId);
      }
    }

    if (historyEvents.length > 0) {
      await supabase
        .from('task_history')
        .insert(
          historyEvents.map((ev) => ({
            task_id: p.taskId,
            actor_user_id: ctx.firebaseUser.uid,
            actor_email: ctx.firebaseUser.email,
            ...ev,
          }))
        )
        .then(() => undefined);

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'task_updated',
        entityType: 'tasks',
        entityId: p.taskId,
        metadata: { events: historyEvents.map((e) => e.event_type) },
      });
    }

    return NextResponse.json({ updated: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to update task.' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, {
      requiredPermission: 'tasks.delete',
    });
    const scope = resolveTaskAuthority(ctx);

    const taskId = req.nextUrl.searchParams.get('id') || '';
    if (!taskId) {
      return NextResponse.json({ error: 'Task ID is required.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const { data: existing } = await supabase
      .from('tasks')
      .select('id, title, department_id, target_department_ids')
      .eq('id', taskId)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json({ error: 'Task not found.' }, { status: 404 });
    }

    if (
      !scope.canDelete ||
      !canManageDepartmentScopedTask(scope, existing.department_id, existing.target_department_ids)
    ) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/tasks (DELETE)',
        reason: `Blocked task delete for cross-department or unauthorized user (${taskId})`,
      });
      return NextResponse.json({ error: 'You cannot delete tasks outside your department scope.' }, { status: 403 });
    }

    await supabase.from('tasks').delete().eq('id', taskId);
    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'task_deleted',
      entityType: 'tasks',
      entityId: taskId,
      metadata: { title: existing.title },
    });

    return NextResponse.json({ deleted: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to delete task.' }, { status: 500 });
  }
}
