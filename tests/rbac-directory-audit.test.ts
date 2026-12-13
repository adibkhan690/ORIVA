import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isAuditLogEligibleForCleanup,
  normalizeRetentionPolicy,
} from '../lib/audit/retention';
import { classifyAuditEvent } from '../lib/auth/server-auth';
import {
  buildOrderedDepartmentMembers,
  paginateItems,
  rankDepartmentMember,
} from '../lib/department-directory';
import {
  canEditGuestRecords,
  canViewGuestDirectory,
  canViewMemberDetailsDrawer,
  getTabAccessMap,
  hasEffectivePermission,
  resolveHierarchicalPermissions,
} from '../lib/permissions';

test('Permission Hierarchy: R&D least privilege vs HR broader operational authority', () => {
  const rd = resolveHierarchicalPermissions({
    role: 'member',
    membershipStatus: 'active',
    departments: [{ id: 'dept-rd', slug: 'research-and-development', name: 'Research and Development' }],
  });

  assert.equal(hasEffectivePermission('member', rd.effectivePermissions, 'tasks.view'), true);
  assert.equal(hasEffectivePermission('member', rd.effectivePermissions, 'tasks.update'), true);
  assert.equal(hasEffectivePermission('member', rd.effectivePermissions, 'tasks.create'), false);
  assert.equal(hasEffectivePermission('member', rd.effectivePermissions, 'attendance.create'), false);
  assert.equal(canViewMemberDetailsDrawer('member', rd.effectivePermissions), false);
  assert.equal(canViewGuestDirectory('member', rd.effectivePermissions), false);

  const hr = resolveHierarchicalPermissions({
    role: 'member',
    membershipStatus: 'active',
    departments: [{ id: 'dept-hr', slug: 'hr-and-administration', name: 'HR and Administration' }],
  });

  assert.equal(canViewMemberDetailsDrawer('member', hr.effectivePermissions), true);
  assert.equal(canViewGuestDirectory('member', hr.effectivePermissions), true);
  assert.equal(canEditGuestRecords('member', hr.effectivePermissions), false);
  assert.equal(hasEffectivePermission('member', hr.effectivePermissions, 'attendance.create'), true);
  assert.equal(hasEffectivePermission('member', hr.effectivePermissions, 'contributions.create'), true);
  assert.equal(hasEffectivePermission('member', hr.effectivePermissions, 'tasks.create'), false);
  assert.equal(hasEffectivePermission('member', hr.effectivePermissions, 'approvals.approve'), true);
  // Subordinate to Super Admin: HR never receives Super Admin-only governance powers
  assert.equal(hasEffectivePermission('member', hr.effectivePermissions, 'roles.manage'), false);
  assert.equal(hasEffectivePermission('member', hr.effectivePermissions, 'settings.edit'), false);
  assert.equal(hasEffectivePermission('member', hr.effectivePermissions, 'departments.create'), false);
  assert.equal(hasEffectivePermission('member', hr.effectivePermissions, 'audit.delete'), false);
});

test('Permission Hierarchy: Explicit user deny overrides department, role, allow, and temp grant', () => {
  const now = new Date('2026-12-10T12:00:00Z');
  const res = resolveHierarchicalPermissions({
    role: 'member',
    membershipStatus: 'active',
    departments: [{ id: 'dept-hr', slug: 'hr-and-administration', name: 'HR' }],
    assignedRoles: [
      {
        id: 'role-1',
        name: 'Lead',
        slug: 'lead',
        status: 'active',
        permissions: ['members.details', 'guests.edit'],
      },
    ],
    temporaryGrants: [
      {
        id: 'tg-1',
        department_id: null,
        permissions: ['members.details', 'events.create', 'roles.manage'],
        starts_at: '2026-12-09T00:00:00Z',
        expires_at: '2026-12-12T00:00:00Z',
        revoked_at: null,
        reason: 'Temporary coverage',
      },
    ],
    userExceptions: [
      {
        department_id: null,
        permission_code: 'members.details',
        effect: 'deny',
        reason: 'Explicit restriction',
      },
    ],
    now,
  });

  assert.equal(res.deniedPermissions.includes('members.details'), true);
  assert.equal(hasEffectivePermission('member', res.effectivePermissions, 'members.details'), false);
  assert.equal(hasEffectivePermission('member', res.effectivePermissions, 'events.create'), true);
  assert.equal(hasEffectivePermission('member', res.effectivePermissions, 'guests.edit'), true);
  // Super Admin lock still rejects roles.manage even inside a temporary grant
  assert.equal(hasEffectivePermission('member', res.effectivePermissions, 'roles.manage'), false);
});

