import type {
  DepartmentPermissionRecord,
  TemporaryPermissionGrantRecord,
  UserPermissionExceptionRecord,
  UserRoleType,
} from '@/lib/types';

export type PermissionAction =
  | 'view'
  | 'create'
  | 'edit'
  | 'update'
  | 'delete'
  | 'approve'
  | 'reject'
  | 'assign'
  | 'manage'
  | 'export'
  | 'configure'
  | 'verify'
  | 'publish'
  | 'archive'
  | 'restore'
  | 'details';

export interface PermissionMatrixSection {
  key: string;
  label: string;
  description: string;
  actions: PermissionAction[];
  legacyMap?: Partial<Record<PermissionAction, string[]>>;
}

export const PERMISSION_MATRIX_SECTIONS: PermissionMatrixSection[] = [
  {
    key: 'command_centre',
    label: 'Command Centre',
    description: 'Access workspace overview, announcements, notifications, and live status feeds.',
    actions: ['view'],
  },
  {
    key: 'members',
    label: 'Member, Application & Directory Details',
    description:
      'View member directory, inspect full member contact/history dropdown (members.details), review applications, approve/reject candidates, and export rosters.',
    actions: ['view', 'create', 'edit', 'update', 'delete', 'approve', 'reject', 'export', 'details'],
    legacyMap: {
      view: ['review_applications', 'manage_memberships'],
      edit: ['review_applications', 'manage_memberships'],
      update: ['manage_memberships'],
      approve: ['review_applications'],
      reject: ['review_applications'],
    },
  },
  {
    key: 'circulars',
    label: 'Application Circulars',
    description:
      'Create, open, close, cancel, or delete recruitment circulars (restricted by default to Super Admin and HR Head).',
    actions: ['view', 'create', 'edit', 'delete', 'publish', 'manage'],
  },
  {
    key: 'approvals',
    label: 'Centralized Approvals Hub',
    description: 'Inspect and process leave, extension, resignation, rejoining, and onboarding requests.',
    actions: ['view', 'approve', 'reject', 'manage'],
  },
  {
    key: 'departments',
    label: 'Department Control & Governance',
    description:
      'View department rosters and operations (creating, editing, archiving, or deleting departments is restricted to Super Admin).',
    actions: ['view', 'create', 'edit', 'update', 'delete', 'manage', 'archive', 'restore'],
    legacyMap: {
      edit: ['manage_departments'],
    },
  },
  {
    key: 'attendance',
    label: 'Attendance & Participation',
    description: 'View attendance records, record meeting/event attendance, adjust records, and export logs.',
    actions: ['view', 'create', 'edit', 'update', 'delete', 'export'],
  },
  {
    key: 'contributions',
    label: 'Contributions & Performance',
    description: 'View member contribution histories, record departmental contributions, and verify items.',
    actions: ['view', 'create', 'edit', 'delete', 'verify'],
  },
  {
    key: 'calendar',
    label: 'Organizational Calendar',
    description: 'View unified calendar and schedule departmental or organizational dates.',
    actions: ['view', 'create', 'edit', 'update', 'delete'],
  },
  {
    key: 'tasks',
    label: 'Task Management & Proof Verification',
    description:
      'View tasks, create/assign tasks, verify proof submissions (+1 credit), waive overdue penalties, or reverse deductions.',
    actions: ['view', 'create', 'edit', 'update', 'assign', 'verify', 'delete', 'export', 'archive'],
  },
  {
    key: 'leaderboard',
    label: 'Task Credit Leaderboard',
    description:
      'View organizational task credit rankings and perform authorized manual credit adjustments.',
    actions: ['view', 'edit', 'manage'],
  },
  {
    key: 'events',
    label: 'Event Operations & Check-In',
    description: 'View, create, publish events, manage ticket tiers, and verify QR attendee check-ins.',
    actions: ['view', 'create', 'edit', 'update', 'delete', 'publish', 'verify', 'manage', 'archive'],
    legacyMap: {
      view: ['manage_events'],
      create: ['manage_events'],
      edit: ['manage_events'],
      publish: ['manage_events'],
      verify: ['manage_events'],
    },
  },
  {
    key: 'guests',
    label: 'Guest & Customer Management',
    description:
      'Inspect guest/customer event orders, ticket statuses, and check-ins (view-only for HR; full edit for Super Admin).',
    actions: ['view', 'create', 'edit', 'manage', 'export'],
  },
  {
    key: 'finance',
    label: 'Finance & Payment Verification',
    description: 'Inspect payment receipts, verify/approve/reject orders, and reconcile verified payouts.',
    actions: ['view', 'create', 'edit', 'delete', 'verify', 'approve', 'reject', 'export'],
    legacyMap: {
      view: ['verify_payments'],
      edit: ['verify_payments'],
      verify: ['verify_payments'],
      approve: ['verify_payments'],
      reject: ['verify_payments'],
    },
  },
  {
    key: 'knowledge',
    label: 'Knowledge Base & Policy Acknowledgements',
    description: 'Access policies, create/publish versioned guidelines, and track member acknowledgements.',
    actions: ['view', 'create', 'edit', 'publish', 'delete', 'manage', 'archive'],
    legacyMap: {
      create: ['manage_documents'],
      edit: ['manage_documents'],
      delete: ['manage_documents'],
      publish: ['manage_documents'],
    },
  },
  {
    key: 'analytics',
    label: 'Performance Analytics',
    description: 'View real-time organizational, membership, attendance, task, event, and finance analytics.',
    actions: ['view', 'export'],
    legacyMap: {
      view: ['view_analytics'],
      export: ['view_analytics'],
    },
  },
  {
    key: 'support',
    label: 'Support Management',
    description: 'View support queue, submit requests, respond, and resolve tickets.',
    actions: ['view', 'create', 'edit', 'update', 'delete', 'manage'],
    legacyMap: {
      edit: ['manage_support'],
    },
  },
  {
    key: 'roles',
    label: 'Role & Access Control Governance',
    description: 'Protected Super Admin permission matrix, exceptions, temporary grants, and simulator.',
    actions: ['view', 'create', 'edit', 'update', 'delete', 'manage', 'configure'],
  },
  {
    key: 'audit',
    label: 'Audit Logs & Retention',
    description: 'Inspect immutable organizational security/operational audit logs and configure retention.',
    actions: ['view', 'export', 'delete', 'configure'],
  },
  {
    key: 'settings',
    label: 'Platform Settings & Reminders',
    description: 'Inspect and configure organization policies, reminder intervals, and payment instructions.',
    actions: ['view', 'edit', 'update', 'manage', 'configure'],
  },
];

