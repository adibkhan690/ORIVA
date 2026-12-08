'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Printer, ShieldCheck } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { StatusText } from '@/components/ui/status-text';
import { QrCodeView } from '@/components/ui/qr-code-view';
import { useAuth } from '@/components/providers/auth-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type { OrderRecord } from '@/lib/types';

export default function DashboardOrdersPage() {
  const { authFetch, firebaseUser } = useAuth();
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [claimOrderNo, setClaimOrderNo] = useState('');
  const [claimMsg, setClaimMsg] = useState('');
  const [claimErr, setClaimErr] = useState('');

  const loadOrders = useCallback(async () => {
    try {
      const res = await authFetch('/api/orders?scope=mine');
      const data = await res.json();
      if (Array.isArray(data.orders)) setOrders(data.orders);
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    if (firebaseUser?.emailVerified) {
      void loadOrders();
    }
  }, [firebaseUser, loadOrders]);

  useOrivaRealtime(['orders', 'payments', 'tickets'], loadOrders, Boolean(firebaseUser?.emailVerified));

  const handleClaimGuest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser?.email) return;
    setClaimMsg('');
    setClaimErr('');
    const res = await authFetch('/api/orders/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderNumber: claimOrderNo,
        email: firebaseUser.email,
        claim: true,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setClaimErr(data.error || 'Could not claim guest order.');
    } else {
      setClaimMsg(`Order ${data.order.order_number} claimed to your account.`);
      setClaimOrderNo('');
      await loadOrders();
    }
  };

  return (
    <WorkspaceShell
      title="Tickets & Orders"
      breadcrumb="ORIVA / Workspace / Orders"
      actions={
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5DDD0] bg-white px-3 py-1.5 text-xs font-medium text-[#1B1615] hover:bg-[#F3EDE4]"
        >
          <Printer className="h-3.5 w-3.5" />
          <span>Print Tickets</span>
        </button>
      }
    >
      <div className="space-y-8">
        {/* Claim guest purchase */}
        <form
          onSubmit={handleClaimGuest}
          className="no-print flex flex-wrap items-center gap-3 rounded-xl border border-[#E5DDD0] bg-white p-4"
        >
          <ShieldCheck className="h-4 w-4 text-[#6B1D2F] shrink-0" />
          <input
            required
            value={claimOrderNo}
            onChange={(e) => setClaimOrderNo(e.target.value)}
            placeholder="Claim guest Order Number (ORV-ORD-...) matching your verified email"
            className="flex-1 min-w-[240px] rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-1.5 text-sm font-mono"
          />
          <button
            type="submit"
            className="rounded-lg bg-[#6B1D2F] px-4 py-1.5 text-xs font-medium text-[#FAF7F2] hover:bg-[#541524]"
          >
            Claim Purchase
          </button>
        </form>

        {claimMsg && (
          <p className="rounded-lg border border-[#166534]/30 bg-[#ECFDF5] px-4 py-2 text-xs text-[#166534]">
            {claimMsg}
          </p>
        )}
        {claimErr && (
          <p className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-4 py-2 text-xs text-[#B91C1C]">
            {claimErr}
          </p>
        )}

        {loading ? (
          <div className="h-48 animate-pulse rounded-xl border border-[#E5DDD0] bg-white" />
        ) : orders.length === 0 ? (
          <div className="rounded-xl border border-[#E5DDD0] bg-white p-10 text-center text-sm text-[#5C514E]">
            You have no ticket orders yet. Browse upcoming events to reserve seats.
          </div>
        ) : (
          <div className="space-y-6">
            {orders.map((ord) => (
              <div key={ord.id} className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5DDD0] pb-4">
                  <div className="space-y-1">
                    <p className="font-mono text-xs text-[#5C514E]">{ord.order_number}</p>
                    <h2 className="font-display text-lg font-semibold text-[#1B1615]">
                      {ord.event?.title || 'Event Order'}
                    </h2>
                    <p className="text-xs text-[#5C514E]">
                      {ord.ticket_type?.name} · Qty {ord.quantity} ·{' '}
                      <span className="font-mono font-semibold text-[#1B1615]">
                        {ord.currency} {Number(ord.total_amount).toFixed(2)}
                      </span>
                    </p>
                  </div>
                  <StatusText status={ord.status} />
                </div>

                {ord.tickets && ord.tickets.length > 0 ? (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {ord.tickets.map((t) => (
                      <div
                        key={t.id}
                        className="flex items-center justify-between gap-4 rounded-xl border border-[#E5DDD0] bg-[#FAF7F2] p-4"
                      >
                        <div className="space-y-1 min-w-0">
                          <p className="font-mono text-xs font-semibold text-[#6B1D2F] truncate">
                            {t.ticket_number}
                          </p>
                          <p className="text-sm font-medium text-[#1B1615] truncate">
                            {t.holder_name}
                          </p>
                          <StatusText status={t.status} />
                        </div>
                        <QrCodeView value={t.qr_token} size={105} fileName={`${t.ticket_number}.png`} />
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-[#5C514E]">
                    {ord.status === 'rejected'
                      ? `Payment rejected${ord.payment?.verification_notes ? `: ${ord.payment.verification_notes}` : '.'}`
                      : 'Awaiting finance administrator payment verification before QR tickets are issued.'}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </WorkspaceShell>
  );
}
