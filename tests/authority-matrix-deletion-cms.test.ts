import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canAccessAttendanceDepartment,
  canManageDepartmentScopedTask,
  resolveAttendanceAuthority,
  resolveTaskAuthority,
} from '../lib/workflows/department-authority';
import {
  computePermissionImpactPreview,
  hasEffectivePermission,
  resolveHierarchicalPermissions,
} from '../lib/permissions';
import {
  generateAnonymizedUserRef,
  hashEmailForTombstone,
} from '../lib/retention/account-deletion';
import {
  findReferencedMediaUrls,
  isNextImageSafeUrl,
  mergeWebsiteConfig,
  sanitizeCmsUrl,
  sanitizeMediaUrl,
  sanitizeSectionBlocks,
} from '../lib/cms/website-config';
import type { SiteCmsPageRecord } from '../lib/types';

function makeAuthHelper(effectivePermissions: string[], role: string) {
  return (code: string) =>
    role === 'super_admin' || hasEffectivePermission(role as 'member', effectivePermissions, code);
}

test('Attendance Authority: Super Admin & HR Head have global scope; R&D Head is scoped strictly to R&D', () => {
  const superScope = resolveAttendanceAuthority({
    role: 'super_admin',
    isHrHead: false,
    headedDepartmentIds: [],
    departmentMemberships: [],
    deniedPermissions: [],
    hasPermission: () => true,
  });
  assert.equal(superScope.isGlobalAuthority, true);
  assert.equal(canAccessAttendanceDepartment(superScope, 'dept-rd', 'create'), true);
  assert.equal(canAccessAttendanceDepartment(superScope, 'dept-sp', 'delete'), true);

  const hrHeadScope = resolveAttendanceAuthority({
    role: 'department_head',
    isHrHead: true,
    headedDepartmentIds: ['dept-hr'],
    departmentMemberships: [
      {
        id: 'dm-hr',
        department_id: 'dept-hr',
        role_title: 'HR Head',
        status: 'active',
        joined_at: '2026-01-01T00:00:00Z',
        department: { id: 'dept-hr', slug: 'hr-and-administration', name: 'HR and Administration' },
      },
    ],
    deniedPermissions: [],
    hasPermission: makeAuthHelper(['attendance.view', 'attendance.create', 'attendance.edit'], 'department_head'),
  });
  assert.equal(hrHeadScope.isGlobalAuthority, true);
  assert.equal(canAccessAttendanceDepartment(hrHeadScope, 'dept-rd', 'create'), true);
  assert.equal(canAccessAttendanceDepartment(hrHeadScope, 'dept-mk', 'edit'), true);

  const rdHeadScope = resolveAttendanceAuthority({
    role: 'department_head',
    isHrHead: false,
    headedDepartmentIds: ['dept-rd'],
    departmentMemberships: [
      {
        id: 'dm-rd',
        department_id: 'dept-rd',
        role_title: 'Department Head',
        status: 'active',
        joined_at: '2026-01-01T00:00:00Z',
        department: { id: 'dept-rd', slug: 'research-and-development', name: 'Research and Development' },
      },
    ],
    deniedPermissions: [],
    hasPermission: makeAuthHelper(['attendance.view', 'attendance.create', 'attendance.edit'], 'department_head'),
  });
  assert.equal(rdHeadScope.isGlobalAuthority, false);
  assert.equal(rdHeadScope.isDepartmentScopedHead, true);
  assert.equal(canAccessAttendanceDepartment(rdHeadScope, 'dept-rd', 'create'), true);
  assert.equal(canAccessAttendanceDepartment(rdHeadScope, 'dept-rd', 'edit'), true);
  assert.equal(canAccessAttendanceDepartment(rdHeadScope, 'dept-sp', 'create'), false);
  assert.equal(canAccessAttendanceDepartment(rdHeadScope, null, 'create'), false);

  // Explicit user denial revokes R&D Head's attendance.create
  const deniedRdHead = resolveAttendanceAuthority({
    role: 'department_head',
    isHrHead: false,
    headedDepartmentIds: ['dept-rd'],
    departmentMemberships: [],
    deniedPermissions: ['attendance.create'],
    hasPermission: makeAuthHelper(['attendance.view'], 'department_head'),
  });
  assert.equal(deniedRdHead.canCreate, false);
  assert.equal(canAccessAttendanceDepartment(deniedRdHead, 'dept-rd', 'create'), false);
});

