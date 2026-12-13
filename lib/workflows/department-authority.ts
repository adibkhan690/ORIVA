import type { AuthenticatedContext } from '@/lib/auth/server-auth';

export interface AttendanceAuthorityScope {
  isGlobalAuthority: boolean;
  isDepartmentScopedHead: boolean;
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canExport: boolean;
  allowedDepartmentIds: string[];
}

export interface TaskAuthorityScope {
  isGlobalAuthority: boolean;
  isDepartmentScopedHead: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canVerifyProofs: boolean;
  canVerifyGlobally: boolean;
  canExtend: boolean;
  canExcuse: boolean;
  allowedDepartmentIds: string[];
}

export function isHrDepartmentMember(ctx: Pick<AuthenticatedContext, 'departmentMemberships'>): boolean {
  return ctx.departmentMemberships.some(
    (dm) => dm.department?.slug === 'hr-and-administration' && dm.status === 'active'
  );
}

export function resolveAttendanceAuthority(
  ctx: Pick<
    AuthenticatedContext,
    'role' | 'isHrHead' | 'headedDepartmentIds' | 'departmentMemberships' | 'deniedPermissions' | 'hasPermission'
  >
): AttendanceAuthorityScope {
  const isSuper = ctx.role === 'super_admin';
  const isAdmin = ctx.role === 'administrator';
  const isHrMember = isHrDepartmentMember(ctx);
  const deniedCreate = ctx.deniedPermissions.includes('attendance.create');
  const deniedEdit = ctx.deniedPermissions.includes('attendance.edit');
  const deniedDelete = ctx.deniedPermissions.includes('attendance.delete');

  const hasHrAttendanceRole =
    (isHrMember || ctx.isHrHead) &&
    (ctx.hasPermission('attendance.create') ||
      ctx.hasPermission('attendance.edit') ||
      ctx.hasPermission('attendance.update'));

  const isGlobalAuthority =
    isSuper || isAdmin || ctx.isHrHead || hasHrAttendanceRole;

  const isDepartmentScopedHead = !isGlobalAuthority && ctx.headedDepartmentIds.length > 0;

  const canCreate = isSuper
    ? true
    : isGlobalAuthority
      ? !deniedCreate && (ctx.isHrHead || ctx.hasPermission('attendance.create'))
      : isDepartmentScopedHead && !deniedCreate;

  const canEdit = isSuper
    ? true
    : isGlobalAuthority
      ? !deniedEdit && (ctx.isHrHead || ctx.hasPermission('attendance.edit') || ctx.hasPermission('attendance.update'))
      : isDepartmentScopedHead && !deniedEdit;

  const canDelete = isSuper
    ? true
    : !deniedDelete &&
      ctx.hasPermission('attendance.delete') &&
      (isGlobalAuthority || isDepartmentScopedHead);

  const canView =
    isSuper ||
    isGlobalAuthority ||
    isDepartmentScopedHead ||
    ctx.hasPermission('attendance.view');

  const canExport =
    isSuper ||
    ctx.hasPermission('attendance.export') ||
    isDepartmentScopedHead;

  const allowedDepartmentIds = isGlobalAuthority ? [] : ctx.headedDepartmentIds;

  return {
    isGlobalAuthority,
    isDepartmentScopedHead,
    canView,
    canCreate,
    canEdit,
    canDelete,
    canExport,
    allowedDepartmentIds,
  };
}

export function canAccessAttendanceDepartment(
  scope: AttendanceAuthorityScope,
  departmentId: string | null | undefined,
  mode: 'create' | 'edit' | 'delete' | 'view'
): boolean {
  if (scope.isGlobalAuthority) {
    if (mode === 'create') return scope.canCreate;
    if (mode === 'edit') return scope.canEdit;
    if (mode === 'delete') return scope.canDelete;
    return scope.canView;
  }

  if (scope.isDepartmentScopedHead) {
    if (!departmentId || !scope.allowedDepartmentIds.includes(departmentId)) {
      return false;
    }
    if (mode === 'create') return scope.canCreate;
    if (mode === 'edit') return scope.canEdit;
    if (mode === 'delete') return scope.canDelete;
    return scope.canView;
  }

  return false;
}