test('Permission Hierarchy: Expired or revoked temporary grants and suspended accounts grant zero access', () => {
  const now = new Date('2026-12-10T12:00:00Z');
  const expiredOrRevoked = resolveHierarchicalPermissions({
    role: 'member',
    membershipStatus: 'active',
    departments: [{ id: 'dept-rd', slug: 'research-and-development' }],
    temporaryGrants: [
      {
        id: 'tg-expired',
        department_id: null,
        permissions: ['events.create'],
        starts_at: '2026-12-01T00:00:00Z',
        expires_at: '2026-12-05T00:00:00Z',
        revoked_at: null,
        reason: 'Expired',
      },
      {
        id: 'tg-revoked',
        department_id: null,
        permissions: ['finance.view'],
        starts_at: '2026-12-09T00:00:00Z',
        expires_at: '2026-12-20T00:00:00Z',
        revoked_at: '2026-12-10T08:00:00Z',
        reason: 'Revoked early',
      },
    ],
    now,
  });

  assert.equal(hasEffectivePermission('member', expiredOrRevoked.effectivePermissions, 'events.create'), false);
  assert.equal(hasEffectivePermission('member', expiredOrRevoked.effectivePermissions, 'finance.view'), false);

  const suspended = resolveHierarchicalPermissions({
    role: 'administrator',
    accountStatus: 'suspended',
    membershipStatus: 'active',
    departments: [{ id: 'dept-hr', slug: 'hr-and-administration' }],
    now,
  });
  assert.equal(suspended.effectivePermissions.length, 0);
});

test('Tab Access Map locks /admin/roles strictly to Super Admin', () => {
  const hrTabs = getTabAccessMap('administrator', ['members.view', 'members.details', 'departments.view', 'guests.view']);
  const rolesTabHr = hrTabs.find((t) => t.key === 'role_management');
  const eventOpsHr = hrTabs.find((t) => t.key === 'event_ops');
  assert.equal(rolesTabHr?.allowed, false);
  assert.equal(eventOpsHr?.allowed, true);

  const saTabs = getTabAccessMap('super_admin', ['*']);
  assert.equal(saTabs.every((t) => t.allowed), true);
});

test('Department Directory: Role hierarchy ranking, deduplication, guest exclusion, PII masking & pagination', () => {
  assert.equal(
    rankDepartmentMember({
      userId: 'u1',
      departmentHeadUserId: 'u1',
      roleTitle: 'Member',
      membershipStatus: 'active',
    }).rank,
    1
  );
  assert.equal(
    rankDepartmentMember({
      userId: 'u2',
      departmentHeadUserId: 'u1',
      roleTitle: 'Deputy Head',
      membershipStatus: 'active',
    }).rank,
    2
  );
  assert.equal(
    rankDepartmentMember({
      userId: 'u3',
      departmentHeadUserId: 'u1',
      roleTitle: 'Research Coordinator',
      membershipStatus: 'active',
    }).rank,
    3
  );

  const built = buildOrderedDepartmentMembers({
    departmentHeadUserId: 'u-head',
    statusFilter: 'active',
    canInspectDetails: false,
    rows: [
      {
        id: 'dm-1',
        department_id: 'd1',
        user_id: 'u-member',
        role_title: 'Research Analyst',
        joined_at: '2026-01-10T00:00:00Z',
        membership_status: 'active',
        profile: {
          id: 'u-member',
          full_name: 'Zara Member',
          organization_title: 'Analyst',
          email: 'zara@example.com',
          whatsapp_normalized: '+15551112222',
        },
      },
      {
        id: 'dm-2',
        department_id: 'd1',
        user_id: 'u-head',
        role_title: 'Department Head',
        joined_at: '2025-05-01T00:00:00Z',
        membership_status: 'active',
        profile: {
          id: 'u-head',
          full_name: 'Amina Head',
          organization_title: 'Head',
          email: 'amina@example.com',
        },
      },
      // Duplicate row for same user should be deduplicated
      {
        id: 'dm-dup',
        department_id: 'd1',
        user_id: 'u-head',
        role_title: 'Member',
        joined_at: '2025-05-01T00:00:00Z',
        membership_status: 'active',
        profile: {
          id: 'u-head',
          full_name: 'Amina Head',
          organization_title: 'Head',
          email: 'amina@example.com',
        },
      },
      {
        id: 'dm-guest',
        department_id: 'd1',
        user_id: 'u-guest',
        role_title: 'Guest',
        joined_at: '2026-02-01T00:00:00Z',
        system_role: 'guest_customer',
        membership_status: 'active',
        profile: {
          id: 'u-guest',
          full_name: 'External Guest',
          organization_title: 'Guest',
          email: 'guest@example.com',
        },
      },
      {
        id: 'dm-leave',
        department_id: 'd1',
        user_id: 'u-leave',
        role_title: 'Coordinator',
        joined_at: '2025-09-01T00:00:00Z',
        membership_status: 'on_leave',
        profile: {
          id: 'u-leave',
          full_name: 'Omar Leave',
          organization_title: 'Coordinator',
          email: 'omar@example.com',
        },
      },
    ],
  });

  assert.equal(built.counts.total, 3); // guest excluded, duplicate removed
  assert.equal(built.items.length, 2); // activeMembers only under statusFilter='active'
  assert.equal(built.items[0].user_id, 'u-head');
  assert.equal(built.items[1].user_id, 'u-member');
  assert.equal(built.onLeaveMembers.length, 1);
  // Unauthorized viewer gets zero PII contact fields
  assert.equal(built.items[0].profile.email, undefined);
  assert.equal(built.items[1].profile.whatsapp_normalized, undefined);

  const page1 = paginateItems(['a', 'b', 'c', 'd', 'e'], 1, 2);
  assert.deepEqual(page1.items, ['a', 'b']);
  assert.equal(page1.totalPages, 3);
  const page3 = paginateItems(['a', 'b', 'c', 'd', 'e'], 99, 2);
  assert.equal(page3.page, 3);
  assert.deepEqual(page3.items, ['e']);
});

