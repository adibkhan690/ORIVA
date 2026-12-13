import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, logUnauthorizedAccess, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { hasNonWhitespaceText } from '@/lib/validation/membership';
import {
  canAccessAttendanceDepartment,
  resolveAttendanceAuthority,
} from '@/lib/workflows/department-authority';
import {
  canFinalizeOrProcessAttendanceSession,
  deriveAttendanceSessionLifecycle,
  getAttendancePointDelta,
  reconcileSessionAttendancePoints,
  roundAttendancePoints,
} from '@/lib/workflows/attendance-points';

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
  targetUserIds: z.array(z.string().min(1)).max(300).optional(),
});

const patchAttendanceSchema = z.object({
  sessionId: z.string().uuid(),
  title: z.string().min(2).max(160).optional(),
  activityType: z
    .enum(['org_meeting', 'dept_meeting', 'event', 'workshop', 'training', 'other'])
    .optional(),
  sessionDate: z.string().min(10).max(40).optional(),
  endDate: z.string().max(40).nullable().optional(),
  location: z.string().max(200).optional(),
  notes: z.string().max(2000).optional(),
  action: z
    .enum(['save_records', 'end_now', 'finalize', 'process_points', 'finalize_and_process'])
    .optional()
    .default('save_records'),
  entries: z
    .array(
      z.object({
        userId: z.string().min(1),
        status: z.enum(['present', 'absent', 'late', 'excused', 'not_recorded']),
        note: z.string().max(500).optional().default(''),
      })
    )
    .max(300)
    .optional(),
});

interface EligibleRosterRow {
  user_id: string;
  member_code: string;
  status: string;
  full_name: string;
  email: string;
  department_ids: string[];
}