test('Task Authority: Non-HR Department Head cannot manage other departments or verify proofs unless explicitly granted', () => {
  const rdHeadTasks = resolveTaskAuthority({
    role: 'department_head',
    isHrHead: false,
    headedDepartmentIds: ['dept-rd'],
    departmentMemberships: [
      {
        id: 'dm-rd',
        department_id: 'dept-rd',
        role_title: 'Department Head',
        status: 'active',
        joined_at: '2026-01-01T00:00:00Z',
        department: { id: 'dept-rd', slug: 'research-and-development', name: 'Research and Development' },
      },
    ],
    deniedPermissions: [],
    hasPermission: makeAuthHelper(['tasks.view', 'tasks.create', 'tasks.edit'], 'department_head'),
  });

  assert.equal(rdHeadTasks.isGlobalAuthority, false);
  assert.equal(rdHeadTasks.canCreate, true);
  assert.equal(rdHeadTasks.canVerifyProofs, false);
  assert.equal(canManageDepartmentScopedTask(rdHeadTasks, 'dept-rd'), true);
  assert.equal(canManageDepartmentScopedTask(rdHeadTasks, 'dept-sp'), false);
  assert.equal(canManageDepartmentScopedTask(rdHeadTasks, 'dept-rd', ['dept-rd', 'dept-sp']), false);

  // Explicit permission matrix grant enables proof verification for R&D Head
  const rdHeadWithVerify = resolveTaskAuthority({
    role: 'department_head',
    isHrHead: false,
    headedDepartmentIds: ['dept-rd'],
    departmentMemberships: [],
    deniedPermissions: [],
    hasPermission: makeAuthHelper(['tasks.view', 'tasks.create', 'tasks.verify'], 'department_head'),
  });
  assert.equal(rdHeadWithVerify.canVerifyProofs, true);
  assert.equal(rdHeadWithVerify.canVerifyGlobally, false);

  const hrHeadTasks = resolveTaskAuthority({
    role: 'department_head',
    isHrHead: true,
    headedDepartmentIds: ['dept-hr'],
    departmentMemberships: [],
    deniedPermissions: [],
    hasPermission: makeAuthHelper(['tasks.view', 'tasks.create', 'tasks.edit', 'tasks.verify'], 'department_head'),
  });
  assert.equal(hrHeadTasks.isGlobalAuthority, true);
  assert.equal(hrHeadTasks.canVerifyGlobally, true);
  assert.equal(canManageDepartmentScopedTask(hrHeadTasks, 'dept-mk'), true);
});

test('Hierarchical Permissions: Department Role overrides & on_leave stripping + impact preview', () => {
  const rdHeadDeptMatrix = resolveHierarchicalPermissions({
    role: 'department_head',
    membershipStatus: 'active',
    departments: [{ id: 'dept-rd', slug: 'research-and-development', name: 'Research and Development' }],
    headedDepartmentIds: ['dept-rd'],
    departmentRolePermissions: [
      { department_id: 'dept-rd', role_slug: 'department_head', permission_code: 'attendance.create', effect: 'allow' },
      { department_id: 'dept-rd', role_slug: 'department_head', permission_code: 'tasks.create', effect: 'allow' },
      { department_id: 'dept-rd', role_slug: 'department_head', permission_code: 'attendance.delete', effect: 'deny' },
    ],
  });
  assert.equal(rdHeadDeptMatrix.effectivePermissions.includes('attendance.create'), true);
  assert.equal(rdHeadDeptMatrix.effectivePermissions.includes('tasks.create'), true);

  const onLeave = resolveHierarchicalPermissions({
    role: 'department_head',
    membershipStatus: 'on_leave',
    departments: [{ id: 'dept-hr', slug: 'hr-and-administration', name: 'HR and Administration' }],
    headedDepartmentIds: ['dept-hr'],
  });
  assert.equal(onLeave.effectivePermissions.includes('attendance.create'), false);
  assert.equal(onLeave.effectivePermissions.includes('members.details'), false);

  const preview = computePermissionImpactPreview({
    role: 'member',
    beforePermissions: ['command_centre.view', 'tasks.view', 'attendance.view'],
    afterPermissions: ['command_centre.view', 'tasks.view', 'tasks.verify', 'guests.view'],
    affectedMemberCount: 4,
    targetLabel: 'R&D Coordinator',
  });
  assert.deepEqual(preview.addedPermissions, ['guests.view', 'tasks.verify']);
  assert.deepEqual(preview.removedPermissions, ['attendance.view']);
  assert.equal(preview.tabsAdded.includes('Event Ops & Guests'), true);
  assert.equal(preview.tabsRemoved.includes('Attendance'), true);
  assert.equal(preview.warnings.length >= 2, true);
});

