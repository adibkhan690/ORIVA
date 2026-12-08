import { NextRequest, NextResponse } from 'next/server';
import { AuthError, requireAuth } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const supabase = getSupabaseAdminClient();
    const isAdmin =
      ctx.role === 'super_admin' ||
      ctx.role === 'administrator' ||
      ctx.permissions.includes('view_analytics');
    const isMemberOrAbove = ['member', 'department_head', 'administrator', 'super_admin'].includes(
      ctx.role
    );

    const [
      { data: departments },
      { data: upcomingEvents },
      { data: announcements },
      { data: myTasks },
      { data: myApplications },
      { data: myOrders },
      { data: myMembership },
      { data: allMemberships },
      { data: pendingApplications },
      { data: pendingPayments },
      { data: allOrders },
      { data: allTasks },
      { data: recentAudit },
      { data: deptMemberCounts },
    ] = await Promise.all([
      supabase
        .from('departments')
        .select('*, head_profile:profiles!departments_head_user_id_fkey(id, full_name, email)')
        .order('name'),
      supabase
        .from('events')
        .select('*, ticket_types(*), category:event_categories(name)')
        .eq('is_published', true)
        .gte('end_at', new Date().toISOString())
        .order('start_at', { ascending: true })
        .limit(6),
      isMemberOrAbove
        ? supabase.from('announcements').select('*').order('is_pinned', { ascending: false }).order('published_at', { ascending: false }).limit(8)
        : Promise.resolve({ data: [] }),
      isMemberOrAbove
        ? supabase
            .from('tasks')
            .select('*, department:departments(id, name, slug), assignee:profiles!tasks_assigned_to_fkey(id, full_name, email)')
            .order('created_at', { ascending: false })
            .limit(40)
        : Promise.resolve({ data: [] }),
      supabase
        .from('membership_applications')
        .select('*, department:departments(id, name)')
        .eq('applicant_user_id', ctx.firebaseUser.uid)
        .order('created_at', { ascending: false }),
      supabase
        .from('orders')
        .select('*, event:events(id, title, start_at), payment:payments(*), tickets(*)')
        .eq('buyer_user_id', ctx.firebaseUser.uid)
        .order('created_at', { ascending: false }),
      supabase.from('memberships').select('*').eq('user_id', ctx.firebaseUser.uid).maybeSingle(),
      isMemberOrAbove ? supabase.from('memberships').select('status, tier, joined_at') : Promise.resolve({ data: [] }),
      isAdmin || ctx.permissions.includes('review_applications')
        ? supabase
            .from('membership_applications')
            .select('id, full_name, email, status, submitted_at, department:departments(name)')
            .in('status', ['submitted', 'under_review'])
            .order('submitted_at', { ascending: true })
        : Promise.resolve({ data: [] }),
      isAdmin || ctx.permissions.includes('verify_payments')
        ? supabase
            .from('payments')
            .select('*, order:orders(order_number, buyer_name, buyer_email, total_amount, currency, event:events(title))')
            .eq('status', 'pending')
            .order('submitted_at', { ascending: true })
        : Promise.resolve({ data: [] }),
      isAdmin || ctx.permissions.includes('view_analytics')
        ? supabase.from('orders').select('id, status, total_amount, quantity, created_at, event_id')
        : Promise.resolve({ data: [] }),
      isMemberOrAbove ? supabase.from('tasks').select('id, status, department_id') : Promise.resolve({ data: [] }),
      ctx.role === 'super_admin'
        ? supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(15)
        : Promise.resolve({ data: [] }),
      supabase.from('department_members').select('department_id, user_id'),
    ]);

    // Compute real analytics from DB
    const deptCounts = new Map<string, number>();
    for (const dm of deptMemberCounts || []) {
      deptCounts.set(dm.department_id, (deptCounts.get(dm.department_id) || 0) + 1);
    }

    const taskStatsByDept = (departments || []).map((dept) => {
      const deptTasks = (allTasks || []).filter((t) => t.department_id === dept.id);
      return {
        departmentId: dept.id,
        departmentName: dept.name,
        memberCount: deptCounts.get(dept.id) || 0,
        totalTasks: deptTasks.length,
        completedTasks: deptTasks.filter((t) => t.status === 'completed').length,
      };
    });

    const verifiedOrders = (allOrders || []).filter((o) => o.status === 'verified');
    const totalRevenue = verifiedOrders.reduce((acc, o) => acc + Number(o.total_amount || 0), 0);
    const totalTicketsSold = verifiedOrders.reduce((acc, o) => acc + Number(o.quantity || 0), 0);

    return NextResponse.json({
      role: ctx.role,
      permissions: ctx.permissions,
      profile: ctx.profile,
      membership: myMembership || null,
      departments: (departments || []).map((d) => ({
        ...d,
        member_count: deptCounts.get(d.id) || 0,
      })),
      upcomingEvents: upcomingEvents || [],
      announcements: announcements || [],
      tasks: myTasks || [],
      myApplications: myApplications || [],
      myOrders: myOrders || [],
      pendingApprovals: {
        applications: pendingApplications || [],
        payments: pendingPayments || [],
      },
      recentAudit: recentAudit || [],
      analytics: {
        activeMembersCount: (allMemberships || []).filter((m) => m.status === 'active').length,
        totalMembershipsCount: (allMemberships || []).length,
        totalRevenue,
        totalTicketsSold,
        pendingOrdersCount: (allOrders || []).filter((o) => o.status === 'payment_submitted').length,
        verifiedOrdersCount: verifiedOrders.length,
        departmentStats: taskStatsByDept,
      },
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('Dashboard overview error:', err);
    return NextResponse.json({ error: 'Unable to load dashboard.' }, { status: 500 });
  }
}