test('Audit Classification & Retention Cleanup Protection Rules', () => {
  const op = classifyAuditEvent({ action: 'task_status_updated', entityType: 'tasks' });
  assert.equal(op.logCategory, 'operational');
  assert.equal(op.isFinancialProtected, false);

  const sec = classifyAuditEvent({
    action: 'department_permissions_updated',
    entityType: 'department_permissions',
  });
  assert.equal(sec.logCategory, 'security');

  const fin = classifyAuditEvent({ action: 'payment_verified', entityType: 'payments' });
  assert.equal(fin.logCategory, 'security');
  assert.equal(fin.isFinancialProtected, true);

  const cutoff = '2026-12-03T00:00:00Z';

  // Eligible old operational log
  assert.equal(
    isAuditLogEligibleForCleanup(
      {
        id: '1',
        action: 'task_viewed',
        entity_type: 'tasks',
        log_category: 'operational',
        is_financial_protected: false,
        under_investigation: false,
        created_at: '2026-11-20T00:00:00Z',
      },
      cutoff
    ),
    true
  );

  // Recent operational log -> protected
  assert.equal(
    isAuditLogEligibleForCleanup(
      {
        id: '2',
        action: 'task_viewed',
        entity_type: 'tasks',
        log_category: 'operational',
        is_financial_protected: false,
        under_investigation: false,
        created_at: '2026-12-09T00:00:00Z',
      },
      cutoff
    ),
    false
  );

  // Security log -> NEVER auto-purged by operational cleanup
  assert.equal(
    isAuditLogEligibleForCleanup(
      {
        id: '3',
        action: 'unauthorized_access_attempt',
        entity_type: 'security',
        log_category: 'security',
        is_financial_protected: false,
        under_investigation: false,
        created_at: '2025-01-01T00:00:00Z',
      },
      cutoff
    ),
    false
  );

  // Financial log -> NEVER auto-purged
  assert.equal(
    isAuditLogEligibleForCleanup(
      {
        id: '4',
        action: 'order_created',
        entity_type: 'orders',
        log_category: 'operational',
        is_financial_protected: true,
        under_investigation: false,
        created_at: '2025-01-01T00:00:00Z',
      },
      cutoff
    ),
    false
  );

  // Under Investigation log -> NEVER auto-purged
  assert.equal(
    isAuditLogEligibleForCleanup(
      {
        id: '5',
        action: 'task_viewed',
        entity_type: 'tasks',
        log_category: 'operational',
        is_financial_protected: false,
        under_investigation: true,
        created_at: '2025-01-01T00:00:00Z',
      },
      cutoff
    ),
    false
  );

  const policy = normalizeRetentionPolicy({ operationalRetentionDays: 0, securityRetentionDays: 10 });
  assert.equal(policy.operationalRetentionDays, 7);
  assert.equal(policy.securityRetentionDays, 90);
});
