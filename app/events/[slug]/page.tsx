'use client';

import React, { use, useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { Calendar, CheckCircle2, MapPin, Upload, ArrowLeft } from 'lucide-react';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import { useAuth } from '@/components/providers/auth-provider';
import type { OrderRecord, OrivaEvent, PaymentMethod, TicketType } from '@/lib/types';

export default function EventDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const { firebaseUser, profile, authFetch } = useAuth();
  const [event, setEvent] = useState<OrivaEvent | null>(null);
  const [loading, setLoading] = useState(true);

  // Checkout state
  const [selectedTicketType, setSelectedTicketType] = useState<TicketType | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [buyerNameDraft, setBuyerNameDraft] = useState<string | null>(null);
  const [buyerEmailDraft, setBuyerEmailDraft] = useState<string | null>(null);
  const [buyerPhoneDraft, setBuyerPhoneDraft] = useState<string | null>(null);
  const buyerName = buyerNameDraft ?? profile?.full_name ?? firebaseUser?.displayName ?? '';
  const buyerEmail = buyerEmailDraft ?? profile?.email ?? firebaseUser?.email ?? '';
  const buyerPhone = buyerPhoneDraft ?? profile?.phone ?? '';
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');

  // Manual Payment state
  const [createdOrder, setCreatedOrder] = useState<OrderRecord | null>(null);
  const [paymentInstructions, setPaymentInstructions] = useState<Record<string, Record<string, string>> | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('bank_transfer');
  const [txRef, setTxRef] = useState('');
  const [payerNote, setPayerNote] = useState('');
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [submittingPayment, setSubmittingPayment] = useState(false);
  const [paymentSubmitted, setPaymentSubmitted] = useState(false);

  useEffect(() => {
    fetch('/api/public/overview')
      .then((res) => res.json())
      .then((data) => {
        const match = (data.events || []).find((e: OrivaEvent) => e.slug === slug) || null;
        setEvent(match);
        if (match?.ticket_types?.length) {
          setSelectedTicketType(match.ticket_types[0]);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [slug]);

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!event || !selectedTicketType) return;
    setCheckoutError('');
    setCreatingOrder(true);
    try {
      const fetcher = firebaseUser ? authFetch : fetch;
      const res = await fetcher('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: event.id,
          ticketTypeId: selectedTicketType.id,
          quantity,
          buyerName,
          buyerEmail,
          buyerPhone,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCheckoutError(data.error || 'Could not create order.');
      } else {
        setCreatedOrder(data.order);
        setPaymentInstructions(data.paymentInstructions || null);
      }
    } catch {
      setCheckoutError('Network error while creating order.');
    } finally {
      setCreatingOrder(false);
    }
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createdOrder) return;
    setCheckoutError('');
    setSubmittingPayment(true);
    try {
      let receiptPath = '';
      if (receiptFile) {
        const fd = new FormData();
        fd.append('bucket', 'payment-receipts');
        fd.append('orderId', createdOrder.id);
        fd.append('buyerEmail', createdOrder.buyer_email);
        fd.append('file', receiptFile);

        const uploadFetcher = firebaseUser ? authFetch : fetch;
        const uploadRes = await uploadFetcher('/api/storage/upload', {
          method: 'POST',
          body: fd,
        });
        const uploadData = await uploadRes.json();
        if (!uploadRes.ok) {
          throw new Error(uploadData.error || 'Receipt upload failed.');
        }
        receiptPath = uploadData.path;
      }

      const fetcher = firebaseUser ? authFetch : fetch;
      const res = await fetcher('/api/payments/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: createdOrder.id,
          buyerEmail: createdOrder.buyer_email,
          method: paymentMethod,
          transactionReference: txRef,
          payerAccountNote: payerNote,
          receiptPath,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not submit payment verification.');
      }
      setPaymentSubmitted(true);
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Payment submission failed.');
    } finally {
      setSubmittingPayment(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF1DF]">
      <PublicHeader />
      <main className="flex-1 mx-auto w-full max-w-6xl px-6 py-12">
        <Link
          href="/events"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#5E514F] hover:text-[#8A112C]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to all events</span>
        </Link>

        {loading ? (
          <div className="mt-8 h-96 animate-pulse rounded-xl border border-[#E3D4B7] bg-[#FFFDF8]" />
        ) : !event ? (
          <div className="mt-8 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-10 text-center">
            <h1 className="font-display text-2xl font-bold text-[#1E1617]">Event not found</h1>
            <p className="mt-2 text-sm text-[#5E514F]">
              This event may not be published yet or the link is outdated.
            </p>
          </div>
        ) : (
          <div className="mt-8 grid grid-cols-1 gap-10 lg:grid-cols-12">
            {/* Left column: Event details */}
            <div className="space-y-6 lg:col-span-7">
              <div className="relative aspect-[16/9] overflow-hidden rounded-xl border border-[#E3D4B7] bg-[#F3E7CE]">
                <Image
                  src={event.image_url || '/images/event-summit.jpg'}
                  alt={event.title}
                  fill
                  referrerPolicy="no-referrer"
                  className="object-cover"
                />
              </div>

              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#5E514F]">
                  <span className="font-medium text-[#D05D48]">
                    {event.category?.name || 'Official Event'}
                  </span>
                  {event.department?.name && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Hosted by {event.department.name}</span>
                    </>
                  )}
                </div>
                <h1 className="font-display text-3xl font-bold tracking-tight text-[#1E1617]">
                  {event.title}
                </h1>
                <div className="flex flex-wrap gap-6 text-sm text-[#5E514F]">
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="h-4 w-4 text-[#8A112C]" />
                    <span className="font-mono tabular-nums">
                      {new Date(event.start_at).toLocaleString()}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="h-4 w-4 text-[#8A112C]" />
                    <span>
                      {event.venue_name}
                      {event.venue_address ? ` — ${event.venue_address}` : ''}
                    </span>
                  </span>
                </div>
              </div>

              <div className="border-t border-[#E3D4B7] pt-6 space-y-3">
                <h2 className="font-display text-lg font-semibold text-[#1E1617]">Event Overview</h2>
                <p className="whitespace-pre-line text-sm leading-relaxed text-[#5E514F]">
                  {event.description || event.summary}
                </p>
              </div>
            </div>

            {/* Right column: Ticket Checkout & Manual Payment */}
            <div className="lg:col-span-5">
              <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-5">
                {checkoutError && (
                  <div className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]">
                    {checkoutError}
                  </div>
                )}

                {paymentSubmitted && createdOrder ? (
                  <div className="space-y-4">
                    <div className="flex items-center gap-2 text-[#166534]">
                      <CheckCircle2 className="h-5 w-5" />
                      <h2 className="font-display text-lg font-semibold">
                        Payment Reference Submitted
                      </h2>
                    </div>
                    <p className="text-sm text-[#5E514F]">
                      Order <span className="font-mono font-semibold text-[#1E1617]">{createdOrder.order_number}</span> is now queued for finance administrator verification. Valid QR tickets will be issued immediately once verified.
                    </p>
                    <div className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-4 text-xs space-y-1">
                      <p>
                        <span className="text-[#5E514F]">Order Number: </span>
                        <span className="font-mono font-semibold text-[#1E1617]">{createdOrder.order_number}</span>
                      </p>
                      <p>
                        <span className="text-[#5E514F]">Email: </span>
                        <span className="text-[#1E1617]">{createdOrder.buyer_email}</span>
                      </p>
                    </div>
                    <Link
                      href={`/tickets/lookup?order=${encodeURIComponent(createdOrder.order_number)}&email=${encodeURIComponent(createdOrder.buyer_email)}`}
                      className="block w-full rounded-lg bg-[#8A112C] py-2.5 text-center text-sm font-medium text-[#FAF1DF] hover:bg-[#680C21]"
                    >
                      Track Order &amp; Download Tickets
                    </Link>
                  </div>
                ) : createdOrder ? (
                  <form onSubmit={handleSubmitPayment} className="space-y-4">
                    <div className="space-y-1 border-b border-[#E3D4B7] pb-3">
                      <p className="text-xs font-medium text-[#D05D48]">Step 2 of 2 · Manual Payment</p>
                      <h2 className="font-display text-lg font-semibold text-[#1E1617]">
                        Submit Payment Reference
                      </h2>
                      <p className="text-xs text-[#5E514F]">
                        Order <span className="font-mono font-semibold">{createdOrder.order_number}</span> · Total{' '}
                        <span className="font-mono font-semibold text-[#1E1617]">
                          {createdOrder.currency} {Number(createdOrder.total_amount).toFixed(2)}
                        </span>
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-sm font-medium text-[#1E1617]">
                        Payment Method
                      </label>
                      <select
                        value={paymentMethod}
                        onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm focus:border-[#8A112C] focus:outline-none"
                      >
                        <option value="bank_transfer">Bank Transfer</option>
                        <option value="mobile_financial_service">Mobile Financial Service (MFS)</option>
                        <option value="cash">Cash Settlement Desk</option>
                      </select>
                    </div>

                    {paymentInstructions?.[paymentMethod] && (
                      <div className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-3.5 text-xs space-y-1 text-[#5E514F]">
                        {Object.entries(paymentInstructions[paymentMethod]).map(([k, v]) => (
                          <p key={k}>
                            <span className="font-medium text-[#1E1617] capitalize">
                              {k.replace(/([A-Z])/g, ' $1')}:{' '}
                            </span>
                            <span>{String(v)}</span>
                          </p>
                        ))}
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label htmlFor="tx-ref" className="block text-sm font-medium text-[#1E1617]">
                        Transaction Reference / Receipt Code
                      </label>
                      <input
                        id="tx-ref"
                        required
                        value={txRef}
                        onChange={(e) => setTxRef(e.target.value)}
                        placeholder="e.g. TRX-904821 or Desk Receipt #"
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm focus:border-[#8A112C] focus:outline-none"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="payer-note" className="block text-sm font-medium text-[#1E1617]">
                        Sender Account / Note (Optional)
                      </label>
                      <input
                        id="payer-note"
                        value={payerNote}
                        onChange={(e) => setPayerNote(e.target.value)}
                        placeholder="Last 4 digits or sender name"
                        className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm focus:border-[#8A112C] focus:outline-none"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="receipt-upload" className="block text-sm font-medium text-[#1E1617]">
                        Upload Payment Receipt (PDF/JPG/PNG, max 5MB)
                      </label>
                      <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2.5 text-xs text-[#5E514F] hover:border-[#8A112C]">
                        <Upload className="h-4 w-4 text-[#8A112C]" />
                        <span className="truncate">
                          {receiptFile ? receiptFile.name : 'Select receipt image or PDF (stored privately)'}
                        </span>
                        <input
                          id="receipt-upload"
                          type="file"
                          accept=".pdf,image/jpeg,image/png,image/webp"
                          className="hidden"
                          onChange={(e) => setReceiptFile(e.target.files?.[0] || null)}
                        />
                      </label>
                    </div>

                    <button
                      type="submit"
                      disabled={submittingPayment}
                      className="w-full rounded-lg bg-[#8A112C] py-2.5 text-sm font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
                    >
                      {submittingPayment ? 'Submitting...' : 'Submit for Finance Verification'}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleCreateOrder} className="space-y-4">
                    <div className="space-y-1 border-b border-[#E3D4B7] pb-3">
                      <p className="text-xs font-medium text-[#D05D48]">Step 1 of 2 · Ticket Selection</p>
                      <h2 className="font-display text-lg font-semibold text-[#1E1617]">
                        Reserve Event Tickets
                      </h2>
                      <p className="text-xs text-[#5E514F]">
                        Guest checkout supported. No membership required unless marked Members Only.
                      </p>
                    </div>

                    {!event.ticket_types || event.ticket_types.length === 0 ? (
                      <p className="py-4 text-sm text-[#5E514F]">
                        No ticket categories configured for this event yet.
                      </p>
                    ) : (
                      <>
                        <div className="space-y-2">
                          <label className="block text-sm font-medium text-[#1E1617]">
                            Ticket Category
                          </label>
                          <div className="space-y-2">
                            {event.ticket_types.map((tt) => {
                              const remaining = tt.quantity_total - tt.quantity_sold;
                              const active = selectedTicketType?.id === tt.id;
                              return (
                                <button
                                  key={tt.id}
                                  type="button"
                                  disabled={remaining <= 0}
                                  onClick={() => setSelectedTicketType(tt)}
                                  className={`flex w-full items-center justify-between rounded-lg border p-3 text-left transition-colors ${
                                    active
                                      ? 'border-[#8A112C] bg-[#8A112C]/5'
                                      : 'border-[#E3D4B7] bg-[#FAF1DF] hover:border-[#8A112C]/40'
                                  } disabled:opacity-50`}
                                >
                                  <div>
                                    <p className="text-sm font-medium text-[#1E1617]">
                                      {tt.name}
                                      {tt.members_only ? ' · Members Only' : ''}
                                    </p>
                                    <p className="text-xs text-[#5E514F] font-mono tabular-nums">
                                      {remaining} of {tt.quantity_total} remaining
                                    </p>
                                  </div>
                                  <span className="font-mono text-sm font-semibold text-[#1E1617] tabular-nums">
                                    {Number(tt.price_amount) === 0
                                      ? 'Free'
                                      : `${tt.currency} ${Number(tt.price_amount).toFixed(2)}`}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label htmlFor="ticket-qty" className="block text-xs font-medium text-[#1E1617]">
                              Quantity
                            </label>
                            <input
                              id="ticket-qty"
                              type="number"
                              min={1}
                              max={selectedTicketType?.max_per_order || 5}
                              value={quantity}
                              onChange={(e) => setQuantity(Math.max(1, Number(e.target.value)))}
                              className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <span className="block text-xs font-medium text-[#1E1617]">Total</span>
                            <div className="rounded-lg border border-[#E3D4B7] bg-[#F3E7CE]/50 px-3 py-2 text-sm font-mono font-semibold text-[#1E1617] tabular-nums">
                              {selectedTicketType
                                ? `${selectedTicketType.currency} ${(
                                    Number(selectedTicketType.price_amount) * quantity
                                  ).toFixed(2)}`
                                : '—'}
                            </div>
                          </div>
                        </div>

                        <div className="space-y-3 border-t border-[#E3D4B7] pt-3">
                          <div className="space-y-1">
                            <label htmlFor="buyer-name" className="block text-xs font-medium text-[#1E1617]">
                              Attendee / Buyer Name
                            </label>
                            <input
                              id="buyer-name"
                              required
                              value={buyerName}
                              onChange={(e) => setBuyerNameDraft(e.target.value)}
                              className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="buyer-email" className="block text-xs font-medium text-[#1E1617]">
                              Email Address
                            </label>
                            <input
                              id="buyer-email"
                              type="email"
                              required
                              value={buyerEmail}
                              onChange={(e) => setBuyerEmailDraft(e.target.value)}
                              className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="buyer-phone" className="block text-xs font-medium text-[#1E1617]">
                              Phone Number
                            </label>
                            <input
                              id="buyer-phone"
                              value={buyerPhone}
                              onChange={(e) => setBuyerPhoneDraft(e.target.value)}
                              className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                            />
                          </div>
                        </div>

                        <button
                          type="submit"
                          disabled={creatingOrder || !selectedTicketType}
                          className="w-full rounded-lg bg-[#8A112C] py-2.5 text-sm font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
                        >
                          {creatingOrder ? 'Creating Pending Order...' : 'Continue to Payment Instructions'}
                        </button>
                      </>
                    )}
                  </form>
                )}
              </div>
            </div>
          </div>
        )}
      </main>
      <PublicFooter />
    </div>
  );
}
