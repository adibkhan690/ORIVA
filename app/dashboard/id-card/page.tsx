'use client';

import React from 'react';
import Link from 'next/link';
import { Printer } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { QrCodeView } from '@/components/ui/qr-code-view';
import { StatusText } from '@/components/ui/status-text';
import { OrivaLogo } from '@/components/ui/oriva-logo';
import { useAuth } from '@/components/providers/auth-provider';
import { getPublicAppUrl } from '@/lib/env';
import { ROLE_LABELS } from '@/lib/types';

export default function DigitalIdPage() {
  const { profile, role, membership } = useAuth();
  const verifyUrl = membership
    ? `${getPublicAppUrl()}/verify/${encodeURIComponent(membership.member_code)}`
    : '';

  return (
    <WorkspaceShell
      title="Digital ORIVA ID"
      breadcrumb="ORIVA / Workspace / Digital ID"
      actions={
        membership && (
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-1.5 text-xs font-medium text-[#1E1617] hover:bg-[#F3E7CE]"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Print Credential</span>
          </button>
        )
      }
    >
      {!membership ? (
        <div className="max-w-xl rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-8 space-y-4">
          <h2 className="font-display text-xl font-semibold text-[#1E1617]">
            No Active Membership ID Issued
          </h2>
          <p className="text-sm text-[#5E514F]">
            Digital ORIVA IDs are issued automatically when your membership application is approved by an authorized administrator.
          </p>
          <Link
            href="/dashboard/membership"
            className="inline-block rounded-lg bg-[#8A112C] px-4 py-2 text-sm font-medium text-[#FAF1DF] hover:bg-[#680C21]"
          >
            Go to Membership Portal
          </Link>
        </div>
      ) : (
        <div className="max-w-xl space-y-6">
          {/* Official Digital Credential Card */}
          <div className="overflow-hidden rounded-2xl border border-[#D29F58]/60 bg-gradient-to-r from-[#8A112C] via-[#730F26] to-[#633056] text-[#FAF1DF] shadow-sm">
            <div className="flex items-center justify-between border-b border-[#D29F58]/35 px-6 py-4">
              <OrivaLogo variant="card-dark" />
              <p className="text-xs font-medium text-[#FAF1DF]/85">Official Digital Member Credential</p>
            </div>

            <div className="grid grid-cols-1 gap-6 bg-[#FAF1DF] p-6 text-[#1E1617] sm:grid-cols-12 sm:items-center">
              <div className="space-y-3 sm:col-span-7">
                <div>
                  <p className="text-xs text-[#5E514F]">Member Name</p>
                  <p className="font-display text-xl font-bold text-[#1E1617]">
                    {profile?.full_name || 'ORIVA Member'}
                  </p>
                  {profile?.organization_title && (
                    <p className="text-xs text-[#5E514F]">{profile.organization_title}</p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <p className="text-[#5E514F]">Member ID</p>
                    <p className="font-mono font-semibold text-[#8A112C]">{membership.member_code}</p>
                  </div>
                  <div>
                    <p className="text-[#5E514F]">Standing</p>
                    <StatusText status={membership.status} />
                  </div>
                  <div>
                    <p className="text-[#5E514F]">Tier / Role</p>
                    <p className="font-medium text-[#1E1617]">
                      {membership.tier} · {ROLE_LABELS[role]}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#5E514F]">Valid Through</p>
                    <p className="font-mono tabular-nums">
                      {membership.expires_at
                        ? new Date(membership.expires_at).toLocaleDateString()
                        : 'Perpetual'}
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex justify-center sm:col-span-5 sm:justify-end">
                <QrCodeView
                  value={verifyUrl}
                  size={150}
                  fileName={`${membership.member_code}.png`}
                />
              </div>
            </div>
          </div>

          <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4 text-xs text-[#5E514F]">
            <span>Public verification link:</span>
            <Link
              href={`/verify/${encodeURIComponent(membership.member_code)}`}
              className="font-mono font-medium text-[#8A112C] hover:underline"
            >
              /verify/{membership.member_code}
            </Link>
          </div>
        </div>
      )}
    </WorkspaceShell>
  );
}
