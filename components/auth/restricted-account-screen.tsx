'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Clock, LogOut, RefreshCw, ShieldAlert } from 'lucide-react';
import { OrivaLogo } from '@/components/ui/oriva-logo';
import type { RestrictionLockInfo } from '@/components/providers/auth-provider';

const RESTRICTION_TITLES: Record<string, string> = {
  temporarily_restricted: 'Account Temporarily Restricted',
  permanently_banned: 'Account Permanently Banned',
  access_restricted: 'Account Access Restricted',
  email_blocked: 'Account Email Blocked',
  suspended: 'Account Suspended',
};

export function RestrictedAccountScreen({
  restriction,
  email,
  onRefresh,
  onSignOut,
}: {
  restriction: RestrictionLockInfo;
  email?: string | null;
  onRefresh: () => Promise<void>;
  onSignOut: () => Promise<void>;
}) {
  const [refreshing, setRefreshing] = useState(false);

  const title = RESTRICTION_TITLES[restriction.status] || 'Account Access Restricted';

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F4ED] px-4 py-12 flex items-center justify-center">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-[#9B2C2C]/30 bg-[#FFFCF7] shadow-md">
        <div className="h-1.5 w-full bg-[#571C2C]" aria-hidden="true" />
        <div className="space-y-6 p-6 sm:p-8">
          <div className="flex items-center justify-between gap-4 border-b border-[#DDD4C6] pb-4">
            <OrivaLogo variant="auth" />
            <span className="rounded-full border border-[#9B2C2C]/30 bg-[#FBF2F1] px-3 py-1 text-xs font-semibold text-[#7D2020]">
              {restriction.status.replace(/_/g, ' ').toUpperCase()}
            </span>
          </div>

          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-[#FBF2F1] p-2.5 text-[#9B2C2C] shrink-0">
              <ShieldAlert className="h-6 w-6" />
            </div>
            <div className="space-y-1.5">
              <h1 className="font-display text-2xl font-bold text-[#282321]">{title}</h1>
              <p className="text-sm leading-relaxed text-[#665E59]">
                Access to ORIVA workspace tools, dashboards, and internal records is currently locked for{' '}
                <strong className="text-[#282321]">{email || 'this account'}</strong>.
              </p>
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-[#DDD4C6] bg-[#F8F4ED] p-4 text-xs">
            <div>
              <p className="font-semibold uppercase tracking-wide text-[#571C2C]">Status Notice</p>
              <p className="mt-1 text-sm text-[#282321]">
                {restriction.reason || restriction.message || 'Administrative restriction applied.'}
              </p>
            </div>

            {restriction.expiresAt && (
              <div className="flex items-center gap-2 border-t border-[#DDD4C6] pt-2.5 text-[#665E59]">
                <Clock className="h-3.5 w-3.5 text-[#571C2C]" />
                <span>
                  Scheduled lift:{' '}
                  <strong className="font-mono text-[#282321]">
                    {new Date(restriction.expiresAt).toLocaleString()}
                  </strong>
                </span>
              </div>
            )}

            {!restriction.expiresAt && restriction.updatedAt && (
              <div className="flex items-center gap-2 border-t border-[#DDD4C6] pt-2.5 text-[#665E59]">
                <Clock className="h-3.5 w-3.5 text-[#571C2C]" />
                <span>
                  Effective since:{' '}
                  <strong className="font-mono text-[#282321]">
                    {new Date(restriction.updatedAt).toLocaleString()}
                  </strong>
                </span>
              </div>
            )}
          </div>

          <div className="rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] p-3.5 text-xs text-[#665E59]">
            Believe this restriction was applied in error or ready to submit an administrative review?{' '}
            <Link href="/contact" className="font-semibold text-[#571C2C] underline">
              Contact ORIVA Governance Support
            </Link>
            .
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-4 py-2 text-xs font-medium text-[#282321] hover:bg-[#EEE7DD] disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{refreshing ? 'Checking...' : 'Check Status Again'}</span>
            </button>

            <button
              type="button"
              onClick={() => void onSignOut()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F]"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
