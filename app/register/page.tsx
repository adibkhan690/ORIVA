'use client';

import React, { useEffect, useState } from 'react';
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
      const target = getSafeNextPath();
      router.push(target ? `/verify-email?next=${encodeURIComponent(target)}` : '/verify-email');
    } catch (err) {
      const msg = friendlyErrorMessage(err, 'Unable to register account.');
      setError(msg);
      notify.error('Registration failed', msg);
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
              <p className="text-xs font-medium text-[#D05D48]">Account Registration</p>
              <h1 className="font-display text-2xl font-bold text-[#1E1617]">Create ORIVA Account</h1>
              <p className="text-sm text-[#5E514F]">
                Register to apply for membership, claim guest ticket purchases, or access departmental operations.
              </p>
            </div>

            <TicketBuyerNotice compact />

            {!integrationsReady.firebase && (
              <div className="rounded-lg border border-[#B45309]/30 bg-[#FFFBEB] p-4 text-xs text-[#92400E]">
                Authentication environment variables are not configured yet. Add your project keys before registering.
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="reg-name" className="block text-sm font-medium text-[#1E1617]">
                  Full Name
                </label>
                <input
                  id="reg-name"
                  required
                  autoComplete="name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Ayesha Rahman"
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2.5 text-sm focus:border-[#8A112C] focus:outline-none"
                />
                <p className="text-[11px] text-[#5E514F]">
                  Used on event ticket passes and membership credentials.
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="reg-email" className="block text-sm font-medium text-[#1E1617]">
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
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2.5 text-sm focus:border-[#8A112C] focus:outline-none"
                />
                <p className="text-[11px] text-[#5E514F]">
                  A verification link will be sent to activate sign-in access.
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="reg-pass" className="block text-sm font-medium text-[#1E1617]">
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
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2.5 text-sm focus:border-[#8A112C] focus:outline-none"
                />
                <PasswordStrengthMeter password={password} />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="reg-confirm" className="block text-sm font-medium text-[#1E1617]">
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
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2.5 text-sm focus:border-[#8A112C] focus:outline-none"
                />
                {passwordsMatch && (
                  <p className="text-xs font-medium text-[#166534]">Passwords match</p>
                )}
                {passwordsMismatch && (
                  <p className="text-xs font-medium text-[#B91C1C]">Passwords do not match</p>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting || !integrationsReady.firebase}
                className="w-full rounded-lg bg-[#8A112C] py-2.5 text-sm font-medium text-[#FAF1DF] transition-colors hover:bg-[#680C21] disabled:opacity-60"
              >
                {submitting ? 'Creating Account...' : 'Create Account & Send Verification'}
              </button>
            </form>

            <p className="border-t border-[#E3D4B7] pt-4 text-center text-sm text-[#5E514F]">
              Already registered?{' '}
              <Link
                href={nextPath ? `/login?next=${encodeURIComponent(nextPath)}` : '/login'}
                className="font-medium text-[#8A112C] hover:underline"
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
