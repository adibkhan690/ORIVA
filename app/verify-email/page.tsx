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
    <div className="min-h-screen flex flex-col bg-[#F8F4ED]">
      <PublicHeader />
      <main className="oriva-page-enter flex-1 flex items-center justify-center px-4 sm:px-6 py-14">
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
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#571C2C]/10 text-[#571C2C]">
                <MailCheck className="h-5 w-5" />
              </div>
              <h1 className="font-display text-2xl font-bold text-[#282321]">Verify Your Email</h1>
              <p className="text-sm leading-relaxed text-[#665E59]">
                Unverified accounts cannot access protected ORIVA workflows. Open the verification link sent to{' '}
                <span className="font-medium text-[#282321]">{firebaseUser?.email}</span>, then click below to continue.
              </p>
            </div>

            {statusMsg && (
              <div className="rounded-lg border border-[#245C3E]/30 bg-[#F1F6F3] px-4 py-3 text-xs text-[#245C3E]">
                {statusMsg}
              </div>
            )}
            {error && (
              <div className="rounded-lg border border-[#9B2C2C]/30 bg-[#FBF2F1] px-4 py-3 text-xs text-[#9B2C2C]">
                {error}
              </div>
            )}

            <div className="space-y-3">
              <button
                type="button"
                disabled={checking}
                onClick={handleCheckVerified}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#571C2C] py-2.5 text-sm font-medium text-[#F8F4ED] transition-colors hover:bg-[#38121F] disabled:opacity-60"
              >
                <RefreshCw className={`h-4 w-4 ${checking ? 'animate-spin' : ''}`} />
                <span>{checking ? 'Checking...' : 'I Have Verified My Email'}</span>
              </button>

              <button
                type="button"
                onClick={handleResend}
                className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] py-2.5 text-sm font-medium text-[#282321] hover:bg-[#EEE7DD]"
              >
                Resend Verification Email
              </button>

              <button
                type="button"
                onClick={async () => {
                  await signOut();
                  router.push('/login');
                }}
                className="w-full py-2 text-xs font-medium text-[#665E59] hover:text-[#282321]"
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
