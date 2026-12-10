import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { hasNonWhitespaceText } from '@/lib/validation/membership';

const calendarSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().min(2).max(160),
  description: z.string().max(2000).optional().default(''),
  category: z.enum(['org_meeting', 'dept_meeting', 'training', 'milestone', 'deadline', 'other']),
  departmentId: z.string().uuid().nullable().optional(),
  visibility: z.enum(['public', 'members', 'department', 'admin']).default('members'),
  startAt: z.string().min(10).max(40),
  endAt: z.string().min(10).max(40),
  timezone: z.string().max(80).optional().default('UTC'),
  location: z.string().max(200).optional().default(''),
});

export interface UnifiedCalendarItem {
  id: string;
  source: 'calendar' | 'event' | 'task' | 'attendance' | 'policy' | 'leave';
  title: string;
  description: string;
  category: string;
  departmentId: string | null;
  departmentName: string;
  startAt: string;
  endAt: string;
  location: string;
  href: string;
  editable?: boolean;
  visibility?: string;
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const supabase = getSupabaseAdminClient();
    const uid = ctx.firebaseUser.uid;
    const isAdmin = ctx.role === 'super_admin' || ctx.role === 'administrator';
    const isMember = ['member', 'department_head', 'administrator', 'super_admin'].includes(ctx.role);
    const canManage =
      isAdmin ||
      ctx.role === 'department_head' ||
      ctx.hasPermission('calendar.create') ||
      ctx.hasPermission('calendar.edit');

    const [
      { data: myDeptRows },
      calRes,
      eventsRes,
      tasksRes,
      sessionsRes,
      docsRes,
      leavesRes,
      deptsRes,
      profilesRes,
    ] = await Promise.all([
      supabase.from('department_members').select('department_id').eq('user_id', uid),
      supabase.from('calendar_events').select('*, department:departments(id, name)').order('start_at'),
      supabase
        .from('events')
        .select('id, title, summary, venue_name, start_at, end_at, is_published, department_id, department:departments(name)')
        .eq('is_published', true),
      supabase
        .from('tasks')
        .select('id, title, status, due_date, department_id, assigned_to, department:departments(name)')
        .not('due_date', 'is', null),
      supabase
        .from('attendance_sessions')
        .select('id, title, activity_type, session_date, end_date, location, department_id, department:departments(name)'),
      supabase
        .from('documents')
        .select('id, title, version_number, visibility, department_id, acknowledgement_deadline, department:departments(name)')
        .eq('requires_acknowledgement', true)
        .not('acknowledgement_deadline', 'is', null),
      supabase
        .from('membership_requests')
        .select('id, user_id, start_date, expected_return_date, reason')
        .eq('request_type', 'temporary_leave')
        .eq('status', 'approved'),
      supabase.from('departments').select('id, name, slug').eq('status', 'active').order('name'),
      supabase.from('profiles').select('id, full_name'),
    ]);

    const myDeptSet = new Set((myDeptRows || []).map((d) => d.department_id));
    const profileMap = new Map((profilesRes.data || []).map((p) => [p.id, p.full_name]));

    const items: UnifiedCalendarItem[] = [];

    for (const c of calRes.data || []) {
      const visible =
        isAdmin ||
        c.visibility === 'public' ||
        (c.visibility === 'members' && isMember) ||
        (c.visibility === 'department' && c.department_id && myDeptSet.has(c.department_id));
      if (!visible) continue;
      items.push({
        id: `cal:${c.id}`,
        source: 'calendar',
        title: c.title,
        description: c.description,
        category: c.category,
        departmentId: c.department_id,
        departmentName: (c.department as { name?: string } | null)?.name || 'Organization-wide',
        startAt: c.start_at,
        endAt: c.end_at,
        location: c.location,
        href: '/dashboard/calendar',
        editable: canManage,
        visibility: c.visibility,
      });
    }

    for (const ev of eventsRes.data || []) {
      items.push({
        id: `evt:${ev.id}`,
        source: 'event',
        title: ev.title,
        description: ev.summary || '',
        category: 'official_event',
        departmentId: ev.department_id,
        departmentName: (ev.department as { name?: string } | null)?.name || 'ORIVA Events',
        startAt: ev.start_at,
        endAt: ev.end_at || ev.start_at,
        location: ev.venue_name || '',
        href: '/events',
      });
    }

    for (const t of tasksRes.data || []) {
      if (!t.due_date) continue;
      if (!isAdmin && ctx.role !== 'department_head' && t.assigned_to !== uid) continue;
      items.push({
        id: `task:${t.id}`,
        source: 'task',
        title: `Task Due: ${t.title}`,
        description: `Status: ${t.status.replace('_', ' ')}`,
        category: 'task_deadline',
        departmentId: t.department_id,
        departmentName: (t.department as { name?: string } | null)?.name || 'Department',
        startAt: t.due_date,
        endAt: t.due_date,
        location: '',
        href: '/dashboard/tasks',
      });
    }

    for (const s of sessionsRes.data || []) {
      if (!isMember) continue;
      items.push({
        id: `att:${s.id}`,
        source: 'attendance',
        title: s.title,
        description: `Attendance Session (${s.activity_type.replace('_', ' ')})`,
        category: s.activity_type,
        departmentId: s.department_id,
        departmentName: (s.department as { name?: string } | null)?.name || 'Organization-wide',
        startAt: s.session_date,
        endAt: s.end_date || s.session_date,
        location: s.location || '',
        href: '/dashboard/attendance',
      });
    }

