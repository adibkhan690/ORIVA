import type { UserRoleType } from '@/lib/types';

export type PermissionAction =
  | 'view'
  | 'create'
  | 'edit'
  | 'delete'
  | 'approve'
  | 'reject'
  | 'export'
  | 'manage';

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
    label: 'Member & Application Management',
    description: 'View directory, review applications, approve/reject candidates, and export rosters.',
    actions: ['view', 'create', 'edit', 'delete', 'approve', 'reject', 'export'],
    legacyMap: {
      view: ['review_applications', 'manage_memberships'],
      edit: ['review_applications', 'manage_memberships'],
      approve: ['review_applications'],
      reject: ['review_applications'],
    },
  },
  {
    key: 'approvals',
    label: 'Centralized Approvals Hub',
    description: 'Inspect and process leave, extension, resignation, rejoining, and onboarding requests.',
    actions: ['view', 'approve', 'reject', 'manage'],
  },
  {
    key: 'departments',
    label: 'Department Management',
    description: 'View department rosters and operations (structural creation/edit/delete restricted to Super Admin).',
    actions: ['view', 'create', 'edit', 'delete', 'manage'],
    legacyMap: {
      edit: ['manage_departments'],
    },
  },
  {
    key: 'attendance',
    label: 'Attendance & Participation',
    description: 'View attendance records, record meeting/event attendance, adjust records, and export logs.',
    actions: ['view', 'create', 'edit', 'delete', 'export'],
  },
  {
    key: 'contributions',
    label: 'Contributions & Performance',
    description: 'View member contribution histories and record/verify departmental contributions.',
    actions: ['view', 'create', 'edit', 'delete'],
  },
  {
    key: 'calendar',
    label: 'Organizational Calendar',
    description: 'View unified calendar and schedule departmental or organizational dates.',
    actions: ['view', 'create', 'edit', 'delete'],
  },
  {
    key: 'tasks',
    label: 'Task Management',
    description: 'View tasks, assign across roles/departments, update statuses, and archive tasks.',
    actions: ['view', 'create', 'edit', 'delete', 'export'],
  },
  {
    key: 'events',
    label: 'Event Management',
    description: 'View, create, publish events, manage ticket tiers, and run QR check-ins.',
    actions: ['view', 'create', 'edit', 'delete', 'manage'],
    legacyMap: {
      view: ['manage_events'],
      create: ['manage_events'],
      edit: ['manage_events'],
    },
  },
  {
    key: 'finance',
    label: 'Finance & Payment Verification',
    description: 'Inspect payment receipts, approve or reject orders, and reconcile verified payouts.',
    actions: ['view', 'create', 'edit', 'delete', 'approve', 'reject', 'export'],
    legacyMap: {
      view: ['verify_payments'],
      edit: ['verify_payments'],
      approve: ['verify_payments'],
      reject: ['verify_payments'],
    },
  },
  {
    key: 'knowledge',
    label: 'Knowledge Base & Policy Acknowledgements',
    description: 'Access policies, publish versioned guidelines, and track member acknowledgements.',
    actions: ['view', 'create', 'edit', 'delete', 'manage'],
    legacyMap: {
      create: ['manage_documents'],
      edit: ['manage_documents'],
      delete: ['manage_documents'],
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
    actions: ['view', 'create', 'edit', 'delete'],
    legacyMap: {
      edit: ['manage_support'],
    },
  },
  {
    key: 'roles',
    label: 'Role & Access Management',
    description: 'Protected Super Admin permission matrix and user-role assignments.',
    actions: ['view', 'create', 'edit', 'delete', 'manage'],
  },
  {
    key: 'audit',
    label: 'Audit Logs',
    description: 'Inspect immutable organizational security and administrative audit logs.',
    actions: ['view', 'export'],
  },
  {
    key: 'settings',
    label: 'Platform Settings & Reminders',
    description: 'Inspect and configure organization policies, reminder intervals, and payment instructions.',
    actions: ['view', 'edit', 'manage'],
  },
];

// Permissions that ONLY the verified Super Admin may exercise regardless of custom roles
export const SUPER_ADMIN_ONLY_PERMISSIONS = new Set<string>([
  'roles.create',
  'roles.edit',
  'roles.delete',
  'roles.manage',
  'departments.create',
  'departments.edit',
  'departments.delete',
  'departments.manage',
  'settings.edit',
  'settings.manage',
]);