// Permissions that ONLY the verified Super Admin may exercise regardless of department or custom role grants
export const SUPER_ADMIN_ONLY_PERMISSIONS = new Set<string>([
  'roles.create',
  'roles.edit',
  'roles.update',
  'roles.delete',
  'roles.manage',
  'roles.configure',
  'departments.create',
  'departments.edit',
  'departments.update',
  'departments.delete',
  'departments.manage',
  'departments.archive',
  'departments.restore',
  'settings.edit',
  'settings.update',
  'settings.manage',
  'settings.configure',
  'audit.delete',
  'audit.configure',
]);

export const OFFICIAL_DEPARTMENT_SLUGS = [
  'research-and-development',
  'hr-and-administration',
  'sponsors-and-partnerships',
  'marketing-and-promotion',
] as const;

export const OFFICIAL_DEPARTMENT_DEFAULTS: Record<string, string[]> = {
  // Strictly view-focused + update own assigned tasks + view leaderboard; NO task create/assign, attendance create, member detail dropdown, or guest access
  'research-and-development': [
    'command_centre.view',
    'departments.view',
    'attendance.view',
    'contributions.view',
    'calendar.view',
    'tasks.view',
    'tasks.update',
    'leaderboard.view',
    'events.view',
    'knowledge.view',
    'analytics.view',
    'support.view',
    'support.create',
  ],
  // Broadest operational authority among departments, subordinate to Super Admin (read-only guest access; no Super Admin settings/roles/audit deletion/order edits)
  'hr-and-administration': [
    'command_centre.view',
    'members.view',
    'members.create',
    'members.edit',
    'members.update',
    'members.approve',
    'members.reject',
    'members.export',
    'members.details',
    'approvals.view',
    'approvals.approve',
    'approvals.reject',
    'departments.view',
    'attendance.view',
    'attendance.create',
    'attendance.edit',
    'attendance.update',
    'attendance.delete',
    'attendance.export',
    'contributions.view',
    'contributions.create',
    'contributions.edit',
    'contributions.delete',
    'contributions.verify',
    'calendar.view',
    'calendar.create',
    'calendar.edit',
    'tasks.view',
    'tasks.update',
    'tasks.export',
    'leaderboard.view',
    'events.view',
    'guests.view',
    'knowledge.view',
    'knowledge.create',
    'knowledge.edit',
    'knowledge.publish',
    'analytics.view',
    'analytics.export',
    'support.view',
    'support.create',
    'support.edit',
  ],
  'sponsors-and-partnerships': [
    'command_centre.view',
    'departments.view',
    'attendance.view',
    'contributions.view',
    'calendar.view',
    'tasks.view',
    'tasks.update',
    'leaderboard.view',
    'events.view',
    'knowledge.view',
    'analytics.view',
    'support.view',
    'support.create',
  ],
  'marketing-and-promotion': [
    'command_centre.view',
    'departments.view',
    'attendance.view',
    'contributions.view',
    'calendar.view',
    'tasks.view',
    'tasks.update',
    'leaderboard.view',
    'events.view',
    'knowledge.view',
    'knowledge.create',
    'analytics.view',
    'support.view',
    'support.create',
  ],
};