async function loadEligibleAttendanceRoster(
  supabase: ReturnType<typeof getSupabaseAdminClient>,
  allowedDepartmentIds?: string[]
): Promise<EligibleRosterRow[]> {
  const [profilesRes, membershipsRes, deptMembersRes, rolesRes] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, full_name, email, email_verified, account_status, restriction_status, account_classification'),
    supabase
      .from('memberships')
      .select('user_id, member_code, status')
      .in('status', ['active', 'on_leave', 'resignation_pending']),
    supabase
      .from('department_members')
      .select('user_id, department_id, status')
      .in('status', ['active', 'on_leave']),
    supabase.from('user_roles').select('user_id, role'),
  ]);

  const roleMap = new Map((rolesRes.data || []).map((r) => [r.user_id, r.role]));
  const profileMap = new Map((profilesRes.data || []).map((p) => [p.id, p]));
  const deptsByUser = new Map<string, string[]>();
  for (const dm of deptMembersRes.data || []) {
    if (!deptsByUser.has(dm.user_id)) deptsByUser.set(dm.user_id, []);
    deptsByUser.get(dm.user_id)!.push(dm.department_id);
  }

  const roster: EligibleRosterRow[] = [];
  for (const m of membershipsRes.data || []) {
    const p = profileMap.get(m.user_id);
    if (!p) continue;
    if (!p.email_verified || p.account_status !== 'active') continue;
    if (p.restriction_status && p.restriction_status !== 'normal') continue;

    const sysRole = roleMap.get(m.user_id);
    if (sysRole && ['public_visitor', 'guest_customer', 'applicant'].includes(sysRole)) continue;

    const userDeptIds = deptsByUser.get(m.user_id) || [];
    if (
      allowedDepartmentIds &&
      allowedDepartmentIds.length > 0 &&
      !userDeptIds.some((did) => allowedDepartmentIds.includes(did))
    ) {
      continue;
    }

    roster.push({
      user_id: m.user_id,
      member_code: m.member_code,
      status: m.status,
      full_name: p.full_name || m.user_id,
      email: p.email || '',
      department_ids: userDeptIds,
    });
  }

  roster.sort((a, b) => a.full_name.localeCompare(b.full_name));
  return roster;
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const scope = resolveAttendanceAuthority(ctx);
    if (!scope.canView) {
      return NextResponse.json({ error: 'Access denied for viewing attendance.' }, { status: 403 });
    }

    const supabase = getSupabaseAdminClient();
    const uid = ctx.firebaseUser.uid;
    const canManage = scope.canCreate || scope.canEdit;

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

    const [sessionsRes, deptsRes, profilesRes] = await Promise.all([
      sessionsQuery,
      supabase.from('departments').select('id, name, slug').eq('status', 'active').order('name'),
      supabase.from('profiles').select('id, full_name, email, organization_title'),
    ]);

    if (sessionsRes.error?.code === '42P01') {
      return NextResponse.json({
        sessions: [],
        departments: deptsRes.data || [],
        allowedDepartments: scope.isGlobalAuthority ? deptsRes.data || [] : ctx.headedDepartments,
        roster: [],
        summary: {
          totalSessions: 0,
          presentCount: 0,
          lateCount: 0,
          absentCount: 0,
          excusedLeaveCount: 0,
          attendanceRate: null,
        },
        canManage,
        canDelete: scope.canDelete,
        isGlobalAuthority: scope.isGlobalAuthority,
        isDepartmentScopedHead: scope.isDepartmentScopedHead,
        headedDepartmentIds: ctx.headedDepartmentIds,
        migrationPending: true,
      });
    }

    let sessions = sessionsRes.data || [];
    const activeMemberDeptIds = new Set(
      ctx.departmentMemberships.filter((dm) => dm.status === 'active').map((dm) => dm.department_id)
    );

    if (!scope.isGlobalAuthority) {
      if (scope.isDepartmentScopedHead) {
        // Non-HR Department Heads see their own headed department sessions (plus org-wide sessions where they have a personal record)
        sessions = sessions.filter(
          (s) =>
            (s.department_id && scope.allowedDepartmentIds.includes(s.department_id)) ||
            !s.department_id
        );
      } else {
        sessions = sessions.filter(
          (s) => !s.department_id || activeMemberDeptIds.has(s.department_id)
        );
      }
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

      // If non-HR department head, only expose full member records for sessions inside their own department(s);
      // for org-wide sessions, show only their own record.
      if (scope.isDepartmentScopedHead) {
        const headedSet = new Set(scope.allowedDepartmentIds);
        const sessionDeptMap = new Map(sessions.map((s) => [s.id, s.department_id]));
        records = records.filter((r) => {
          const deptId = sessionDeptMap.get(r.session_id);
          if (deptId && headedSet.has(deptId)) return true;
          return r.user_id === uid;
        });
      }
    }

    const pointLedgerBySessionUser = new Map<string, number>();
    let pointsMigrationPending = false;
    let userNetAttendancePoints = 0;

    if (sessionIds.length > 0) {
      try {
        const ledgerRes = await supabase
          .from('attendance_point_ledger')
          .select('session_id, user_id, delta')
          .in('session_id', sessionIds);
        if (ledgerRes.error?.code === '42P01') {
          pointsMigrationPending = true;
        } else {
          for (const row of ledgerRes.data || []) {
            if (!row.session_id || !row.user_id) continue;
            const key = `${row.session_id}:${row.user_id}`;
            const delta = Number(row.delta || 0);
            pointLedgerBySessionUser.set(
              key,
              roundAttendancePoints((pointLedgerBySessionUser.get(key) || 0) + delta)
            );
            if (row.user_id === uid) {
              userNetAttendancePoints = roundAttendancePoints(userNetAttendancePoints + delta);
            }
          }
        }
      } catch {
        pointsMigrationPending = true;
      }
    }

    const profileMap = new Map((profilesRes.data || []).map((p) => [p.id, p]));
    const recordsBySession = new Map<string, typeof records>();
    for (const r of records) {
      const list = recordsBySession.get(r.session_id) || [];
      list.push(r);
      recordsBySession.set(r.session_id, list);
    }

    const enrichedSessions = sessions.map((s) => {
      const lifecycle_status = deriveAttendanceSessionLifecycle(s);
      return {
        ...s,
        lifecycle_status,
        can_manage_session: scope.isGlobalAuthority
          ? canManage
          : Boolean(s.department_id && scope.allowedDepartmentIds.includes(s.department_id)),
        can_delete_session: canAccessAttendanceDepartment(scope, s.department_id, 'delete'),
        records: (recordsBySession.get(s.id) || []).map((r) => {
          const recordedDelta = pointLedgerBySessionUser.get(`${s.id}:${r.user_id}`);
          const expectedDelta = getAttendancePointDelta(r.status, Boolean(r.is_on_approved_leave));
          return {
            ...r,
            point_delta: recordedDelta !== undefined ? recordedDelta : expectedDelta,
            points_applied: recordedDelta !== undefined,
            profile: profileMap.get(r.user_id) || null,
          };
        }),
      };
    });

    const ownOrScopedRecords = scope.isGlobalAuthority
      ? records
      : scope.isDepartmentScopedHead
        ? records.filter((r) => {
            const sess = sessions.find((s) => s.id === r.session_id);
            return Boolean(sess?.department_id && scope.allowedDepartmentIds.includes(sess.department_id));
          })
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
      if (!scope.canExport) {
        await logUnauthorizedAccess({
          actorUserId: uid,
          actorEmail: ctx.firebaseUser.email,
          resource: '/api/attendance?format=csv',
          reason: 'Missing attendance.export permission',
        });
        return NextResponse.json(
          { error: 'CSV export requires authorized attendance.export permission.' },
          { status: 403 }
        );
      }
      const csvRows = [
        [
          'Session Date',
          'Session Title',
          'Activity Type',
          'Lifecycle Status',
          'Department',
          'Scope',
          'Member Name',
          'Member Email',
          'Status',
          'On Approved Leave',
          'Attendance Points',
          'Note',
        ].join(','),
      ];
      for (const s of enrichedSessions) {
        for (const r of s.records) {
          const esc = (val: string) => `"${String(val || '').replace(/"/g, '""')}"`;
          csvRows.push(
            [
              esc(s.session_date),
              esc(s.title),
              esc(s.activity_type),
              esc(s.lifecycle_status),
              esc(s.department?.name || 'Organization-wide'),
              esc(s.editing_scope || (s.department_id ? 'department' : 'organization')),
              esc(r.profile?.full_name || r.user_id),
              esc(r.profile?.email || ''),
              esc(r.status),
              esc(r.is_on_approved_leave ? 'Yes' : 'No'),
              esc(r.points_applied ? String(r.point_delta) : 'Pending'),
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

    const roster = canManage
      ? await loadEligibleAttendanceRoster(
          supabase,
          scope.isGlobalAuthority ? undefined : scope.allowedDepartmentIds
        )
      : [];

    const allActiveDepts = deptsRes.data || [];
    const allowedDepartments = scope.isGlobalAuthority
      ? allActiveDepts
      : allActiveDepts.filter((d) => scope.allowedDepartmentIds.includes(d.id));

    return NextResponse.json({
      sessions: enrichedSessions,
      departments: allActiveDepts,
      allowedDepartments,
      roster,
      canManage,
      canDelete: scope.canDelete,
      isGlobalAuthority: scope.isGlobalAuthority,
      isDepartmentScopedHead: scope.isDepartmentScopedHead,
      headedDepartmentIds: ctx.headedDepartmentIds,
      pointsMigrationPending,
      summary: {
        totalSessions: sessions.length,
        presentCount,
        lateCount,
        absentCount,
        excusedLeaveCount,
        attendanceRate,
        attendancePointsNet: userNetAttendancePoints,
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
    const ctx = await requireAuth(req);
    const scope = resolveAttendanceAuthority(ctx);
    if (!scope.canCreate) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/attendance (POST)',
        reason: 'Lacks attendance session creation authority',
      });
      return NextResponse.json(
        { error: 'Only Super Admin, authorized HR staff, or Department Heads (for their own department) may create attendance sessions.' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const parsed = createSessionSchema.safeParse(body);
    if (!parsed.success || !hasNonWhitespaceText(parsed.data.title, 2)) {
      return NextResponse.json({ error: 'Provide a valid session title and date.' }, { status: 400 });
    }

    const {
      title,
      activityType,
      departmentId,
      eventId,
      sessionDate,
      endDate,
      location,
      notes,
      targetUserIds: requestedTargetIds,
    } = parsed.data;

    if (endDate) {
      const startMs = new Date(sessionDate).getTime();
      const endMs = new Date(endDate).getTime();
      if (Number.isNaN(endMs) || (!Number.isNaN(startMs) && endMs < startMs)) {
        return NextResponse.json(
          { error: 'Session end date/time must be the same as or after the start date/time.' },
          { status: 400 }
        );
      }
    }

    if (!canAccessAttendanceDepartment(scope, departmentId, 'create')) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/attendance (POST)',
        reason: `Cross-department or organization-wide attendance session creation blocked for dept ${departmentId || 'null'}`,
        metadata: { headedDepartmentIds: ctx.headedDepartmentIds, requestedDepartmentId: departmentId },
      });
      return NextResponse.json(
        { error: 'Department Heads can only create attendance sessions exclusively for their own headed department.' },
        { status: 403 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const editingScope: 'organization' | 'department' =
      scope.isDepartmentScopedHead || Boolean(departmentId && !scope.isGlobalAuthority)
        ? 'department'
        : 'organization';
    const createdByRole = ctx.isHrHead
      ? 'hr_head'
      : scope.isDepartmentScopedHead
        ? 'department_head'
        : ctx.role;

    const insertPayload: Record<string, unknown> = {
      title: title.trim(),
      activity_type: activityType,
      department_id: departmentId || null,
      event_id: eventId || null,
      session_date: sessionDate,
      end_date: endDate || null,
      location: location.trim(),
      notes: notes.trim(),
      created_by: ctx.firebaseUser.uid,
      created_by_role: createdByRole,
      editing_scope: editingScope,
    };

    let { data: session, error } = await supabase
      .from('attendance_sessions')
      .insert(insertPayload)
      .select('*, department:departments(id, name, slug)')
      .single();

    if (error && error.code === '42703') {
      delete insertPayload.created_by_role;
      delete insertPayload.editing_scope;
      const retry = await supabase
        .from('attendance_sessions')
        .insert(insertPayload)
        .select('*, department:departments(id, name, slug)')
        .single();
      session = retry.data;
      error = retry.error;
    }

    if (error || !session) {
      return NextResponse.json({ error: 'Failed to create attendance session.' }, { status: 500 });
    }

    // Load eligible active verified members (strictly scoped to departmentId when set)
    const eligibleRoster = await loadEligibleAttendanceRoster(
      supabase,
      departmentId ? [departmentId] : undefined
    );
    const eligibleIdsSet = new Set(eligibleRoster.map((r) => r.user_id));

    let finalUserIds: string[];
    if (Array.isArray(requestedTargetIds) && requestedTargetIds.length > 0) {
      const unauthorizedTargets = requestedTargetIds.filter((uid) => !eligibleIdsSet.has(uid));
      if (unauthorizedTargets.length > 0 && !scope.isGlobalAuthority) {
        return NextResponse.json(
          { error: 'One or more selected members are ineligible or do not belong to your department.' },
          { status: 403 }
        );
      }
      finalUserIds = Array.from(new Set(requestedTargetIds.filter((uid) => eligibleIdsSet.has(uid))));
    } else {
      finalUserIds = Array.from(eligibleIdsSet);
    }

    const sessionDay = sessionDate.slice(0, 10);
    if (finalUserIds.length > 0) {
      const { data: approvedLeaves } = await supabase
        .from('membership_requests')
        .select('user_id, start_date, expected_return_date')
        .in('request_type', ['temporary_leave'])
        .eq('status', 'approved')
        .in('user_id', finalUserIds);

      const onLeaveSet = new Set<string>();
      for (const r of eligibleRoster) {
        if (r.status === 'on_leave') onLeaveSet.add(r.user_id);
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

      await supabase.from('attendance_records').upsert(
        finalUserIds.map((u) => ({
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
      metadata: {
        title,
        activityType,
        departmentId,
        editingScope,
        createdByRole,
        memberCount: finalUserIds.length,
      },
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
    const scope = resolveAttendanceAuthority(ctx);
    if (!scope.canEdit) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/attendance (PATCH)',
        reason: 'Missing attendance edit authority',
      });
      return NextResponse.json({ error: 'Permission required to edit attendance sessions.' }, { status: 403 });
    }

    const body = await req.json();
    const parsed = patchAttendanceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid attendance payload.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const { sessionId, title, activityType, sessionDate, endDate, location, notes, action, entries } =
      parsed.data;

    let sessionMetaQuery = await supabase
      .from('attendance_sessions')
      .select('id, department_id, session_date, end_date, title, finalized_at, points_processed_at')
      .eq('id', sessionId)
      .maybeSingle();

    let missingFinalizationColumns = false;
    if (sessionMetaQuery.error?.code === '42703') {
      missingFinalizationColumns = true;
      sessionMetaQuery = (await supabase
        .from('attendance_sessions')
        .select('id, department_id, session_date, end_date, title')
        .eq('id', sessionId)
        .maybeSingle()) as typeof sessionMetaQuery;
    }

    const session = sessionMetaQuery.data;
    if (!session) {
      return NextResponse.json({ error: 'Attendance session not found.' }, { status: 404 });
    }

    if (!canAccessAttendanceDepartment(scope, session.department_id, 'edit')) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/attendance (PATCH)',
        reason: `Cross-department attendance edit blocked for session ${sessionId} (dept ${session.department_id || 'org'})`,
      });
      return NextResponse.json(
        { error: 'You can only edit attendance sessions and records belonging to your own department.' },
        { status: 403 }
      );
    }

    const resolvedStartDate = sessionDate ?? session.session_date;
    let resolvedEndDate = endDate !== undefined ? endDate : session.end_date;

    if (resolvedEndDate) {
      const sMs = new Date(resolvedStartDate).getTime();
      const eMs = new Date(resolvedEndDate).getTime();
      if (Number.isNaN(eMs) || (!Number.isNaN(sMs) && eMs < sMs)) {
        return NextResponse.json(
          { error: 'Session end date/time cannot be earlier than the session start time.' },
          { status: 400 }
        );
      }
    }

    // Update session metadata if provided
    const sessionUpdates: Record<string, unknown> = {};
    if (title !== undefined && hasNonWhitespaceText(title, 2)) sessionUpdates.title = title.trim();
    if (activityType !== undefined) sessionUpdates.activity_type = activityType;
    if (sessionDate !== undefined) sessionUpdates.session_date = sessionDate;
    if (endDate !== undefined) sessionUpdates.end_date = endDate || null;
    if (location !== undefined) sessionUpdates.location = location.trim();
    if (notes !== undefined) sessionUpdates.notes = notes.trim();

    if (action === 'end_now') {
      const startMs = new Date(resolvedStartDate).getTime();
      const nowIso = new Date().toISOString();
      if (!Number.isNaN(startMs) && Date.now() < startMs) {
        return NextResponse.json(
          { error: 'Cannot end a scheduled session before its start time. Adjust the start time first.' },
          { status: 409 }
        );
      }
      sessionUpdates.end_date = nowIso;
      resolvedEndDate = nowIso;
    }

    if (Object.keys(sessionUpdates).length > 0) {
      const { error: metaErr } = await supabase
        .from('attendance_sessions')
        .update(sessionUpdates)
        .eq('id', sessionId);
      if (metaErr) {
        return NextResponse.json({ error: 'Failed to update session details.' }, { status: 500 });
      }
    }

    let updatedCount = 0;
    if (Array.isArray(entries) && entries.length > 0) {
      if (session.department_id) {
        const eligibleDeptRoster = await loadEligibleAttendanceRoster(supabase, [session.department_id]);
        const eligibleDeptSet = new Set(eligibleDeptRoster.map((r) => r.user_id));
        const outsideUsers = entries.filter((e) => !eligibleDeptSet.has(e.userId));
        if (outsideUsers.length > 0 && !scope.isGlobalAuthority) {
          return NextResponse.json(
            { error: 'Cannot record attendance for ineligible or external department members.' },
            { status: 403 }
          );
        }
      }

      const sessionDay = String(resolvedStartDate).slice(0, 10);
      const userIds = Array.from(new Set(entries.map((e) => e.userId)));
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

      // Deduplicate by userId before upserting to guarantee unique session_id + user_id
      const dedupedEntries = new Map<string, { userId: string; status: string; note: string }>();
      for (const e of entries) {
        dedupedEntries.set(e.userId, e);
      }

      const upsertRows = Array.from(dedupedEntries.values()).map((e) => ({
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
      updatedCount = upsertRows.length;
    }

    const effectiveSessionForCheck = {
      session_date: resolvedStartDate,
      end_date: resolvedEndDate,
      finalized_at: session.finalized_at || null,
      points_processed_at: session.points_processed_at || null,
    };

    let finalizedNow = false;
    let pointsResult: Awaited<ReturnType<typeof reconcileSessionAttendancePoints>> | null = null;

    if (action === 'finalize' || action === 'process_points' || action === 'finalize_and_process') {
      if (missingFinalizationColumns) {
        return NextResponse.json(
          { error: 'Please execute database migration 0009 before finalizing attendance and processing points.' },
          { status: 503 }
        );
      }

      const endCheck = canFinalizeOrProcessAttendanceSession(effectiveSessionForCheck);
      if (!endCheck.allowed) {
        return NextResponse.json(
          {
            error: endCheck.reason,
            lifecycle: endCheck.lifecycle,
            effectiveEndIso: endCheck.effectiveEndIso,
          },
          { status: 409 }
        );
      }

      const nowIso = new Date().toISOString();
      if ((action === 'finalize' || action === 'finalize_and_process') && !session.finalized_at) {
        const { error: finErr } = await supabase
          .from('attendance_sessions')
          .update({
            finalized_at: nowIso,
            finalized_by: ctx.firebaseUser.uid,
          })
          .eq('id', sessionId);
        if (finErr) {
          return NextResponse.json(
            {
              error:
                finErr.code === '42703'
                  ? 'Please execute database migration 0009 before finalizing attendance.'
                  : 'Failed to finalize attendance session.',
            },
            { status: finErr.code === '42703' ? 503 : 500 }
          );
        }
        finalizedNow = true;
        effectiveSessionForCheck.finalized_at = nowIso;
      }

      if (action === 'process_points' || action === 'finalize_and_process') {
        if (!effectiveSessionForCheck.finalized_at) {
          return NextResponse.json(
            { error: 'Finalize the attendance session first before processing attendance points.' },
            { status: 409 }
          );
        }

        pointsResult = await reconcileSessionAttendancePoints(supabase, {
          sessionId,
          sessionTitle: (sessionUpdates.title as string) || session.title,
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
        });

        if (pointsResult.migrationPending) {
          return NextResponse.json(
            { error: 'Please execute database migration 0009 before processing attendance points.' },
            { status: 503 }
          );
        }

        await supabase
          .from('attendance_sessions')
          .update({
            points_processed_at: nowIso,
            points_processed_by: ctx.firebaseUser.uid,
          })
          .eq('id', sessionId);
      }
    } else if (action === 'save_records' && updatedCount > 0 && session.points_processed_at) {
      // Post-finalization record edits automatically issue compensating adjustment/reversal ledger deltas
      pointsResult = await reconcileSessionAttendancePoints(supabase, {
        sessionId,
        sessionTitle: (sessionUpdates.title as string) || session.title,
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
      });
    }

    const auditAction =
      action === 'end_now'
        ? 'attendance_session_ended_early'
        : action === 'finalize'
          ? 'attendance_session_finalized'
          : action === 'process_points' || action === 'finalize_and_process'
            ? 'attendance_points_processed'
            : pointsResult && pointsResult.insertedCount > 0
              ? 'attendance_points_adjusted'
              : 'attendance_records_updated';

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: auditAction,
      entityType:
        pointsResult && pointsResult.insertedCount > 0
          ? 'attendance_point_ledger'
          : 'attendance_sessions',
      entityId: sessionId,
      logCategory:
        action === 'finalize' ||
        action === 'process_points' ||
        action === 'finalize_and_process' ||
        (pointsResult && pointsResult.insertedCount > 0)
          ? 'security'
          : undefined,
      metadata: {
        action,
        updatedCount,
        finalizedNow,
        pointsResult,
        sessionDetailsUpdated: Object.keys(sessionUpdates),
      },
    });

    return NextResponse.json({
      updatedCount,
      updatedSession: Object.keys(sessionUpdates).length > 0,
      finalizedNow,
      pointsResult,
    });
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
    const scope = resolveAttendanceAuthority(ctx);
    const id = req.nextUrl.searchParams.get('id') || '';
    if (!id) {
      return NextResponse.json({ error: 'Attendance session ID is required.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const { data: existing } = await supabase
      .from('attendance_sessions')
      .select('id, title, department_id')
      .eq('id', id)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json({ error: 'Attendance session not found.' }, { status: 404 });
    }

    if (!canAccessAttendanceDepartment(scope, existing.department_id, 'delete')) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/attendance (DELETE)',
        reason: `Denied attendance session delete for session ${id} (dept ${existing.department_id || 'org'})`,
      });
      return NextResponse.json(
        { error: 'Deleting this attendance session requires attendance.delete permission within your authorized scope.' },
        { status: 403 }
      );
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
      metadata: { departmentId: existing.department_id },
    });

    return NextResponse.json({ deleted: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
