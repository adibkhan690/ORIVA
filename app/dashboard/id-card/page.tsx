'use client';

import React from 'react';
import Link from 'next/link';
import { Printer, ShieldCheck } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { QrCodeView } from '@/components/ui/qr-code-view';
import { StatusText } from '@/components/ui/status-text';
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
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5DDD0] bg-white px-3 py-1.5 text-xs font-medium text-[#1B1615] hover:bg-[#F3EDE4]"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Print Credential</span>
          </button>
        )
      }
    >
      {!membership ? (
        <div className="max-w-xl rounded-xl border border-[#E5DDD0] bg-white p-8 space-y-4">
          <h2 className="font-display text-xl font-semibold text-[#1B1615]">
            No Active Membership ID Issued
          </h2>
          <p className="text-sm text-[#5C514E]">
            Digital ORIVA IDs are issued automatically when your membership application is approved by an authorized administrator.
          </p>
          <Link
            href="/dashboard/membership"
            className="inline-block rounded-lg bg-[#6B1D2F] px-4 py-2 text-sm font-medium text-[#FAF7F2] hover:bg-[#541524]"
          >
            Go to Membership Portal
          </Link>
        </div>
      ) : (
        <div className="max-w-xl space-y-6">
          {/* Official Digital Credential Card */}
          <div className="overflow-hidden rounded-2xl border border-[#6B1D2F]/20 bg-[#6B1D2F] text-[#FAF7F2] shadow-sm">
            <div className="flex items-center justify-between border-b border-[#FAF7F2]/15 px-6 py-4">
              <div>
                <p className="font-display text-lg font-bold tracking-tight">ORIVA</p>
                <p className="text-xs text-[#FAF7F2]/75">Official Digital Member Credential</p>
              </div>
              <ShieldCheck className="h-6 w-6 text-[#C45B3E]" />
            </div>

            <div className="grid grid-cols-1 gap-6 bg-[#FAF7F2] p-6 text-[#1B1615] sm:grid-cols-12 sm:items-center">
              <div className="space-y-3 sm:col-span-7">
                <div>
                  <p className="text-xs text-[#5C514E]">Member Name</p>
                  <p className="font-display text-xl font-bold text-[#1B1615]">
                    {profile?.full_name || 'ORIVA Member'}
                  </p>
                  {profile?.organization_title && (
                    <p className="text-xs text-[#5C514E]">{profile.organization_title}</p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <p className="text-[#5C514E]">Member ID</p>
                    <p className="font-mono font-semibold text-[#6B1D2F]">{membership.member_code}</p>
                  </div>
                  <div>
                    <p className="text-[#5C514E]">Standing</p>
                    <StatusText status={membership.status} />
                  </div>
                  <div>
                    <p className="text-[#5C514E]">Tier / Role</p>
                    <p className="font-medium text-[#1B1615]">
                      {membership.tier} · {ROLE_LABELS[role]}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#5C514E]">Valid Through</p>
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

          <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5DDD0] bg-white p-4 text-xs text-[#5C514E]">
            <span>Public verification link:</span>
            <Link
              href={`/verify/${encodeURIComponent(membership.member_code)}`}
              className="font-mono font-medium text-[#6B1D2F] hover:underline"
            >
              /verify/{membership.member_code}
            </Link>
          </div>
        </div>
      )}
    </WorkspaceShell>
  );
}
