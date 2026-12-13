import type { SupabaseClient } from '@supabase/supabase-js';

export interface ComputedDepartmentStats {
  department_id: string;
  active_member_count: number;
  pending_assignments_count: number;
  total_tasks_count: number;
  completed_tasks_count: number;
  overdue_tasks_count: number;
}

/**
 * Computes exact, deduplicated DB-driven department metrics.
 * Prefers the PostgreSQL `department_member_stats` view when 0003 migration is applied,
 * and falls back cleanly to exact application-level join calculations otherwise.
 */
export async function computeDepartmentStatsMap(
  supabase: SupabaseClient
): Promise<Map<string, ComputedDepartmentStats>> {
  const map = new Map<string, ComputedDepartmentStats>();

  // Try PostgreSQL view first
  const viewRes = await supabase.from('department_member_stats').select('*');
  if (!viewRes.error && Array.isArray(viewRes.data)) {
    for (const row of viewRes.data) {
      map.set(row.department_id, {
        department_id: row.department_id,
        active_member_count: Number(row.active_member_count || 0),
        pending_assignments_count: Number(row.pending_assignments_count || 0),
        total_tasks_count: Number(row.total_tasks_count || 0),
        completed_tasks_count: Number(row.completed_tasks_count || 0),
        overdue_tasks_count: Number(row.overdue_tasks_count || 0),
      });
    }
    return map;
  }

  // Fallback exact calculation across tables (pre-0006 safe)
  const [deptsRes, dmResRaw, profilesResRaw, membershipsRes, appsRes, tasksRes] = await Promise.all([
    supabase.from('departments').select('id'),
    supabase.from('department_members').select('department_id, user_id, status'),
    supabase.from('profiles').select('id, email_verified, account_status, restriction_status'),
    supabase.from('memberships').select('user_id, status'),
    supabase
      .from('membership_applications')
      .select('preferred_department_id, status')
      .in('status', ['submitted', 'under_review']),
    supabase.from('tasks').select('department_id, status, due_date'),
  ]);

  const dmRows =
    dmResRaw.error?.code === '42703'
      ? (await supabase.from('department_members').select('department_id, user_id')).data || []
      : dmResRaw.data || [];

  const profileRows =
    profilesResRaw.error?.code === '42703'
      ? (await supabase.from('profiles').select('id, email_verified, account_status')).data || []
      : profilesResRaw.data || [];

  const activeProfileIds = new Set(
    profileRows
      .filter((p) => {
        const rest = (p as { restriction_status?: string }).restriction_status;
        return p.email_verified === true && p.account_status === 'active' && (!rest || rest === 'normal');
      })
      .map((p) => p.id)
  );
  const activeMembershipUserIds = new Set(
    (membershipsRes.data || [])
      .filter((m) => m.status === 'active' || m.status === 'resignation_pending')
      .map((m) => m.user_id)
  );

  for (const d of deptsRes.data || []) {
    map.set(d.id, {
      department_id: d.id,
      active_member_count: 0,
      pending_assignments_count: 0,
      total_tasks_count: 0,
      completed_tasks_count: 0,
      overdue_tasks_count: 0,
    });
  }

  // Deduplicate by (department_id, user_id) and skip ended / on_leave placements
  const deptUniqueUsers = new Map<string, Set<string>>();
  for (const row of dmRows) {
    const dmStatus = (row as { status?: string }).status || 'active';
    if (dmStatus !== 'active') continue;
    if (!activeProfileIds.has(row.user_id) || !activeMembershipUserIds.has(row.user_id)) {
      continue;
    }
    if (!deptUniqueUsers.has(row.department_id)) {
      deptUniqueUsers.set(row.department_id, new Set());
    }
    deptUniqueUsers.get(row.department_id)!.add(row.user_id);
  }

  for (const [deptId, userSet] of deptUniqueUsers.entries()) {
    const existing = map.get(deptId) || {
      department_id: deptId,
      active_member_count: 0,
      pending_assignments_count: 0,
      total_tasks_count: 0,
      completed_tasks_count: 0,
      overdue_tasks_count: 0,
    };
    existing.active_member_count = userSet.size;
    map.set(deptId, existing);
  }

  for (const app of appsRes.data || []) {
    if (app.preferred_department_id && map.has(app.preferred_department_id)) {
      map.get(app.preferred_department_id)!.pending_assignments_count += 1;
    }
  }

  const now = Date.now();
  for (const t of tasksRes.data || []) {
    const stat = map.get(t.department_id);
    if (!stat) continue;
    stat.total_tasks_count += 1;
    if (t.status === 'completed') {
      stat.completed_tasks_count += 1;
    } else if (t.due_date && new Date(t.due_date).getTime() < now) {
      stat.overdue_tasks_count += 1;
    }
  }

  return map;
}