    for (const d of docsRes.data || []) {
      if (!d.acknowledgement_deadline) continue;
      const visible =
        isAdmin ||
        d.visibility === 'public' ||
        (d.visibility === 'members' && isMember) ||
        (d.visibility === 'department' && d.department_id && myDeptSet.has(d.department_id));
      if (!visible) continue;
      items.push({
        id: `doc:${d.id}`,
        source: 'policy',
        title: `Policy Ack Due: ${d.title} (v${d.version_number || 1})`,
        description: 'Mandatory policy acknowledgement deadline',
        category: 'policy_deadline',
        departmentId: d.department_id,
        departmentName: (d.department as { name?: string } | null)?.name || 'Organization-wide',
        startAt: d.acknowledgement_deadline,
        endAt: d.acknowledgement_deadline,
        location: '',
        href: '/dashboard/knowledge',
      });
    }

    for (const l of leavesRes.data || []) {
      if (!l.start_date || !l.expected_return_date) continue;
      if (!isAdmin && ctx.role !== 'department_head' && l.user_id !== uid) continue;
      items.push({
        id: `leave:${l.id}`,
        source: 'leave',
        title: `Approved Leave: ${profileMap.get(l.user_id) || l.user_id}`,
        description: `Expected return: ${l.expected_return_date}`,
        category: 'approved_leave',
        departmentId: null,
        departmentName: 'Membership Leave',
        startAt: `${l.start_date}T09:00:00Z`,
        endAt: `${l.expected_return_date}T17:00:00Z`,
        location: '',
        href: isAdmin ? '/admin/approvals' : '/dashboard/membership',
      });
    }

    items.sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());

    return NextResponse.json({
      items,
      departments: deptsRes.data || [],
      canManage,
      canDelete: isAdmin || ctx.hasPermission('calendar.delete'),
      migrationPending: calRes.error?.code === '42P01',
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
    const ctx = await requireAuth(req);
    const canCreate =
      ctx.role === 'super_admin' ||
      ctx.role === 'administrator' ||
      ctx.role === 'department_head' ||
      ctx.hasPermission('calendar.create');

    if (!canCreate) {
      return NextResponse.json({ error: 'Permission required to create calendar events.' }, { status: 403 });
    }

    const body = await req.json();
    const parsed = calendarSchema.safeParse(body);
    if (!parsed.success || !hasNonWhitespaceText(parsed.data.title, 2)) {
      return NextResponse.json({ error: 'Provide a valid calendar entry.' }, { status: 400 });
    }

    const d = parsed.data;
    const supabase = getSupabaseAdminClient();
    const { data: created, error } = await supabase
      .from('calendar_events')
      .insert({
        title: d.title.trim(),
        description: d.description.trim(),
        category: d.category,
        department_id: d.departmentId || null,
        visibility: d.visibility,
        start_at: new Date(d.startAt).toISOString(),
        end_at: new Date(d.endAt).toISOString(),
        timezone: d.timezone || 'UTC',
        location: d.location.trim(),
        created_by: ctx.firebaseUser.uid,
      })
      .select('*')
      .single();

    if (error) {
      return NextResponse.json({ error: 'Failed to create calendar event.' }, { status: 500 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'calendar_event_created',
      entityType: 'calendar_events',
      entityId: created.id,
      metadata: { title: d.title, category: d.category },
    });

    return NextResponse.json({ event: created }, { status: 201 });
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
      ctx.role === 'administrator' ||
      ctx.role === 'department_head' ||
      ctx.hasPermission('calendar.edit');

    if (!canEdit) {
      return NextResponse.json({ error: 'Permission required to edit calendar events.' }, { status: 403 });
    }

    const body = await req.json();
    const parsed = calendarSchema.safeParse(body);
    if (!parsed.success || !parsed.data.id) {
      return NextResponse.json({ error: 'Event ID and valid fields required.' }, { status: 400 });
    }

    const d = parsed.data;
    const supabase = getSupabaseAdminClient();
    const { data: updated, error } = await supabase
      .from('calendar_events')
      .update({
        title: d.title.trim(),
        description: d.description.trim(),
        category: d.category,
        department_id: d.departmentId || null,
        visibility: d.visibility,
        start_at: new Date(d.startAt).toISOString(),
        end_at: new Date(d.endAt).toISOString(),
        timezone: d.timezone || 'UTC',
        location: d.location.trim(),
      })
      .eq('id', d.id)
      .select('*')
      .single();

    if (error) {
      return NextResponse.json({ error: 'Failed to update calendar event.' }, { status: 500 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'calendar_event_updated',
      entityType: 'calendar_events',
      entityId: updated.id,
    });

    return NextResponse.json({ event: updated });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const canDelete =
      ctx.role === 'super_admin' ||
      ctx.role === 'administrator' ||
      ctx.hasPermission('calendar.delete');

    if (!canDelete) {
      return NextResponse.json({ error: 'Permission required to delete calendar events.' }, { status: 403 });
    }

    const id = req.nextUrl.searchParams.get('id');
    if (!id) {
      return NextResponse.json({ error: 'Event ID required.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    await supabase.from('calendar_events').delete().eq('id', id);
    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'calendar_event_deleted',
      entityType: 'calendar_events',
      entityId: id,
    });

    return NextResponse.json({ deleted: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
