'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  getFirebaseIdToken,
  logoutFirebase,
  reloadCurrentUser,
  subscribeToAuthToken,
} from '@/lib/firebase/client';
import { isFirebaseClientConfigured, isSupabaseClientConfigured } from '@/lib/env';
import { hasEffectivePermission } from '@/lib/permissions';
import type {
  AccountRestrictionStatus,
  AccountStateSnapshot,
  CustomRoleRecord,
  MembershipRecord,
  Profile,
  TemporaryPermissionGrantRecord,
  UserRoleType,
} from '@/lib/types';

export interface RestrictionLockInfo {
  status: AccountRestrictionStatus | 'suspended';
  message: string;
  reason: string;
  expiresAt: string | null;
  updatedAt: string | null;
}

import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';

export interface DepartmentMembershipSummary {
  id: string;
  department_id: string;
  role_title: string;
  joined_at: string;
  department?: { id: string; name: string; slug: string } | null;
}

export interface HeadedDepartmentSummary {
  id: string;
  name: string;
  slug: string;
}

interface AuthContextValue {
  firebaseUser: User | null;
  profile: Profile | null;
  role: UserRoleType;
  accountState: AccountStateSnapshot | null;
  permissions: string[];
  deniedPermissions: string[];
  assignedRoles: CustomRoleRecord[];
  departmentMemberships: DepartmentMembershipSummary[];
  headedDepartments: HeadedDepartmentSummary[];
  isHrHead: boolean;
  activeTemporaryGrants: TemporaryPermissionGrantRecord[];
  membership: MembershipRecord | null;
  canClaimInitialSuperAdmin: boolean;
  superAdminEmailMismatch: boolean;
  loading: boolean;
  syncError: string | null;
  restrictionLock: RestrictionLockInfo | null;
  integrationsReady: {
    firebase: boolean;
    supabase: boolean;
  };
  hasPermission: (permCode: string) => boolean;
  refreshSession: (claimAdmin?: boolean) => Promise<void>;
  signOut: () => Promise<void>;
  authFetch: (input: string, init?: RequestInit) => Promise<Response>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [role, setRole] = useState<UserRoleType>('public_visitor');
  const [accountState, setAccountState] = useState<AccountStateSnapshot | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [deniedPermissions, setDeniedPermissions] = useState<string[]>([]);
  const [assignedRoles, setAssignedRoles] = useState<CustomRoleRecord[]>([]);
  const [departmentMemberships, setDepartmentMemberships] = useState<DepartmentMembershipSummary[]>([]);
  const [headedDepartments, setHeadedDepartments] = useState<HeadedDepartmentSummary[]>([]);
  const [isHrHead, setIsHrHead] = useState(false);
  const [activeTemporaryGrants, setActiveTemporaryGrants] = useState<TemporaryPermissionGrantRecord[]>([]);
  const [membership, setMembership] = useState<MembershipRecord | null>(null);
  const [canClaimInitialSuperAdmin, setCanClaimInitialSuperAdmin] = useState(false);
  const [superAdminEmailMismatch, setSuperAdminEmailMismatch] = useState(false);
  const firebaseReady = isFirebaseClientConfigured();
  const supabaseReady = isSupabaseClientConfigured();
  const [loading, setLoading] = useState(() => firebaseReady);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [restrictionLock, setRestrictionLock] = useState<RestrictionLockInfo | null>(null);
  const syncSeqRef = useRef(0);

  const clearLocalSession = useCallback(() => {
    setProfile(null);
    setRole('public_visitor');
    setAccountState(null);
    setPermissions([]);
    setDeniedPermissions([]);
    setAssignedRoles([]);
    setDepartmentMemberships([]);
    setHeadedDepartments([]);
    setIsHrHead(false);
    setActiveTemporaryGrants([]);
    setMembership(null);
    setCanClaimInitialSuperAdmin(false);
    setSuperAdminEmailMismatch(false);
    setRestrictionLock(null);
  }, []);

  const syncWithBackend = useCallback(async (user: User | null, claimInitialAdmin = false) => {
    const seq = ++syncSeqRef.current;
    if (!user) {
      clearLocalSession();
      setSyncError(null);
      setLoading(false);
      return;
    }

    try {
      const token = await user.getIdToken(claimInitialAdmin);
      const res = await fetch('/api/auth/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          fullName: user.displayName || '',
          claimInitialAdmin,
        }),
      });

