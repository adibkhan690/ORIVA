'use client';

import React, { use, useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Search, ShieldAlert, XCircle } from 'lucide-react';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import { StatusText } from '@/components/ui/status-text';

interface VerificationResponse {
  found: boolean;
  type: 'member' | 'ticket';
  error?: string;
  verification?: {
    memberCode?: string;
    status: string;
    digitalIdStatus?: string;
    onHoldStartedAt?: string | null;
    holdExpiresAt?: string | null;
    retiredAt?: string | null;
    tier?: string;
    joinedAt?: string;
    expiresAt?: string;
    fullName?: string;
    title?: string;
    avatarUrl?: string;
    departments?: { roleTitle: string; name: string }[];
    ticketNumber?: string;
    holderName?: string;
    issuedAt?: string;
    event?: { title: string; start_at: string; venue_name: string };
    ticketType?: { name: string };
  };
}

export default function VerifyCodePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  let initialCode = '';
  if (code && code !== 'lookup') {
    try {
      initialCode = decodeURIComponent(code);
    } catch {
      initialCode = '';
    }
  }
  const [inputCode, setInputCode] = useState(initialCode);
  const [result, setResult] = useState<VerificationResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const verify = useCallback(async (target: string) => {
    if (!target.trim()) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/verify/${encodeURIComponent(target.trim())}`);
      const data = await res.json();
      setResult(data);
    } catch {
      setResult({ found: false, type: 'member', error: 'Unable to reach verification service.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialCode) {
      void Promise.resolve().then(() => verify(initialCode));
    }
  }, [initialCode, verify]);

  const statusVal = result?.verification?.status || '';
  const digitalIdStatus = result?.verification?.digitalIdStatus || '';
  const isSuspendedOrRevoked =
    ['suspended', 'revoked', 'former_member', 'cancelled', 'expired'].includes(statusVal) ||
    ['retired', 'on_hold'].includes(digitalIdStatus);
  const isOnLeave = statusVal === 'on_leave' || digitalIdStatus === 'on_leave';
  const displayStatus =
    result?.type === 'member' && digitalIdStatus && digitalIdStatus !== 'active'
      ? digitalIdStatus
      : statusVal;

  return (
    <div className="min-h-screen flex flex-col bg-[#F8F4ED]">
      <PublicHeader />
      <main className="flex-1 mx-auto w-full max-w-2xl px-6 py-14 space-y-8">
        <div className="space-y-2">
          <p className="text-sm font-medium text-[#9C4E39]">Official Registry Check</p>
          <h1 className="font-display text-3xl font-bold text-[#282321]">
            Verify Digital ORIVA ID or Event Ticket
          </h1>
          <p className="text-sm text-[#665E59]">
            Enter a Member ID (<span className="font-mono">ORV-MEM-...</span>) or Ticket Number (<span className="font-mono">ORV-TKT-...</span>) to confirm live organizational standing.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void verify(inputCode);
          }}
          className="flex flex-col gap-3 rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 sm:flex-row"
        >
          <input
            value={inputCode}
            onChange={(e) => setInputCode(e.target.value)}
            placeholder="ORV-MEM-2026-XXXXXX or ORV-TKT-..."
            aria-label="Verification code"
            className="flex-1 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3.5 py-2 text-sm font-mono focus:border-[#571C2C] focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#571C2C] px-5 py-2 text-sm font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
          >
            <Search className="h-4 w-4" />
            <span>{loading ? 'Checking...' : 'Verify'}</span>
          </button>
        </form>

        {result && (
          <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-5">
            {result.found && result.verification ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DDD4C6] pb-4">
                  <div
                    className={`flex items-center gap-2 ${
                      isSuspendedOrRevoked
                        ? 'text-[#9B2C2C]'
                        : isOnLeave
                          ? 'text-[#8A5A1A]'
                          : 'text-[#245C3E]'
                    }`}
                  >
                    {isSuspendedOrRevoked || isOnLeave ? (
                      <ShieldAlert className="h-5 w-5" />
                    ) : (
                      <CheckCircle2 className="h-5 w-5" />
                    )}
                    <span className="font-display text-lg font-semibold">
                      {result.type === 'member'
                        ? 'ORIVA Member Registry Record'
                        : 'Verified Event Ticket'}
                    </span>
                  </div>
                  <StatusText status={displayStatus} />
                </div>

                {result.type === 'member' ? (
                  <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
                    {result.verification.avatarUrl ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={result.verification.avatarUrl}
                        alt={result.verification.fullName || 'Member'}
                        referrerPolicy="no-referrer"
                        className="h-20 w-20 shrink-0 rounded-xl border border-[#DDD4C6] object-cover bg-[#F8F4ED]"
                      />
                    ) : (
                      <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl border border-[#DDD4C6] bg-[#F8F4ED] font-display text-2xl font-bold text-[#571C2C]">
                        {(result.verification.fullName || 'O').slice(0, 1).toUpperCase()}
                      </div>
                    )}

                    <div className="flex-1 space-y-2.5 text-sm">
                      <p>
                        <span className="text-[#665E59]">Member Name: </span>
                        <span className="font-semibold text-[#282321]">
                          {result.verification.fullName}
                        </span>
                      </p>
                      <p>
                        <span className="text-[#665E59]">Member ID: </span>
                        <span className="font-mono font-semibold text-[#571C2C]">
                          {result.verification.memberCode}
                        </span>
                      </p>
                      <p>
                        <span className="text-[#665E59]">Standing Tier: </span>
                        <span>{result.verification.tier}</span>
                      </p>
                      {result.verification.joinedAt && (
                        <p>
                          <span className="text-[#665E59]">Member Since: </span>
                          <span className="font-mono tabular-nums">
                            {new Date(result.verification.joinedAt).toLocaleDateString()}
                          </span>
                        </p>
                      )}
                      {result.verification.departments && result.verification.departments.length > 0 && (
                        <p>
                          <span className="text-[#665E59]">Department(s): </span>
                          <span>
                            {result.verification.departments
                              .map((d) => `${d.name} (${d.roleTitle})`)
                              .join(', ')}
                          </span>
                        </p>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3 text-sm">
                    <p>
                      <span className="text-[#665E59]">Ticket Number: </span>
                      <span className="font-mono font-semibold text-[#571C2C]">
                        {result.verification.ticketNumber}
                      </span>
                    </p>
                    <p>
                      <span className="text-[#665E59]">Holder: </span>
                      <span className="font-semibold text-[#282321]">
                        {result.verification.holderName}
                      </span>
                    </p>
                    <p>
                      <span className="text-[#665E59]">Event: </span>
                      <span>{result.verification.event?.title}</span>
                    </p>
                    <p>
                      <span className="text-[#665E59]">Category: </span>
                      <span>{result.verification.ticketType?.name}</span>
                    </p>
                  </div>
                )}
              </>
            ) : (
              <div className="flex items-center gap-3 text-[#9B2C2C]">
                <XCircle className="h-5 w-5 shrink-0" />
                <p className="text-sm font-medium">
                  {result.error || 'Record not found in ORIVA verification registry.'}
                </p>
              </div>
            )}
          </div>
        )}
      </main>
      <PublicFooter />
    </div>
  );
}
