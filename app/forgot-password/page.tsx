'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2 } from 'lucide-react';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import { sendPasswordReset } from '@/lib/firebase/client';

export default function ForgotPasswordPage() {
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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send reset email.');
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
            <p className="text-xs font-medium text-[#C45B3E]">Account Recovery</p>
            <h1 className="font-display text-2xl font-bold text-[#1B1615]">Reset Your Password</h1>
            <p className="text-sm text-[#5C514E]">
              Enter your registered email address and Firebase Authentication will dispatch a password reset link.
            </p>
          </div>

          {sent ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-[#166534]">
                <CheckCircle2 className="h-5 w-5" />
                <p className="text-sm font-medium">Password reset email sent</p>
              </div>
              <p className="text-sm text-[#5C514E]">
                Check your inbox (and spam folder) for <span className="font-medium text-[#1B1615]">{email}</span> to complete resetting your password.
              </p>
              <Link
                href="/login"
                className="inline-block rounded-lg bg-[#6B1D2F] px-4 py-2 text-sm font-medium text-[#FAF7F2] hover:bg-[#541524]"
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
                <label htmlFor="reset-email" className="block text-sm font-medium text-[#1B1615]">
                  Email Address
                </label>
                <input
                  id="reset-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@organization.org"
                  className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3.5 py-2.5 text-sm focus:border-[#6B1D2F] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-lg bg-[#6B1D2F] py-2.5 text-sm font-medium text-[#FAF7F2] hover:bg-[#541524] disabled:opacity-60"
              >
                {submitting ? 'Sending...' : 'Send Password Reset Email'}
              </button>
            </form>
          )}
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
