'use client';

import React, { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { sendPasswordReset } from '@/lib/firebase/client';
import { ROLE_LABELS } from '@/lib/types';

export default function DashboardSettingsPage() {
  const { firebaseUser, role, permissions } = useAuth();
  const [resetSent, setResetSent] = useState(false);

  const handlePasswordReset = async () => {
    if (!firebaseUser?.email) return;
    await sendPasswordReset(firebaseUser.email);
    setResetSent(true);
  };

  return (
    <WorkspaceShell title="Account Settings" breadcrumb="ORIVA / Workspace / Settings">
      <div className="max-w-2xl space-y-6">
        <section className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-4">
          <h2 className="font-display text-lg font-semibold text-[#1B1615]">
            Authentication &amp; Security
          </h2>
          <div className="space-y-2 text-sm">
            <p>
              <span className="text-[#5C514E]">Email: </span>
              <span className="font-medium text-[#1B1615]">{firebaseUser?.email}</span>
            </p>
            <p>
              <span className="text-[#5C514E]">Verification: </span>
              <span className="font-medium text-[#166534]">Verified via Firebase Auth</span>
            </p>
            <p>
              <span className="text-[#5C514E]">Assigned Role: </span>
              <span className="font-medium text-[#6B1D2F]">{ROLE_LABELS[role]}</span>
            </p>
            {permissions.length > 0 && (
              <p>
                <span className="text-[#5C514E]">Granted Permissions: </span>
                <span className="font-mono text-xs">{permissions.join(', ')}</span>
              </p>
            )}
          </div>

          <div className="border-t border-[#E5DDD0] pt-4">
            {resetSent ? (
              <div className="flex items-center gap-2 text-xs text-[#166534]">
                <CheckCircle2 className="h-4 w-4" />
                <span>Password reset link dispatched to {firebaseUser?.email}.</span>
              </div>
            ) : (
              <button
                type="button"
                onClick={handlePasswordReset}
                className="rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-4 py-2 text-xs font-medium text-[#1B1615] hover:bg-[#F3EDE4]"
              >
                Send Password Reset Email
              </button>
            )}
          </div>
        </section>
      </div>
    </WorkspaceShell>
  );
}
