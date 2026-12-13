import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, logUnauthorizedAccess, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { hasNonWhitespaceText } from '@/lib/validation/membership';
import { createNotification } from '@/lib/notifications/server-notifications';

const contributionSchema = z.object({
  id: z.string().uuid().optional(),
  userId: z.string().min(1),
  departmentId: z.string().uuid().nullable().optional(),
  contributionType: z.enum([
    'task_completion',
    'event_participation',
    'meeting_attendance',
    'responsibility',
    'project',
    'verified_contribution',
  ]),
  title: z.string().min(2).max(180),
  description: z.string().max(2000).optional().default(''),
  activityDate: z.string().max(40).optional(),
  verified: z.boolean().optional().default(true),
  evidencePaths: z.array(z.string().max(400)).max(5).optional().default([]),
  verificationNote: z.string().max(1000).optional().default(''),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, { requiredPermission: 'contributions.view' });
    const supabase = getSupabaseAdminClient();
    const uid = ctx.firebaseUser.uid;

    const canManage =
      ctx.role === 'super_admin' ||
      ctx.hasPermission('contributions.create') ||
      ctx.hasPermission('contributions.edit') ||
      ctx.hasPermission('contributions.verify');

    const canViewAll =
      canManage ||
      ctx.role === 'administrator' ||
      ctx.departmentMemberships.some((d) => d.department?.slug === 'hr-and-administration');

    const requestedUserId = req.nextUrl.searchParams.get('userId') || '';
    const targetUserId = canViewAll && requestedUserId ? requestedUserId : canViewAll ? '' : uid;

    const [
      profilesRes,
      membershipsRes,
      deptsRes,
      tasksRes,
      taskAssignRes,
      attendanceRes,
      contribRes,
    ] = await Promise.all([
      supabase.from('profiles').select('id, full_name, email, organization_title'),
      supabase.from('memberships').select('user_id, member_code, status, tier'),
      supabase.from('departments').select('id, name, slug').eq('status', 'active').order('name'),
      supabase.from('tasks').select('id, title, status, department_id, updated_at, assigned_to'),
      supabase.from('task_assignments').select('task_id, user_id'),
      supabase.from('attendance_records').select('user_id, status, is_on_approved_leave'),
      supabase
        .from('member_contributions')
        .select('*, department:departments(id, name, slug)')
        .order('activity_date', { ascending: false })
        .limit(200),
    ]);

    const profileMap = new Map((profilesRes.data || []).map((p) => [p.id, p]));
    const membershipMap = new Map((membershipsRes.data || []).map((m) => [m.user_id, m]));

    // Build objective member activity ledger (NO arbitrary scoring or rankings)
    const completedTaskIds = new Set(
      (tasksRes.data || []).filter((t) => t.status === 'completed').map((t) => t.id)
    );

    const completedTasksByUser = new Map<string, number>();
    const countedPairs = new Set<string>();
    for (const t of tasksRes.data || []) {
      if (t.status === 'completed' && t.assigned_to) {
        const key = `${t.id}:${t.assigned_to}`;
        countedPairs.add(key);
        completedTasksByUser.set(t.assigned_to, (completedTasksByUser.get(t.assigned_to) || 0) + 1);
      }
    }
    for (const ta of taskAssignRes.data || []) {
      if (completedTaskIds.has(ta.task_id)) {
        const key = `${ta.task_id}:${ta.user_id}`;
        if (!countedPairs.has(key)) {
          countedPairs.add(key);
          completedTasksByUser.set(ta.user_id, (completedTasksByUser.get(ta.user_id) || 0) + 1);
        }
      }
    }

    const attendedSessionsByUser = new Map<string, number>();
    for (const a of attendanceRes.data || []) {
      if (a.status === 'present' || a.status === 'late') {
        attendedSessionsByUser.set(a.user_id, (attendedSessionsByUser.get(a.user_id) || 0) + 1);
      }
    }

    const allContribRows = contribRes.data || [];
    const customContribCountByUser = new Map<string, number>();
    for (const c of allContribRows) {
      customContribCountByUser.set(c.user_id, (customContribCountByUser.get(c.user_id) || 0) + 1);
    }

    const userIdsToList = targetUserId
      ? [targetUserId]
      : Array.from((membershipsRes.data || []).map((m) => m.user_id));

    const summaries = userIdsToList.map((u) => {
      const prof = profileMap.get(u);
      const mem = membershipMap.get(u);
      return {
        user_id: u,
        full_name: prof?.full_name || u,
        email: prof?.email || '',
        member_code: mem?.member_code || '',
        membership_status: mem?.status || 'applicant',
        completed_tasks_count: completedTasksByUser.get(u) || 0,
        attended_activities_count: attendedSessionsByUser.get(u) || 0,
        verified_contributions_count: customContribCountByUser.get(u) || 0,
      };
    });

    const filteredContributions = targetUserId
      ? allContribRows.filter((c) => c.user_id === targetUserId)
      : allContribRows;

    const canDelete = ctx.role === 'super_admin' || ctx.hasPermission('contributions.delete');

    return NextResponse.json({
      summaries,
      contributions: filteredContributions.map((c) => ({
        ...c,
        profile: profileMap.get(c.user_id) || null,
      })),
      departments: deptsRes.data || [],
      canManage,
      canViewAll,
      canDelete,
      migrationPending: contribRes.error?.code === '42P01',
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
    const ctx = await requireAuth(req, { requiredPermission: 'contributions.create' });

    const body = await req.json();
    const parsed = contributionSchema.safeParse(body);
    if (!parsed.success || !hasNonWhitespaceText(parsed.data.title, 2)) {
      return NextResponse.json({ error: 'Provide a valid contribution record.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const {
      userId,
      departmentId,
      contributionType,
      title,
      description,
      activityDate,
      verified,
      evidencePaths,
      verificationNote,
    } = parsed.data;

    const nowIso = new Date().toISOString();
    const { data: created, error } = await supabase
      .from('member_contributions')
      .insert({
        user_id: userId,
        department_id: departmentId || null,
        contribution_type: contributionType,
        title: title.trim(),
        description: description.trim(),
        activity_date: activityDate ? new Date(activityDate).toISOString() : nowIso,
        verified,
        evidence_paths: evidencePaths,
        verification_note: verificationNote.trim(),
        verified_by: verified ? ctx.firebaseUser.uid : null,
        verified_at: verified ? nowIso : null,
        recorded_by: ctx.firebaseUser.uid,
      })
      .select('*, department:departments(id, name, slug)')
      .single();

    if (error) {
      return NextResponse.json({ error: 'Failed to record contribution.' }, { status: 500 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'contribution_recorded',
      entityType: 'member_contributions',
      entityId: created.id,
      metadata: { userId, contributionType, title },
    });

    await createNotification(supabase, {
      userId,
      category: 'system',
      title: 'Organizational Contribution Recorded',
      body: `A verified ${contributionType.replace(/_/g, ' ')} record ("${title.trim()}") was added to your contribution ledger.`,
      actionHref: '/dashboard/contributions',
    });

    return NextResponse.json({ contribution: created }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const canEdit =
      ctx.role === 'super_admin' ||
      ctx.hasPermission('contributions.edit') ||
      ctx.hasPermission('contributions.verify');

    if (!canEdit) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/contributions (PATCH)',
        reason: 'Missing contributions.edit or contributions.verify permission',
      });
      return NextResponse.json({ error: 'Permission required to update contribution records.' }, { status: 403 });
    }

    const body = await req.json();
    const parsed = contributionSchema.safeParse(body);
    if (!parsed.success || !parsed.data.id) {
      return NextResponse.json({ error: 'Contribution ID and valid fields are required.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const {
      id,
      departmentId,
      contributionType,
      title,
      description,
      activityDate,
      verified,
      evidencePaths,
      verificationNote,
    } = parsed.data;

    const nowIso = new Date().toISOString();
    const { data: updated, error } = await supabase
      .from('member_contributions')
      .update({
        department_id: departmentId || null,
        contribution_type: contributionType,
        title: title.trim(),
        description: description.trim(),
        activity_date: activityDate ? new Date(activityDate).toISOString() : undefined,
        verified,
        evidence_paths: evidencePaths,
        verification_note: verificationNote.trim(),
        verified_by: verified ? ctx.firebaseUser.uid : null,
        verified_at: verified ? nowIso : null,
      })
      .eq('id', id)
      .select('*, department:departments(id, name, slug)')
      .single();

    if (error) {
      return NextResponse.json({ error: 'Failed to update contribution record.' }, { status: 500 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'contribution_updated',
      entityType: 'member_contributions',
      entityId: id,
      metadata: { title, verified },
    });

    return NextResponse.json({ contribution: updated });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, { requiredPermission: 'contributions.delete' });
    const id = req.nextUrl.searchParams.get('id') || '';
    if (!id) {
      return NextResponse.json({ error: 'Contribution ID is required.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const { data: existing } = await supabase
      .from('member_contributions')
      .select('id, title')
      .eq('id', id)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json({ error: 'Contribution record not found.' }, { status: 404 });
    }

    const { error } = await supabase.from('member_contributions').delete().eq('id', id);
    if (error) {
      return NextResponse.json({ error: 'Failed to delete contribution record.' }, { status: 500 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'contribution_deleted',
      entityType: 'member_contributions',
      entityId: id,
      logCategory: 'security',
      targetSummary: existing.title,
    });

    return NextResponse.json({ deleted: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
