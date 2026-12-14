'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2 } from 'lucide-react';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import { OrivaLogo } from '@/components/ui/oriva-logo';
import { friendlyErrorMessage, useNotify } from '@/components/providers/notification-provider';
import { sendPasswordReset } from '@/lib/firebase/client';

export default function ForgotPasswordPage() {
  const notify = useNotify();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await sendPasswordReset(email.trim());
      setSent(true);
      notify.success('Password reset sent', 'Check your inbox for the recovery link.');
    } catch (err) {
      const msg = friendlyErrorMessage(err, 'Unable to send reset email.');
      setError(msg);
      notify.error('Recovery failed', msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF1DF]">
      <PublicHeader />
      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-14">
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
              <p className="text-xs font-medium text-[#D05D48]">Account Recovery</p>
              <h1 className="font-display text-2xl font-bold text-[#1E1617]">Reset Your Password</h1>
              <p className="text-sm text-[#5E514F]">
                Enter your registered email address and ORIVA will dispatch a secure password reset link.
              </p>
            </div>

            {sent ? (
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-[#166534]">
                  <CheckCircle2 className="h-5 w-5" />
                  <p className="text-sm font-medium">Password reset email sent</p>
                </div>
                <p className="text-sm text-[#5E514F]">
                  Check your inbox (and spam folder) for <span className="font-medium text-[#1E1617]">{email}</span> to complete resetting your password.
                </p>
                <Link
                  href="/login"
                  className="inline-block rounded-lg bg-[#8A112C] px-4 py-2 text-sm font-medium text-[#FAF1DF] hover:bg-[#680C21]"
                >
                  Return to Sign In
                </Link>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                {error && (
                  <div className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]">
                    {error}
                  </div>
                )}
                <div className="space-y-1.5">
                  <label htmlFor="reset-email" className="block text-sm font-medium text-[#1E1617]">
                    Email Address
                  </label>
                  <input
                    id="reset-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2.5 text-sm focus:border-[#8A112C] focus:outline-none"
                  />
                  <p className="text-[11px] text-[#5E514F]">
                    Enter the email address used when registering your ORIVA account.
                  </p>
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full rounded-lg bg-[#8A112C] py-2.5 text-sm font-medium text-[#FAF1DF] transition-colors hover:bg-[#680C21] disabled:opacity-60"
                >
                  {submitting ? 'Sending...' : 'Send Password Reset Email'}
                </button>
                <p className="border-t border-[#E3D4B7] pt-4 text-center text-sm text-[#5E514F]">
                  Remembered your password?{' '}
                  <Link href="/login" className="font-medium text-[#8A112C] hover:underline">
                    Return to Sign In
                  </Link>
                </p>
              </form>
            )}
          </div>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