// Personal baseline defaults per system role.
// Department operational authorities flow from department_permissions / OFFICIAL_DEPARTMENT_DEFAULTS + assigned roles + explicit exceptions + temporary grants.
const BASE_ROLE_DEFAULTS: Record<UserRoleType, string[]> = {
  public_visitor: [],
  guest_customer: ['command_centre.view', 'events.view', 'calendar.view', 'support.view', 'support.create'],
  applicant: ['command_centre.view', 'events.view', 'calendar.view', 'support.view', 'support.create'],
  member: ['command_centre.view', 'events.view', 'calendar.view', 'support.view', 'support.create'],
  department_head: ['command_centre.view', 'events.view', 'calendar.view', 'support.view', 'support.create'],
  administrator: [
    'command_centre.view',
    'members.view',
    'members.edit',
    'members.update',
    'members.approve',
    'members.reject',
    'members.export',
    'members.details',
    'approvals.view',
    'approvals.approve',
    'approvals.reject',
    'departments.view',
    'attendance.view',
    'attendance.create',
    'attendance.edit',
    'attendance.update',
    'attendance.export',
    'contributions.view',
    'contributions.create',
    'contributions.edit',
    'contributions.verify',
    'calendar.view',
    'calendar.create',
    'calendar.edit',
    'calendar.delete',
    'tasks.view',
    'tasks.create',
    'tasks.edit',
    'tasks.update',
    'tasks.assign',
    'tasks.export',
    'events.view',
    'events.create',
    'events.edit',
    'events.publish',
    'events.verify',
    'events.manage',
    'guests.view',
    'finance.view',
    'finance.edit',
    'finance.verify',
    'finance.approve',
    'finance.reject',
    'finance.export',
    'knowledge.view',
    'knowledge.create',
    'knowledge.edit',
    'knowledge.publish',
    'knowledge.manage',
    'analytics.view',
    'analytics.export',
    'support.view',
    'support.edit',
    'review_applications',
    'manage_memberships',
    'manage_events',
    'verify_payments',
    'manage_documents',
    'manage_support',
    'view_analytics',
  ],
  super_admin: ['*'],
};

const UNPLACED_MEMBER_VIEW_BASELINE = [
  'command_centre.view',
  'departments.view',
  'attendance.view',
  'contributions.view',
  'calendar.view',
  'tasks.view',
  'tasks.update',
  'leaderboard.view',
  'events.view',
  'knowledge.view',
  'analytics.view',
  'support.view',
  'support.create',
];

const LEGACY_EXPANSION: Record<string, string[]> = {
  review_applications: ['members.view', 'members.edit', 'members.approve', 'members.reject'],
  manage_memberships: ['members.view', 'members.edit', 'members.update'],
  manage_departments: ['departments.view'],
  manage_events: ['events.view', 'events.create', 'events.edit', 'events.publish', 'events.verify', 'events.manage'],
  verify_payments: ['finance.view', 'finance.edit', 'finance.verify', 'finance.approve', 'finance.reject'],
  manage_documents: ['knowledge.view', 'knowledge.create', 'knowledge.edit', 'knowledge.publish', 'knowledge.manage'],
  manage_support: ['support.view', 'support.edit'],
  view_analytics: ['analytics.view', 'analytics.export'],
};

export function getAllPermissionCodes(): string[] {
  const codes: string[] = [];
  for (const sec of PERMISSION_MATRIX_SECTIONS) {
    for (const act of sec.actions) {
      codes.push(`${sec.key}.${act}`);
    }
  }
  return Array.from(new Set(codes));
}

