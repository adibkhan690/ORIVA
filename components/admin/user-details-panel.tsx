'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRightLeft,
  Ban,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Edit3,
  History,
  KeyRound,
  Lock,
  MailCheck,
  MailWarning,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { AutoResizeTextarea } from '@/components/ui/auto-resize-textarea';
import { StatusText } from '@/components/ui/status-text';
import { sendPasswordReset } from '@/lib/firebase/client';
import {
  ROLE_LABELS,
  type AccountRestrictionStatus,
  type UserRoleType,
} from '@/lib/types';

export interface MemberDetailsResponse {
  userId: string;
  personal: {
    fullName: string;
    displayName: string;
    avatarUrl: string;
    email: string;
    phone: string | null;
    dateOfBirth: string | null;
    bio: string;
    organizationTitle: string;
    privateFieldsMasked: boolean;
  };
  account: {
    firebaseUid: string;
    createdAt: string | null;
    updatedAt: string | null;
    lastSignInAt: string | null;
    authProviders: string[];
    firebaseDisabled: boolean | null;
    firebaseAdminAvailable: boolean;
    accountStatus: 'active' | 'suspended' | 'pending_verification';
    emailVerified: boolean;
    passwordStatus: 'configured' | 'external_provider_only' | 'unavailable';
    passwordStatusNote: string;
    restrictionStatus: AccountRestrictionStatus;
    restrictionReason: string;
    restrictionExpiresAt: string | null;
    accountClassification: string;
    isGuestCustomer: boolean;
    registrationSource: string;
  };
  organizational: {
    digitalIdCode: string | null;
    membershipId: string | null;
    membershipStatus: string | null;
    digitalIdStatus: string | null;
    tier: string | null;
    joinedAt: string | null;
    expiresAt: string | null;
    renewalEnabled: boolean | null;
    onHoldStartedAt: string | null;
    holdExpiresAt: string | null;
    retiredAt: string | null;
    primaryDepartment: {
      id: string;
      name: string;
      roleTitle: string;
      joinedAt: string;
    } | null;
    departments: {
      id: string;
      departmentId: string;
      name: string;
      slug: string;
      roleTitle: string;
      status: string;
      isPrimary: boolean;
      joinedAt: string;
    }[];
    headedDepartments: { id: string; name: string; slug: string }[];
    designation: string | null;
    primaryRole: UserRoleType;
    assignedRoles: {
      id: string;
      name: string;
      slug: string;
      status: string;
      departmentId: string | null;
    }[];
    membershipHistory: {
      id: string;
      previous_status: string | null;
      new_status: string;
      actor_email: string | null;
      reason: string | null;
      admin_note: string | null;
      created_at: string;
    }[];
  };
  permissions: {
    restricted: boolean;
    primaryRole: UserRoleType;
    effectivePermissions: string[];
    deniedPermissions: string[];
    permissionSources: Record<string, string[]>;
    directGrantedPermissions: string[];
    userExceptions: {
      id: string;
      permission_code: string;
      effect: 'allow' | 'deny' | string;
      reason: string | null;
      created_at: string;
    }[];
    temporaryGrants: {
      id: string;
      permission_code: string;
      reason?: string | null;
      starts_at?: string | null;
      expires_at?: string | null;
      status?: string;
    }[];
  };
  administrative: {
    registrationChannel: string;
    createdAt: string | null;
    lastAdminModifiedAt: string | null;
    lastAdminModifiedBy: string | null;
    currentAccountStatus: string;
    auditRestricted: boolean;
    auditHistory: {
      id: string;
      action: string;
      entity_type: string | null;
      actor_user_id: string | null;
      actor_email: string | null;
      outcome: string;
      metadata: Record<string, unknown>;
      created_at: string;
    }[];
    permissionChangeHistory: {
      id: string;
      target_type: string;
      actor_email: string | null;
      reason: string | null;
      created_at: string;
    }[];
  };
  capabilities: {
    canEditProfile: boolean;
    canEditOrgInfo: boolean;
    canChangeDepartment: boolean;
    canChangeRole: boolean;
    canManagePermissions: boolean;
    canResetPassword: boolean;
    canSuspend: boolean;
    canRestore: boolean;
    canViewAudit: boolean;
    canDelete: boolean;
  };
}

interface DepartmentOption {
  id: string;
  name: string;
  slug: string;
}

interface UserDetailsPanelProps {
  userId: string;
  details: MemberDetailsResponse | null;
  loading: boolean;
  error: string | null;
  departments: DepartmentOption[];
  onRefresh: () => void;
  onEditAccess: () => void;
  onOpenSuspend: () => void;
  onOpenDelete: () => void;
  onMutated: () => Promise<void> | void;
}

