'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import { OrivaLogo } from '@/components/ui/oriva-logo';
import { loginWithEmail } from '@/lib/firebase/client';
import { useAuth } from '@/components/providers/auth-provider';
import { friendlyErrorMessage, useNotify } from '@/components/providers/notification-provider';

export default function LoginPage() {
  const router = useRouter();
  const { notify } = useNotify();
  const { firebaseUser, integrationsReady, syncError } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [nextPath, setNextPath] = useState<string>('');

  const getSafeNextPath = (): string => {
    if (typeof window === 'undefined') return '';
    const candidate = new URLSearchParams(window.location.search).get('next') || '';
    return candidate.startsWith('/') && !candidate.startsWith('//') ? candidate : '';
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setNextPath(getSafeNextPath());
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (firebaseUser) {
      const target = getSafeNextPath() || '/dashboard';
      router.replace(
        firebaseUser.emailVerified
          ? target
          : target !== '/dashboard'
            ? `/verify-email?next=${encodeURIComponent(target)}`
            : '/verify-email'
      );
    }
  }, [firebaseUser, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const user = await loginWithEmail(email.trim(), password);
      const target = getSafeNextPath() || '/dashboard';
      if (user.emailVerified) {
        notify.success('Login successful.', 'Welcome back to your ORIVA workspace.');
        router.push(target);
      } else {
        notify.warning(
          'Email verification required.',
          'Please verify your email address to activate workspace access.'
        );
        router.push(
          target !== '/dashboard' ? `/verify-email?next=${encodeURIComponent(target)}` : '/verify-email'
        );
      }
    } catch (err) {
      const msg = friendlyErrorMessage(err, 'Invalid email or password.');
      setError(msg);
      notify.error('Sign in failed', msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF1DF]">
      <PublicHeader />
      <main className="flex-1 flex items-center justify-center px-6 py-14">
        <div className="w-full max-w-md overflow-hidden rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] shadow-xs">
          <div
            className="h-1 w-full bg-gradient-to-r from-[#8A112C] via-[#D29F58] to-[#633056]"
            aria-hidden="true"
          />
          <div className="space-y-6 p-6 sm:p-8">
            <div className="flex justify-center border-b border-[#E3D4B7] pb-5">
              <OrivaLogo variant="auth" showWordmark={false} />
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-[#D05D48]">Member &amp; Operations Portal</p>
              <h1 className="font-display text-2xl font-bold text-[#1E1617]">Sign in to ORIVA</h1>
              <p className="text-sm text-[#5E514F]">
                Access your membership portal, Digital ORIVA ID, and departmental workspace.
              </p>
            </div>

            {!integrationsReady.firebase && (
              <div className="rounded-lg border border-[#B45309]/30 bg-[#FFFBEB] p-4 text-xs text-[#92400E]">
                Authentication environment keys are not configured yet. Add your project configuration variables to enable sign-in.
              </div>
            )}

            {(error || syncError) && (
              <div
                role="alert"
                className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]"
              >
                {error || syncError}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="login-email" className="block text-sm font-medium text-[#1E1617]">
                  Email Address
                </label>
                <input
                  id="login-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@organization.org"
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2.5 text-sm focus:border-[#8A112C] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="login-password" className="block text-sm font-medium text-[#1E1617]">
                    Password
                  </label>
                  <Link href="/forgot-password" className="text-xs font-medium text-[#8A112C] hover:underline">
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
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2.5 text-sm focus:border-[#8A112C] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={submitting || !integrationsReady.firebase}
                className="w-full rounded-lg bg-[#8A112C] py-2.5 text-sm font-medium text-[#FAF1DF] transition-colors hover:bg-[#680C21] disabled:opacity-60"
              >
                {submitting ? 'Signing in...' : 'Sign In'}
              </button>
            </form>

            <p className="border-t border-[#E3D4B7] pt-4 text-center text-sm text-[#5E514F]">
              New to ORIVA?{' '}
              <Link
                href={nextPath ? `/register?next=${encodeURIComponent(nextPath)}` : '/register'}
                className="font-medium text-[#8A112C] hover:underline"
              >
                Create an account
              </Link>
            </p>
          </div>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