test('Account Deletion Helpers: Deterministic anonymized refs & normalized email hashes', () => {
  const refA1 = generateAnonymizedUserRef('firebase-uid-alpha');
  const refA2 = generateAnonymizedUserRef('firebase-uid-alpha');
  const refB = generateAnonymizedUserRef('firebase-uid-beta');

  assert.equal(refA1, refA2);
  assert.notEqual(refA1, refB);
  assert.match(refA1, /^ANON-[0-9A-F]{10}$/);

  const h1 = hashEmailForTombstone('  Alice@ORIVA.org ');
  const h2 = hashEmailForTombstone('alice@oriva.org');
  assert.equal(h1, h2);
  assert.match(h1, /^[0-9a-f]{64}$/);
});

test('Website CMS Config: URL sanitization, safe blocks, merge defaults, and asset reference tracking', () => {
  assert.equal(sanitizeCmsUrl('javascript:alert(1)', '/'), '/');
  assert.equal(sanitizeCmsUrl('data:text/html,<script>alert(1)</script>', '/'), '/');
  assert.equal(sanitizeCmsUrl('//evil.example/phish', '/'), '/');
  assert.equal(sanitizeCmsUrl('/admin/users', '/'), '/');
  assert.equal(sanitizeCmsUrl('/dashboard/tasks', '/'), '/');
  assert.equal(sanitizeCmsUrl('/api/admin/website', '/'), '/');
  assert.equal(sanitizeCmsUrl('/membership?circular=2026', '/'), '/membership?circular=2026');
  assert.equal(sanitizeCmsUrl('https://oriva.org/summit', '/'), 'https://oriva.org/summit');

  assert.equal(sanitizeMediaUrl('javascript:void(0)'), '');
  assert.equal(sanitizeMediaUrl('/images/hero-oriva.jpg'), '/images/hero-oriva.jpg');
  assert.equal(isNextImageSafeUrl('/images/hero-oriva.jpg'), true);
  assert.equal(isNextImageSafeUrl('https://xyz.supabase.co/storage/v1/object/public/public-assets/banner.png'), true);
  assert.equal(isNextImageSafeUrl('https://cdn.example.com/photo.jpg'), false);

  const sanitizedBlocks = sanitizeSectionBlocks([
    {
      id: 'sec-1',
      type: 'rich_text',
      title: 'Annual Report',
      body: 'Summary body',
      imageUrl: 'javascript:alert(1)',
      ctaHref: '/admin/roles',
      visible: true,
    },
    {
      id: 'sec-bad',
      type: 'raw_html',
      title: 'Blocked',
      body: '<script>',
    },
  ]);
  assert.equal(sanitizedBlocks.length, 1);
  assert.equal(sanitizedBlocks[0].imageUrl, '');
  assert.equal(sanitizedBlocks[0].ctaHref, '/');

  const merged = mergeWebsiteConfig({
    hero: {
      headline: 'Updated ORIVA Headline',
      primaryCtaHref: '/admin/settings',
      heroImageUrl: 'https://abc.supabase.co/storage/v1/object/public/public-assets/hero.webp',
    },
    theme: {
      accentTone: 'terracotta_warm',
    },
  });
  assert.equal(merged.hero.headline, 'Updated ORIVA Headline');
  assert.equal(merged.hero.primaryCtaHref, '/membership');
  assert.equal(merged.theme.accentTone, 'terracotta_warm');

  const dummyPages: SiteCmsPageRecord[] = [
    {
      id: 'page-1',
      slug: 'summit-2026',
      title: 'Summit 2026',
      subtitle: 'Annual organizational forum',
      status: 'published',
      show_in_nav: true,
      nav_order: 1,
      is_system_page: false,
      seo: { metaTitle: 'Summit 2026', metaDescription: 'Annual summit' },
      sections: [
        {
          id: 'b1',
          type: 'image_callout',
          title: 'Keynote',
          body: 'Details',
          imageUrl: 'https://abc.supabase.co/storage/v1/object/public/public-assets/keynote.png',
          visible: true,
        },
      ],
      draft_sections: [],
      updated_at: '2026-12-12T00:00:00Z',
    },
  ];
  const refs = findReferencedMediaUrls(merged, dummyPages);
  assert.equal(refs.includes('https://abc.supabase.co/storage/v1/object/public/public-assets/hero.webp'), true);
  assert.equal(refs.includes('https://abc.supabase.co/storage/v1/object/public/public-assets/keynote.png'), true);
});
