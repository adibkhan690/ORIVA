import type { DeptMemberDetail, MembershipStatus } from '@/lib/types';

export type DirectoryStatusFilter = 'active' | 'on_leave' | 'archived_former' | 'all';
export type DirectorySortMode = 'hierarchy_name' | 'hierarchy_joined';

export interface HierarchyRankResult {
  rank: 1 | 2 | 3 | 4 | 5;
  label: string;
  isHead: boolean;
  isOnLeave: boolean;
}

const EXCLUDED_NON_MEMBER_ROLES = new Set(['guest_customer', 'public_visitor']);
const FORMER_OR_INACTIVE_STATUSES = new Set<string>([
  'former_member',
  'suspended',
  'rejected',
  'revoked',
  'expired',
  'inactive',
  'resignation_pending',
  'rejoining_pending',
  'applicant',
  'pending_verification',
  'pending_renewal',
]);

export function rankDepartmentMember(params: {
  userId: string;
  departmentHeadUserId: string | null;
  roleTitle: string;
  membershipStatus: string;
}): HierarchyRankResult {
  const { userId, departmentHeadUserId, roleTitle, membershipStatus } = params;
  const title = (roleTitle || '').trim();
  const isOnLeave = membershipStatus === 'on_leave';

  const isExplicitHead = Boolean(departmentHeadUserId && departmentHeadUserId === userId);
  const isDeputyTitle =
    /\b(deputy|assistant|vice|co-head|associate\s+head)\b/i.test(title) &&
    /\b(head|director|lead|chair)\b/i.test(title);
  const isHeadTitle = !isDeputyTitle && /\b(department\s+head|head|director)\b/i.test(title);
  const isLeadershipTitle =
    !isExplicitHead &&
    !isHeadTitle &&
    !isDeputyTitle &&
    /\b(lead|coordinator|supervisor|manager|secretary|treasurer|chair|officer)\b/i.test(title);

  if (isOnLeave && !isExplicitHead) {
    return {
      rank: 5,
      label: 'On Temporary Leave',
      isHead: false,
      isOnLeave: true,
    };
  }

  if (isExplicitHead || isHeadTitle) {
    return {
      rank: 1,
      label: 'Department Head',
      isHead: true,
      isOnLeave,
    };
  }

  if (isDeputyTitle) {
    return {
      rank: 2,
      label: 'Deputy / Assistant Head',
      isHead: false,
      isOnLeave,
    };
  }

  if (isLeadershipTitle) {
    return {
      rank: 3,
      label: 'Coordinator / Leadership',
      isHead: false,
      isOnLeave,
    };
  }

  return {
    rank: 4,
    label: 'Active Member',
    isHead: false,
    isOnLeave,
  };
}

export interface DirectoryBuilderInput {
  id: string;
  department_id: string;
  user_id: string;
  role_title: string;
  joined_at: string;
  placement_status?: string;
  system_role?: string;
  membership_status?: string;
  member_code?: string | null;
  tier?: string | null;
  membership_joined_at?: string | null;
  profile: {
    id: string;
    full_name: string;
    organization_title: string;
    email?: string;
    phone?: string;
    whatsapp_normalized?: string;
    instagram_handle?: string;
    avatar_url?: string;
    account_status?: string;
    restriction_status?: string;
  };
  assigned_roles?: string[];
  attendance_summary?: DeptMemberDetail['attendance_summary'];
  task_summary?: DeptMemberDetail['task_summary'];
  membership_history?: DeptMemberDetail['membership_history'];
}