// Base defaults per system role
const BASE_ROLE_DEFAULTS: Record<UserRoleType, string[]> = {
  public_visitor: [],
  guest_customer: ['command_centre.view', 'events.view', 'calendar.view', 'support.view', 'support.create'],
  applicant: ['command_centre.view', 'events.view', 'calendar.view', 'support.view', 'support.create'],
  member: [
    'command_centre.view',
    'departments.view',
    'attendance.view',
    'contributions.view',
    'calendar.view',
    'tasks.view',
    'tasks.edit',
    'events.view',
    'knowledge.view',
    'analytics.view',
    'support.view',
    'support.create',
  ],
  department_head: [
    'command_centre.view',
    'departments.view',
    'attendance.view',
    'attendance.create',
    'attendance.edit',
    'attendance.export',
    'contributions.view',
    'contributions.create',
    'contributions.edit',
    'calendar.view',
    'calendar.create',
    'calendar.edit',
    'tasks.view',
    'tasks.create',
    'tasks.edit',
    'events.view',
    'knowledge.view',
    'knowledge.create',
    'knowledge.edit',
    'analytics.view',
    'analytics.export',
    'support.view',
    'support.create',
    'manage_documents',
    'view_analytics',
  ],
  administrator: [
    'command_centre.view',
    'members.view',
    'members.edit',
    'members.approve',
    'members.reject',
    'members.export',
    'approvals.view',
    'approvals.approve',
    'approvals.reject',
    'departments.view',
    'attendance.view',
    'attendance.create',
    'attendance.edit',
    'attendance.export',
    'contributions.view',
    'contributions.create',
    'contributions.edit',
    'calendar.view',
    'calendar.create',
    'calendar.edit',
    'calendar.delete',
    'tasks.view',
    'tasks.create',
    'tasks.edit',
    'tasks.export',
    'events.view',
    'events.create',
    'events.edit',
    'events.manage',
    'finance.view',
    'finance.edit',
    'finance.approve',
    'finance.reject',
    'finance.export',
    'knowledge.view',
    'knowledge.create',
    'knowledge.edit',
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

const LEGACY_EXPANSION: Record<string, string[]> = {
  review_applications: ['members.view', 'members.edit', 'members.approve', 'members.reject'],
  manage_memberships: ['members.view', 'members.edit'],
  manage_departments: ['departments.view'],
  manage_events: ['events.view', 'events.create', 'events.edit', 'events.manage'],
  verify_payments: ['finance.view', 'finance.edit', 'finance.approve', 'finance.reject'],
  manage_documents: ['knowledge.view', 'knowledge.create', 'knowledge.edit', 'knowledge.manage'],
  manage_support: ['support.view', 'support.edit'],
  view_analytics: ['analytics.view', 'analytics.export'],
};

export function resolveEffectivePermissions(params: {
  role: UserRoleType;
  directPermissions?: string[];
  assignedRoles?: { status: string; permissions: string[] }[];
}): string[] {
  const { role, directPermissions = [], assignedRoles = [] } = params;
  if (role === 'super_admin') {
    const all: string[] = ['*'];
    for (const sec of PERMISSION_MATRIX_SECTIONS) {
      for (const act of sec.actions) {
        all.push(`${sec.key}.${act}`);
      }
    }
    return Array.from(
      new Set([
        ...all,
        'review_applications',
        'manage_memberships',
        'manage_departments',
        'manage_events',
        'verify_payments',
        'manage_documents',
        'manage_support',
        'view_analytics',
      ])
    );
  }

  const resolved = new Set<string>(BASE_ROLE_DEFAULTS[role] || []);

  const addCode = (code: string) => {
    if (!code || SUPER_ADMIN_ONLY_PERMISSIONS.has(code)) return;
    resolved.add(code);
    const expanded = LEGACY_EXPANSION[code];
    if (expanded) {
      for (const item of expanded) {
        if (!SUPER_ADMIN_ONLY_PERMISSIONS.has(item)) resolved.add(item);
      }
    }
  };

  for (const p of directPermissions) {
    addCode(p);
  }

  for (const r of assignedRoles) {
    if (r.status === 'active' && Array.isArray(r.permissions)) {
      for (const p of r.permissions) {
        addCode(p);
      }
    }
  }

  return Array.from(resolved);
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