export interface DepartmentContextInput {
  id: string;
  slug: string;
  name?: string;
}

export interface PermissionResolutionResult {
  effectivePermissions: string[];
  deniedPermissions: string[];
  sourcesByPermission: Record<string, string[]>;
}

export function resolveHierarchicalPermissions(params: {
  role: UserRoleType;
  accountStatus?: string;
  restrictionStatus?: string | null;
  membershipStatus?: string | null;
  departments?: DepartmentContextInput[];
  departmentPermissions?: Pick<DepartmentPermissionRecord, 'department_id' | 'permission_code' | 'effect'>[];
  directPermissions?: string[];
  assignedRoles?: {
    id?: string;
    name?: string;
    slug?: string;
    status: string;
    assignment_status?: string;
    expires_at?: string | null;
    permissions: string[];
  }[];
  userExceptions?: Pick<UserPermissionExceptionRecord, 'department_id' | 'permission_code' | 'effect' | 'reason'>[];
  temporaryGrants?: Pick<
    TemporaryPermissionGrantRecord,
    'id' | 'department_id' | 'permissions' | 'starts_at' | 'expires_at' | 'revoked_at' | 'reason'
  >[];
  now?: Date;
}): PermissionResolutionResult {
  const {
    role,
    accountStatus = 'active',
    restrictionStatus = 'normal',
    membershipStatus = null,
    departments = [],
    departmentPermissions = [],
    directPermissions = [],
    assignedRoles = [],
    userExceptions = [],
    temporaryGrants = [],
    now = new Date(),
  } = params;

  const sourcesByPermission: Record<string, string[]> = {};
  const recordSource = (code: string, source: string) => {
    if (!sourcesByPermission[code]) sourcesByPermission[code] = [];
    if (!sourcesByPermission[code].includes(source)) {
      sourcesByPermission[code].push(source);
    }
  };

  if (
    accountStatus === 'suspended' ||
    (restrictionStatus && restrictionStatus !== 'normal') ||
    role === 'public_visitor'
  ) {
    return { effectivePermissions: [], deniedPermissions: [], sourcesByPermission };
  }

  if (role === 'super_admin') {
    const all = [
      '*',
      ...getAllPermissionCodes(),
      'review_applications',
      'manage_memberships',
      'manage_departments',
      'manage_events',
      'verify_payments',
      'manage_documents',
      'manage_support',
      'view_analytics',
    ];
    for (const code of all) {
      recordSource(code, 'Global Super Admin Authority');
    }
    return {
      effectivePermissions: Array.from(new Set(all)),
      deniedPermissions: [],
      sourcesByPermission,
    };
  }

  const resolved = new Set<string>();
  const addGrantedCode = (code: string, sourceLabel: string) => {
    if (!code || code === '*' || SUPER_ADMIN_ONLY_PERMISSIONS.has(code)) return;
    resolved.add(code);
    recordSource(code, sourceLabel);
    const expanded = LEGACY_EXPANSION[code];
    if (expanded) {
      for (const item of expanded) {
        if (!SUPER_ADMIN_ONLY_PERMISSIONS.has(item)) {
          resolved.add(item);
          recordSource(item, `${sourceLabel} (legacy expansion)`);
        }
      }
    }
  };

  // Level 1 (base role baseline)
  for (const baseCode of BASE_ROLE_DEFAULTS[role] || []) {
    addGrantedCode(baseCode, `System Role (${role})`);
  }

  // If member/department_head has no department placement yet (and is not on leave/former), keep view-only baseline
  const isMemberLike = role === 'member' || role === 'department_head';
  const isOnLeaveOrFormer = ['on_leave', 'former_member', 'suspended', 'revoked', 'rejected'].includes(
    membershipStatus || ''
  );
  if (isMemberLike && departments.length === 0 && !isOnLeaveOrFormer) {
    for (const code of UNPLACED_MEMBER_VIEW_BASELINE) {
      addGrantedCode(code, 'General Member Baseline (Read-Only)');
    }
  }

  // Level 2: Department-Level Permissions (strictly excluded when on_leave or former_member)
  const deptEligible =
    !isOnLeaveOrFormer &&
    (!membershipStatus ||
      membershipStatus === 'active' ||
      membershipStatus === 'resignation_pending' ||
      role === 'administrator');

  if (deptEligible && departments.length > 0) {
    for (const dept of departments) {
      const dbRowsForDept = departmentPermissions.filter((dp) => dp.department_id === dept.id);
      if (dbRowsForDept.length > 0) {
        for (const dp of dbRowsForDept) {
          if (dp.effect === 'allow') {
            addGrantedCode(dp.permission_code, `Department Config (${dept.name || dept.slug})`);
          }
        }
      } else {
        const officialDefaults = OFFICIAL_DEPARTMENT_DEFAULTS[dept.slug];
        if (officialDefaults) {
          for (const code of officialDefaults) {
            addGrantedCode(code, `Department Default (${dept.name || dept.slug})`);
          }
        } else {
          for (const code of UNPLACED_MEMBER_VIEW_BASELINE) {
            addGrantedCode(code, `Custom Department Default (${dept.name || dept.slug})`);
          }
        }
      }
    }
  }

  // Level 3: Department-Specific & Custom Assigned Roles (only active & non-expired)
  const nowCheckMs = now.getTime();
  for (const r of assignedRoles) {
    const assignActive = !r.assignment_status || r.assignment_status === 'active';
    const notExpired = !r.expires_at || new Date(r.expires_at).getTime() > nowCheckMs;
    if (r.status === 'active' && assignActive && notExpired && Array.isArray(r.permissions)) {
      const label = `Assigned Role (${r.name || r.slug || 'Custom Role'})`;
      for (const p of r.permissions) {
        addGrantedCode(p, label);
      }
    }
  }

  // Direct legacy user_roles.granted_permissions
  for (const p of directPermissions) {
    addGrantedCode(p, 'Direct Role Grant');
  }

  // Level 4a: Explicit User-Level Allow Exceptions
  const userDeptIds = new Set(departments.map((d) => d.id));
  for (const exc of userExceptions) {
    if (exc.effect === 'allow' && (!exc.department_id || userDeptIds.has(exc.department_id))) {
      addGrantedCode(
        exc.permission_code,
        `User Exception Allow${exc.reason ? `: ${exc.reason}` : ''}`
      );
    }
  }

  // Level 5: Active Temporary Permission Grants (time-bounded & unrevoked)
  const nowMs = now.getTime();
  for (const grant of temporaryGrants) {
    if (grant.revoked_at) continue;
    const startMs = new Date(grant.starts_at).getTime();
    const expMs = new Date(grant.expires_at).getTime();
    if (Number.isNaN(startMs) || Number.isNaN(expMs)) continue;
    if (nowMs < startMs || nowMs > expMs) continue;
    if (grant.department_id && !userDeptIds.has(grant.department_id)) continue;

    for (const perm of grant.permissions || []) {
      addGrantedCode(
        perm,
        `Temporary Grant (expires ${grant.expires_at.slice(0, 10)}${grant.reason ? ` - ${grant.reason}` : ''})`
      );
    }
  }

  // Level 4b: Explicit User-Level Denial Overrides (STRICT PRECEDENCE over dept, role, allow & temp grants!)
  const deniedSet = new Set<string>();
  for (const exc of userExceptions) {
    if (exc.effect === 'deny' && (!exc.department_id || userDeptIds.has(exc.department_id))) {
      const code = exc.permission_code;
      deniedSet.add(code);
      resolved.delete(code);
      recordSource(code, `DENIED by User Exception${exc.reason ? `: ${exc.reason}` : ''}`);
      // Also strip legacy alias if an expanded code is explicitly denied
      for (const [legacyKey, modernList] of Object.entries(LEGACY_EXPANSION)) {
        if (modernList.includes(code)) {
          resolved.delete(legacyKey);
        }
      }
    }
  }

  // Re-ensure no Super Admin only permission leaks
  for (const restricted of SUPER_ADMIN_ONLY_PERMISSIONS) {
    resolved.delete(restricted);
  }

  return {
    effectivePermissions: Array.from(resolved),
    deniedPermissions: Array.from(deniedSet),
    sourcesByPermission,
  };
}