export function buildOrderedDepartmentMembers(params: {
  rows: DirectoryBuilderInput[];
  departmentHeadUserId: string | null;
  statusFilter?: DirectoryStatusFilter;
  search?: string;
  sortBy?: DirectorySortMode;
  canInspectDetails: boolean;
}): {
  items: DeptMemberDetail[];
  activeMembers: DeptMemberDetail[];
  onLeaveMembers: DeptMemberDetail[];
  formerOrInactiveMembers: DeptMemberDetail[];
  counts: {
    active: number;
    onLeave: number;
    formerOrInactive: number;
    total: number;
  };
} {
  const {
    rows,
    departmentHeadUserId,
    statusFilter = 'active',
    search = '',
    sortBy = 'hierarchy_name',
    canInspectDetails,
  } = params;

  const deduped = new Map<string, DeptMemberDetail>();

  for (const row of rows) {
    if (row.placement_status === 'ended') {
      continue;
    }
    if (row.system_role && EXCLUDED_NON_MEMBER_ROLES.has(row.system_role)) {
      continue;
    }

    const membershipStatus = (row.membership_status || 'active') as MembershipStatus;
    const rankRes = rankDepartmentMember({
      userId: row.user_id,
      departmentHeadUserId,
      roleTitle: row.role_title,
      membershipStatus,
    });

    const sanitizedProfile: DeptMemberDetail['profile'] = canInspectDetails
      ? {
          id: row.profile.id,
          full_name: row.profile.full_name || 'Member',
          organization_title: row.profile.organization_title || row.role_title || 'Member',
          email: row.profile.email || '',
          phone: row.profile.phone || '',
          whatsapp_normalized: row.profile.whatsapp_normalized || '',
          instagram_handle: row.profile.instagram_handle || '',
          avatar_url: row.profile.avatar_url || '',
          account_status: row.profile.account_status || 'active',
        }
      : {
          id: row.profile.id,
          full_name: row.profile.full_name || 'Member',
          organization_title: row.profile.organization_title || row.role_title || 'Member',
        };

    const detail: DeptMemberDetail = {
      id: row.id,
      user_id: row.user_id,
      department_id: row.department_id,
      role_title: row.role_title || 'Member',
      joined_at: row.membership_joined_at || row.joined_at,
      hierarchy_rank: rankRes.rank,
      hierarchy_label: rankRes.label,
      membership_status: membershipStatus,
      member_code: row.member_code || null,
      tier: row.tier || null,
      is_head: rankRes.isHead,
      is_on_leave: rankRes.isOnLeave,
      profile: sanitizedProfile,
      ...(canInspectDetails
        ? {
            assigned_roles: row.assigned_roles || [],
            attendance_summary: row.attendance_summary,
            task_summary: row.task_summary,
            membership_history: row.membership_history || [],
          }
        : {}),
    };

    const existing = deduped.get(row.user_id);
    if (!existing || detail.hierarchy_rank < existing.hierarchy_rank) {
      deduped.set(row.user_id, detail);
    }
  }

  const comparator = (a: DeptMemberDetail, b: DeptMemberDetail) => {
    if (a.hierarchy_rank !== b.hierarchy_rank) {
      return a.hierarchy_rank - b.hierarchy_rank;
    }
    if (sortBy === 'hierarchy_joined') {
      const timeA = new Date(a.joined_at || 0).getTime();
      const timeB = new Date(b.joined_at || 0).getTime();
      if (timeA !== timeB) return timeA - timeB;
    }
    return (a.profile.full_name || '').localeCompare(b.profile.full_name || '');
  };

  const q = search.trim().toLowerCase();
  const matchesSearch = (item: DeptMemberDetail) => {
    if (!q) return true;
    const baseMatch =
      (item.profile.full_name || '').toLowerCase().includes(q) ||
      (item.role_title || '').toLowerCase().includes(q) ||
      (item.member_code || '').toLowerCase().includes(q) ||
      (item.hierarchy_label || '').toLowerCase().includes(q);
    if (baseMatch) return true;
    if (canInspectDetails) {
      return (
        (item.profile.email || '').toLowerCase().includes(q) ||
        (item.profile.whatsapp_normalized || '').toLowerCase().includes(q) ||
        (item.profile.instagram_handle || '').toLowerCase().includes(q)
      );
    }
    return false;
  };

  const allSorted = Array.from(deduped.values()).filter(matchesSearch).sort(comparator);

  const activeMembers = allSorted.filter(
    (m) =>
      m.membership_status === 'active' ||
      (!m.is_on_leave && !FORMER_OR_INACTIVE_STATUSES.has(m.membership_status))
  );
  const onLeaveMembers = allSorted.filter((m) => m.membership_status === 'on_leave');
  const formerOrInactiveMembers = allSorted.filter((m) =>
    FORMER_OR_INACTIVE_STATUSES.has(m.membership_status)
  );

  let items: DeptMemberDetail[];
  if (statusFilter === 'active') {
    items = activeMembers;
  } else if (statusFilter === 'on_leave') {
    items = onLeaveMembers;
  } else if (statusFilter === 'archived_former') {
    items = formerOrInactiveMembers;
  } else {
    items = [...activeMembers, ...onLeaveMembers, ...formerOrInactiveMembers];
  }

  return {
    items,
    activeMembers,
    onLeaveMembers,
    formerOrInactiveMembers,
    counts: {
      active: activeMembers.length,
      onLeave: onLeaveMembers.length,
      formerOrInactive: formerOrInactiveMembers.length,
      total: allSorted.length,
    },
  };
}

export function paginateItems<T>(
  items: T[],
  pageInput: number,
  pageSizeInput: number
): {
  items: T[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
} {
  const pageSize = Math.max(1, Math.min(100, Math.floor(pageSizeInput || 20)));
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const page = Math.max(1, Math.min(totalPages, Math.floor(pageInput || 1)));
  const start = (page - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    page,
    pageSize,
    totalItems,
    totalPages,
  };
}
