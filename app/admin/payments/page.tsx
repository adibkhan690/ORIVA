'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { StatusText } from '@/components/ui/status-text';
import { useAuth } from '@/components/providers/auth-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type { OrderRecord } from '@/lib/types';

export default function AdminPaymentsPage() {
  const { authFetch, firebaseUser } = useAuth();
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [notesByOrder, setNotesByOrder] = useState<Record<string, string>>({});
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const loadOrders = useCallback(async () => {
    const res = await authFetch('/api/orders');
    const data = await res.json();
    if (res.ok) {
      setOrders(data.orders || []);
    } else {
      setError(data.error || 'Could not load payment queue.');
    }
  }, [authFetch]);

  useEffect(() => {
    if (firebaseUser?.emailVerified) {
      void Promise.resolve().then(() => loadOrders());
    }
  }, [firebaseUser, loadOrders]);

  useOrivaRealtime(['orders', 'payments'], loadOrders, Boolean(firebaseUser?.emailVerified));

  const openReceipt = async (path: string) => {
    const res = await authFetch('/api/storage/signed-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bucket: 'payment-receipts', path }),
    });
    const data = await res.json();
    if (res.ok && data.signedUrl) {
      const a = document.createElement('a');
      a.href = data.signedUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
    }
  };

  const handleVerify = async (paymentId: string, orderId: string, decision: 'verified' | 'rejected') => {
    setProcessingId(paymentId);
    setError('');
    setMsg('');
    try {
      const res = await authFetch(`/api/payments/${paymentId}/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          decision,
          verificationNotes: notesByOrder[orderId] || '',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Verification failed.');
      } else {
        setMsg(
          decision === 'verified'
            ? `Payment verified. ${data.tickets?.length || 0} QR ticket(s) issued.`
            : 'Payment marked rejected.'
        );
        await loadOrders();
      }
    } finally {
      setProcessingId(null);
    }
  };

  return (
    <WorkspaceShell title="Manual Payment Verification" breadcrumb="ORIVA / Admin / Payments">
      <div className="space-y-6">
        {error && (
          <div className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]">
            {error}
          </div>
        )}
        {msg && (
          <div className="rounded-lg border border-[#166534]/30 bg-[#ECFDF5] px-4 py-3 text-xs text-[#166534]">
            {msg}
          </div>
        )}

        <div className="space-y-4">
          {orders.length === 0 ? (
            <div className="rounded-xl border border-[#E5DDD0] bg-white p-8 text-center text-sm text-[#5C514E]">
              No ticket orders found.
            </div>
          ) : (
            orders.map((ord) => (
              <div key={ord.id} className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5DDD0] pb-3">
                  <div>
                    <p className="font-mono text-xs text-[#6B1D2F]">{ord.order_number}</p>
                    <h2 className="font-display text-base font-semibold text-[#1B1615]">
                      {ord.buyer_name} ({ord.buyer_email})
                    </h2>
                    <p className="text-xs text-[#5C514E]">
                      {ord.event?.title} · {ord.ticket_type?.name} × {ord.quantity} ·{' '}
                      <span className="font-mono font-semibold text-[#1B1615]">
                        {ord.currency} {Number(ord.total_amount).toFixed(2)}
                      </span>
                    </p>
                  </div>
                  <StatusText status={ord.status} />
                </div>

                {ord.payment ? (
                  <div className="space-y-3 text-xs">
                    <div className="grid grid-cols-1 gap-2 rounded-lg bg-[#FAF7F2] p-3.5 sm:grid-cols-3">
                      <p>
                        <span className="text-[#5C514E]">Method: </span>
                        <span className="font-medium capitalize">
                          {ord.payment.method.replace(/_/g, ' ')}
                        </span>
                      </p>
                      <p>
                        <span className="text-[#5C514E]">Reference: </span>
                        <span className="font-mono font-semibold">
                          {ord.payment.transaction_reference}
                        </span>
                      </p>
                      <div>
                        {ord.payment.receipt_path ? (
                          <button
                            type="button"
                            onClick={() => openReceipt(ord.payment!.receipt_path)}
                            className="inline-flex items-center gap-1 font-medium text-[#6B1D2F] hover:underline"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            <span>Inspect Private Receipt</span>
                          </button>
                        ) : (
                          <span className="text-[#5C514E]">No receipt uploaded</span>
                        )}
                      </div>
                    </div>

                    {ord.payment.status === 'pending' && (
                      <div className="flex flex-wrap items-center gap-3">
                        <input
                          value={notesByOrder[ord.id] || ''}
                          onChange={(e) =>
                            setNotesByOrder((prev) => ({ ...prev, [ord.id]: e.target.value }))
                          }
                          placeholder="Verification note (optional)..."
                          className="flex-1 min-w-[200px] rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-1.5 text-xs"
                        />
                        <button
                          type="button"
                          disabled={processingId === ord.payment.id}
                          onClick={() => handleVerify(ord.payment!.id, ord.id, 'verified')}
                          className="rounded-lg bg-[#166534] px-4 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-60"
                        >
                          Verify &amp; Issue QR Tickets
                        </button>
                        <button
                          type="button"
                          disabled={processingId === ord.payment.id}
                          onClick={() => handleVerify(ord.payment!.id, ord.id, 'rejected')}
                          className="rounded-lg bg-[#B91C1C] px-4 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-60"
                        >
                          Reject Payment
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-[#5C514E]">
                    Customer has not submitted a manual payment reference yet.
                  </p>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </WorkspaceShell>
  );
}
