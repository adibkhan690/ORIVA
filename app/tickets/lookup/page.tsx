'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Printer, Search, ShieldCheck, Upload } from 'lucide-react';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import { StatusText } from '@/components/ui/status-text';
import { QrCodeView } from '@/components/ui/qr-code-view';
import { useAuth } from '@/components/providers/auth-provider';
import type { OrderRecord, PaymentMethod } from '@/lib/types';

function OrderLookupContent() {
  const searchParams = useSearchParams();
  const { firebaseUser, authFetch } = useAuth();
  const [orderNumber, setOrderNumber] = useState(searchParams.get('order') || '');
  const [email, setEmail] = useState(searchParams.get('email') || '');
  const [order, setOrder] = useState<OrderRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [claimMessage, setClaimMessage] = useState('');

  // Manual payment resubmit if pending
  const [method, setMethod] = useState<PaymentMethod>('bank_transfer');
  const [txRef, setTxRef] = useState('');
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [submittingPay, setSubmittingPay] = useState(false);

  const runLookup = useCallback(async (ordNo: string, buyerEmail: string, claim = false) => {
    if (!ordNo || !buyerEmail) return;
    setError('');
    setClaimMessage('');
    setLoading(true);
    try {
      const fetcher = claim ? authFetch : fetch;
      const res = await fetcher('/api/orders/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderNumber: ordNo, email: buyerEmail, claim }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Order not found.');
        if (!claim) setOrder(null);
      } else {
        setOrder(data.order);
        if (claim) {
          setClaimMessage('Guest purchase successfully claimed to your verified ORIVA account.');
        }
      }
    } catch {
      setError('Network error while looking up order.');
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    const o = searchParams.get('order');
    const em = searchParams.get('email');
    if (o && em) {
      void Promise.resolve().then(() => runLookup(o, em, false));
    }
  }, [searchParams, runLookup]);

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return;
    setSubmittingPay(true);
    setError('');
    try {
      let receiptPath = '';
      if (receiptFile) {
        const fd = new FormData();
        fd.append('bucket', 'payment-receipts');
        fd.append('orderId', order.id);
        fd.append('buyerEmail', order.buyer_email);
        fd.append('file', receiptFile);
        const upRes = await fetch('/api/storage/upload', { method: 'POST', body: fd });
        const upData = await upRes.json();
        if (!upRes.ok) throw new Error(upData.error || 'Receipt upload failed.');
        receiptPath = upData.path;
      }

      const res = await fetch('/api/payments/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: order.id,
          buyerEmail: order.buyer_email,
          method,
          transactionReference: txRef,
          receiptPath,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Payment submission failed.');
      await runLookup(order.order_number, order.buyer_email, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit payment.');
    } finally {
      setSubmittingPay(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-4xl px-6 py-14 space-y-8">
      <div className="space-y-2">
        <p className="text-sm font-medium text-[#D05D48]">Guest &amp; Customer Ticketing</p>
        <h1 className="font-display text-3xl font-bold text-[#1E1617]">
          Order Lookup &amp; QR Tickets
        </h1>
        <p className="text-sm text-[#5E514F]">
          Enter your Order Number and checkout email to verify payment status, download issued QR tickets, or claim guest orders into your verified account.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void runLookup(orderNumber, email, false);
        }}
        className="grid grid-cols-1 gap-4 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 sm:grid-cols-12 sm:items-end"
      >
        <div className="space-y-1.5 sm:col-span-4">
          <label htmlFor="lookup-order" className="block text-xs font-medium text-[#1E1617]">
            Order Number
          </label>
          <input
            id="lookup-order"
            required
            value={orderNumber}
            onChange={(e) => setOrderNumber(e.target.value)}
            placeholder="ORV-ORD-2026-..."
            className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm font-mono"
          />
        </div>
        <div className="space-y-1.5 sm:col-span-5">
          <label htmlFor="lookup-email" className="block text-xs font-medium text-[#1E1617]">
            Checkout Email
          </label>
          <input
            id="lookup-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="buyer@example.com"
            className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
          />
        </div>
        <div className="sm:col-span-3">
          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#8A112C] py-2 text-sm font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
          >
            <Search className="h-4 w-4" />
            <span>{loading ? 'Searching...' : 'Find Order'}</span>
          </button>
        </div>
      </form>

      {error && (
        <div className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]">
          {error}
        </div>
      )}

      {claimMessage && (
        <div className="rounded-lg border border-[#166534]/30 bg-[#ECFDF5] px-4 py-3 text-sm text-[#166534]">
          {claimMessage}
        </div>
      )}

      {order && (
        <div className="space-y-6 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E3D4B7] pb-4">
            <div className="space-y-1">
              <p className="font-mono text-xs text-[#5E514F]">{order.order_number}</p>
              <h2 className="font-display text-xl font-semibold text-[#1E1617]">
                {order.event?.title || 'Event Order'}
              </h2>
              <p className="text-xs text-[#5E514F]">
                {order.ticket_type?.name} · Qty {order.quantity} ·{' '}
                <span className="font-mono font-semibold text-[#1E1617]">
                  {order.currency} {Number(order.total_amount).toFixed(2)}
                </span>
              </p>
            </div>
            <div className="flex flex-col items-end gap-2">
              <StatusText status={order.status} />
              {order.is_guest_order &&
                firebaseUser?.emailVerified &&
                firebaseUser.email?.toLowerCase() === order.buyer_email.toLowerCase() && (
                  <button
                    type="button"
                    onClick={() => runLookup(order.order_number, order.buyer_email, true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#8A112C] px-3 py-1 text-xs font-medium text-[#8A112C] hover:bg-[#8A112C]/5"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>Claim to My Account</span>
                  </button>
                )}
            </div>
          </div>

          {order.status === 'pending_payment' && (
            <form onSubmit={handleSubmitPayment} className="space-y-4 rounded-lg bg-[#FAF1DF] p-4">
              <p className="text-sm font-medium text-[#1E1617]">Submit Manual Payment Reference</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <select
                  value={method}
                  onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                  className="rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-2 text-sm"
                >
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="mobile_financial_service">Mobile Financial Service</option>
                  <option value="cash">Cash Desk</option>
                </select>
                <input
                  required
                  value={txRef}
                  onChange={(e) => setTxRef(e.target.value)}
                  placeholder="Transaction Reference #"
                  className="rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3 py-2 text-sm"
                />
              </div>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-[#E3D4B7] bg-[#FFFDF8] px-3 py-2 text-xs text-[#5E514F]">
                <Upload className="h-4 w-4 text-[#8A112C]" />
                <span>{receiptFile ? receiptFile.name : 'Attach receipt (optional)'}</span>
                <input
                  type="file"
                  accept=".pdf,image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => setReceiptFile(e.target.files?.[0] || null)}
                />
              </label>
              <button
                type="submit"
                disabled={submittingPay}
                className="rounded-lg bg-[#8A112C] px-4 py-2 text-sm font-medium text-[#FAF1DF]"
              >
                {submittingPay ? 'Submitting...' : 'Submit Payment Reference'}
              </button>
            </form>
          )}

          {order.status === 'verified' && order.tickets && order.tickets.length > 0 ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-semibold text-[#1E1617]">
                  Issued QR Tickets ({order.tickets.length})
                </h3>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="no-print inline-flex items-center gap-1.5 rounded-lg border border-[#E3D4B7] px-3 py-1.5 text-xs font-medium text-[#1E1617] hover:bg-[#FAF1DF]"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>Print Tickets</span>
                </button>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {order.tickets.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center justify-between gap-4 rounded-xl border border-[#E3D4B7] bg-[#FAF1DF] p-4"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <p className="font-mono text-xs font-semibold text-[#8A112C] truncate">
                        {t.ticket_number}
                      </p>
                      <p className="text-sm font-medium text-[#1E1617] truncate">{t.holder_name}</p>
                      <StatusText status={t.status} />
                    </div>
                    <QrCodeView
                      value={t.qr_token}
                      size={110}
                      fileName={`${t.ticket_number}.png`}
                    />
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-sm text-[#5E514F]">
              Tickets will appear here with scannable QR codes once an administrator verifies your payment.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export default function TicketLookupPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#FAF1DF]">
      <PublicHeader />
      <main className="flex-1">
        <Suspense fallback={<div className="p-12 text-center text-sm text-[#5E514F]">Loading lookup...</div>}>
          <OrderLookupContent />
        </Suspense>
      </main>
      <PublicFooter />
    </div>
  );
}