export function resolveTaskAuthority(
  ctx: Pick<
    AuthenticatedContext,
    'role' | 'isHrHead' | 'headedDepartmentIds' | 'departmentMemberships' | 'deniedPermissions' | 'hasPermission'
  >
): TaskAuthorityScope {
  const isSuper = ctx.role === 'super_admin';
  const isAdmin = ctx.role === 'administrator';
  const isHrMember = isHrDepartmentMember(ctx);

  const isGlobalAuthority =
    isSuper ||
    isAdmin ||
    (ctx.isHrHead && !ctx.deniedPermissions.includes('tasks.create')) ||
    (isHrMember && ctx.hasPermission('tasks.create'));

  const isDepartmentScopedHead =
    !isGlobalAuthority && ctx.headedDepartmentIds.length > 0;

  const canCreate = isSuper
    ? true
    : isGlobalAuthority
      ? !ctx.deniedPermissions.includes('tasks.create') &&
        (ctx.isHrHead || ctx.hasPermission('tasks.create'))
      : (isDepartmentScopedHead && !ctx.deniedPermissions.includes('tasks.create')) ||
        ctx.hasPermission('tasks.create');

  const canEdit = isSuper
    ? true
    : isGlobalAuthority
      ? !ctx.deniedPermissions.includes('tasks.edit') &&
        (ctx.isHrHead || ctx.hasPermission('tasks.edit'))
      : (isDepartmentScopedHead && !ctx.deniedPermissions.includes('tasks.edit')) ||
        ctx.hasPermission('tasks.edit');

  const canDelete = isSuper
    ? true
    : !ctx.deniedPermissions.includes('tasks.delete') &&
      ctx.hasPermission('tasks.delete') &&
      (isGlobalAuthority || isDepartmentScopedHead);

  const canVerifyGlobally =
    isSuper ||
    (ctx.isHrHead && !ctx.deniedPermissions.includes('tasks.verify')) ||
    (isGlobalAuthority && ctx.hasPermission('tasks.verify'));

  // Non-HR Dept Heads NEVER gain proof approval unless explicitly granted tasks.verify in the permission matrix
  const canVerifyProofs =
    canVerifyGlobally ||
    (isDepartmentScopedHead && !ctx.deniedPermissions.includes('tasks.verify') && ctx.hasPermission('tasks.verify'));

  const canExtend =
    canVerifyProofs ||
    (!ctx.deniedPermissions.includes('tasks.extend') && ctx.hasPermission('tasks.extend'));

  const canExcuse =
    canVerifyProofs ||
    (!ctx.deniedPermissions.includes('tasks.excuse') && ctx.hasPermission('tasks.excuse'));

  const activeMemberDepts = ctx.departmentMemberships
    .filter((dm) => dm.status === 'active')
    .map((dm) => dm.department_id);

  const allowedDepartmentIds = isGlobalAuthority
    ? []
    : ctx.headedDepartmentIds.length > 0
      ? ctx.headedDepartmentIds
      : activeMemberDepts;

  return {
    isGlobalAuthority,
    isDepartmentScopedHead,
    canCreate,
    canEdit,
    canDelete,
    canVerifyProofs,
    canVerifyGlobally,
    canExtend,
    canExcuse,
    allowedDepartmentIds,
  };
}

export function canManageDepartmentScopedTask(
  scope: TaskAuthorityScope,
  taskDepartmentId: string | null | undefined,
  taskTargetDepartmentIds?: string[] | null
): boolean {
  if (scope.isGlobalAuthority) return true;
  if (!scope.canCreate && !scope.canEdit) return false;
  const targetDepts =
    Array.isArray(taskTargetDepartmentIds) && taskTargetDepartmentIds.length > 0
      ? taskTargetDepartmentIds
      : taskDepartmentId
        ? [taskDepartmentId]
        : [];
  if (targetDepts.length === 0) return false;
  return targetDepts.every((deptId) => scope.allowedDepartmentIds.includes(deptId));
}
