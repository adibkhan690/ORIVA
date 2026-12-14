import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  AuthError,
  logUnauthorizedAccess,
  requireAuth,
  writeAuditLog,
} from '@/lib/auth/server-auth';
import {
  buildOrderedDepartmentMembers,
  paginateItems,
  type DirectoryBuilderInput,
  type DirectorySortMode,
  type DirectoryStatusFilter,
} from '@/lib/department-directory';
import { computeDepartmentStatsMap } from '@/lib/department-stats';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import {
  getPlatformToggle,
  LifecycleWorkflowError,
  transferMemberAtomically,
} from '@/lib/workflows/membership-lifecycle';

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
    defaultRoleId: z.string().uuid().nullable().optional(),
    status: z.enum(['active', 'inactive']).optional().default('active'),
    isPubliclyVisible: z.boolean().optional().default(true),
    displayOrder: z.coerce.number().int().min(1).max(999).optional().default(100),
  }),
  z.object({
    action: z.literal('update_department'),
    departmentId: z.string().uuid(),
    name: z.string().min(2).max(120),
    description: z.string().min(5).max(1500),
    mandate: z.string().max(1500).optional().default(''),
    headUserId: z.string().nullable().optional(),
    defaultRoleId: z.string().uuid().nullable().optional(),
    status: z.enum(['active', 'inactive', 'archived']),
    isPubliclyVisible: z.boolean().optional().default(true),
    displayOrder: z.coerce.number().int().min(1).max(999).optional().default(100),
  }),
  z.object({
    action: z.literal('set_default_role'),
    departmentId: z.string().uuid(),
    defaultRoleId: z.string().uuid().nullable(),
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
    transferReason: z.string().max(400).optional().default('Department transfer'),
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
    const ctx = await requireAuth(req, {
      requiredPermission: 'departments.view',
    });

    const isSuperAdmin = ctx.role === 'super_admin';
    const canInspectMemberDetails = isSuperAdmin || ctx.hasPermission('members.details');
    const canManageRoster = isSuperAdmin || ctx.hasPermission('members.edit');

    const { searchParams } = new URL(req.url);
    const requestedDeptId = searchParams.get('departmentId') || '';
    const page = Number(searchParams.get('page') || 1);
    const pageSize = Number(searchParams.get('pageSize') || 20);
    const search = searchParams.get('search') || '';
    const statusParam = (searchParams.get('statusFilter') || 'active') as DirectoryStatusFilter;
    const statusFilter: DirectoryStatusFilter = ['active', 'on_leave', 'archived_former', 'all'].includes(
      statusParam
    )
      ? statusParam
      : 'active';
    const sortParam = (searchParams.get('sortBy') || 'hierarchy_name') as DirectorySortMode;
    const sortBy: DirectorySortMode =
      sortParam === 'hierarchy_joined' ? 'hierarchy_joined' : 'hierarchy_name';

    const supabase = getSupabaseAdminClient();
    const [
      { data: departments },
      { data: members },
      { data: tasks },
      { data: profiles },
      { data: memberships },
      { data: userRoles },
      rolesCatalogRes,
      transferHistRes,
      allowMultiDepartment,
      statsMap,
    ] = await Promise.all([
      supabase
        .from('departments')
        .select('*, head_profile:profiles!departments_head_user_id_fkey(id, full_name, email, organization_title)')
        .order('name'),
      supabase
        .from('department_members')
        .select(
          '*, profile:profiles(id, full_name, email, phone, avatar_url, organization_title, email_verified, account_status)'
        ),
      supabase
        .from('tasks')
        .select('*, assignee:profiles!tasks_assigned_to_fkey(id, full_name, organization_title)')
        .order('created_at', { ascending: false }),
      supabase
        .from('profiles')
        .select('id, full_name, email, organization_title, email_verified, account_status')
        .eq('email_verified', true)
        .order('full_name'),
      supabase.from('memberships').select('user_id, member_code, status, tier, joined_at'),
      supabase.from('user_roles').select('user_id, role'),
      supabase.from('roles').select('id, name, slug, status, is_protected, department_id').eq('status', 'active').order('name'),
      supabase
        .from('department_transfer_history')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(40),
      getPlatformToggle(supabase, 'allow_multi_department_membership', false),
      computeDepartmentStatsMap(supabase),
    ]);

    const roleCatalogMap = new Map(
      (rolesCatalogRes.data || []).map((r) => [
        r.id,
        { id: r.id, name: r.name, slug: r.slug, status: r.status },
      ])
    );

    const membershipMap = new Map<
      string,
      { status: string; member_code: string; tier: string; joined_at: string }
    >();
    for (const m of memberships || []) {
      membershipMap.set(m.user_id, {
        status: m.status,
        member_code: m.member_code,
        tier: m.tier,
        joined_at: m.joined_at,
      });
    }

    const systemRoleMap = new Map<string, string>();
    for (const ur of userRoles || []) {
      systemRoleMap.set(ur.user_id, ur.role);
    }

    // Extra governance detail joins strictly for Super Admin & members.details holders
    const appContactMap = new Map<
      string,
      { whatsapp_normalized: string; instagram_handle: string }
    >();
    const assignedRolesMap = new Map<string, string[]>();
    const attendanceSummaryMap = new Map<
      string,
      {
        total_sessions: number;
        present: number;
        late: number;
        absent: number;
        excused: number;
        rate_percent: number;
      }
    >();
    const taskSummaryMap = new Map<
      string,
      { total: number; completed: number; in_progress: number; overdue: number }
    >();
    const historyMap = new Map<
      string,
      { previous_status: string; new_status: string; reason: string; created_at: string }[]
    >();

    if (canInspectMemberDetails) {
      const [appsRes, roleAssignRes, attendanceRes, taskAssignRes, historyRes] = await Promise.all([
        supabase
          .from('membership_applications')
          .select('applicant_user_id, whatsapp_normalized, instagram_handle, status, created_at')
          .order('created_at', { ascending: false }),
        supabase.from('user_role_assignments').select('user_id, role:roles(name, status)'),
        supabase.from('attendance_records').select('user_id, status'),
        supabase.from('task_assignments').select('user_id, task_id'),
        supabase
          .from('membership_history')
          .select('user_id, previous_status, new_status, reason, created_at')
          .order('created_at', { ascending: false }),
      ]);

      for (const a of appsRes.data || []) {
        if (!appContactMap.has(a.applicant_user_id)) {
          appContactMap.set(a.applicant_user_id, {
            whatsapp_normalized: (a.whatsapp_normalized as string) || '',
            instagram_handle: (a.instagram_handle as string) || '',
          });
        }
      }

      if (!roleAssignRes.error && Array.isArray(roleAssignRes.data)) {
        for (const ra of roleAssignRes.data) {
          const uid = ra.user_id as string;
          const rObj = Array.isArray(ra.role) ? ra.role[0] : ra.role;
          if (rObj && rObj.name && rObj.status !== 'inactive') {
            const list = assignedRolesMap.get(uid) || [];
            if (!list.includes(rObj.name as string)) list.push(rObj.name as string);
            assignedRolesMap.set(uid, list);
          }
        }
      }

      for (const att of attendanceRes.data || []) {
        const uid = att.user_id as string;
        const curr = attendanceSummaryMap.get(uid) || {
          total_sessions: 0,
          present: 0,
          late: 0,
          absent: 0,
          excused: 0,
          rate_percent: 0,
        };
        curr.total_sessions += 1;
        if (att.status === 'present') curr.present += 1;
        else if (att.status === 'late') curr.late += 1;
        else if (att.status === 'absent') curr.absent += 1;
        else if (att.status === 'excused') curr.excused += 1;
        const attended = curr.present + curr.late;
        curr.rate_percent =
          curr.total_sessions > 0 ? Math.round((attended / curr.total_sessions) * 100) : 0;
        attendanceSummaryMap.set(uid, curr);
      }

      // Compute task summaries across both direct assigned_to and task_assignments
      const taskById = new Map<string, { status: string; due_date: string | null }>();
      const userTasksMap = new Map<string, Set<string>>();
      for (const t of tasks || []) {
        taskById.set(t.id, { status: t.status, due_date: t.due_date || null });
        if (t.assigned_to) {
          const set = userTasksMap.get(t.assigned_to) || new Set<string>();
          set.add(t.id);
          userTasksMap.set(t.assigned_to, set);
        }
      }
      if (!taskAssignRes.error && Array.isArray(taskAssignRes.data)) {
        for (const ta of taskAssignRes.data) {
          const set = userTasksMap.get(ta.user_id as string) || new Set<string>();
          set.add(ta.task_id as string);
          userTasksMap.set(ta.user_id as string, set);
        }
      }
      const nowMs = Date.now();
      for (const [uid, tIds] of userTasksMap.entries()) {
        let completed = 0;
        let in_progress = 0;
        let overdue = 0;
        for (const tid of tIds) {
          const t = taskById.get(tid);
          if (!t) continue;
          if (t.status === 'completed') completed += 1;
          else {
            if (t.status === 'in_progress' || t.status === 'in_review') in_progress += 1;
            if (t.due_date && new Date(t.due_date).getTime() < nowMs) overdue += 1;
          }
        }
        taskSummaryMap.set(uid, {
          total: tIds.size,
          completed,
          in_progress,
          overdue,
        });
      }

      for (const h of historyRes.data || []) {
        const uid = h.user_id as string;
        const list = historyMap.get(uid) || [];
        if (list.length < 6) {
          list.push({
            previous_status: h.previous_status || '',
            new_status: h.new_status || '',
            reason: h.reason || '',
            created_at: h.created_at,
          });
          historyMap.set(uid, list);
        }
      }
    }

    const enrichedDepartments = (departments || []).map((d) => {
      const stats = statsMap.get(d.id);
      const headRaw = d.head_profile as {
        id: string;
        full_name: string;
        email?: string;
        organization_title: string;
      } | null;
      return {
        ...d,
        head_profile: headRaw
          ? {
              id: headRaw.id,
              full_name: headRaw.full_name,
              organization_title: headRaw.organization_title,
              ...(canInspectMemberDetails ? { email: headRaw.email } : {}),
            }
          : null,
        default_role:
          (d as { default_role_id?: string | null }).default_role_id
            ? roleCatalogMap.get((d as { default_role_id?: string }).default_role_id!) || null
            : null,
        status: d.status || 'active',
        is_core: Boolean(d.is_core || CORE_SLUGS.has(d.slug)),
        is_publicly_visible: (d as { is_publicly_visible?: boolean }).is_publicly_visible !== false,
        display_order: Number((d as { display_order?: number }).display_order ?? 100),
        member_count: stats?.active_member_count ?? 0,
        pending_assignments_count: stats?.pending_assignments_count ?? 0,
        total_tasks_count: stats?.total_tasks_count ?? 0,
        completed_tasks_count: stats?.completed_tasks_count ?? 0,
      };
    }).sort((a, b) => {
      if ((a.display_order ?? 100) !== (b.display_order ?? 100)) {
        return (a.display_order ?? 100) - (b.display_order ?? 100);
      }
      return String(a.name || '').localeCompare(String(b.name || ''));
    });

    const deptHeadLookup = new Map<string, string | null>();
    for (const d of enrichedDepartments) {
      deptHeadLookup.set(d.id, d.head_user_id || null);
    }

    const buildInputsForDept = (deptId: string): DirectoryBuilderInput[] => {
      return (members || [])
        .filter((m) => m.department_id === deptId && (m as { status?: string }).status !== 'ended')
        .map((m) => {
          const prof = (m.profile || {}) as {
            id?: string;
            full_name?: string;
            email?: string;
            phone?: string;
            avatar_url?: string;
            organization_title?: string;
            email_verified?: boolean;
            account_status?: string;
          };
          const mem = membershipMap.get(m.user_id);
          const contact = appContactMap.get(m.user_id);
          return {
            id: m.id,
            department_id: m.department_id,
            user_id: m.user_id,
            role_title: m.role_title || 'Member',
            joined_at: m.joined_at,
            placement_status: (m as { status?: string }).status || 'active',
            system_role: systemRoleMap.get(m.user_id) || 'member',
            membership_status: mem?.status || 'none',
            member_code: mem?.member_code || null,
            tier: mem?.tier || null,
            membership_joined_at: mem?.joined_at || m.joined_at,
            profile: {
              id: prof.id || m.user_id,
              full_name: prof.full_name || 'Member',
              organization_title: prof.organization_title || m.role_title || 'Member',
              ...(canInspectMemberDetails
                ? {
                    email: prof.email || '',
                    phone: prof.phone || '',
                    whatsapp_normalized: contact?.whatsapp_normalized || '',
                    instagram_handle: contact?.instagram_handle || '',
                    avatar_url: prof.avatar_url || '',
                    account_status: prof.account_status || 'active',
                  }
                : {}),
            },
            ...(canInspectMemberDetails
              ? {
                  assigned_roles: assignedRolesMap.get(m.user_id) || [],
                  attendance_summary: attendanceSummaryMap.get(m.user_id) || {
                    total_sessions: 0,
                    present: 0,
                    late: 0,
                    absent: 0,
                    excused: 0,
                    rate_percent: 0,
                  },
                  task_summary: taskSummaryMap.get(m.user_id) || {
                    total: 0,
                    completed: 0,
                    in_progress: 0,
                    overdue: 0,
                  },
                  membership_history: historyMap.get(m.user_id) || [],
                }
              : {}),
          };
        });
    };

    // Build ordered active/full list across all departments for backwards-compatible consumers
    const orderedDepartmentMembers = enrichedDepartments.flatMap((d) => {
      const built = buildOrderedDepartmentMembers({
        rows: buildInputsForDept(d.id),
        departmentHeadUserId: d.head_user_id || null,
        statusFilter: 'all',
        canInspectDetails: canInspectMemberDetails,
      });
      return built.items.map((item) => ({
        ...item,
        is_counted_active:
          item.membership_status === 'active' &&
          (!canInspectMemberDetails || item.profile.account_status !== 'suspended'),
      }));
    });

    const targetDeptId =
      requestedDeptId && deptHeadLookup.has(requestedDeptId)
        ? requestedDeptId
        : enrichedDepartments[0]?.id || '';

    const targetBuilt = targetDeptId
      ? buildOrderedDepartmentMembers({
          rows: buildInputsForDept(targetDeptId),
          departmentHeadUserId: deptHeadLookup.get(targetDeptId) || null,
          statusFilter,
          search,
          sortBy,
          canInspectDetails: canInspectMemberDetails,
        })
      : {
          items: [],
          activeMembers: [],
          onLeaveMembers: [],
          formerOrInactiveMembers: [],
          counts: { active: 0, onLeave: 0, formerOrInactive: 0, total: 0 },
        };

    const pagedDirectory = paginateItems(targetBuilt.items, page, pageSize);

    // Restrict raw full email directory list strictly to Super Admin or members.edit / members.details
    const enrichedProfiles =
      canManageRoster || canInspectMemberDetails
        ? (profiles || [])
            .filter((p) => !['guest_customer', 'public_visitor'].includes(systemRoleMap.get(p.id) || ''))
            .map((p) => {
              const mem = membershipMap.get(p.id);
              return {
                id: p.id,
                full_name: p.full_name,
                organization_title: p.organization_title,
                ...(canInspectMemberDetails ? { email: p.email } : {}),
                membership_status: mem?.status || 'none',
                member_code: mem?.member_code || null,
              };
            })
        : [];

    return NextResponse.json({
      departments: enrichedDepartments,
      departmentMembers: orderedDepartmentMembers,
      tasks: tasks || [],
      directoryProfiles: enrichedProfiles,
      availableDefaultRoles: (rolesCatalogRes.data || []).filter((r) => !r.is_protected),
      allowMultiDepartment,
      transferHistory: transferHistRes.error ? [] : transferHistRes.data || [],
      canInspectMemberDetails,
      canManageRoster,
      directoryData: {
        departmentId: targetDeptId,
        items: pagedDirectory.items,
        onLeaveMembers: targetBuilt.onLeaveMembers,
        counts: targetBuilt.counts,
        pagination: {
          page: pagedDirectory.page,
          pageSize: pagedDirectory.pageSize,
          totalItems: pagedDirectory.totalItems,
          totalPages: pagedDirectory.totalPages,
        },
        statusFilter,
        sortBy,
        canInspectMemberDetails,
      },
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
    const ctx = await requireAuth(req);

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
      payload.action === 'set_default_role' ||
      payload.action === 'archive_department' ||
      payload.action === 'delete_department' ||
      payload.action === 'assign_head'
    ) {
      if (!isSuperAdmin) {
        await logUnauthorizedAccess({
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          resource: '/api/admin/departments',
          reason: `Non-Super-Admin attempted ${payload.action}`,
        });
        return NextResponse.json(
          { error: 'Only the Super Admin can create, modify, archive, delete departments, or assign heads.' },
          { status: 403 }
        );
      }
    }

    if (payload.action === 'set_default_role') {
      if (payload.defaultRoleId) {
        const { data: roleObj } = await supabase
          .from('roles')
          .select('id, status, is_protected')
          .eq('id', payload.defaultRoleId)
          .maybeSingle();
        if (!roleObj || roleObj.status !== 'active' || roleObj.is_protected) {
          return NextResponse.json(
            { error: 'Default department role must be an active, non-protected organizational role.' },
            { status: 400 }
          );
        }
      }

      const { data: updated, error } = await supabase
        .from('departments')
        .update({ default_role_id: payload.defaultRoleId })
        .eq('id', payload.departmentId)
        .select('*')
        .single();

      if (error) {
        return NextResponse.json(
          { error: 'Apply migration 0006 in Supabase before configuring default department roles.' },
          { status: 400 }
        );
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'department_default_role_updated',
        entityType: 'departments',
        entityId: payload.departmentId,
        logCategory: 'security',
        metadata: { default_role_id: payload.defaultRoleId },
      });

      return NextResponse.json({ department: updated });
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
        default_role_id: payload.defaultRoleId || null,
        image_url: '/images/hero-oriva.jpg',
        status: payload.status,
        is_core: false,
        is_publicly_visible: payload.isPubliclyVisible,
        display_order: payload.displayOrder,
      };

      let { data: created, error } = await supabase
        .from('departments')
        .insert(insertPayload)
        .select('*')
        .single();

      if (error && error.code === '42703') {
        delete insertPayload.is_publicly_visible;
        delete insertPayload.display_order;
        const retryVis = await supabase
          .from('departments')
          .insert(insertPayload)
          .select('*')
          .single();
        created = retryVis.data;
        error = retryVis.error;

        if (error && (error.code === '42703' || error.message.includes('status') || error.message.includes('default_role_id'))) {
          delete insertPayload.status;
          delete insertPayload.is_core;
          delete insertPayload.default_role_id;
          const retry = await supabase
            .from('departments')
            .insert(insertPayload)
            .select('*')
            .single();
          created = retry.data;
          error = retry.error;
        }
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
        logCategory: 'security',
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
        is_publicly_visible: payload.isPubliclyVisible,
        display_order: payload.displayOrder,
        ...(payload.defaultRoleId !== undefined ? { default_role_id: payload.defaultRoleId } : {}),
      };

      let { data: updated, error } = await supabase
        .from('departments')
        .update(updateFields)
        .eq('id', payload.departmentId)
        .select('*')
        .single();

      if (error && error.code === '42703') {
        delete updateFields.is_publicly_visible;
        delete updateFields.display_order;
        const retryVis = await supabase
          .from('departments')
          .update(updateFields)
          .eq('id', payload.departmentId)
          .select('*')
          .single();
        updated = retryVis.data;
        error = retryVis.error;

        if (error && error.code === '42703') {
          delete updateFields.status;
          delete updateFields.default_role_id;
          const retry = await supabase
            .from('departments')
            .update(updateFields)
            .eq('id', payload.departmentId)
            .select('*')
            .single();
          updated = retry.data;
          error = retry.error;
        }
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
        logCategory: 'security',
        metadata: {
          previous_name: existing.name,
          new_name: payload.name.trim(),
          status: payload.status,
          head_user_id: payload.headUserId ?? null,
          default_role_id: payload.defaultRoleId ?? null,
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
        logCategory: 'security',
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
        logCategory: 'security',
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

      const canUpdate =
        isSuperAdmin ||
        ctx.hasPermission('tasks.edit') ||
        (ctx.hasPermission('tasks.update') && task.assigned_to === ctx.firebaseUser.uid);

      if (!canUpdate) {
        await logUnauthorizedAccess({
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          resource: '/api/admin/departments',
          reason: `Unauthorized task status update on ${payload.taskId}`,
        });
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
        logCategory: 'security',
        metadata: { head_user_id: payload.headUserId },
      });

      return NextResponse.json({ updated: true });
    }

    if (payload.action === 'transfer_member') {
      if (!isSuperAdmin && !ctx.hasPermission('members.edit')) {
        await logUnauthorizedAccess({
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          resource: '/api/admin/departments',
          reason: 'Attempted transfer_member without members.edit',
        });
        return NextResponse.json(
          { error: 'Authorized member management permissions are required to transfer members.' },
          { status: 403 }
        );
      }

      const result = await transferMemberAtomically(supabase, {
        userId: payload.userId,
        fromDepartmentId: payload.fromDepartmentId,
        toDepartmentId: payload.toDepartmentId,
        roleTitle: payload.roleTitle,
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        transferReason: payload.transferReason || 'Department transfer',
      });

      return NextResponse.json(result);
    }

    if (payload.action === 'create_task') {
      if (!isSuperAdmin && !ctx.hasPermission('tasks.create')) {
        await logUnauthorizedAccess({
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          resource: '/api/admin/departments',
          reason: 'Attempted create_task via departments endpoint without tasks.create',
        });
        return NextResponse.json(
          { error: 'You do not have permission to create departmental tasks.' },
          { status: 403 }
        );
      }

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

    // add_member / remove_member gated strictly by Super Admin or members.edit
    const canManageRoster = isSuperAdmin || ctx.hasPermission('members.edit');
    if (!canManageRoster) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/admin/departments',
        reason: `Attempted ${payload.action} without members.edit permission`,
      });
      return NextResponse.json(
        { error: 'Authorized member management permissions are required for roster changes.' },
        { status: 403 }
      );
    }

    if (payload.action === 'add_member') {
      const { data: targetDept } = await supabase
        .from('departments')
        .select('id, name, status, default_role_id')
        .eq('id', payload.departmentId)
        .maybeSingle();

      if (!targetDept || (targetDept.status && targetDept.status !== 'active')) {
        return NextResponse.json(
          { error: 'Cannot assign members to an inactive or archived department.' },
          { status: 400 }
        );
      }

      const allowMulti = await getPlatformToggle(
        supabase,
        'allow_multi_department_membership',
        false
      );

      const { data: existingPlacements } = await supabase
        .from('department_members')
        .select('id, department_id, status')
        .eq('user_id', payload.userId);

      const activeElsewhere = (existingPlacements || []).filter(
        (dm) => dm.department_id !== payload.departmentId && dm.status !== 'ended'
      );

      if (activeElsewhere.length > 0 && !allowMulti) {
        return NextResponse.json(
          {
            error:
              'This member already belongs to an active department while multi-department membership is disabled. Use Transfer Member instead.',
          },
          { status: 409 }
        );
      }

      const upsertRes = await supabase.from('department_members').upsert(
        {
          department_id: payload.departmentId,
          user_id: payload.userId,
          role_title: payload.roleTitle,
          status: 'active',
          is_primary: activeElsewhere.length === 0,
          assigned_by: ctx.firebaseUser.uid,
          ended_at: null,
          end_reason: '',
        },
        { onConflict: 'department_id,user_id' }
      );
      if (upsertRes.error?.code === '42703') {
        await supabase.from('department_members').upsert(
          {
            department_id: payload.departmentId,
            user_id: payload.userId,
            role_title: payload.roleTitle,
          },
          { onConflict: 'department_id,user_id' }
        );
      }

      if (targetDept.default_role_id) {
        const { data: defRole } = await supabase
          .from('roles')
          .select('id, status, is_protected')
          .eq('id', targetDept.default_role_id)
          .maybeSingle();

        if (defRole && defRole.status === 'active' && !defRole.is_protected) {
          await supabase.from('user_role_assignments').upsert(
            {
              user_id: payload.userId,
              role_id: defRole.id,
              department_id: payload.departmentId,
              status: 'active',
              revoked_at: null,
              revoked_by: null,
              assigned_by: ctx.firebaseUser.uid,
              reason: `Assigned default role for ${targetDept.name}`,
            },
            { onConflict: 'user_id,role_id' }
          );
        }
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'department_member_added',
        entityType: 'department_members',
        entityId: payload.departmentId,
        logCategory: 'security',
        metadata: { user_id: payload.userId, role_title: payload.roleTitle },
      });
      return NextResponse.json({ added: true });
    }

    if (payload.action === 'remove_member') {
      const now = new Date().toISOString();
      const endRes = await supabase
        .from('department_members')
        .update({
          status: 'ended',
          is_primary: false,
          ended_at: now,
          end_reason: 'Removed from department roster by administration',
        })
        .eq('department_id', payload.departmentId)
        .eq('user_id', payload.userId);

      if (endRes.error?.code === '42703') {
        await supabase
          .from('department_members')
          .delete()
          .eq('department_id', payload.departmentId)
          .eq('user_id', payload.userId);
      }

      await supabase
        .from('user_role_assignments')
        .update({
          status: 'revoked',
          revoked_at: now,
          revoked_by: ctx.firebaseUser.uid,
        })
        .eq('user_id', payload.userId)
        .eq('department_id', payload.departmentId)
        .eq('status', 'active')
        .then(() => undefined);

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'department_member_removed',
        entityType: 'department_members',
        entityId: payload.departmentId,
        logCategory: 'security',
        metadata: { user_id: payload.userId },
      });
      return NextResponse.json({ removed: true });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError || err instanceof LifecycleWorkflowError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error processing department request.' }, { status: 500 });
  }
}
