'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import { OrivaLogo } from '@/components/ui/oriva-logo';
import { PasswordStrengthMeter } from '@/components/ui/password-strength-meter';
import { TicketBuyerNotice } from '@/components/ui/ticket-buyer-notice';
import { evaluatePasswordStrength } from '@/lib/validation/password-strength';
import { registerWithEmail } from '@/lib/firebase/client';
import { useAuth } from '@/components/providers/auth-provider';
import { friendlyErrorMessage, useNotify } from '@/components/providers/notification-provider';

export default function RegisterPage() {
  const router = useRouter();
  const { notify } = useNotify();
  const { firebaseUser, integrationsReady } = useAuth();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [nextPath, setNextPath] = useState<string>('');
  const redirectedRef = useRef(false);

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
    if (firebaseUser && !redirectedRef.current) {
      redirectedRef.current = true;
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

  const strength = evaluatePasswordStrength(password);
  const passwordsMatch = confirmPassword.length > 0 && password === confirmPassword;
  const passwordsMismatch = confirmPassword.length > 0 && password !== confirmPassword;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!strength.meetsMinimum) {
      const msg =
        'Please choose a stronger password (at least 8 characters with uppercase, lowercase, numbers or symbols, and avoid common patterns).';
      setError(msg);
      notify.warning('Weak password', msg);
      return;
    }
    if (password !== confirmPassword) {
      const msg = 'Passwords do not match.';
      setError(msg);
      notify.warning('Check password', msg);
      return;
    }
    setSubmitting(true);
    try {
      await registerWithEmail({
        email: email.trim(),
        password,
        fullName: fullName.trim(),
      });
      notify.success('Account created', 'Check your inbox to verify your email address.');
      if (!redirectedRef.current) {
        redirectedRef.current = true;
        const target = getSafeNextPath();
        router.replace(target ? `/verify-email?next=${encodeURIComponent(target)}` : '/verify-email');
      }
    } catch (err) {
      const msg = friendlyErrorMessage(err, 'Unable to register account.');
      setError(msg);
      notify.error('Registration failed', msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8F4ED]">
      <PublicHeader />
      <main className="oriva-page-enter flex-1 flex items-center justify-center px-6 py-14">
        <div className="w-full max-w-md overflow-hidden rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] shadow-[0_8px_28px_rgba(40,35,33,0.06)]">
          <div
            className="h-1 w-full bg-[#571C2C]"
            aria-hidden="true"
          />
          <div className="space-y-6 p-6 sm:p-8">
            <div className="flex justify-center border-b border-[#DDD4C6] pb-5">
              <OrivaLogo variant="auth" showWordmark={false} />
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-[#9C4E39]">Account Registration</p>
              <h1 className="font-display text-2xl font-bold text-[#282321]">Create ORIVA Account</h1>
              <p className="text-sm text-[#665E59]">
                Register to apply for membership, claim guest ticket purchases, or access departmental operations.
              </p>
            </div>

            <TicketBuyerNotice compact />

            {!integrationsReady.firebase && (
              <div className="rounded-lg border border-[#8A5618]/30 bg-[#FAF4E8] p-4 text-xs text-[#6E4412]">
                Authentication environment variables are not configured yet. Add your project keys before registering.
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-[#9B2C2C]/30 bg-[#FBF2F1] px-4 py-3 text-sm text-[#9B2C2C]"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="reg-name" className="block text-sm font-medium text-[#282321]">
                  Full Name
                </label>
                <input
                  id="reg-name"
                  required
                  autoComplete="name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Ayesha Rahman"
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3.5 py-2.5 text-sm focus:border-[#571C2C] focus:outline-none"
                />
                <p className="text-[11px] text-[#665E59]">
                  Used on event ticket passes and membership credentials.
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="reg-email" className="block text-sm font-medium text-[#282321]">
                  Email Address
                </label>
                <input
                  id="reg-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3.5 py-2.5 text-sm focus:border-[#571C2C] focus:outline-none"
                />
                <p className="text-[11px] text-[#665E59]">
                  A verification link will be sent to activate sign-in access.
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="reg-pass" className="block text-sm font-medium text-[#282321]">
                  Password (min. 8 characters)
                </label>
                <input
                  id="reg-pass"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Create a strong password"
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3.5 py-2.5 text-sm focus:border-[#571C2C] focus:outline-none"
                />
                <PasswordStrengthMeter password={password} />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="reg-confirm" className="block text-sm font-medium text-[#282321]">
                  Confirm Password
                </label>
                <input
                  id="reg-confirm"
                  type="password"
                  required
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter your password"
                  className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3.5 py-2.5 text-sm focus:border-[#571C2C] focus:outline-none"
                />
                {passwordsMatch && (
                  <p className="text-xs font-medium text-[#245C3E]">Passwords match</p>
                )}
                {passwordsMismatch && (
                  <p className="text-xs font-medium text-[#9B2C2C]">Passwords do not match</p>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting || !integrationsReady.firebase}
                className="w-full rounded-lg bg-[#571C2C] py-2.5 text-sm font-medium text-[#F8F4ED] transition-colors hover:bg-[#38121F] disabled:opacity-60"
              >
                {submitting ? 'Creating Account...' : 'Create Account & Send Verification'}
              </button>
            </form>

            <p className="border-t border-[#DDD4C6] pt-4 text-center text-sm text-[#665E59]">
              Already registered?{' '}
              <Link
                href={nextPath ? `/login?next=${encodeURIComponent(nextPath)}` : '/login'}
                className="font-medium text-[#571C2C] hover:underline"
              >
                Sign in
              </Link>
            </p>
          </div>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
