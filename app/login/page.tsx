'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import { loginWithEmail } from '@/lib/firebase/client';
import { useAuth } from '@/components/providers/auth-provider';

export default function LoginPage() {
  const router = useRouter();
  const { firebaseUser, integrationsReady } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (firebaseUser) {
      router.replace(firebaseUser.emailVerified ? '/dashboard' : '/verify-email');
    }
  }, [firebaseUser, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const user = await loginWithEmail(email.trim(), password);
      router.push(user.emailVerified ? '/dashboard' : '/verify-email');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF7F2]">
      <PublicHeader />
      <main className="flex-1 flex items-center justify-center px-6 py-14">
        <div className="w-full max-w-md rounded-xl border border-[#E5DDD0] bg-white p-8 space-y-6">
          <div className="space-y-2">
            <p className="text-xs font-medium text-[#C45B3E]">Firebase Authentication</p>
            <h1 className="font-display text-2xl font-bold text-[#1B1615]">Sign in to ORIVA</h1>
            <p className="text-sm text-[#5C514E]">
              Access your membership portal, Digital ORIVA ID, and departmental workspace.
            </p>
          </div>

          {!integrationsReady.firebase && (
            <div className="rounded-lg border border-[#B45309]/30 bg-[#FFFBEB] p-4 text-xs text-[#92400E]">
              Firebase Authentication keys are not configured yet. Follow <span className="font-mono">FIREBASE_SETUP.md</span> to add your <span className="font-mono">NEXT_PUBLIC_FIREBASE_*</span> variables.
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="login-email" className="block text-sm font-medium text-[#1B1615]">
                Email Address
              </label>
              <input
                id="login-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@organization.org"
                className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3.5 py-2.5 text-sm focus:border-[#6B1D2F] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="login-password" className="block text-sm font-medium text-[#1B1615]">
                  Password
                </label>
                <Link href="/forgot-password" className="text-xs font-medium text-[#6B1D2F] hover:underline">
                  Forgot password?
                </Link>
              </div>
              <input
                id="login-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3.5 py-2.5 text-sm focus:border-[#6B1D2F] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submitting || !integrationsReady.firebase}
              className="w-full rounded-lg bg-[#6B1D2F] py-2.5 text-sm font-medium text-[#FAF7F2] hover:bg-[#541524] disabled:opacity-60"
            >
              {submitting ? 'Signing in...' : 'Sign In'}
            </button>
          </form>

          <p className="border-t border-[#E5DDD0] pt-4 text-center text-sm text-[#5C514E]">
            New to ORIVA?{' '}
            <Link href="/register" className="font-medium text-[#6B1D2F] hover:underline">
              Create an account
            </Link>
          </p>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
