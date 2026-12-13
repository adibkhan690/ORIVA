import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, logUnauthorizedAccess, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { hasNonWhitespaceText } from '@/lib/validation/membership';

const createSessionSchema = z.object({
  title: z.string().min(2).max(160),
  activityType: z
    .enum(['org_meeting', 'dept_meeting', 'event', 'workshop', 'training', 'other'])
    .default('org_meeting'),
  departmentId: z.string().uuid().nullable().optional(),
  eventId: z.string().uuid().nullable().optional(),
  sessionDate: z.string().min(10).max(40),
  endDate: z.string().max(40).nullable().optional(),
  location: z.string().max(200).optional().default(''),
  notes: z.string().max(2000).optional().default(''),
});

const markAttendanceSchema = z.object({
  sessionId: z.string().uuid(),
  entries: z
    .array(
      z.object({
        userId: z.string().min(1),
        status: z.enum(['present', 'absent', 'late', 'excused', 'not_recorded']),
        note: z.string().max(500).optional().default(''),
      })
    )
    .min(1)
    .max(300),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, { requiredPermission: 'attendance.view' });
    const supabase = getSupabaseAdminClient();
    const uid = ctx.firebaseUser.uid;

    const isAdminOrGlobal =
      ctx.role === 'super_admin' ||
      ctx.role === 'administrator' ||
      ctx.hasPermission('attendance.create') ||
      ctx.hasPermission('attendance.edit') ||
      ctx.hasPermission('attendance.update');

    const isDeptHead = ctx.role === 'department_head';
    const canManage = isAdminOrGlobal;

    let headedDeptIds: string[] = [];
    if (isDeptHead && !isAdminOrGlobal) {
      const { data: headed } = await supabase
        .from('departments')
        .select('id')
        .eq('head_user_id', uid);
      headedDeptIds = (headed || []).map((d) => d.id);
    }

    const departmentId = req.nextUrl.searchParams.get('departmentId') || '';
    const activityType = req.nextUrl.searchParams.get('activityType') || '';
    const startDate = req.nextUrl.searchParams.get('startDate') || '';
    const endDate = req.nextUrl.searchParams.get('endDate') || '';
    const format = req.nextUrl.searchParams.get('format') || '';

    let sessionsQuery = supabase
      .from('attendance_sessions')
      .select('*, department:departments(id, name, slug)')
      .order('session_date', { ascending: false })
      .limit(120);

    if (departmentId) sessionsQuery = sessionsQuery.eq('department_id', departmentId);
    if (activityType) sessionsQuery = sessionsQuery.eq('activity_type', activityType);
    if (startDate) sessionsQuery = sessionsQuery.gte('session_date', `${startDate}T00:00:00Z`);
    if (endDate) sessionsQuery = sessionsQuery.lte('session_date', `${endDate}T23:59:59Z`);

    const [sessionsRes, deptsRes, profilesRes, activeMembershipsRes] = await Promise.all([
      sessionsQuery,
      supabase.from('departments').select('id, name, slug').eq('status', 'active').order('name'),
      supabase.from('profiles').select('id, full_name, email, organization_title'),
      supabase
        .from('memberships')
        .select('user_id, member_code, status')
        .in('status', ['active', 'on_leave']),
    ]);

    if (sessionsRes.error?.code === '42P01') {
      return NextResponse.json({
        sessions: [],
        departments: deptsRes.data || [],
        roster: [],
        summary: { totalSessions: 0, presentCount: 0, lateCount: 0, absentCount: 0, excusedLeaveCount: 0, attendanceRate: null },
        canManage,
        migrationPending: true,
      });
    }

    let sessions = sessionsRes.data || [];
    if (isDeptHead && !isAdminOrGlobal) {
      sessions = sessions.filter(
        (s) => !s.department_id || headedDeptIds.includes(s.department_id)
      );
    }

    const sessionIds = sessions.map((s) => s.id);
    let records: {
      id: string;
      session_id: string;
      user_id: string;
      status: string;
      is_on_approved_leave: boolean;
      note: string;
      recorded_by: string | null;
      updated_at: string;
    }[] = [];

    if (sessionIds.length > 0) {
      let recQuery = supabase
        .from('attendance_records')
        .select('*')
        .in('session_id', sessionIds);

      if (!canManage) {
        recQuery = recQuery.eq('user_id', uid);
      }
      const recRes = await recQuery;
      records = recRes.data || [];
    }

    const profileMap = new Map((profilesRes.data || []).map((p) => [p.id, p]));
    const recordsBySession = new Map<string, typeof records>();
    for (const r of records) {
      const list = recordsBySession.get(r.session_id) || [];
      list.push(r);
      recordsBySession.set(r.session_id, list);
    }

    const enrichedSessions = sessions.map((s) => ({
      ...s,
      records: (recordsBySession.get(s.id) || []).map((r) => ({
        ...r,
        profile: profileMap.get(r.user_id) || null,
      })),
    }));

    // Compute attendance summary strictly excluding approved leave periods
    const ownOrScopedRecords = canManage
      ? records
      : records.filter((r) => r.user_id === uid);

    let presentCount = 0;
    let lateCount = 0;
    let absentCount = 0;
    let excusedLeaveCount = 0;

    for (const r of ownOrScopedRecords) {
      if (r.is_on_approved_leave || r.status === 'excused') {
        excusedLeaveCount += 1;
      } else if (r.status === 'present') {
        presentCount += 1;
      } else if (r.status === 'late') {
        lateCount += 1;
      } else if (r.status === 'absent') {
        absentCount += 1;
      }
    }

    const countedDenominator = presentCount + lateCount + absentCount;
    const attendanceRate =
      countedDenominator > 0
        ? Math.round(((presentCount + lateCount) / countedDenominator) * 100)
        : null;

    if (format === 'csv') {
      const canExport =
        ctx.role === 'super_admin' ||
        ctx.hasPermission('attendance.export');
      if (!canExport) {
        await logUnauthorizedAccess({
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          resource: '/api/attendance?format=csv',
          reason: 'Missing attendance.export permission',
        });
        return NextResponse.json({ error: 'CSV export requires authorized attendance.export permission.' }, { status: 403 });
      }
      const csvRows = [
        ['Session Date', 'Session Title', 'Activity Type', 'Department', 'Member Name', 'Member Email', 'Status', 'On Approved Leave', 'Note'].join(','),
      ];
      for (const s of enrichedSessions) {
        for (const r of s.records) {
          const esc = (val: string) => `"${String(val || '').replace(/"/g, '""')}"`;
          csvRows.push(
            [
              esc(s.session_date),
              esc(s.title),
              esc(s.activity_type),
              esc(s.department?.name || 'Organization-wide'),
              esc(r.profile?.full_name || r.user_id),
              esc(r.profile?.email || ''),
              esc(r.status),
              esc(r.is_on_approved_leave ? 'Yes' : 'No'),
              esc(r.note),
            ].join(',')
          );
        }
      }
      return new NextResponse(csvRows.join('\n'), {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="oriva-attendance-report.csv"',
        },
      });
    }

    let roster: { user_id: string; member_code: string; status: string; full_name: string; email: string }[] = [];
    if (canManage) {
      const activeSet = activeMembershipsRes.data || [];
      roster = activeSet.map((m) => {
        const p = profileMap.get(m.user_id);
        return {
          user_id: m.user_id,
          member_code: m.member_code,
          status: m.status,
          full_name: p?.full_name || m.user_id,
          email: p?.email || '',
        };
      });
    }

    const canDelete = ctx.role === 'super_admin' || ctx.hasPermission('attendance.delete');

    return NextResponse.json({
      sessions: enrichedSessions,
      departments: deptsRes.data || [],
      roster,
      canManage,
      canDelete,
      summary: {
        totalSessions: sessions.length,
        presentCount,
        lateCount,
        absentCount,
        excusedLeaveCount,
        attendanceRate,
      },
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
    const ctx = await requireAuth(req, { requiredPermission: 'attendance.create' });

    const body = await req.json();
    const parsed = createSessionSchema.safeParse(body);
    if (!parsed.success || !hasNonWhitespaceText(parsed.data.title, 2)) {
      return NextResponse.json({ error: 'Provide a valid session title and date.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const { title, activityType, departmentId, eventId, sessionDate, endDate, location, notes } =
      parsed.data;

    // Department heads without global permission may only create for their headed department
    if (ctx.role === 'department_head' && !ctx.hasPermission('attendance.create')) {
      if (!departmentId) {
        return NextResponse.json(
          { error: 'Department heads must select their assigned department.' },
          { status: 403 }
        );
      }
      const { data: dept } = await supabase
        .from('departments')
        .select('head_user_id')
        .eq('id', departmentId)
        .maybeSingle();
      if (!dept || dept.head_user_id !== ctx.firebaseUser.uid) {
        return NextResponse.json(
          { error: 'You can only create attendance sessions for departments you lead.' },
          { status: 403 }
        );
      }
    }

    const { data: session, error } = await supabase
      .from('attendance_sessions')
      .insert({
        title: title.trim(),
        activity_type: activityType,
        department_id: departmentId || null,
        event_id: eventId || null,
        session_date: sessionDate,
        end_date: endDate || null,
        location: location.trim(),
        notes: notes.trim(),
        created_by: ctx.firebaseUser.uid,
      })
      .select('*, department:departments(id, name, slug)')
      .single();

    if (error) {
      return NextResponse.json({ error: 'Failed to create attendance session.' }, { status: 500 });
    }

    // Populate initial attendance records & detect approved leaves overlapping sessionDate
    const sessionDay = sessionDate.slice(0, 10);
    let targetUserIds: string[] = [];
    if (departmentId) {
      const { data: dmRows } = await supabase
        .from('department_members')
        .select('user_id')
        .eq('department_id', departmentId);
      targetUserIds = (dmRows || []).map((r) => r.user_id);
    } else {
      const { data: activeMems } = await supabase
        .from('memberships')
        .select('user_id')
        .in('status', ['active', 'on_leave']);
      targetUserIds = (activeMems || []).map((m) => m.user_id);
    }

    if (targetUserIds.length > 0) {
      const { data: approvedLeaves } = await supabase
        .from('membership_requests')
        .select('user_id, start_date, expected_return_date')
        .in('request_type', ['temporary_leave'])
        .eq('status', 'approved')
        .in('user_id', targetUserIds);

      const onLeaveSet = new Set<string>();
      for (const l of approvedLeaves || []) {
        if (
          l.start_date &&
          l.expected_return_date &&
          sessionDay >= l.start_date &&
          sessionDay <= l.expected_return_date
        ) {
          onLeaveSet.add(l.user_id);
        }
      }

      await supabase.from('attendance_records').upsert(
        targetUserIds.map((u) => ({
          session_id: session.id,
          user_id: u,
          status: onLeaveSet.has(u) ? 'excused' : 'not_recorded',
          is_on_approved_leave: onLeaveSet.has(u),
          note: onLeaveSet.has(u) ? 'Approved leave period' : '',
          recorded_by: ctx.firebaseUser.uid,
        })),
        { onConflict: 'session_id,user_id' }
      );
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'attendance_session_created',
      entityType: 'attendance_sessions',
      entityId: session.id,
      metadata: { title, activityType, departmentId },
    });

    return NextResponse.json({ session }, { status: 201 });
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
      ctx.hasPermission('attendance.edit') ||
      ctx.hasPermission('attendance.update');

    if (!canEdit) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/attendance (PATCH)',
        reason: 'Missing attendance.edit or attendance.update permission',
      });
      return NextResponse.json({ error: 'Permission required to mark attendance.' }, { status: 403 });
    }

    const body = await req.json();
    const parsed = markAttendanceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid attendance payload.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const { sessionId, entries } = parsed.data;

    const { data: session } = await supabase
      .from('attendance_sessions')
      .select('id, department_id, session_date')
      .eq('id', sessionId)
      .maybeSingle();

    if (!session) {
      return NextResponse.json({ error: 'Attendance session not found.' }, { status: 404 });
    }

    const sessionDay = String(session.session_date).slice(0, 10);
    const userIds = entries.map((e) => e.userId);
    const [{ data: approvedLeaves }, { data: memRows }] = await Promise.all([
      supabase
        .from('membership_requests')
        .select('user_id, start_date, expected_return_date')
        .eq('request_type', 'temporary_leave')
        .eq('status', 'approved')
        .in('user_id', userIds),
      supabase.from('memberships').select('user_id, status').in('user_id', userIds),
    ]);

    const onLeaveSet = new Set<string>();
    for (const m of memRows || []) {
      if (m.status === 'on_leave') onLeaveSet.add(m.user_id);
    }
    for (const l of approvedLeaves || []) {
      if (
        l.start_date &&
        l.expected_return_date &&
        sessionDay >= l.start_date &&
        sessionDay <= l.expected_return_date
      ) {
        onLeaveSet.add(l.user_id);
      }
    }

    const upsertRows = entries.map((e) => ({
      session_id: sessionId,
      user_id: e.userId,
      status: e.status,
      is_on_approved_leave: onLeaveSet.has(e.userId),
      note: e.note.trim(),
      recorded_by: ctx.firebaseUser.uid,
    }));

    const { error } = await supabase
      .from('attendance_records')
      .upsert(upsertRows, { onConflict: 'session_id,user_id' });

    if (error) {
      return NextResponse.json({ error: 'Failed to update attendance records.' }, { status: 500 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'attendance_records_updated',
      entityType: 'attendance_sessions',
      entityId: sessionId,
      metadata: { updatedCount: upsertRows.length },
    });

    return NextResponse.json({ updatedCount: upsertRows.length });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, { requiredPermission: 'attendance.delete' });
    const id = req.nextUrl.searchParams.get('id') || '';
    if (!id) {
      return NextResponse.json({ error: 'Attendance session ID is required.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const { data: existing } = await supabase
      .from('attendance_sessions')
      .select('id, title')
      .eq('id', id)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json({ error: 'Attendance session not found.' }, { status: 404 });
    }

    const { error } = await supabase.from('attendance_sessions').delete().eq('id', id);
    if (error) {
      return NextResponse.json({ error: 'Failed to delete attendance session.' }, { status: 500 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'attendance_session_deleted',
      entityType: 'attendance_sessions',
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