// Backwards-compatible wrapper used by existing callers
export function resolveEffectivePermissions(params: {
  role: UserRoleType;
  accountStatus?: string;
  membershipStatus?: string | null;
  departments?: DepartmentContextInput[];
  departmentPermissions?: Pick<DepartmentPermissionRecord, 'department_id' | 'permission_code' | 'effect'>[];
  directPermissions?: string[];
  assignedRoles?: { id?: string; name?: string; slug?: string; status: string; permissions: string[] }[];
  userExceptions?: Pick<UserPermissionExceptionRecord, 'department_id' | 'permission_code' | 'effect' | 'reason'>[];
  temporaryGrants?: Pick<
    TemporaryPermissionGrantRecord,
    'id' | 'department_id' | 'permissions' | 'starts_at' | 'expires_at' | 'revoked_at' | 'reason'
  >[];
}): string[] {
  return resolveHierarchicalPermissions(params).effectivePermissions;
}

export function hasEffectivePermission(
  role: UserRoleType,
  effectivePermissions: string[],
  required: string
): boolean {
  if (role === 'super_admin') return true;
  if (SUPER_ADMIN_ONLY_PERMISSIONS.has(required)) return false;
  if (effectivePermissions.includes('*') || effectivePermissions.includes(required)) return true;

  for (const [legacy, modernList] of Object.entries(LEGACY_EXPANSION)) {
    if (modernList.includes(required) && effectivePermissions.includes(legacy)) return true;
    if (legacy === required && modernList.some((m) => effectivePermissions.includes(m))) {
      return true;
    }
  }
  return false;
}