      if (seq !== syncSeqRef.current) return;

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        if (seq !== syncSeqRef.current) return;
        if (errData.accountDeleted) {
          await logoutFirebase().catch(() => {});
          setFirebaseUser(null);
          clearLocalSession();
        } else if (errData.restriction) {
          setRestrictionLock({
            status: errData.restriction.status || 'access_restricted',
            message: errData.error || 'Your account access has been restricted.',
            reason: errData.restriction.reason || '',
            expiresAt: errData.restriction.expiresAt || null,
            updatedAt: errData.restriction.updatedAt || null,
          });
        }
        setSyncError(
          errData.error ||
            `Could not synchronize account with ORIVA database (HTTP ${res.status}).`
        );
      } else {
        const data = await res.json();
        if (seq !== syncSeqRef.current) return;
        setProfile(data.profile || null);
        setRole(data.role || 'public_visitor');
        setAccountState(data.accountState || null);
        setPermissions(Array.isArray(data.permissions) ? data.permissions : []);
        setDeniedPermissions(Array.isArray(data.deniedPermissions) ? data.deniedPermissions : []);
        setAssignedRoles(Array.isArray(data.assignedRoles) ? data.assignedRoles : []);
        setDepartmentMemberships(
          Array.isArray(data.departmentMemberships) ? data.departmentMemberships : []
        );
        setHeadedDepartments(
          Array.isArray(data.headedDepartments) ? data.headedDepartments : []
        );
        setIsHrHead(Boolean(data.isHrHead));
        setActiveTemporaryGrants(
          Array.isArray(data.activeTemporaryGrants) ? data.activeTemporaryGrants : []
        );
        setMembership(data.membership || null);
        setCanClaimInitialSuperAdmin(Boolean(data.canClaimInitialSuperAdmin));
        setSuperAdminEmailMismatch(Boolean(data.superAdminEmailMismatch));

        const stateRestriction = data.accountState?.restrictionStatus;
        const isSuspended = data.profile?.account_status === 'suspended';
        if ((stateRestriction && stateRestriction !== 'normal') || isSuspended) {
          setRestrictionLock({
            status: stateRestriction && stateRestriction !== 'normal' ? stateRestriction : 'suspended',
            message: 'Your ORIVA account access is currently restricted.',
            reason: data.accountState?.restrictionReason || data.profile?.restriction_reason || '',
            expiresAt: data.accountState?.restrictionExpiresAt || data.profile?.restriction_expires_at || null,
            updatedAt: data.profile?.updated_at || null,
          });
        } else {
          setRestrictionLock(null);
        }
        setSyncError(null);
      }
    } catch {
      if (seq !== syncSeqRef.current) return;
      setSyncError('Network connection error while synchronizing session.');
    } finally {
      if (seq === syncSeqRef.current) {
        setLoading(false);
      }
    }
  }, [clearLocalSession]);

  useEffect(() => {
    if (!firebaseReady) return;
    const unsubscribe = subscribeToAuthToken((user) => {
      setFirebaseUser(user);
      void syncWithBackend(user);
    });
    return () => unsubscribe();
  }, [firebaseReady, syncWithBackend]);

  // Real-time synchronization of roles, permissions, profile standing, and account termination
  useOrivaRealtime(
    [
      'user_roles',
      'department_permissions',
      'department_role_permissions',
      'user_permission_exceptions',
      'temporary_permission_grants',
      'profiles',
      'departments',
    ],
    () => {
      if (firebaseUser) {
        void syncWithBackend(firebaseUser);
      }
    },
    Boolean(firebaseUser && supabaseReady)
  );

  const refreshSession = useCallback(
    async (claimAdmin = false) => {
      const reloaded = await reloadCurrentUser();
      setFirebaseUser(reloaded);
      await syncWithBackend(reloaded, claimAdmin);
    },
    [syncWithBackend]
  );

  const signOut = useCallback(async () => {
    syncSeqRef.current += 1;
    await logoutFirebase();
    setFirebaseUser(null);
    clearLocalSession();
  }, [clearLocalSession]);

  const authFetch = useCallback(async (input: string, init?: RequestInit) => {
    const token = await getFirebaseIdToken(false);
    const headers = new Headers(init?.headers || {});
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    return fetch(input, { ...init, headers });
  }, []);

  const hasPermission = useCallback(
    (permCode: string) => hasEffectivePermission(role, permissions, permCode),
    [role, permissions]
  );

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        role,
        accountState,
        permissions,
        deniedPermissions,
        assignedRoles,
        departmentMemberships,
        headedDepartments,
        isHrHead,
        activeTemporaryGrants,
        membership,
        canClaimInitialSuperAdmin,
        superAdminEmailMismatch,
        loading,
        syncError,
        restrictionLock,
        integrationsReady: {
          firebase: firebaseReady,
          supabase: supabaseReady,
        },
        hasPermission,
        refreshSession,
        signOut,
        authFetch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
