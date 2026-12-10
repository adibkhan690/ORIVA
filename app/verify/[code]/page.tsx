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
  const initialCode = code && code !== 'lookup' ? decodeURIComponent(code) : '';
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
  const isSuspendedOrRevoked = ['suspended', 'revoked'].includes(statusVal);

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF1DF]">
      <PublicHeader />
      <main className="flex-1 mx-auto w-full max-w-2xl px-6 py-14 space-y-8">
        <div className="space-y-2">
          <p className="text-sm font-medium text-[#D05D48]">Official Registry Check</p>
          <h1 className="font-display text-3xl font-bold text-[#1E1617]">
            Verify Digital ORIVA ID or Event Ticket
          </h1>
          <p className="text-sm text-[#5E514F]">
            Enter a Member ID (<span className="font-mono">ORV-MEM-...</span>) or Ticket Number (<span className="font-mono">ORV-TKT-...</span>) to confirm live organizational standing.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void verify(inputCode);
          }}
          className="flex flex-col gap-3 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4 sm:flex-row"
        >
          <input
            value={inputCode}
            onChange={(e) => setInputCode(e.target.value)}
            placeholder="ORV-MEM-2026-XXXXXX or ORV-TKT-..."
            aria-label="Verification code"
            className="flex-1 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2 text-sm font-mono focus:border-[#8A112C] focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#8A112C] px-5 py-2 text-sm font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
          >
            <Search className="h-4 w-4" />
            <span>{loading ? 'Checking...' : 'Verify'}</span>
          </button>
        </form>

        {result && (
          <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-5">
            {result.found && result.verification ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E3D4B7] pb-4">
                  <div
                    className={`flex items-center gap-2 ${
                      isSuspendedOrRevoked ? 'text-[#B91C1C]' : 'text-[#166534]'
                    }`}
                  >
                    {isSuspendedOrRevoked ? (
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
                  <StatusText status={result.verification.status} />
                </div>

                {result.type === 'member' ? (
                  <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
                    {result.verification.avatarUrl ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={result.verification.avatarUrl}
                        alt={result.verification.fullName || 'Member'}
                        referrerPolicy="no-referrer"
                        className="h-20 w-20 shrink-0 rounded-xl border border-[#E3D4B7] object-cover bg-[#FAF1DF]"
                      />
                    ) : (
                      <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl border border-[#E3D4B7] bg-[#FAF1DF] font-display text-2xl font-bold text-[#8A112C]">
                        {(result.verification.fullName || 'O').slice(0, 1).toUpperCase()}
                      </div>
                    )}

                    <div className="flex-1 space-y-2.5 text-sm">
                      <p>
                        <span className="text-[#5E514F]">Member Name: </span>
                        <span className="font-semibold text-[#1E1617]">
                          {result.verification.fullName}
                        </span>
                      </p>
                      <p>
                        <span className="text-[#5E514F]">Member ID: </span>
                        <span className="font-mono font-semibold text-[#8A112C]">
                          {result.verification.memberCode}
                        </span>
                      </p>
                      <p>
                        <span className="text-[#5E514F]">Standing Tier: </span>
                        <span>{result.verification.tier}</span>
                      </p>
                      {result.verification.joinedAt && (
                        <p>
                          <span className="text-[#5E514F]">Member Since: </span>
                          <span className="font-mono tabular-nums">
                            {new Date(result.verification.joinedAt).toLocaleDateString()}
                          </span>
                        </p>
                      )}
                      {result.verification.departments && result.verification.departments.length > 0 && (
                        <p>
                          <span className="text-[#5E514F]">Department(s): </span>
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
                      <span className="text-[#5E514F]">Ticket Number: </span>
                      <span className="font-mono font-semibold text-[#8A112C]">
                        {result.verification.ticketNumber}
                      </span>
                    </p>
                    <p>
                      <span className="text-[#5E514F]">Holder: </span>
                      <span className="font-semibold text-[#1E1617]">
                        {result.verification.holderName}
                      </span>
                    </p>
                    <p>
                      <span className="text-[#5E514F]">Event: </span>
                      <span>{result.verification.event?.title}</span>
                    </p>
                    <p>
                      <span className="text-[#5E514F]">Category: </span>
                      <span>{result.verification.ticketType?.name}</span>
                    </p>
                  </div>
                )}
              </>
            ) : (
              <div className="flex items-center gap-3 text-[#B91C1C]">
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