export function sanitizePermissionsForNonSuperAdmin(perms: string[]): string[] {
  return Array.from(new Set(perms.filter((p) => p !== '*' && !SUPER_ADMIN_ONLY_PERMISSIONS.has(p))));
}

export function canViewMemberDetailsDrawer(role: UserRoleType, permissions: string[]): boolean {
  if (role === 'super_admin') return true;
  return hasEffectivePermission(role, permissions, 'members.details');
}

export function canViewGuestDirectory(role: UserRoleType, permissions: string[]): boolean {
  if (role === 'super_admin') return true;
  return (
    hasEffectivePermission(role, permissions, 'guests.view') ||
    hasEffectivePermission(role, permissions, 'events.manage')
  );
}

export function canEditGuestRecords(role: UserRoleType, permissions: string[]): boolean {
  if (role === 'super_admin') return true;
  return hasEffectivePermission(role, permissions, 'guests.edit');
}

export interface TabAccessEntry {
  key: string;
  label: string;
  href: string;
  allowed: boolean;
  reason: string;
}

export function getTabAccessMap(role: UserRoleType, permissions: string[]): TabAccessEntry[] {
  const has = (code: string) => hasEffectivePermission(role, permissions, code);
  const isMemberOrAbove = ['member', 'department_head', 'administrator', 'super_admin'].includes(role);
  const isAdmin = role === 'administrator' || role === 'super_admin';
  const isSuper = role === 'super_admin';

  return [
    {
      key: 'command_centre',
      label: 'Command Centre',
      href: '/dashboard',
      allowed: true,
      reason: 'Authenticated workspace overview',
    },
    {
      key: 'id_card',
      label: 'Digital ORIVA ID',
      href: '/dashboard/id-card',
      allowed: isMemberOrAbove,
      reason: isMemberOrAbove ? 'Active member / leadership role' : 'Requires active membership role',
    },
    {
      key: 'departments_view',
      label: 'Departments Roster',
      href: '/dashboard/departments',
      allowed: has('departments.view'),
      reason: has('departments.view') ? 'Granted departments.view' : 'Requires departments.view',
    },
    {
      key: 'attendance',
      label: 'Attendance',
      href: '/dashboard/attendance',
      allowed: has('attendance.view'),
      reason: has('attendance.view') ? 'Granted attendance.view' : 'Requires attendance.view',
    },
    {
      key: 'contributions',
      label: 'Contributions',
      href: '/dashboard/contributions',
      allowed: has('contributions.view'),
      reason: has('contributions.view') ? 'Granted contributions.view' : 'Requires contributions.view',
    },
    {
      key: 'tasks',
      label: 'Tasks',
      href: '/dashboard/tasks',
      allowed: has('tasks.view'),
      reason: has('tasks.view') ? 'Granted tasks.view' : 'Requires tasks.view',
    },
    {
      key: 'leaderboard',
      label: 'Credit Leaderboard',
      href: '/dashboard/leaderboard',
      allowed: isMemberOrAbove && has('leaderboard.view'),
      reason:
        isMemberOrAbove && has('leaderboard.view')
          ? 'Granted leaderboard.view'
          : 'Requires organizational member role & leaderboard.view',
    },
    {
      key: 'knowledge',
      label: 'Knowledge Base',
      href: '/dashboard/knowledge',
      allowed: has('knowledge.view'),
      reason: has('knowledge.view') ? 'Granted knowledge.view' : 'Requires knowledge.view',
    },
    {
      key: 'analytics',
      label: 'Analytics',
      href: '/dashboard/analytics',
      allowed: has('analytics.view'),
      reason: has('analytics.view') ? 'Granted analytics.view' : 'Requires analytics.view',
    },
    {
      key: 'admin_overview',
      label: 'Admin Overview',
      href: '/admin',
      allowed: isAdmin,
      reason: isAdmin ? 'Administrator / Super Admin role' : 'Restricted to Administrator or Super Admin',
    },
    {
      key: 'approvals_hub',
      label: 'Approvals Hub',
      href: '/admin/approvals',
      allowed: isAdmin || has('approvals.view') || has('approvals.approve'),
      reason:
        isAdmin || has('approvals.view') || has('approvals.approve')
          ? 'Granted approvals.view / approvals.approve'
          : 'Requires approvals permission',
    },
    {
      key: 'users_access',
      label: 'Users & Access',
      href: '/admin/users',
      allowed: isSuper || has('roles.view') || has('members.view'),
      reason:
        isSuper || has('roles.view') || has('members.view')
          ? 'Granted roles.view or members.view'
          : 'Requires members.view or roles.view',
    },
    {
      key: 'role_management',
      label: 'Role & Permission Control',
      href: '/admin/roles',
      allowed: isSuper,
      reason: isSuper ? 'Global Super Admin Authority' : 'Strictly locked to Super Admin',
    },
    {
      key: 'applications',
      label: 'Applications',
      href: '/admin/applications',
      allowed: isAdmin || has('members.view'),
      reason: isAdmin || has('members.view') ? 'Granted members.view' : 'Requires members.view',
    },
    {
      key: 'dept_control',
      label: 'Dept. Control',
      href: '/admin/departments',
      allowed: isSuper || has('departments.view'),
      reason: isSuper || has('departments.view') ? 'Granted departments.view' : 'Requires departments.view',
    },
    {
      key: 'event_ops',
      label: 'Event Ops & Guests',
      href: '/admin/events',
      allowed: isAdmin || has('events.create') || has('events.edit') || has('events.manage') || has('guests.view'),
      reason:
        isAdmin || has('events.create') || has('events.edit') || has('events.manage') || has('guests.view')
          ? 'Granted Event Operations or Guest directory access'
          : 'Requires Event Operations or guests.view permission',
    },
    {
      key: 'payment_verification',
      label: 'Payment Verification',
      href: '/admin/payments',
      allowed: isAdmin || has('finance.view'),
      reason: isAdmin || has('finance.view') ? 'Granted finance.view' : 'Requires finance.view',
    },
    {
      key: 'document_control',
      label: 'Document Control',
      href: '/admin/documents',
      allowed: isAdmin || has('knowledge.create') || has('knowledge.edit'),
      reason:
        isAdmin || has('knowledge.create') || has('knowledge.edit')
          ? 'Granted knowledge.create / knowledge.edit'
          : 'Requires document creation/management permission',
    },
    {
      key: 'support_desk',
      label: 'Support Desk',
      href: '/admin/support',
      allowed: isAdmin || has('support.edit') || has('support.manage'),
      reason:
        isAdmin || has('support.edit') || has('support.manage')
          ? 'Granted support.edit'
          : 'Requires support moderation permission',
    },
    {
      key: 'audit_logs',
      label: 'Audit Logs',
      href: '/admin/audit-logs',
      allowed: isSuper || has('audit.view'),
      reason: isSuper || has('audit.view') ? 'Granted audit.view' : 'Requires Super Admin or audit.view',
    },
    {
      key: 'platform_settings',
      label: 'Platform Settings',
      href: '/admin/settings',
      allowed: isSuper || has('settings.view'),
      reason: isSuper || has('settings.view') ? 'Granted settings.view' : 'Requires Super Admin or settings.view',
    },
  ];
}

export function computePermissionDiff(before: string[], after: string[]) {
  const beforeSet = new Set(before);
  const afterSet = new Set(after);
  const added = Array.from(afterSet).filter((p) => !beforeSet.has(p)).sort();
  const removed = Array.from(beforeSet).filter((p) => !afterSet.has(p)).sort();
  return { added, removed };
}
