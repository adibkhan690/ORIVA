'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Check, Edit3, Lock, Plus, Shield, Trash2 } from 'lucide-react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { StatusText } from '@/components/ui/status-text';
import type { PermissionMatrixSection } from '@/lib/permissions';
import type { CustomRoleRecord, Department } from '@/lib/types';

export default function AdminRolesPage() {
  const { authFetch, firebaseUser, role, loading: authLoading } = useAuth();
  const notify = useNotify();

  const [roles, setRoles] = useState<CustomRoleRecord[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [sections, setSections] = useState<PermissionMatrixSection[]>([]);
  const [protectedPerms, setProtectedPerms] = useState<Set<string>>(new Set());
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Editor state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<CustomRoleRecord | null>(null);
  const [roleName, setRoleName] = useState('');
  const [roleDesc, setRoleDesc] = useState('');
  const [roleDeptId, setRoleDeptId] = useState('');
  const [roleStatus, setRoleStatus] = useState<'active' | 'inactive'>('active');
  const [selectedPerms, setSelectedPerms] = useState<string[]>([]);

  const [confirmDelete, setConfirmDelete] = useState<CustomRoleRecord | null>(null);

  const isSuperAdmin = role === 'super_admin';

  const loadRoles = useCallback(async () => {
    try {
      const res = await authFetch('/api/roles');
      const data = await res.json();
      if (res.ok) {
        setRoles(data.roles || []);
        setDepartments(data.departments || []);
        setSections(data.sections || []);
        setProtectedPerms(new Set(data.superAdminOnlyPermissions || []));
        setMigrationRequired(Boolean(data.migrationRequired));
      } else {
        notify.error('Could not load roles', data.error || 'Please try again.');
      }
    } catch {
      notify.error('Connection error', 'Unable to fetch organizational roles.');
    } finally {
      setLoading(false);
    }
  }, [authFetch, notify]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && isSuperAdmin) {
      void Promise.resolve().then(() => loadRoles());
    }
  }, [firebaseUser, isSuperAdmin, loadRoles]);

  const openCreate = () => {
    setEditingRole(null);
    setRoleName('');
    setRoleDesc('');
    setRoleDeptId('');
    setRoleStatus('active');
    setSelectedPerms(['command_centre.view']);
    setEditorOpen(true);
  };

  const openEdit = (r: CustomRoleRecord) => {
    setEditingRole(r);
    setRoleName(r.name);
    setRoleDesc(r.description || '');
    setRoleDeptId(r.department_id || '');
    setRoleStatus(r.status || 'active');
    setSelectedPerms(r.permissions || []);
    setEditorOpen(true);
  };

  const togglePerm = (code: string) => {
    if (protectedPerms.has(code)) return;
    setSelectedPerms((prev) =>
      prev.includes(code) ? prev.filter((p) => p !== code) : [...prev, code]
    );
  };

  const handleSaveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await authFetch('/api/roles', {
        method: editingRole ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(editingRole ? { id: editingRole.id } : {}),
          name: roleName,
          description: roleDesc,
          departmentId: roleDeptId || null,
          status: roleStatus,
          permissions: selectedPerms,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Role update failed', data.error || 'Could not save role.');
        return;
      }
      notify.success(
        'Role permissions updated',
        `${roleName} has been ${editingRole ? 'updated' : 'created'} successfully.`
      );
      setEditorOpen(false);
      await loadRoles();
    } catch {
      notify.error('Network connection error', 'Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteRole = async () => {
    if (!confirmDelete) return;
    const res = await authFetch(`/api/roles?id=${encodeURIComponent(confirmDelete.id)}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (res.ok) {
      notify.success('Role removed', `${confirmDelete.name} was deleted.`);
      await loadRoles();
    } else {
      notify.warning('Cannot delete role', data.error || 'Deactivate this role instead.');
    }
  };

  return (
    <WorkspaceShell title="Role & Permission Matrix" breadcrumb="ORIVA / Admin / Roles">
      {!authLoading && !isSuperAdmin ? (
        <AccessDeniedPanel message="Custom role creation and permission matrix controls are restricted strictly to the Super Admin." />
      ) : loading && isSuperAdmin ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#E3D4B7] bg-[#FFFDF8]" />
      ) : (
        <div className="space-y-6">
          {migrationRequired && (
            <div className="rounded-xl border border-[#B45309]/40 bg-[#FFFBEB] px-5 py-4 text-xs text-[#92400E]">
              <strong>Database update pending:</strong> Run the latest ORIVA SQL update (0003) in
              Supabase SQL Editor to enable creating, saving, and assigning custom roles.
            </div>
          )}

          {/* Header Bar */}
          <div className="flex flex-col gap-4 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-[#8A112C]">
                <Shield className="h-4 w-4" />
                <span>Organizational Role Architecture</span>
              </div>
              <p className="mt-1 text-xs text-[#5E514F]">
                Define custom organizational roles with granular View, Create, Edit, and Delete
                permissions across ORIVA workspaces. Super Admin controls remain protected.
              </p>
            </div>
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Create Custom Role
            </button>
          </div>

          {/* Role Editor & Matrix */}
          {editorOpen && (
            <form
              onSubmit={handleSaveRole}
              className="rounded-xl border border-[#8A112C]/30 bg-[#FFFDF8] p-6 space-y-6"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-semibold text-[#1E1617]">
                  {editingRole ? `Edit Role: ${editingRole.name}` : 'Create Organizational Role'}
                </h2>
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="text-xs font-medium text-[#5E514F] hover:text-[#1E1617]"
                >
                  Close
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-[#1E1617] mb-1">
                    Role Name *
                  </label>
                  <input
                    required
                    value={roleName}
                    onChange={(e) => setRoleName(e.target.value)}
                    placeholder="e.g. Regional Program Lead"
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm text-[#1E1617]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#1E1617] mb-1">
                    Department Association (Optional)
                  </label>
                  <select
                    value={roleDeptId}
                    onChange={(e) => setRoleDeptId(e.target.value)}
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                  >
                    <option value="">Organization-Wide</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#1E1617] mb-1">Status</label>
                  <select
                    value={roleStatus}
                    onChange={(e) => setRoleStatus(e.target.value as 'active' | 'inactive')}
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#1E1617] mb-1">
                  Description
                </label>
                <input
                  value={roleDesc}
                  onChange={(e) => setRoleDesc(e.target.value)}
                  placeholder="Describe the responsibilities and authority scope of this role..."
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm text-[#1E1617]"
                />
              </div>

              {/* Permission Matrix */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-semibold text-[#1E1617]">
                    Permission Matrix
                  </h3>
                  <span className="inline-flex items-center gap-1 text-[11px] text-[#5E514F]">
                    <Lock className="h-3 w-3 text-[#8A112C]" />
                    Locked permissions remain reserved exclusively for Super Admin
                  </span>
                </div>
                <div className="overflow-x-auto rounded-xl border border-[#E3D4B7]">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E3D4B7] bg-[#FAF1DF] text-[#5E514F]">
                      <tr>
                        <th className="px-4 py-3 font-medium">Workspace Module</th>
                        <th className="px-3 py-3 text-center font-medium">View</th>
                        <th className="px-3 py-3 text-center font-medium">Create</th>
                        <th className="px-3 py-3 text-center font-medium">Edit</th>
                        <th className="px-3 py-3 text-center font-medium">Delete</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E3D4B7] bg-[#FFFDF8]">
                      {sections.map((sec) => (
                        <tr key={sec.key} className="hover:bg-[#FAF1DF]/50">
                          <td className="px-4 py-3">
                            <p className="font-medium text-[#1E1617]">{sec.label}</p>
                            <p className="text-[11px] text-[#5E514F]">{sec.description}</p>
                          </td>
                          {(['view', 'create', 'edit', 'delete'] as const).map((action) => {
                            const supported = sec.actions.includes(action);
                            const permCode = `${sec.key}.${action}`;
                            const isLocked = protectedPerms.has(permCode);
                            const checked = selectedPerms.includes(permCode);

                            return (
                              <td key={action} className="px-3 py-3 text-center">
                                {!supported ? (
                                  <span className="text-[#E3D4B7]">—</span>
                                ) : isLocked ? (
                                  <span
                                    title="Protected Super Admin permission"
                                    className="inline-flex items-center justify-center text-[#8A112C]/50"
                                  >
                                    <Lock className="h-3.5 w-3.5" />
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => togglePerm(permCode)}
                                    aria-label={`${sec.label} ${action}`}
                                    className={`inline-flex h-5 w-5 items-center justify-center rounded border transition-colors ${
                                      checked
                                        ? 'border-[#8A112C] bg-[#8A112C] text-[#FAF1DF]'
                                        : 'border-[#E3D4B7] bg-[#FAF1DF] text-transparent hover:border-[#8A112C]'
                                    }`}
                                  >
                                    <Check className="h-3 w-3" />
                                  </button>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="rounded-lg border border-[#E3D4B7] px-4 py-2 text-xs font-medium text-[#5E514F]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-[#8A112C] px-5 py-2 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
                >
                  {submitting ? 'Saving...' : editingRole ? 'Save Role Permissions' : 'Create Role'}
                </button>
              </div>
            </form>
          )}

          {/* Roles Table / Cards */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {roles.map((r) => (
              <div
                key={r.id}
                className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="font-display text-base font-semibold text-[#1E1617]">
                          {r.name}
                        </h3>
                        {r.is_protected && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#8A112C]">
                            <Lock className="h-3 w-3" /> Protected
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#5E514F]">
                        {r.department?.name ? `${r.department.name} · ` : 'Organization-Wide · '}
                        <span className="tabular-nums">{r.member_count ?? 0} assigned</span>
                      </p>
                    </div>
                    <StatusText status={r.status} />
                  </div>
                  <p className="text-xs text-[#5E514F] leading-relaxed">{r.description}</p>
                </div>

                <div className="flex items-center justify-between border-t border-[#E3D4B7] pt-3">
                  <span className="text-[11px] text-[#5E514F] tabular-nums">
                    {r.permissions?.includes('*')
                      ? 'Unrestricted Super Admin Authority'
                      : `${r.permissions?.length || 0} permission scopes`}
                  </span>
                  {!r.is_protected && (
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => openEdit(r)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#8A112C] hover:underline"
                      >
                        <Edit3 className="h-3 w-3" />
                        Configure
                      </button>
                      {!r.is_system && (
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(r)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#B91C1C] hover:underline"
                        >
                          <Trash2 className="h-3 w-3" />
                          Delete
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {confirmDelete && (
        <ConfirmDialog
          open={Boolean(confirmDelete)}
          title={`Delete Role: ${confirmDelete.name}`}
          description="Are you sure you want to delete this custom role? Roles with active user assignments must be unassigned or set to Inactive first."
          confirmLabel="Delete Role"
          variant="danger"
          onConfirm={handleDeleteRole}
          onClose={() => setConfirmDelete(null)}
        />
      )}
    </WorkspaceShell>
  );
}
