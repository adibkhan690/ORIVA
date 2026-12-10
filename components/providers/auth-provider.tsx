'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  getFirebaseIdToken,
  logoutFirebase,
  reloadCurrentUser,
  subscribeToAuthToken,
} from '@/lib/firebase/client';
import { isFirebaseClientConfigured, isSupabaseClientConfigured } from '@/lib/env';
import type { MembershipRecord, Profile, UserRoleType } from '@/lib/types';

interface AuthContextValue {
  firebaseUser: User | null;
  profile: Profile | null;
  role: UserRoleType;
  permissions: string[];
  membership: MembershipRecord | null;
  canClaimInitialSuperAdmin: boolean;
  superAdminEmailMismatch: boolean;
  loading: boolean;
  syncError: string | null;
  integrationsReady: {
    firebase: boolean;
    supabase: boolean;
  };
  refreshSession: (claimAdmin?: boolean) => Promise<void>;
  signOut: () => Promise<void>;
  authFetch: (input: string, init?: RequestInit) => Promise<Response>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [role, setRole] = useState<UserRoleType>('public_visitor');
  const [permissions, setPermissions] = useState<string[]>([]);
  const [membership, setMembership] = useState<MembershipRecord | null>(null);
  const [canClaimInitialSuperAdmin, setCanClaimInitialSuperAdmin] = useState(false);
  const [superAdminEmailMismatch, setSuperAdminEmailMismatch] = useState(false);
  const firebaseReady = isFirebaseClientConfigured();
  const supabaseReady = isSupabaseClientConfigured();
  const [loading, setLoading] = useState(() => firebaseReady);
  const [syncError, setSyncError] = useState<string | null>(null);

  const syncWithBackend = useCallback(async (user: User | null, claimInitialAdmin = false) => {
    if (!user) {
      setProfile(null);
      setRole('public_visitor');
      setPermissions([]);
      setMembership(null);
      setCanClaimInitialSuperAdmin(false);
      setSuperAdminEmailMismatch(false);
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

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        setSyncError(
          errData.error ||
            `Could not synchronize account with ORIVA database (HTTP ${res.status}).`
        );
      } else {
        const data = await res.json();
        setProfile(data.profile || null);
        setRole(data.role || 'applicant');
        setPermissions(Array.isArray(data.permissions) ? data.permissions : []);
        setMembership(data.membership || null);
        setCanClaimInitialSuperAdmin(Boolean(data.canClaimInitialSuperAdmin));
        setSuperAdminEmailMismatch(Boolean(data.superAdminEmailMismatch));
        setSyncError(null);
      }
    } catch {
      setSyncError('Network error while synchronizing session.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!firebaseReady) return;
    const unsubscribe = subscribeToAuthToken((user) => {
      setFirebaseUser(user);
      void syncWithBackend(user);
    });
    return () => unsubscribe();
  }, [firebaseReady, syncWithBackend]);

  const refreshSession = useCallback(
    async (claimAdmin = false) => {
      const reloaded = await reloadCurrentUser();
      setFirebaseUser(reloaded);
      await syncWithBackend(reloaded, claimAdmin);
    },
    [syncWithBackend]
  );

  const signOut = useCallback(async () => {
    await logoutFirebase();
    setFirebaseUser(null);
    setProfile(null);
    setRole('public_visitor');
    setPermissions([]);
    setMembership(null);
    setCanClaimInitialSuperAdmin(false);
    setSuperAdminEmailMismatch(false);
  }, []);

  const authFetch = useCallback(async (input: string, init?: RequestInit) => {
    const token = await getFirebaseIdToken(false);
    const headers = new Headers(init?.headers || {});
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    return fetch(input, { ...init, headers });
  }, []);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        role,
        permissions,
        membership,
        canClaimInitialSuperAdmin,
        superAdminEmailMismatch,
        loading,
        syncError,
        integrationsReady: {
          firebase: firebaseReady,
          supabase: supabaseReady,
        },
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