function formatDateTime(val?: string | null): string {
  if (!val) return 'Not recorded';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return 'Not recorded';
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDateOnly(val?: string | null): string {
  if (!val) return 'Not recorded';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function humanize(value?: string | null): string {
  if (!value) return '—';
  return value.replace(/[_-]+/g, ' ');
}

function getInitials(name?: string, email?: string): string {
  const source = (name || email || 'U').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function safeFormatMetaValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) return value.map((v) => String(v)).join(', ');
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

function DetailField({
  label,
  value,
  mono = false,
  masked = false,
}: {
  label: string;
  value: React.ReactNode;
  mono?: boolean;
  masked?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium uppercase tracking-wide text-[#665E59]">
        {label}
      </dt>
      <dd
        className={`mt-0.5 text-xs break-words ${
          masked ? 'italic text-[#665E59]' : 'text-[#282321]'
        } ${mono ? 'font-mono tabular-nums' : ''}`}
      >
        {value}
      </dd>
    </div>
  );
}

export function UserDetailsPanel({
  userId,
  details,
  loading,
  error,
  departments,
  onRefresh,
  onEditAccess,
  onOpenSuspend,
  onOpenDelete,
  onMutated,
}: UserDetailsPanelProps) {
  const { authFetch } = useAuth();
  const notify = useNotify();

  // Inline modals state
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [formFullName, setFormFullName] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formOrgTitle, setFormOrgTitle] = useState('');
  const [formBio, setFormBio] = useState('');
  const [formTier, setFormTier] = useState('');
  const [formReason, setFormReason] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState('');

  const [deptModalOpen, setDeptModalOpen] = useState(false);
  const [targetDeptId, setTargetDeptId] = useState('');
  const [deptRoleTitle, setDeptRoleTitle] = useState('Member');
  const [deptReason, setDeptReason] = useState('');
  const [deptSaving, setDeptSaving] = useState(false);
  const [deptError, setDeptError] = useState('');

  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetReason, setResetReason] = useState('');
  const [resetSaving, setResetSaving] = useState(false);
  const [resetError, setResetError] = useState('');

  const [activeTab, setActiveTab] = useState<'all' | 'history' | 'audit'>('all');

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (editModalOpen && !editSaving) setEditModalOpen(false);
      if (deptModalOpen && !deptSaving) setDeptModalOpen(false);
      if (resetModalOpen && !resetSaving) setResetModalOpen(false);
    };
    if (editModalOpen || deptModalOpen || resetModalOpen) {
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }
  }, [editModalOpen, editSaving, deptModalOpen, deptSaving, resetModalOpen, resetSaving]);

  const permissionGroups = useMemo(() => {
    if (!details || details.permissions.restricted) {
      return {
        inherited: [] as { code: string; sources: string[] }[],
        direct: [] as { code: string; sources: string[] }[],
        temporary: [] as { code: string; sources: string[] }[],
      };
    }

    const tempCodes = new Set(details.permissions.temporaryGrants.map((g) => g.permission_code));
    const directSet = new Set(details.permissions.directGrantedPermissions);
    const allowExceptionSet = new Set(
      details.permissions.userExceptions
        .filter((ex) => ex.effect === 'allow')
        .map((ex) => ex.permission_code)
    );

    const inherited: { code: string; sources: string[] }[] = [];
    const direct: { code: string; sources: string[] }[] = [];
    const temporary: { code: string; sources: string[] }[] = [];

    for (const code of details.permissions.effectivePermissions) {
      const sources = details.permissions.permissionSources[code] || [];
      const isTemp =
        tempCodes.has(code) || sources.some((s) => /temp|temporary/i.test(s));
      const isDirect =
        directSet.has(code) ||
        allowExceptionSet.has(code) ||
        sources.some((s) => /direct|exception|override/i.test(s));

      if (isTemp) {
        temporary.push({ code, sources });
      } else if (isDirect) {
        direct.push({ code, sources });
      } else {
        inherited.push({ code, sources });
      }
    }

    return { inherited, direct, temporary };
  }, [details]);

  const openEditProfileModal = () => {
    if (!details) return;
    setFormFullName(details.personal.fullName || '');
    setFormPhone(details.personal.phone || '');
    setFormOrgTitle(details.personal.organizationTitle || '');
    setFormBio(details.personal.bio || '');
    setFormTier(details.organizational.tier || '');
    setFormReason('');
    setEditError('');
    setEditModalOpen(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!details) return;
    if (formReason.trim().length < 5) {
      setEditError('Provide a clear administrative reason (at least 5 characters).');
      return;
    }

    const payload: Record<string, string> = { reason: formReason.trim() };
    if (formFullName.trim() !== (details.personal.fullName || '').trim()) {
      payload.fullName = formFullName.trim();
    }
    if (
      !details.personal.privateFieldsMasked &&
      formPhone.trim() !== (details.personal.phone || '').trim()
    ) {
      payload.phone = formPhone.trim();
    }
    if (formOrgTitle.trim() !== (details.personal.organizationTitle || '').trim()) {
      payload.organizationTitle = formOrgTitle.trim();
    }
    if (formBio.trim() !== (details.personal.bio || '').trim()) {
      payload.bio = formBio.trim();
    }
    if (
      details.organizational.membershipId &&
      formTier.trim() &&
      formTier.trim() !== (details.organizational.tier || '').trim()
    ) {
      payload.tier = formTier.trim();
    }

    if (Object.keys(payload).length <= 1) {
      setEditError('No changes detected. Update at least one field before saving.');
      return;
    }

    setEditSaving(true);
    setEditError('');
    try {
      const res = await authFetch(`/api/admin/users/${encodeURIComponent(userId)}/details`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setEditError(data.error || 'Could not update member profile.');
        return;
      }
      notify.success('Member profile updated', 'Changes saved and logged in the audit trail.');
      setEditModalOpen(false);
      await onMutated();
    } catch {
      setEditError('Network error while saving member profile.');
    } finally {
      setEditSaving(false);
    }
  };

  const openDepartmentModal = () => {
    if (!details) return;
    const currentId = details.organizational.primaryDepartment?.id || '';
    const fallback = departments.find((d) => d.id !== currentId)?.id || currentId || '';
    setTargetDeptId(fallback);
    setDeptRoleTitle(details.organizational.primaryDepartment?.roleTitle || 'Member');
    setDeptReason('');
    setDeptError('');
    setDeptModalOpen(true);
  };

  const handleSaveDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!details) return;
    if (!targetDeptId) {
      setDeptError('Select a target department.');
      return;
    }
    const currentDeptId = details.organizational.primaryDepartment?.id || null;
    if (currentDeptId && currentDeptId === targetDeptId) {
      setDeptError('Choose a different department to transfer this member.');
      return;
    }

    setDeptSaving(true);
    setDeptError('');
    try {
      const body = currentDeptId
        ? {
            action: 'transfer_member',
            fromDepartmentId: currentDeptId,
            toDepartmentId: targetDeptId,
            userId,
            roleTitle: deptRoleTitle.trim() || 'Member',
            transferReason: deptReason.trim() || 'Department transfer via User & Role Assignment',
          }
        : {
            action: 'add_member',
            departmentId: targetDeptId,
            userId,
            roleTitle: deptRoleTitle.trim() || 'Member',
          };

      const res = await authFetch('/api/admin/departments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setDeptError(data.error || 'Department assignment failed.');
        return;
      }
      notify.success(
        currentDeptId ? 'Member transferred' : 'Department assigned',
        'Organizational roster and member details have been refreshed.'
      );
      setDeptModalOpen(false);
      await onMutated();
    } catch {
      setDeptError('Network error while updating department assignment.');
    } finally {
      setDeptSaving(false);
    }
  };

  const openPasswordResetModal = () => {
    setResetReason('');
    setResetError('');
    setResetModalOpen(true);
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!details) return;
    if (resetReason.trim().length < 5) {
      setResetError('Enter a clear reason for initiating this password reset (min. 5 characters).');
      return;
    }

    setResetSaving(true);
    setResetError('');
    try {
      const res = await authFetch(
        `/api/admin/users/${encodeURIComponent(userId)}/password-reset`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: resetReason.trim() }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setResetError(data.error || 'Password reset request could not be authorized.');
        return;
      }

      if (data.mode === 'client_firebase_sdk' && data.email) {
        try {
          await sendPasswordReset(data.email);
          notify.success(
            'Password reset email sent',
            `Official Firebase password reset email dispatched to ${data.email}.`
          );
        } catch (fbErr) {
          setResetError(
            fbErr instanceof Error
              ? `Audit logged, but Firebase could not dispatch email: ${fbErr.message}`
              : 'Audit logged, but Firebase could not dispatch the reset email.'
          );
          return;
        }
      } else {
        notify.success(
          'Password reset email sent',
          data.message || `Reset instructions sent to ${details.personal.email}.`
        );
      }

      setResetModalOpen(false);
      await onMutated();
    } catch {
      setResetError('Network error while initiating password reset.');
    } finally {
      setResetSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4 p-5 bg-[#F8F4ED]/80 border-t border-[#DDD4C6]">
        <div className="flex items-center justify-between text-xs text-[#665E59]">
          <span className="inline-flex items-center gap-2 font-medium">
            <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#571C2C]" />
            Loading authorized member record...
          </span>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="h-32 oriva-skeleton rounded-lg border border-[#DDD4C6] bg-[#FFFCF7]" />
          <div className="h-32 oriva-skeleton rounded-lg border border-[#DDD4C6] bg-[#FFFCF7]" />
          <div className="h-28 oriva-skeleton rounded-lg border border-[#DDD4C6] bg-[#FFFCF7]" />
          <div className="h-28 oriva-skeleton rounded-lg border border-[#DDD4C6] bg-[#FFFCF7]" />
        </div>
      </div>
    );
  }

  if (error || !details) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#DDD4C6] bg-[#FBF2F1] px-5 py-4 text-xs text-[#9B2C2C]">
        <span className="inline-flex items-center gap-2 font-medium">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error || 'Member details could not be loaded.'}</span>
        </span>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#9B2C2C]/30 bg-[#FFFCF7] px-3 py-1.5 font-medium text-[#9B2C2C] hover:bg-[#F8F4ED]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </button>
      </div>
    );
  }

  const isRestricted =
    details.account.restrictionStatus !== 'normal' ||
    details.account.accountStatus === 'suspended';

  const passwordBadge =
    details.account.passwordStatus === 'configured'
      ? { label: 'Configured', tone: 'text-[#245C3E]' }
      : details.account.passwordStatus === 'external_provider_only'
        ? { label: 'External Provider Only', tone: 'text-[#82612E]' }
        : { label: 'Unavailable', tone: 'text-[#665E59]' };

  return (
    <div className="border-t border-[#DDD4C6] bg-[#F8F4ED]/90 p-4 sm:p-5 space-y-5">
      {/* Header & Authorized Action Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3 min-w-0">
          {details.personal.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={details.personal.avatarUrl}
              alt={details.personal.fullName || details.personal.email}
              referrerPolicy="no-referrer"
              className="h-12 w-12 rounded-full border border-[#DDD4C6] object-cover shrink-0 bg-[#F8F4ED]"
            />
          ) : (
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-[#571C2C]/20 bg-[#571C2C]/10 font-display text-sm font-semibold text-[#571C2C]">
              {getInitials(details.personal.fullName, details.personal.email)}
            </div>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-display text-sm font-semibold text-[#282321] truncate">
                {details.personal.fullName || 'Unnamed User'}
              </h3>
              <StatusText status={details.account.accountClassification} />
              {details.account.isGuestCustomer &&
                details.account.accountClassification !== 'guest_customer' && (
                  <span className="text-[11px] font-medium text-[#72283D]">
                    · Guest Customer
                  </span>
                )}
            </div>
            <p className="text-xs text-[#665E59] truncate">
              {details.personal.email}
              {details.organizational.digitalIdCode && (
                <span className="font-mono"> · {details.organizational.digitalIdCode}</span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-2.5 py-1.5 text-xs font-medium text-[#282321] hover:border-[#571C2C]/40"
            title="Refresh member record"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>

          {(details.capabilities.canEditProfile || details.capabilities.canEditOrgInfo) && (
            <button
              type="button"
              onClick={openEditProfileModal}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5 text-xs font-medium text-[#282321] hover:border-[#571C2C]/40"
            >
              <Edit3 className="h-3.5 w-3.5 text-[#571C2C]" />
              Edit Profile &amp; Org
            </button>
          )}

          {details.capabilities.canChangeDepartment && (
            <button
              type="button"
              onClick={openDepartmentModal}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5 text-xs font-medium text-[#282321] hover:border-[#571C2C]/40"
            >
              <ArrowRightLeft className="h-3.5 w-3.5 text-[#571C2C]" />
              {details.organizational.primaryDepartment ? 'Change Dept' : 'Assign Dept'}
            </button>
          )}

          {(details.capabilities.canChangeRole || details.capabilities.canManagePermissions) && (
            <button
              type="button"
              onClick={onEditAccess}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#571C2C] px-2.5 py-1.5 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F]"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Role &amp; Permissions
            </button>
          )}

          {details.capabilities.canResetPassword && (
            <button
              type="button"
              onClick={openPasswordResetModal}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-2.5 py-1.5 text-xs font-medium text-[#282321] hover:border-[#571C2C]/40"
            >
              <KeyRound className="h-3.5 w-3.5 text-[#82612E]" />
              Reset Password
            </button>
          )}

          {(details.capabilities.canSuspend || details.capabilities.canRestore) && (
            <button
              type="button"
              onClick={onOpenSuspend}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                isRestricted
                  ? 'border-[#245C3E]/40 bg-[#F2F7F4] text-[#245C3E] hover:bg-[#E7F1EB]'
                  : 'border-[#C5A36B]/60 bg-[#FFFCF7] text-[#82612E] hover:bg-[#FBF6EC]'
              }`}
            >
              <Ban className="h-3.5 w-3.5" />
              {isRestricted ? 'Restore Standing' : 'Suspend'}
            </button>
          )}

          {details.capabilities.canDelete && (
            <button
              type="button"
              onClick={onOpenDelete}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#9B2C2C]/30 bg-[#FBF2F1] px-2.5 py-1.5 text-xs font-medium text-[#9B2C2C] hover:bg-[#F6E4E2]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
          )}
        </div>
      </div>

      {/* Section Filter Switcher (compact for dense records) */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {(
          [
            ['all', 'All Member Details'],
            ['history', `Membership History (${details.organizational.membershipHistory.length})`],
            [
              'audit',
              details.administrative.auditRestricted
                ? 'Audit History (Restricted)'
                : `Audit History (${details.administrative.auditHistory.length})`,
            ],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveTab(key)}
            className={`rounded-lg border px-3 py-1.5 font-medium transition-colors ${
              activeTab === key
                ? 'border-[#571C2C] bg-[#571C2C] text-[#F8F4ED]'
                : 'border-[#DDD4C6] bg-[#FFFCF7] text-[#665E59] hover:text-[#282321]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {activeTab === 'all' && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {/* A. Personal Information */}
          <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-[#DDD4C6] pb-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-[#571C2C] flex items-center gap-1.5">
                <User className="h-3.5 w-3.5" />
                A. Personal Information
              </h4>
              {details.personal.privateFieldsMasked && (
                <span className="inline-flex items-center gap-1 text-[11px] text-[#665E59]">
                  <Lock className="h-3 w-3" /> Private fields masked
                </span>
              )}
            </div>
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <DetailField label="Full Name" value={details.personal.fullName || 'Not recorded'} />
              <DetailField
                label="Display Name"
                value={details.personal.displayName || 'Not recorded'}
              />
              <DetailField label="Email Address" value={details.personal.email || 'Not recorded'} />
              <DetailField
                label="Phone Number"
                masked={details.personal.privateFieldsMasked}
                value={
                  details.personal.privateFieldsMasked
                    ? 'Restricted to authorized HR / Super Admin'
                    : details.personal.phone || 'Not recorded'
                }
              />
              <DetailField
                label="Date of Birth"
                masked={details.personal.privateFieldsMasked}
                value={
                  details.personal.privateFieldsMasked
                    ? 'Restricted to authorized HR / Super Admin'
                    : formatDateOnly(details.personal.dateOfBirth)
                }
              />
              <DetailField
                label="Organizational Title"
                value={details.personal.organizationTitle || 'Not recorded'}
              />
              <div className="sm:col-span-2">
                <DetailField
                  label="Bio / Notes"
                  value={details.personal.bio || 'No biography recorded'}
                />
              </div>
            </dl>
          </section>

          {/* B. Account Information */}
          <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-[#DDD4C6] pb-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-[#571C2C] flex items-center gap-1.5">
                <Shield className="h-3.5 w-3.5" />
                B. Account Information
              </h4>
              <span className="inline-flex items-center gap-1 text-[11px] text-[#665E59]">
                <Lock className="h-3 w-3" /> Credentials never exposed
              </span>
            </div>
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <DetailField
                label="Firebase UID"
                mono
                value={details.account.firebaseUid}
              />
              <DetailField
                label="Account Created"
                value={formatDateTime(details.account.createdAt)}
              />
              <DetailField
                label="Last Sign-In"
                value={
                  details.account.lastSignInAt
                    ? formatDateTime(details.account.lastSignInAt)
                    : details.account.firebaseAdminAvailable
                      ? 'Never signed in'
                      : 'Unavailable (Admin SDK not configured)'
                }
              />
              <DetailField
                label="Last Profile Update"
                value={formatDateTime(details.account.updatedAt)}
              />
              <DetailField
                label="Authentication Provider"
                value={
                  details.account.authProviders.length > 0
                    ? details.account.authProviders.join(', ')
                    : details.account.firebaseAdminAvailable
                      ? 'Not reported'
                      : 'Unavailable (Admin SDK not configured)'
                }
              />
              <DetailField
                label="Account Activation"
                value={<StatusText status={details.account.accountStatus} />}
              />
              <DetailField
                label="Email Verification"
                value={
                  details.account.emailVerified ? (
                    <span className="inline-flex items-center gap-1 font-medium text-[#245C3E]">
                      <MailCheck className="h-3.5 w-3.5" /> Verified
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 font-medium text-[#82612E]">
                      <MailWarning className="h-3.5 w-3.5" /> Unverified
                    </span>
                  )
                }
              />
              <DetailField
                label="Password Status"
                value={
                  <span className="space-y-0.5 block">
                    <span className={`font-semibold ${passwordBadge.tone}`}>
                      {passwordBadge.label}
                    </span>
                    <span className="block text-[11px] text-[#665E59]">
                      {details.account.passwordStatusNote ||
                        'Managed exclusively by Firebase Authentication.'}
                    </span>
                  </span>
                }
              />
              <DetailField
                label="Restriction Status"
                value={<StatusText status={details.account.restrictionStatus} />}
              />
              <DetailField
                label="Registration Source"
                value={details.account.registrationSource}
              />
              {details.account.restrictionReason && (
                <div className="sm:col-span-2 rounded-lg border border-[#9B2C2C]/25 bg-[#FBF2F1] px-3 py-2 text-xs text-[#9B2C2C]">
                  <span className="font-semibold">Restriction Reason: </span>
                  {details.account.restrictionReason}
                  {details.account.restrictionExpiresAt && (
                    <span className="block text-[11px] mt-0.5 font-mono">
                      Scheduled lift: {formatDateTime(details.account.restrictionExpiresAt)}
                    </span>
                  )}
                </div>
              )}
            </dl>
          </section>

          {/* C. Organizational Information */}
          <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-[#DDD4C6] pb-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-[#571C2C] flex items-center gap-1.5">
                <Building2 className="h-3.5 w-3.5" />
                C. Organizational Information
              </h4>
            </div>
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <DetailField
                label="Digital ORIVA ID"
                mono
                value={details.organizational.digitalIdCode || 'Not issued'}
              />
              <DetailField
                label="Digital ID Status"
                value={
                  details.organizational.digitalIdStatus ? (
                    <StatusText status={details.organizational.digitalIdStatus} />
                  ) : (
                    'Not issued'
                  )
                }
              />
              <DetailField
                label="Membership ID"
                mono
                value={details.organizational.membershipId || 'No membership record'}
              />
              <DetailField
                label="Membership Status"
                value={
                  details.organizational.membershipStatus ? (
                    <StatusText status={details.organizational.membershipStatus} />
                  ) : (
                    'None'
                  )
                }
              />
              <DetailField
                label="Classification / Tier"
                value={
                  <span>
                    <span className="capitalize">
                      {humanize(details.account.accountClassification)}
                    </span>
                    {details.organizational.tier && (
                      <span className="text-[#665E59]"> · {details.organizational.tier}</span>
                    )}
                  </span>
                }
              />
              <DetailField
                label="Designation"
                value={details.organizational.designation || 'Not specified'}
              />
              <DetailField
                label="Organizational Role"
                value={
                  <span className="font-semibold text-[#571C2C]">
                    {ROLE_LABELS[details.organizational.primaryRole]}
                  </span>
                }
              />
              <DetailField
                label="Joining Date"
                value={formatDateOnly(details.organizational.joinedAt)}
              />
              <DetailField
                label="Primary Department"
                value={
                  details.organizational.primaryDepartment ? (
                    <span>
                      <strong>{details.organizational.primaryDepartment.name}</strong>
                      <span className="block text-[11px] text-[#665E59]">
                        {details.organizational.primaryDepartment.roleTitle} · Assigned{' '}
                        {formatDateOnly(details.organizational.primaryDepartment.joinedAt)}
                      </span>
                    </span>
                  ) : (
                    'Unassigned'
                  )
                }
              />
              <DetailField
                label="Membership Expiry"
                value={
                  details.organizational.expiresAt
                    ? formatDateOnly(details.organizational.expiresAt)
                    : 'Not set'
                }
              />
              {details.organizational.onHoldStartedAt && (
                <DetailField
                  label="Hold Started"
                  value={formatDateTime(details.organizational.onHoldStartedAt)}
                />
              )}
              {details.organizational.retiredAt && (
                <DetailField
                  label="Retired Date"
                  value={formatDateTime(details.organizational.retiredAt)}
                />
              )}
            </dl>

            {details.organizational.departments.length > 0 && (
              <div className="space-y-1.5 border-t border-[#DDD4C6] pt-3">
                <p className="text-[11px] font-medium uppercase tracking-wide text-[#665E59]">
                  Department Assignments ({details.organizational.departments.length})
                </p>
                <div className="space-y-1.5">
                  {details.organizational.departments.map((dm) => (
                    <div
                      key={dm.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/70 px-3 py-1.5 text-xs"
                    >
                      <span>
                        <strong className="text-[#282321]">{dm.name}</strong>
                        <span className="text-[#665E59]"> · {dm.roleTitle}</span>
                        {dm.isPrimary && (
                          <span className="ml-1.5 text-[10px] font-semibold uppercase text-[#571C2C]">
                            Primary
                          </span>
                        )}
                      </span>
                      <span className="text-[11px] text-[#665E59] tabular-nums">
                        {formatDateOnly(dm.joinedAt)} ·{' '}
                        <span className="capitalize">{dm.status}</span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {details.organizational.headedDepartments.length > 0 && (
              <div className="border-t border-[#DDD4C6] pt-2 text-xs text-[#282321]">
                <span className="font-medium text-[#665E59]">Head of: </span>
                {details.organizational.headedDepartments.map((d) => d.name).join(', ')}
              </div>
            )}
          </section>

          {/* D. Permission Information */}
          <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-[#DDD4C6] pb-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-[#571C2C] flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5" />
                D. Permission Information
              </h4>
              <span className="text-[11px] font-medium text-[#665E59]">
                {ROLE_LABELS[details.permissions.primaryRole]}
              </span>
            </div>

            {details.permissions.restricted ? (
              <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-3 text-xs text-[#665E59] flex items-center gap-2">
                <Lock className="h-4 w-4 shrink-0" />
                <span>
                  Detailed effective permissions and overrides are restricted to Super Admin and authorized role-view personnel.
                </span>
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/70 px-2.5 py-2">
                    <p className="text-[10px] uppercase text-[#665E59]">Inherited</p>
                    <p className="font-mono text-sm font-semibold tabular-nums text-[#282321]">
                      {permissionGroups.inherited.length}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/70 px-2.5 py-2">
                    <p className="text-[10px] uppercase text-[#665E59]">Direct / Override</p>
                    <p className="font-mono text-sm font-semibold tabular-nums text-[#571C2C]">
                      {permissionGroups.direct.length}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/70 px-2.5 py-2">
                    <p className="text-[10px] uppercase text-[#665E59]">Temporary</p>
                    <p className="font-mono text-sm font-semibold tabular-nums text-[#82612E]">
                      {permissionGroups.temporary.length}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/70 px-2.5 py-2">
                    <p className="text-[10px] uppercase text-[#665E59]">Denied</p>
                    <p className="font-mono text-sm font-semibold tabular-nums text-[#9B2C2C]">
                      {details.permissions.deniedPermissions.length}
                    </p>
                  </div>
                </div>

                {details.organizational.assignedRoles.length > 0 && (
                  <div>
                    <p className="text-[11px] font-medium text-[#665E59] mb-1">
                      Assigned Custom / Organizational Roles
                    </p>
                    <p className="text-xs text-[#282321]">
                      {details.organizational.assignedRoles.map((r) => r.name).join(', ')}
                    </p>
                  </div>
                )}

                <div>
                  <p className="text-[11px] font-medium text-[#665E59] mb-1">
                    Effective Permissions — Inherited ({permissionGroups.inherited.length})
                  </p>
                  {permissionGroups.inherited.length === 0 ? (
                    <p className="text-[#665E59] italic">No inherited permissions active.</p>
                  ) : (
                    <div className="max-h-32 overflow-y-auto rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/50 p-2 space-y-1">
                      {permissionGroups.inherited.map((item) => (
                        <div
                          key={item.code}
                          className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
                        >
                          <span className="font-mono text-[#282321]">{item.code}</span>
                          <span className="text-[#665E59]">
                            {item.sources.join(' · ') || 'Role baseline'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <p className="text-[11px] font-medium text-[#665E59] mb-1">
                    Individual Overrides &amp; Direct Grants ({permissionGroups.direct.length})
                  </p>
                  {permissionGroups.direct.length === 0 ? (
                    <p className="text-[#665E59] italic">No individual permission overrides.</p>
                  ) : (
                    <div className="max-h-24 overflow-y-auto rounded-lg border border-[#571C2C]/20 bg-[#F8F4ED]/50 p-2 space-y-1">
                      {permissionGroups.direct.map((item) => (
                        <div
                          key={item.code}
                          className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
                        >
                          <span className="font-mono font-medium text-[#571C2C]">{item.code}</span>
                          <span className="text-[#665E59]">{item.sources.join(' · ')}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {permissionGroups.temporary.length > 0 && (
                  <div>
                    <p className="text-[11px] font-medium text-[#82612E] mb-1 flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      Temporary Grants ({permissionGroups.temporary.length})
                    </p>
                    <div className="rounded-lg border border-[#C5A36B]/40 bg-[#FBF6EC] p-2 space-y-1">
                      {permissionGroups.temporary.map((item) => {
                        const grant = details.permissions.temporaryGrants.find(
                          (g) => g.permission_code === item.code
                        );
                        return (
                          <div
                            key={item.code}
                            className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
                          >
                            <span className="font-mono font-medium text-[#82612E]">
                              {item.code}
                            </span>
                            <span className="text-[#665E59]">
                              {grant?.expires_at
                                ? `Expires ${formatDateTime(grant.expires_at)}`
                                : item.sources.join(' · ')}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {details.permissions.deniedPermissions.length > 0 && (
                  <div>
                    <p className="text-[11px] font-medium text-[#9B2C2C] mb-1 flex items-center gap-1">
                      <ShieldAlert className="h-3 w-3" />
                      Denied / Restricted ({details.permissions.deniedPermissions.length})
                    </p>
                    <div className="rounded-lg border border-[#9B2C2C]/25 bg-[#FBF2F1] p-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-[#9B2C2C]">
                      {details.permissions.deniedPermissions.map((code) => (
                        <span key={code}>{code}</span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* E. Administrative Information */}
          <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 space-y-3 xl:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DDD4C6] pb-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-[#571C2C] flex items-center gap-1.5">
                <History className="h-3.5 w-3.5" />
                E. Administrative Information
              </h4>
              {details.capabilities.canViewAudit && (
                <Link
                  href={`/admin/audit-logs?search=${encodeURIComponent(details.personal.email)}`}
                  className="text-xs font-medium text-[#571C2C] hover:underline"
                >
                  Open Full Audit Trail →
                </Link>
              )}
            </div>
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <DetailField
                label="Registration Channel"
                value={details.administrative.registrationChannel}
              />
              <DetailField
                label="Record Created"
                value={formatDateTime(details.administrative.createdAt)}
              />
              <DetailField
                label="Last Administrative Update"
                value={
                  <span>
                    {formatDateTime(details.administrative.lastAdminModifiedAt)}
                    {details.administrative.lastAdminModifiedBy && (
                      <span className="block text-[11px] text-[#665E59]">
                        by {details.administrative.lastAdminModifiedBy}
                      </span>
                    )}
                  </span>
                }
              />
              <DetailField
                label="Current Account Status"
                value={<StatusText status={details.administrative.currentAccountStatus} />}
              />
            </dl>

            <div className="grid grid-cols-1 gap-4 pt-2 lg:grid-cols-2">
              <div className="space-y-2">
                <p className="text-[11px] font-medium uppercase tracking-wide text-[#665E59]">
                  Recent Permission Changes ({details.administrative.permissionChangeHistory.length})
                </p>
                {details.administrative.permissionChangeHistory.length === 0 ? (
                  <p className="text-xs italic text-[#665E59]">
                    No permission change entries recorded for this account.
                  </p>
                ) : (
                  <div className="max-h-40 overflow-y-auto divide-y divide-[#DDD4C6] rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/50 text-xs">
                    {details.administrative.permissionChangeHistory.slice(0, 6).map((item) => (
                      <div key={item.id} className="px-3 py-2 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium capitalize text-[#282321]">
                            {humanize(item.target_type)}
                          </span>
                          <span className="text-[11px] text-[#665E59] tabular-nums">
                            {formatDateTime(item.created_at)}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#665E59]">
                          {item.reason || 'Administrative update'}
                          {item.actor_email ? ` · ${item.actor_email}` : ''}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <p className="text-[11px] font-medium uppercase tracking-wide text-[#665E59]">
                  Recent Audit Activity
                </p>
                {details.administrative.auditRestricted ? (
                  <p className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2.5 text-xs text-[#665E59] flex items-center gap-2">
                    <Lock className="h-3.5 w-3.5 shrink-0" />
                    Audit log access requires Super Admin or audit view permission.
                  </p>
                ) : details.administrative.auditHistory.length === 0 ? (
                  <p className="text-xs italic text-[#665E59]">
                    No audit entries recorded for this account yet.
                  </p>
                ) : (
                  <div className="max-h-40 overflow-y-auto divide-y divide-[#DDD4C6] rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/50 text-xs">
                    {details.administrative.auditHistory.slice(0, 6).map((item) => (
                      <div key={item.id} className="px-3 py-2 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium capitalize text-[#282321]">
                            {humanize(item.action)}
                          </span>
                          <span className="text-[11px] text-[#665E59] tabular-nums">
                            {formatDateTime(item.created_at)}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#665E59]">
                          {item.actor_email || 'System'} · Outcome:{' '}
                          <span className="capitalize">{item.outcome}</span>
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>
      )}

      {activeTab === 'history' && (
        <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 space-y-3">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-[#571C2C] flex items-center gap-1.5">
            <Calendar className="h-3.5 w-3.5" />
            Membership Lifecycle History
          </h4>
          {details.organizational.membershipHistory.length === 0 ? (
            <p className="text-xs text-[#665E59]">
              No membership status transitions recorded for this account.
            </p>
          ) : (
            <div className="divide-y divide-[#DDD4C6] rounded-lg border border-[#DDD4C6]">
              {details.organizational.membershipHistory.map((h) => (
                <div key={h.id} className="p-3 text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-[#282321] capitalize">
                      {h.previous_status ? `${humanize(h.previous_status)} → ` : ''}
                      <span className="text-[#571C2C]">{humanize(h.new_status)}</span>
                    </span>
                    <span className="text-[11px] text-[#665E59] tabular-nums">
                      {formatDateTime(h.created_at)}
                    </span>
                  </div>
                  <p className="text-[#665E59]">
                    {h.reason || 'Status updated'}
                    {h.actor_email ? ` · by ${h.actor_email}` : ''}
                  </p>
                  {h.admin_note && (
                    <p className="text-[11px] italic text-[#665E59]">Note: {h.admin_note}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {activeTab === 'audit' && (
        <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-[#571C2C] flex items-center gap-1.5">
              <History className="h-3.5 w-3.5" />
              Sanitized Account Audit Trail
            </h4>
            {details.capabilities.canViewAudit && (
              <Link
                href={`/admin/audit-logs?search=${encodeURIComponent(details.personal.email)}`}
                className="text-xs font-medium text-[#571C2C] hover:underline"
              >
                Open Full Audit Logs →
              </Link>
            )}
          </div>
          {details.administrative.auditRestricted ? (
            <p className="text-xs text-[#665E59] flex items-center gap-2">
              <Lock className="h-4 w-4 shrink-0" />
              You do not have permission to inspect security audit entries for this user.
            </p>
          ) : details.administrative.auditHistory.length === 0 ? (
            <p className="text-xs text-[#665E59]">No audit events recorded for this user.</p>
          ) : (
            <div className="divide-y divide-[#DDD4C6] rounded-lg border border-[#DDD4C6]">
              {details.administrative.auditHistory.map((item) => {
                const metaEntries = Object.entries(item.metadata || {}).slice(0, 5);
                return (
                  <div key={item.id} className="p-3 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-[#282321] capitalize">
                        {humanize(item.action)}
                      </span>
                      <span className="text-[11px] text-[#665E59] tabular-nums">
                        {formatDateTime(item.created_at)}
                      </span>
                    </div>
                    <p className="text-[#665E59]">
                      Actor: {item.actor_email || 'System'} · Outcome:{' '}
                      <span className="capitalize">{item.outcome}</span>
                    </p>
                    {metaEntries.length > 0 && (
                      <div className="flex flex-wrap gap-x-4 gap-y-1 pt-0.5 text-[11px] text-[#665E59]">
                        {metaEntries.map(([k, v]) => (
                          <span key={k}>
                            <strong className="font-medium text-[#282321]">{humanize(k)}:</strong>{' '}
                            {safeFormatMetaValue(v)}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Edit Profile & Organizational Info Modal */}
      {editModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`edit-member-title-${userId}`}
        >
          <form
            onSubmit={handleSaveProfile}
            className="w-full max-w-lg rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4 my-8"
          >
            <div className="flex items-start justify-between gap-4 border-b border-[#DDD4C6] pb-3">
              <div>
                <h3
                  id={`edit-member-title-${userId}`}
                  className="font-display text-base font-semibold text-[#282321]"
                >
                  Edit Profile &amp; Organizational Info
                </h3>
                <p className="text-xs text-[#665E59]">
                  {details.personal.email} · Does not alter roles, membership status, or passwords.
                </p>
              </div>
              <button
                type="button"
                disabled={editSaving}
                onClick={() => setEditModalOpen(false)}
                className="rounded-lg border border-[#DDD4C6] p-1 text-[#665E59] hover:text-[#282321]"
                aria-label="Close edit modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {editError && (
              <div className="rounded-lg border border-[#9B2C2C]/30 bg-[#FBF2F1] px-3 py-2 text-xs text-[#9B2C2C]">
                {editError}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1 sm:col-span-2">
                <label className="block text-xs font-medium text-[#282321]">Full Name</label>
                <input
                  value={formFullName}
                  onChange={(e) => setFormFullName(e.target.value)}
                  minLength={2}
                  maxLength={120}
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs text-[#282321]"
                />
              </div>
              {!details.personal.privateFieldsMasked && (
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#282321]">Phone Number</label>
                  <input
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    maxLength={40}
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs text-[#282321]"
                  />
                </div>
              )}
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#282321]">
                  Organizational Title
                </label>
                <input
                  value={formOrgTitle}
                  onChange={(e) => setFormOrgTitle(e.target.value)}
                  maxLength={120}
                  placeholder="e.g., Research Coordinator"
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs text-[#282321]"
                />
              </div>
              {details.organizational.membershipId && (
                <div className="space-y-1 sm:col-span-2">
                  <label className="block text-xs font-medium text-[#282321]">
                    Membership Tier
                  </label>
                  <input
                    value={formTier}
                    onChange={(e) => setFormTier(e.target.value)}
                    maxLength={80}
                    placeholder="e.g., General Member, Core Member"
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs text-[#282321]"
                  />
                </div>
              )}
              <div className="space-y-1 sm:col-span-2">
                <label className="block text-xs font-medium text-[#282321]">Bio / Summary</label>
                <AutoResizeTextarea
                  minRows={2}
                  maxLength={1000}
                  value={formBio}
                  onChange={(e) => setFormBio(e.target.value)}
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs text-[#282321]"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="block text-xs font-medium text-[#282321]">
                  Reason for Update (Recorded in Audit Log) *
                </label>
                <input
                  required
                  minLength={5}
                  maxLength={400}
                  value={formReason}
                  onChange={(e) => setFormReason(e.target.value)}
                  placeholder="Explain why this member record is being updated..."
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs text-[#282321]"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-[#DDD4C6] pt-3">
              <button
                type="button"
                disabled={editSaving}
                onClick={() => setEditModalOpen(false)}
                className="rounded-lg border border-[#DDD4C6] px-4 py-2 text-xs font-medium text-[#665E59]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={editSaving}
                className="rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
              >
                {editSaving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Change Department Modal */}
      {deptModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`dept-member-title-${userId}`}
        >
          <form
            onSubmit={handleSaveDepartment}
            className="w-full max-w-md rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4 my-8"
          >
            <div className="flex items-start justify-between gap-4 border-b border-[#DDD4C6] pb-3">
              <div>
                <h3
                  id={`dept-member-title-${userId}`}
                  className="font-display text-base font-semibold text-[#282321]"
                >
                  {details.organizational.primaryDepartment
                    ? 'Transfer Department'
                    : 'Assign Department'}
                </h3>
                <p className="text-xs text-[#665E59]">
                  {details.personal.fullName || details.personal.email}
                  {details.organizational.primaryDepartment && (
                    <> · Currently in {details.organizational.primaryDepartment.name}</>
                  )}
                </p>
              </div>
              <button
                type="button"
                disabled={deptSaving}
                onClick={() => setDeptModalOpen(false)}
                className="rounded-lg border border-[#DDD4C6] p-1 text-[#665E59] hover:text-[#282321]"
                aria-label="Close department modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {deptError && (
              <div className="rounded-lg border border-[#9B2C2C]/30 bg-[#FBF2F1] px-3 py-2 text-xs text-[#9B2C2C]">
                {deptError}
              </div>
            )}

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#282321]">
                  Target Department *
                </label>
                <select
                  required
                  value={targetDeptId}
                  onChange={(e) => setTargetDeptId(e.target.value)}
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs text-[#282321]"
                >
                  <option value="">Select department...</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                      {d.id === details.organizational.primaryDepartment?.id ? ' (Current)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#282321]">
                  Department Role Title
                </label>
                <input
                  required
                  minLength={2}
                  maxLength={80}
                  value={deptRoleTitle}
                  onChange={(e) => setDeptRoleTitle(e.target.value)}
                  placeholder="Member"
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs text-[#282321]"
                />
              </div>
              {details.organizational.primaryDepartment && (
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#282321]">
                    Transfer Reason
                  </label>
                  <input
                    maxLength={400}
                    value={deptReason}
                    onChange={(e) => setDeptReason(e.target.value)}
                    placeholder="Reason for moving this member..."
                    className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs text-[#282321]"
                  />
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-[#DDD4C6] pt-3">
              <button
                type="button"
                disabled={deptSaving}
                onClick={() => setDeptModalOpen(false)}
                className="rounded-lg border border-[#DDD4C6] px-4 py-2 text-xs font-medium text-[#665E59]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={deptSaving || !targetDeptId}
                className="rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
              >
                {deptSaving
                  ? 'Saving...'
                  : details.organizational.primaryDepartment
                    ? 'Transfer Member'
                    : 'Assign Member'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Password Reset Authorization Modal */}
      {resetModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`reset-member-title-${userId}`}
        >
          <form
            onSubmit={handleResetPassword}
            className="w-full max-w-md rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4 my-8"
          >
            <div className="flex items-start justify-between gap-4 border-b border-[#DDD4C6] pb-3">
              <div>
                <h3
                  id={`reset-member-title-${userId}`}
                  className="font-display text-base font-semibold text-[#282321] flex items-center gap-2"
                >
                  <KeyRound className="h-4 w-4 text-[#82612E]" />
                  Send Password Reset Email
                </h3>
                <p className="text-xs text-[#665E59]">{details.personal.email}</p>
              </div>
              <button
                type="button"
                disabled={resetSaving}
                onClick={() => setResetModalOpen(false)}
                className="rounded-lg border border-[#DDD4C6] p-1 text-[#665E59] hover:text-[#282321]"
                aria-label="Close password reset modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-lg border border-[#C5A36B]/50 bg-[#FBF6EC] p-3 text-xs text-[#282321] space-y-1">
              <p className="font-medium flex items-center gap-1.5 text-[#82612E]">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                Firebase Authentication Workflow
              </p>
              <p className="text-[#665E59]">
                ORIVA never stores, views, or sets passwords directly. Confirming dispatches an official Firebase password reset email to the member and logs this action in the security audit trail.
              </p>
            </div>

            {resetError && (
              <div className="rounded-lg border border-[#9B2C2C]/30 bg-[#FBF2F1] px-3 py-2 text-xs text-[#9B2C2C]">
                {resetError}
              </div>
            )}

            <div className="space-y-1">
              <label className="block text-xs font-medium text-[#282321]">
                Reason for Reset (Recorded in Audit Trail) *
              </label>
              <AutoResizeTextarea
                required
                minRows={2}
                minLength={5}
                maxLength={400}
                value={resetReason}
                onChange={(e) => setResetReason(e.target.value)}
                placeholder="e.g., Member requested access recovery after losing password..."
                className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-xs text-[#282321]"
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-[#DDD4C6] pt-3">
              <button
                type="button"
                disabled={resetSaving}
                onClick={() => setResetModalOpen(false)}
                className="rounded-lg border border-[#DDD4C6] px-4 py-2 text-xs font-medium text-[#665E59]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={resetSaving || resetReason.trim().length < 5}
                className="rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
              >
                {resetSaving ? 'Sending...' : 'Send Reset Email'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
