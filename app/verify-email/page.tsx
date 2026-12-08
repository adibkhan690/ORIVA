'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { MailCheck, RefreshCw } from 'lucide-react';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import { resendVerificationEmail } from '@/lib/firebase/client';
import { useAuth } from '@/components/providers/auth-provider';

export default function VerifyEmailPage() {
  const router = useRouter();
  const { firebaseUser, loading, refreshSession, signOut } = useAuth();
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (!loading && !firebaseUser) {
      router.replace('/login');
    } else if (!loading && firebaseUser?.emailVerified) {
      router.replace('/dashboard');
    }
  }, [loading, firebaseUser, router]);

  const handleCheckVerified = async () => {
    setError('');
    setStatusMsg('');
    setChecking(true);
    try {
      await refreshSession(false);
      setStatusMsg('Verification status checked. If verified, you will be redirected automatically.');
    } catch {
      setError('Could not refresh verification status.');
    } finally {
      setChecking(false);
    }
  };

  const handleResend = async () => {
    setError('');
    setStatusMsg('');
    try {
      await resendVerificationEmail();
      setStatusMsg('A fresh verification email has been dispatched to your inbox.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend verification email.');
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF7F2]">
      <PublicHeader />
      <main className="flex-1 flex items-center justify-center px-6 py-14">
        <div className="w-full max-w-md rounded-xl border border-[#E5DDD0] bg-white p-8 space-y-6">
          <div className="space-y-2">
            <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#6B1D2F]/10 text-[#6B1D2F]">
              <MailCheck className="h-5 w-5" />
            </div>
            <h1 className="font-display text-2xl font-bold text-[#1B1615]">Verify Your Email</h1>
            <p className="text-sm leading-relaxed text-[#5C514E]">
              Unverified accounts cannot access protected ORIVA workflows. Open the verification link sent to{' '}
              <span className="font-medium text-[#1B1615]">{firebaseUser?.email}</span>, then click below to continue.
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
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#6B1D2F] py-2.5 text-sm font-medium text-[#FAF7F2] hover:bg-[#541524] disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${checking ? 'animate-spin' : ''}`} />
              <span>{checking ? 'Checking...' : 'I Have Verified My Email'}</span>
            </button>

            <button
              type="button"
              onClick={handleResend}
              className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] py-2.5 text-sm font-medium text-[#1B1615] hover:bg-[#F3EDE4]"
            >
              Resend Verification Email
            </button>

            <button
              type="button"
              onClick={async () => {
                await signOut();
                router.push('/login');
              }}
              className="w-full py-2 text-xs font-medium text-[#5C514E] hover:text-[#1B1615]"
            >
              Sign out and use another account
            </button>
          </div>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
