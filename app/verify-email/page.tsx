'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { MailCheck, RefreshCw } from 'lucide-react';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import { OrivaLogo } from '@/components/ui/oriva-logo';
import { friendlyErrorMessage, useNotify } from '@/components/providers/notification-provider';
import { resendVerificationEmail } from '@/lib/firebase/client';
import { useAuth } from '@/components/providers/auth-provider';

export default function VerifyEmailPage() {
  const router = useRouter();
  const notify = useNotify();
  const { firebaseUser, loading, refreshSession, signOut } = useAuth();
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    const rawNext =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('next') || ''
        : '';
    const safeNext = rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '';
    if (!loading && !firebaseUser) {
      router.replace(safeNext ? `/login?next=${encodeURIComponent(safeNext)}` : '/login');
    } else if (!loading && firebaseUser?.emailVerified) {
      router.replace(safeNext || '/dashboard');
    }
  }, [loading, firebaseUser, router]);

  const handleCheckVerified = async () => {
    setError('');
    setStatusMsg('');
    setChecking(true);
    try {
      await refreshSession(false);
      const msg = 'Verification status checked. If verified, you will be redirected automatically.';
      setStatusMsg(msg);
      notify.info('Verification status checked', msg);
    } catch {
      const msg = 'Could not refresh verification status. Please try again.';
      setError(msg);
      notify.error('Verification check failed', msg);
    } finally {
      setChecking(false);
    }
  };

  const handleResend = async () => {
    setError('');
    setStatusMsg('');
    try {
      await resendVerificationEmail();
      const msg = 'A fresh verification email has been dispatched to your inbox.';
      setStatusMsg(msg);
      notify.success('Verification email sent', msg);
    } catch (err) {
      const msg = friendlyErrorMessage(err, 'Unable to resend verification email.');
      setError(msg);
      notify.error('Could not resend email', msg);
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
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#8A112C]/10 text-[#8A112C]">
                <MailCheck className="h-5 w-5" />
              </div>
              <h1 className="font-display text-2xl font-bold text-[#1E1617]">Verify Your Email</h1>
              <p className="text-sm leading-relaxed text-[#5E514F]">
                Unverified accounts cannot access protected ORIVA workflows. Open the verification link sent to{' '}
                <span className="font-medium text-[#1E1617]">{firebaseUser?.email}</span>, then click below to continue.
              </p>
            </div>

            {statusMsg && (
              <div className="rounded-lg border border-[#166534]/30 bg-[#ECFDF5] px-4 py-3 text-xs text-[#166534]">
                {statusMsg}
              </div>
            )}
            {error && (
              <div className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]">
                {error}
              </div>
            )}

            <div className="space-y-3">
              <button
                type="button"
                disabled={checking}
                onClick={handleCheckVerified}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#8A112C] py-2.5 text-sm font-medium text-[#FAF1DF] transition-colors hover:bg-[#680C21] disabled:opacity-60"
              >
                <RefreshCw className={`h-4 w-4 ${checking ? 'animate-spin' : ''}`} />
                <span>{checking ? 'Checking...' : 'I Have Verified My Email'}</span>
              </button>

              <button
                type="button"
                onClick={handleResend}
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] py-2.5 text-sm font-medium text-[#1E1617] hover:bg-[#F3E7CE]"
              >
                Resend Verification Email
              </button>

              <button
                type="button"
                onClick={async () => {
                  await signOut();
                  router.push('/login');
                }}
                className="w-full py-2 text-xs font-medium text-[#5E514F] hover:text-[#1E1617]"
              >
                Sign out and use another account
              </button>
            </div>
          </div>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
