import { NextRequest, NextResponse } from 'next/server';
import { AuthError, requireAuth } from '@/lib/auth/server-auth';
import { computeDepartmentStatsMap } from '@/lib/department-stats';
import {
  getEffectiveMembershipPaymentStatus,
  isMembershipPaymentRevenueExcluded,
} from '@/lib/payments/helpers';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

function getWindowStart(range: string): Date | null {
  const now = Date.now();
  if (range === '7d') return new Date(now - 7 * 24 * 60 * 60 * 1000);
  if (range === '30d') return new Date(now - 30 * 24 * 60 * 60 * 1000);
  if (range === '90d') return new Date(now - 90 * 24 * 60 * 60 * 1000);
  return null;
}

function getPreviousWindow(range: string): { start: Date; end: Date } | null {
  const now = Date.now();
  const days = range === '7d' ? 7 : range === '30d' ? 30 : range === '90d' ? 90 : 0;
  if (!days) return null;
  const ms = days * 24 * 60 * 60 * 1000;
  return { start: new Date(now - ms * 2), end: new Date(now - ms) };
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, {
      requiredPermission: 'analytics.view',
    });

    const range = req.nextUrl.searchParams.get('range') || '30d';
    const departmentId = req.nextUrl.searchParams.get('departmentId') || 'all';
    const windowStart = getWindowStart(range);
    const prevWindow = getPreviousWindow(range);

    const supabase = getSupabaseAdminClient();
    const [
      { data: profiles },
      { data: memberships },
      { data: departments },
      { data: tasks },
      { data: events },
      { data: ticketTypes },
      { data: orders },
      { data: payments },
      attendanceRes,
      appsRes,
      auditRes,
      statsMap,
      autoRunsRes,
      aiLogsRes,
      membershipPaymentsRes,
    ] = await Promise.all([
      supabase
        .from('profiles')
        .select('id, email_verified, account_status, restriction_status, created_at')
        .then(async (res) => {
          if (!res.error) return res;
          return supabase.from('profiles').select('id, email_verified, account_status, created_at');
        }),
      supabase
        .from('memberships')
        .select('id, user_id, status, digital_id_status, joined_at')
        .then(async (res) => {
          if (!res.error) return res;
          return supabase.from('memberships').select('id, user_id, status, joined_at');
        }),
      supabase
        .from('departments')
        .select('id, name, slug, status, head_user_id, created_at, head_profile:profiles!departments_head_user_id_fkey(full_name)')
        .order('name'),
      supabase
        .from('tasks')
        .select('id, department_id, status, priority, due_date, created_at, updated_at, target_department_ids'),
      supabase.from('events').select('id, title, department_id, start_at, end_at, is_published, total_capacity'),
      supabase.from('ticket_types').select('id, event_id, quantity_total, quantity_sold, price_amount'),
      supabase.from('orders').select('id, event_id, status, quantity, total_amount, created_at'),
      supabase.from('payments').select('id, order_id, amount, status, submitted_at, verified_at'),
      supabase
        .from('attendance_records')
        .select('id, status, is_on_approved_leave')
        .then((res) => (res.error ? { data: [] } : res)),
      supabase
        .from('membership_applications')
        .select('id, status, preferred_department_id, created_at, submitted_at, reviewed_at, whatsapp_normalized, instagram_handle')
        .then(async (res) => {
          if (!res.error) return res;
          return supabase
            .from('membership_applications')
            .select('id, status, preferred_department_id, created_at, submitted_at, reviewed_at');
        }),
      ctx.hasPermission('audit.view')
        ? supabase.from('audit_logs').select('id, action, actor_email, entity_type, created_at').order('created_at', { ascending: false }).limit(20)
        : Promise.resolve({ data: [] }),
      computeDepartmentStatsMap(supabase),
      supabase
        .from('automation_job_runs')
        .select('id, status, dry_run, started_at')
        .order('started_at', { ascending: false })
        .limit(50)
        .then((res) => (res.error ? { data: [] } : res)),
      supabase
        .from('ai_interaction_logs')
        .select('id, module, status, latency_ms, action_state, created_at')
        .order('created_at', { ascending: false })
        .limit(100)
        .then((res) => (res.error ? { data: [] } : res)),
      supabase
        .from('membership_payments')
        .select('id, amount, original_amount, waived_amount, status, verification_notes, is_administratively_waived, submitted_at')
        .then(async (res) => {
          if (!res.error) return res;
          const fallback = await supabase
            .from('membership_payments')
            .select('id, amount, status, verification_notes, submitted_at');
          return fallback.error ? { data: [] } : fallback;
        }),
    ]);

    const applications = (appsRes.data || []) as {
      id: string;
      status: string;
      preferred_department_id: string | null;
      created_at: string;
      submitted_at: string | null;
      reviewed_at: string | null;
      whatsapp_normalized?: string | null;
      instagram_handle?: string | null;
    }[];
    const allAttendanceRecords = (attendanceRes.data || []) as {
      id: string;
      status: string;
      is_on_approved_leave: boolean;
    }[];

    const allProfiles = profiles || [];
    const allMemberships = memberships || [];
    const allApps = applications || [];
    const allDepts = departments || [];
    const allTasks = tasks || [];
    const allEvents = events || [];
    const allTicketTypes = ticketTypes || [];
    const allOrders = orders || [];
    const allPayments = payments || [];

    const inWindow = (dateStr?: string | null) => {
      if (!windowStart) return true;
      if (!dateStr) return false;
      return new Date(dateStr).getTime() >= windowStart.getTime();
    };

    const inPrevWindow = (dateStr?: string | null) => {
      if (!prevWindow || !dateStr) return false;
      const t = new Date(dateStr).getTime();
      return t >= prevWindow.start.getTime() && t < prevWindow.end.getTime();
    };

    // 1. Organizational Overview & Membership
    const verifiedUsersCount = allProfiles.filter((p) => p.email_verified).length;
    const verificationCompletionPct =
      allProfiles.length > 0 ? Math.round((verifiedUsersCount / allProfiles.length) * 100) : 0;

    const activeMembers = allMemberships.filter((m) => m.status === 'active').length;
    const onLeaveMembers = allMemberships.filter((m) => m.status === 'on_leave').length;
    const resignationPendingMembers = allMemberships.filter((m) => m.status === 'resignation_pending').length;
    const formerMembers = allMemberships.filter((m) => m.status === 'former_member').length;
    const rejoiningPendingMembers = allMemberships.filter((m) => m.status === 'rejoining_pending').length;
    const suspendedMembers = allMemberships.filter((m) => m.status === 'suspended').length;
    const rejectedMembers = allMemberships.filter((m) => m.status === 'rejected').length;
    const onHoldDigitalIds = allMemberships.filter(
      (m) => (m as { digital_id_status?: string }).digital_id_status === 'on_hold'
    ).length;
    const retiredDigitalIds = allMemberships.filter(
      (m) => (m as { digital_id_status?: string }).digital_id_status === 'retired'
    ).length;
    const restrictedAccountsCount = allProfiles.filter(
      (p) =>
        p.account_status === 'suspended' ||
        ((p as { restriction_status?: string }).restriction_status &&
          (p as { restriction_status?: string }).restriction_status !== 'normal')
    ).length;

    const autoRuns = (autoRunsRes.data || []) as {
      id: string;
      status: string;
      dry_run: boolean;
      started_at: string;
    }[];
    const aiLogs = (aiLogsRes.data || []) as {
      id: string;
      module: string;
      status: string;
      latency_ms: number;
      action_state: string;
    }[];
    const aiSuccessCount = aiLogs.filter((l) => l.status === 'success').length;
    const aiAvgLatencyMs =
      aiLogs.length > 0
        ? Math.round(aiLogs.reduce((s, l) => s + Number(l.latency_ms || 0), 0) / aiLogs.length)
        : 0;

    const inactiveMembers = allMemberships.filter((m) => m.status !== 'active').length;

    const filteredApps = allApps.filter((a) => {
      if (!inWindow(a.created_at)) return false;
      if (departmentId !== 'all' && a.preferred_department_id !== departmentId) return false;
      return true;
    });

    const pendingAppsCount = filteredApps.filter((a) =>
      ['submitted', 'under_review'].includes(a.status)
    ).length;
    const approvedAppsCount = filteredApps.filter((a) => a.status === 'approved').length;
    const rejectedAppsCount = filteredApps.filter((a) => a.status === 'rejected').length;
    const decidedApps = approvedAppsCount + rejectedAppsCount;
    const approvalRatePct = decidedApps > 0 ? Math.round((approvedAppsCount / decidedApps) * 100) : 0;

    // Aggregate contact completeness ONLY (never return individual phone/social values in analytics)
    const appsWithWhatsapp = filteredApps.filter((a) => Boolean(a.whatsapp_normalized?.trim())).length;
    const appsWithInstagram = filteredApps.filter((a) => Boolean(a.instagram_handle?.trim())).length;
    const whatsappCompletenessPct =
      filteredApps.length > 0 ? Math.round((appsWithWhatsapp / filteredApps.length) * 100) : 0;
    const instagramCompletenessPct =
      filteredApps.length > 0 ? Math.round((appsWithInstagram / filteredApps.length) * 100) : 0;

    // Aggregate attendance rate strictly excluding approved leave periods
    const attendanceExcusedLeaveCount = allAttendanceRecords.filter(
      (r) => r.is_on_approved_leave || r.status === 'excused'
    ).length;
    const attendanceAttendedCount = allAttendanceRecords.filter(
      (r) => !r.is_on_approved_leave && (r.status === 'present' || r.status === 'late')
    ).length;
    const attendanceAbsentCount = allAttendanceRecords.filter(
      (r) => !r.is_on_approved_leave && r.status === 'absent'
    ).length;
    const attendanceEligibleCount = Math.max(
      0,
      allAttendanceRecords.length - attendanceExcusedLeaveCount
    );
    const attendanceRatePct =
      attendanceEligibleCount > 0
        ? Math.round((attendanceAttendedCount / attendanceEligibleCount) * 100)
        : 0;

    // 6-month trend buckets (always based on real DB timestamps)
    const nowDate = new Date();
    const monthlyTrends: { month: string; applications: number; newMembers: number; confirmedRevenue: number }[] = [];
    const orderMap = new Map(allOrders.map((o) => [o.id, o]));
    for (let i = 5; i >= 0; i--) {
      const d = new Date(nowDate.getFullYear(), nowDate.getMonth() - i, 1);
      const y = d.getFullYear();
      const m = d.getMonth();
      const label = d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });

      const monthApps = allApps.filter((a) => {
        if (departmentId !== 'all' && a.preferred_department_id !== departmentId) return false;
        const dt = new Date(a.created_at);
        return dt.getFullYear() === y && dt.getMonth() === m;
      }).length;

      const monthMembers = allMemberships.filter((mem) => {
        const dt = new Date(mem.joined_at);
        return dt.getFullYear() === y && dt.getMonth() === m;
      }).length;

      const monthRev = allPayments
        .filter((pay) => {
          if (pay.status !== 'verified') return false;
          const dt = new Date(pay.verified_at || pay.submitted_at);
          return dt.getFullYear() === y && dt.getMonth() === m;
        })
        .reduce((sum, pay) => sum + Number(pay.amount || 0), 0);

      monthlyTrends.push({
        month: label,
        applications: monthApps,
        newMembers: monthMembers,
        confirmedRevenue: monthRev,
      });
    }

    // 2. Department Analytics (exact DB-driven active verified counts)
    const departmentBreakdown = allDepts
      .filter((d) => departmentId === 'all' || d.id === departmentId)
      .map((d) => {
        const st = statsMap.get(d.id);
        const totalTasks = st?.total_tasks_count ?? 0;
        const completedTasks = st?.completed_tasks_count ?? 0;
        const completionPct = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;
        const headObj = d.head_profile as { full_name?: string } | { full_name?: string }[] | null;
        const headName = Array.isArray(headObj)
          ? headObj[0]?.full_name
          : headObj?.full_name;
        return {
          departmentId: d.id,
          name: d.name,
          status: d.status || 'active',
          headName: headName || 'Unassigned',
          activeMemberCount: st?.active_member_count ?? 0,
          pendingAssignmentsCount: st?.pending_assignments_count ?? 0,
          totalTasks,
          completedTasks,
          overdueTasks: st?.overdue_tasks_count ?? 0,
          completionPct,
        };
      });

    // 3. Task Analytics
    const filteredTasks = allTasks.filter((t) => {
      if (!inWindow(t.created_at)) return false;
      if (departmentId !== 'all') {
        const targetIds: string[] = Array.isArray(t.target_department_ids)
          ? t.target_department_ids
          : [t.department_id];
        if (t.department_id !== departmentId && !targetIds.includes(departmentId)) return false;
      }
      return true;
    });

    const nowMs = Date.now();
    const taskByStatus = {
      todo: filteredTasks.filter((t) => t.status === 'todo').length,
      in_progress: filteredTasks.filter((t) => t.status === 'in_progress').length,
      in_review: filteredTasks.filter((t) => t.status === 'in_review').length,
      completed: filteredTasks.filter((t) => t.status === 'completed').length,
    };
    const overdueTasksCount = filteredTasks.filter(
      (t) => t.status !== 'completed' && t.due_date && new Date(t.due_date).getTime() < nowMs
    ).length;
    const taskCompletionPct =
      filteredTasks.length > 0
        ? Math.round((taskByStatus.completed / filteredTasks.length) * 100)
        : 0;

    let onTimeCompletedCount = 0;
    let lateCompletedCount = 0;
    for (const t of filteredTasks) {
      if (t.status !== 'completed') continue;
      if (!t.due_date || new Date(t.updated_at).getTime() <= new Date(t.due_date).getTime()) {
        onTimeCompletedCount += 1;
      } else {
        lateCompletedCount += 1;
      }
    }
    const onTimeRatePct =
      taskByStatus.completed > 0
        ? Math.round((onTimeCompletedCount / taskByStatus.completed) * 100)
        : 0;

    // 4. Event & Finance Analytics (STRICTLY verified payments ONLY for confirmedRevenue!)
    const filteredEvents = allEvents.filter((ev) => {
      if (departmentId !== 'all' && ev.department_id !== departmentId) return false;
      return true;
    });
    const eventIdSet = new Set(filteredEvents.map((e) => e.id));

    const upcomingEventsCount = filteredEvents.filter(
      (ev) => ev.is_published && new Date(ev.end_at).getTime() >= nowMs
    ).length;
    const completedEventsCount = filteredEvents.filter(
      (ev) => ev.is_published && new Date(ev.end_at).getTime() < nowMs
    ).length;

    const filteredPayments = allPayments.filter((p) => {
      if (!inWindow(p.submitted_at)) return false;
      const ord = orderMap.get(p.order_id);
      if (departmentId !== 'all' && ord && !eventIdSet.has(ord.event_id)) return false;
      return true;
    });

    const verifiedPayments = filteredPayments.filter((p) => p.status === 'verified');
    const pendingPayments = filteredPayments.filter((p) => p.status === 'pending');
    const rejectedPayments = filteredPayments.filter((p) => p.status === 'rejected');

    const confirmedRevenue = verifiedPayments.reduce((s, p) => s + Number(p.amount || 0), 0);
    const pendingRevenue = pendingPayments.reduce((s, p) => s + Number(p.amount || 0), 0);

    const totalCapacity = filteredEvents.reduce((s, ev) => s + Number(ev.total_capacity || 0), 0);
    const totalTicketsSold = allTicketTypes
      .filter((tt) => eventIdSet.has(tt.event_id))
      .reduce((s, tt) => s + Number(tt.quantity_sold || 0), 0);

    const eventBreakdown = filteredEvents.map((ev) => {
      const evTickets = allTicketTypes.filter((tt) => tt.event_id === ev.id);
      const sold = evTickets.reduce((s, tt) => s + Number(tt.quantity_sold || 0), 0);
      const evOrders = allOrders.filter((o) => o.event_id === ev.id);
      const evOrderIds = new Set(evOrders.map((o) => o.id));
      const evVerifiedPays = verifiedPayments.filter((p) => evOrderIds.has(p.order_id));
      const evPendingPays = pendingPayments.filter((p) => evOrderIds.has(p.order_id));
      return {
        eventId: ev.id,
        title: ev.title,
        startAt: ev.start_at,
        capacity: ev.total_capacity,
        ticketsSold: sold,
        confirmedRevenue: evVerifiedPays.reduce((s, p) => s + Number(p.amount || 0), 0),
        pendingAmount: evPendingPays.reduce((s, p) => s + Number(p.amount || 0), 0),
        verifiedPaymentsCount: evVerifiedPays.length,
        pendingPaymentsCount: evPendingPays.length,
      };
    });

    // Previous period comparison
    const prevAppsCount = prevWindow
      ? allApps.filter((a) => inPrevWindow(a.created_at)).length
      : null;
    const prevRev = prevWindow
      ? allPayments
          .filter((p) => p.status === 'verified' && inPrevWindow(p.verified_at || p.submitted_at))
          .reduce((s, p) => s + Number(p.amount || 0), 0)
      : null;

    const rawMembershipPays = (membershipPaymentsRes.data || []) as {
      id: string;
      amount: number;
      original_amount?: number | null;
      waived_amount?: number;
      status: 'pending' | 'verified' | 'rejected' | 'cancelled' | 'administratively_waived';
      verification_notes?: string;
      is_administratively_waived?: boolean;
      submitted_at: string;
    }[];
    const filteredMemPays = rawMembershipPays.filter((p) => inWindow(p.submitted_at));
    const memCollectedRevenue = filteredMemPays
      .filter((p) => !isMembershipPaymentRevenueExcluded(p))
      .reduce((sum, p) => sum + Number(p.amount || 0), 0);
    const memWaivedEntries = filteredMemPays.filter(
      (p) => getEffectiveMembershipPaymentStatus(p) === 'administratively_waived'
    );
    const memWaivedTotal = memWaivedEntries.reduce(
      (sum, p) => sum + Number(p.waived_amount ?? p.original_amount ?? 0),
      0
    );

    return NextResponse.json({
      range,
      departmentId,
      departmentsList: allDepts.map((d) => ({ id: d.id, name: d.name })),
      overview: {
        totalUsers: allProfiles.length,
        verifiedUsersCount,
        verificationCompletionPct,
        activeMembers,
        onLeaveMembers,
        resignationPendingMembers,
        formerMembers,
        rejoiningPendingMembers,
        suspendedMembers,
        rejectedMembers,
        inactiveMembers,
        pendingApplications: pendingAppsCount,
        approvedApplications: approvedAppsCount,
        rejectedApplications: rejectedAppsCount,
        rejectedApplicationsCount: rejectedAppsCount,
        approvalRatePct,
        whatsappCompletenessPct,
        instagramCompletenessPct,
        totalDepartments: allDepts.filter((d) => d.status !== 'archived').length,
        recentActivityCount: auditRes.data?.length || 0,
        uniqueActiveMembers: activeMembers,
        totalDepartmentHeadcounts: departmentBreakdown.reduce(
          (sum, d) => sum + d.activeMemberCount,
          0
        ),
        onHoldDigitalIds,
        retiredDigitalIds,
        restrictedAccountsCount,
      },
      automationMetrics: {
        totalRuns: autoRuns.length,
        liveRuns: autoRuns.filter((r) => !r.dry_run).length,
        dryRuns: autoRuns.filter((r) => r.dry_run).length,
        successfulRuns: autoRuns.filter((r) => r.status === 'success').length,
        lastRunAt: autoRuns[0]?.started_at || null,
      },
      aiMetrics: {
        totalCalls: aiLogs.length,
        successCalls: aiSuccessCount,
        failedCalls: aiLogs.filter((l) => l.status === 'failed').length,
        deniedCalls: aiLogs.filter((l) => l.status === 'denied').length,
        reliabilityPct:
          aiLogs.length > 0 ? Math.round((aiSuccessCount / aiLogs.length) * 100) : 100,
        avgLatencyMs: aiAvgLatencyMs,
        executedActionsCount: aiLogs.filter((l) => l.action_state === 'executed').length,
      },
      attendance: {
        totalRecords: allAttendanceRecords.length,
        attendedCount: attendanceAttendedCount,
        excusedLeaveCount: attendanceExcusedLeaveCount,
        absentCount: attendanceAbsentCount,
        attendanceRatePct,
      },
      monthlyTrends,
      departmentBreakdown,
      tasks: {
        total: filteredTasks.length,
        byStatus: taskByStatus,
        overdueCount: overdueTasksCount,
        completionPct: taskCompletionPct,
        onTimeCompletedCount,
        lateCompletedCount,
        onTimeRatePct,
      },
      eventsAndFinance: {
        totalEvents: filteredEvents.length,
        upcomingEventsCount,
        completedEventsCount,
        totalCapacity,
        totalTicketsSold,
        remainingCapacity: Math.max(0, totalCapacity - totalTicketsSold),
        confirmedRevenue,
        pendingRevenue,
        verifiedPaymentCount: verifiedPayments.length,
        pendingPaymentCount: pendingPayments.length,
        rejectedPaymentCount: rejectedPayments.length,
        eventBreakdown,
      },
      membershipFees: {
        collectedRevenue: memCollectedRevenue,
        verifiedCount: filteredMemPays.filter((p) => !isMembershipPaymentRevenueExcluded(p)).length,
        waivedCount: memWaivedEntries.length,
        waivedTotal: memWaivedTotal,
      },
      comparison: {
        applicationsDelta:
          prevAppsCount !== null ? filteredApps.length - prevAppsCount : null,
        revenueDelta: prevRev !== null ? confirmedRevenue - prevRev : null,
      },
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('Analytics error:', err);
    return NextResponse.json({ error: 'Unable to load analytics.' }, { status: 500 });
  }
}
