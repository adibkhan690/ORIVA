'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import { registerWithEmail } from '@/lib/firebase/client';
import { useAuth } from '@/components/providers/auth-provider';

export default function RegisterPage() {
  const router = useRouter();
  const { firebaseUser, integrationsReady } = useAuth();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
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
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      await registerWithEmail({
        email: email.trim(),
        password,
        fullName: fullName.trim(),
      });
      router.push('/verify-email');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register account.');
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
            <p className="text-xs font-medium text-[#C45B3E]">Account Registration</p>
            <h1 className="font-display text-2xl font-bold text-[#1B1615]">Create ORIVA Account</h1>
            <p className="text-sm text-[#5C514E]">
              Register to apply for membership, claim guest ticket purchases, or access departmental operations.
            </p>
          </div>

          {!integrationsReady.firebase && (
            <div className="rounded-lg border border-[#B45309]/30 bg-[#FFFBEB] p-4 text-xs text-[#92400E]">
              Firebase Authentication is not configured yet. Follow <span className="font-mono">FIREBASE_SETUP.md</span> first.
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="reg-name" className="block text-sm font-medium text-[#1B1615]">
                Full Name
              </label>
              <input
                id="reg-name"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Jane Doe"
                className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3.5 py-2.5 text-sm focus:border-[#6B1D2F] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="reg-email" className="block text-sm font-medium text-[#1B1615]">
                Email Address
              </label>
              <input
                id="reg-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@organization.org"
                className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3.5 py-2.5 text-sm focus:border-[#6B1D2F] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="reg-pass" className="block text-sm font-medium text-[#1B1615]">
                Password (min. 8 characters)
              </label>
              <input
                id="reg-pass"
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Create a strong password"
                className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3.5 py-2.5 text-sm focus:border-[#6B1D2F] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="reg-confirm" className="block text-sm font-medium text-[#1B1615]">
                Confirm Password
              </label>
              <input
                id="reg-confirm"
                type="password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3.5 py-2.5 text-sm focus:border-[#6B1D2F] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submitting || !integrationsReady.firebase}
              className="w-full rounded-lg bg-[#6B1D2F] py-2.5 text-sm font-medium text-[#FAF7F2] hover:bg-[#541524] disabled:opacity-60"
            >
              {submitting ? 'Creating Account...' : 'Create Account & Send Verification'}
            </button>
          </form>

          <p className="border-t border-[#E5DDD0] pt-4 text-center text-sm text-[#5C514E]">
            Already registered?{' '}
            <Link href="/login" className="font-medium text-[#6B1D2F] hover:underline">
              Sign in
            </Link>
          </p>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
