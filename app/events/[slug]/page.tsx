'use client';

import React, { use, useEffect, useMemo, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  Lock,
  MapPin,
  Upload,
} from 'lucide-react';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import { useAuth } from '@/components/providers/auth-provider';
import { StatusText } from '@/components/ui/status-text';
import type { OrderRecord, OrivaEvent, PaymentMethod, TicketType } from '@/lib/types';

const PENDING_CHECKOUT_KEY = 'oriva_pending_ticket_checkout';

interface CountdownParts {
  months: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

function computeCalendarCountdown(nowMs: number, targetMs: number): CountdownParts | null {
  if (!Number.isFinite(targetMs) || targetMs <= nowMs) return null;
  const cursor = new Date(nowMs);
  const target = new Date(targetMs);

  let months = 0;
  while (true) {
    const next = new Date(cursor.getTime());
    next.setMonth(next.getMonth() + 1);
    if (next.getTime() <= target.getTime()) {
      months += 1;
      cursor.setTime(next.getTime());
    } else {
      break;
    }
  }

  let remSeconds = Math.max(0, Math.floor((target.getTime() - cursor.getTime()) / 1000));
  const days = Math.floor(remSeconds / 86400);
  remSeconds -= days * 86400;
  const hours = Math.floor(remSeconds / 3600);
  remSeconds -= hours * 3600;
  const minutes = Math.floor(remSeconds / 60);
  const seconds = remSeconds - minutes * 60;

  return { months, days, hours, minutes, seconds };
}

function formatInEventTimezone(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: timeZone || 'Asia/Dhaka',
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toLocaleString();
  }
}

export default function EventDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const router = useRouter();
  const { firebaseUser, profile, authFetch } = useAuth();
  const [event, setEvent] = useState<OrivaEvent | null>(null);
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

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
  const [paymentInstructions, setPaymentInstructions] = useState<Record<
    string,
    Record<string, string>
  > | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('bank_transfer');
  const [txRef, setTxRef] = useState('');
  const [payerNote, setPayerNote] = useState('');
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [submittingPayment, setSubmittingPayment] = useState(false);
  const [paymentSubmitted, setPaymentSubmitted] = useState(false);

  // Live 1-second timer for event countdown & tier window enforcement
  useEffect(() => {
    const kick = window.setTimeout(() => setNowMs(Date.now()), 0);
    const interval = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      window.clearTimeout(kick);
      window.clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    fetch('/api/public/overview')
      .then((res) => res.json())
      .then((data) => {
        const match: OrivaEvent | null =
          (data.events || []).find((e: OrivaEvent) => e.slug === slug) || null;
        setEvent(match);
        if (match?.ticket_types?.length) {
          const now = Date.now();
          const firstAvailable =
            match.ticket_types.find((tt) => {
              const rem = tt.quantity_total - tt.quantity_sold;
              const openOk = !tt.available_from || new Date(tt.available_from).getTime() <= now;
              const closeOk = !tt.available_until || new Date(tt.available_until).getTime() >= now;
              return rem > 0 && openOk && closeOk;
            }) || match.ticket_types[0];
          setSelectedTicketType(firstAvailable);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [slug]);

  // Restore saved checkout selection after returning from sign-in / email verification
  useEffect(() => {
    if (!event || !firebaseUser?.emailVerified) return;
    const timer = window.setTimeout(() => {
      try {
        const raw = window.sessionStorage.getItem(PENDING_CHECKOUT_KEY);
        if (!raw) return;
        const saved = JSON.parse(raw) as {
          eventSlug?: string;
          ticketTypeId?: string;
          quantity?: number;
          buyerPhone?: string;
        };
        if (saved.eventSlug !== slug) return;
        if (saved.ticketTypeId && event.ticket_types?.length) {
          const found = event.ticket_types.find((tt) => tt.id === saved.ticketTypeId);
          if (found) setSelectedTicketType(found);
        }
        if (typeof saved.quantity === 'number' && saved.quantity >= 1) {
          setQuantity(saved.quantity);
        }
        if (saved.buyerPhone) {
          setBuyerPhoneDraft(saved.buyerPhone);
        }
        window.sessionStorage.removeItem(PENDING_CHECKOUT_KEY);
      } catch {
        // Ignore storage errors
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [event, firebaseUser?.emailVerified, slug]);

  const countdown = useMemo(() => {
    if (!event || event.is_cancelled) return null;
    return computeCalendarCountdown(nowMs, new Date(event.start_at).getTime());
  }, [event, nowMs]);

  const eventEnded = useMemo(() => {
    if (!event) return false;
    return new Date(event.end_at).getTime() <= nowMs;
  }, [event, nowMs]);

  const registrationClosed = useMemo(() => {
    if (!event) return false;
    return new Date(event.registration_deadline).getTime() < nowMs;
  }, [event, nowMs]);

  const redirectToSignInForCheckout = () => {
    try {
      window.sessionStorage.setItem(
        PENDING_CHECKOUT_KEY,
        JSON.stringify({
          eventSlug: slug,
          ticketTypeId: selectedTicketType?.id || '',
          quantity,
          buyerPhone,
        })
      );
    } catch {
      // Ignore storage failures
    }
    const nextUrl = encodeURIComponent(`/events/${slug}`);
    if (firebaseUser && !firebaseUser.emailVerified) {
      router.push(`/verify-email?next=${nextUrl}`);
    } else {
      router.push(`/login?next=${nextUrl}`);
    }
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!event || !selectedTicketType) return;
    if (!firebaseUser || !firebaseUser.emailVerified) {
      redirectToSignInForCheckout();
      return;
    }

    setCheckoutError('');
    setCreatingOrder(true);
    try {
      const res = await authFetch('/api/orders', {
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

        const uploadRes = await authFetch('/api/storage/upload', {
          method: 'POST',
          body: fd,
        });
        const uploadData = await uploadRes.json();
        if (!uploadRes.ok) {
          throw new Error(uploadData.error || 'Receipt upload failed.');
        }
        receiptPath = uploadData.path;
      }

      const res = await authFetch('/api/payments/submit', {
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

  const eventTimezone = event?.timezone || 'Asia/Dhaka';
  const mapQuery = event
    ? encodeURIComponent([event.venue_name, event.venue_address].filter(Boolean).join(', '))
    : '';
  const hasLocation = Boolean(event && (event.venue_address || event.venue_name));

  return (
    <div className="min-h-screen flex flex-col bg-[#F8F4ED]">
      <PublicHeader />
      <main className="flex-1 mx-auto w-full max-w-6xl px-6 py-12">
        <Link
          href="/events"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#665E59] hover:text-[#571C2C]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to all events</span>
        </Link>

        {loading ? (
          <div className="mt-8 h-96 oriva-skeleton rounded-xl border border-[#DDD4C6] bg-[#FFFCF7]" />
        ) : !event ? (
          <div className="mt-8 rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-10 text-center">
            <h1 className="font-display text-2xl font-bold text-[#282321]">Event not found</h1>
            <p className="mt-2 text-sm text-[#665E59]">
              This event may not be published yet or the link is outdated.
            </p>
          </div>
        ) : (
          <div className="mt-8 grid grid-cols-1 gap-10 lg:grid-cols-12">
            {/* Left column: Event details */}
            <div className="space-y-6 lg:col-span-7">
              <div className="relative aspect-[16/9] overflow-hidden rounded-xl border border-[#DDD4C6] bg-[#EEE7DD]">
                <Image
                  src={event.image_url || '/images/event-summit.jpg'}
                  alt={event.title}
                  fill
                  referrerPolicy="no-referrer"
                  className="object-cover"
                />
              </div>

              {event.is_cancelled && (
                <div className="rounded-xl border border-[#9B2C2C]/40 bg-[#FBF2F1] p-4 space-y-1">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#9B2C2C]">
                    <AlertTriangle className="h-4 w-4" />
                    <span>Event Cancelled</span>
                    <StatusText status="cancelled" />
                  </div>
                  <p className="text-xs text-[#9B2C2C]">
                    {event.cancelled_reason ||
                      'This ORIVA event has been cancelled by leadership. Ticket registrations are closed.'}
                  </p>
                </div>
              )}

              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#665E59]">
                  <span className="font-medium text-[#9C4E39]">
                    {event.custom_category || event.category?.name || 'Official Event'}
                  </span>
                  {event.department?.name && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Hosted by {event.department.name}</span>
                    </>
                  )}
                </div>
                <h1 className="font-display text-3xl font-bold tracking-tight text-[#282321]">
                  {event.title}
                </h1>
                <div className="flex flex-wrap gap-6 text-sm text-[#665E59]">
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="h-4 w-4 text-[#571C2C]" />
                    <span className="font-mono tabular-nums">
                      {formatInEventTimezone(event.start_at, eventTimezone)} ({eventTimezone})
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="h-4 w-4 text-[#571C2C]" />
                    <span>
                      {event.venue_name}
                      {event.venue_address ? ` — ${event.venue_address}` : ''}
                    </span>
                  </span>
                </div>
              </div>

              {/* Live 1-Second Countdown */}
              {!event.is_cancelled && (
                <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[#282321]">
                      <Clock className="h-3.5 w-3.5 text-[#571C2C]" />
                      <span>
                        {countdown
                          ? 'Event Countdown'
                          : eventEnded
                            ? 'Event Concluded'
                            : 'Event In Progress'}
                      </span>
                    </span>
                    <span className="font-mono text-[#665E59]">Timezone: {eventTimezone}</span>
                  </div>
                  {countdown ? (
                    <div className="grid grid-cols-5 gap-2 text-center">
                      {[
                        { label: 'Months', value: countdown.months },
                        { label: 'Days', value: countdown.days },
                        { label: 'Hours', value: countdown.hours },
                        { label: 'Mins', value: countdown.minutes },
                        { label: 'Secs', value: countdown.seconds },
                      ].map((unit) => (
                        <div
                          key={unit.label}
                          className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] py-2 px-1"
                        >
                          <p className="font-mono text-xl font-bold text-[#571C2C] tabular-nums">
                            {String(unit.value).padStart(2, '0')}
                          </p>
                          <p className="text-[11px] text-[#665E59]">{unit.label}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-[#665E59]">
                      {eventEnded
                        ? `Concluded on ${formatInEventTimezone(event.end_at, eventTimezone)} (${eventTimezone}).`
                        : `Started at ${formatInEventTimezone(event.start_at, eventTimezone)} (${eventTimezone}).`}
                    </p>
                  )}
                </div>
              )}

              <div className="border-t border-[#DDD4C6] pt-6 space-y-3">
                <h2 className="font-display text-lg font-semibold text-[#282321]">Event Overview</h2>
                <p className="whitespace-pre-line text-sm leading-relaxed text-[#665E59]">
                  {event.description || event.summary}
                </p>
              </div>

              {/* Optional Google Maps Embed */}
              {event.show_google_maps && hasLocation && (
                <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display text-base font-semibold text-[#282321]">
                      Venue Location &amp; Directions
                    </h2>
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${mapQuery}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#571C2C] hover:underline"
                    >
                      <span>Open in Google Maps</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                  <div className="overflow-hidden rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]">
                    <iframe
                      title={`Google Maps for ${event.venue_name}`}
                      src={`https://maps.google.com/maps?q=${mapQuery}&t=&z=14&ie=UTF8&iwloc=&output=embed`}
                      className="h-64 w-full border-0"
                      loading="lazy"
                      referrerPolicy="no-referrer-when-downgrade"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Right column: Ticket Checkout / External Ticketing / Cancelled State */}
            <div className="lg:col-span-5">
              <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-5">
                {checkoutError && (
                  <div className="rounded-lg border border-[#9B2C2C]/30 bg-[#FBF2F1] px-4 py-3 text-xs text-[#9B2C2C]">
                    {checkoutError}
                  </div>
                )}

                {event.is_cancelled ? (
                  <div className="space-y-3 py-4">
                    <StatusText status="cancelled" />
                    <h2 className="font-display text-lg font-semibold text-[#282321]">
                      Ticket Sales Closed
                    </h2>
                    <p className="text-sm text-[#665E59]">
                      This event was cancelled by Super Admin. Orders and registrations are disabled.
                    </p>
                  </div>
                ) : event.ticketing_mode === 'external' && event.external_ticket_url ? (
                  <div className="space-y-4 py-2">
                    <div className="space-y-1 border-b border-[#DDD4C6] pb-3">
                      <p className="text-xs font-medium text-[#9C4E39]">External Ticketing</p>
                      <h2 className="font-display text-lg font-semibold text-[#282321]">
                        Register on External Platform
                      </h2>
                      <p className="text-xs text-[#665E59]">
                        Tickets for this ORIVA event are managed directly through our external ticketing partner.
                      </p>
                    </div>
                    <a
                      href={event.external_ticket_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#571C2C] py-2.5 px-4 text-sm font-medium text-[#F8F4ED] hover:bg-[#38121F]"
                    >
                      <span>Register on External Platform</span>
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  </div>
                ) : paymentSubmitted && createdOrder ? (
                  <div className="space-y-4">
                    <div className="flex items-center gap-2 text-[#245C3E]">
                      <CheckCircle2 className="h-5 w-5" />
                      <h2 className="font-display text-lg font-semibold">
                        Payment Reference Submitted
                      </h2>
                    </div>
                    <p className="text-sm text-[#665E59]">
                      Order{' '}
                      <span className="font-mono font-semibold text-[#282321]">
                        {createdOrder.order_number}
                      </span>{' '}
                      is now queued for finance administrator verification. Valid QR tickets will be issued immediately once verified.
                    </p>
                    <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-4 text-xs space-y-1">
                      <p>
                        <span className="text-[#665E59]">Order Number: </span>
                        <span className="font-mono font-semibold text-[#282321]">
                          {createdOrder.order_number}
                        </span>
                      </p>
                      <p>
                        <span className="text-[#665E59]">Email: </span>
                        <span className="text-[#282321]">{createdOrder.buyer_email}</span>
                      </p>
                    </div>
                    <Link
                      href={`/tickets/lookup?order=${encodeURIComponent(createdOrder.order_number)}&email=${encodeURIComponent(createdOrder.buyer_email)}`}
                      className="block w-full rounded-lg bg-[#571C2C] py-2.5 text-center text-sm font-medium text-[#F8F4ED] hover:bg-[#38121F]"
                    >
                      Track Order &amp; Download Tickets
                    </Link>
                  </div>
                ) : createdOrder ? (
                  <form onSubmit={handleSubmitPayment} className="space-y-4">
                    <div className="space-y-1 border-b border-[#DDD4C6] pb-3">
                      <p className="text-xs font-medium text-[#9C4E39]">
                        Step 2 of 2 · Manual Payment
                      </p>
                      <h2 className="font-display text-lg font-semibold text-[#282321]">
                        Submit Payment Reference
                      </h2>
                      <p className="text-xs text-[#665E59]">
                        Order <span className="font-mono font-semibold">{createdOrder.order_number}</span>{' '}
                        · Total{' '}
                        <span className="font-mono font-semibold text-[#282321]">
                          {createdOrder.currency} {Number(createdOrder.total_amount).toFixed(2)}
                        </span>
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-sm font-medium text-[#282321]">
                        Payment Method
                      </label>
                      <select
                        value={paymentMethod}
                        onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                        className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm focus:border-[#571C2C] focus:outline-none"
                      >
                        <option value="bank_transfer">Bank Transfer</option>
                        <option value="mobile_financial_service">Mobile Financial Service (MFS)</option>
                        <option value="cash">Cash Settlement Desk</option>
                      </select>
                    </div>

                    {paymentInstructions?.[paymentMethod] && (
                      <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-3.5 text-xs space-y-1 text-[#665E59]">
                        {Object.entries(paymentInstructions[paymentMethod]).map(([k, v]) => (
                          <p key={k}>
                            <span className="font-medium text-[#282321] capitalize">
                              {k.replace(/([A-Z])/g, ' $1')}:{' '}
                            </span>
                            <span>{String(v)}</span>
                          </p>
                        ))}
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label htmlFor="tx-ref" className="block text-sm font-medium text-[#282321]">
                        Transaction Reference / Receipt Code
                      </label>
                      <input
                        id="tx-ref"
                        required
                        value={txRef}
                        onChange={(e) => setTxRef(e.target.value)}
                        placeholder="e.g. TRX-904821 or Desk Receipt #"
                        className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm focus:border-[#571C2C] focus:outline-none"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="payer-note" className="block text-sm font-medium text-[#282321]">
                        Sender Account / Note (Optional)
                      </label>
                      <input
                        id="payer-note"
                        value={payerNote}
                        onChange={(e) => setPayerNote(e.target.value)}
                        placeholder="Last 4 digits or sender name"
                        className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm focus:border-[#571C2C] focus:outline-none"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="receipt-upload" className="block text-sm font-medium text-[#282321]">
                        Upload Payment Receipt (PDF/JPG/PNG, max 5MB)
                      </label>
                      <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-[#DDD4C6] bg-[#F8F4ED] px-3.5 py-2.5 text-xs text-[#665E59] hover:border-[#571C2C]">
                        <Upload className="h-4 w-4 text-[#571C2C]" />
                        <span className="truncate">
                          {receiptFile
                            ? receiptFile.name
                            : 'Select receipt image or PDF (stored privately)'}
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
                      className="w-full rounded-lg bg-[#571C2C] py-2.5 text-sm font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
                    >
                      {submittingPayment ? 'Submitting...' : 'Submit for Finance Verification'}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleCreateOrder} className="space-y-4">
                    <div className="space-y-1 border-b border-[#DDD4C6] pb-3">
                      <p className="text-xs font-medium text-[#9C4E39]">
                        Step 1 of 2 · Ticket Selection
                      </p>
                      <h2 className="font-display text-lg font-semibold text-[#282321]">
                        Reserve Event Tickets
                      </h2>
                      <p className="text-xs text-[#665E59]">
                        Sign in or register an ORIVA account before checkout so tickets and guest event passes attach directly to your account.
                      </p>
                    </div>

                    {(!firebaseUser || !firebaseUser.emailVerified) && (
                      <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-3 text-xs space-y-2">
                        <p className="flex items-center gap-1.5 font-medium text-[#282321]">
                          <Lock className="h-3.5 w-3.5 text-[#571C2C]" />
                          <span>
                            {firebaseUser
                              ? 'Verify your email address to complete ticket checkout'
                              : 'Account sign-in required for ticket purchase'}
                          </span>
                        </p>
                        <button
                          type="button"
                          onClick={redirectToSignInForCheckout}
                          className="rounded-lg border border-[#571C2C]/40 bg-[#FFFCF7] px-3 py-1.5 text-xs font-medium text-[#571C2C] hover:bg-[#EEE7DD]"
                        >
                          {firebaseUser ? 'Verify Email & Return' : 'Sign In or Register & Return'}
                        </button>
                      </div>
                    )}

                    {eventEnded || registrationClosed ? (
                      <p className="py-4 text-sm text-[#665E59]">
                        {eventEnded
                          ? 'This event has ended. Ticket sales are closed.'
                          : 'Registration deadline for this event has passed.'}
                      </p>
                    ) : !event.ticket_types || event.ticket_types.length === 0 ? (
                      <p className="py-4 text-sm text-[#665E59]">
                        No ticket categories configured for this event yet.
                      </p>
                    ) : (
                      <>
                        <div className="space-y-2">
                          <label className="block text-sm font-medium text-[#282321]">
                            Ticket Category
                          </label>
                          <div className="space-y-2">
                            {event.ticket_types.map((tt) => {
                              const remaining = tt.quantity_total - tt.quantity_sold;
                              const notOpenYet = Boolean(
                                tt.available_from && new Date(tt.available_from).getTime() > nowMs
                              );
                              const salesClosed = Boolean(
                                tt.available_until && new Date(tt.available_until).getTime() < nowMs
                              );
                              const unavailable = remaining <= 0 || notOpenYet || salesClosed;
                              const active = selectedTicketType?.id === tt.id;
                              return (
                                <button
                                  key={tt.id}
                                  type="button"
                                  disabled={unavailable}
                                  onClick={() => setSelectedTicketType(tt)}
                                  className={`flex w-full items-center justify-between rounded-lg border p-3 text-left transition-colors ${
                                    active
                                      ? 'border-[#571C2C] bg-[#571C2C]/5'
                                      : 'border-[#DDD4C6] bg-[#F8F4ED] hover:border-[#571C2C]/40'
                                  } disabled:opacity-50`}
                                >
                                  <div>
                                    <p className="text-sm font-medium text-[#282321]">
                                      {tt.name}
                                      {tt.members_only ? ' · Members Only' : ''}
                                    </p>
                                    <p className="text-xs text-[#665E59] font-mono tabular-nums">
                                      {notOpenYet && tt.available_from
                                        ? `Opens ${formatInEventTimezone(tt.available_from, eventTimezone)}`
                                        : salesClosed
                                          ? 'Sales window closed'
                                          : `${remaining} of ${tt.quantity_total} remaining`}
                                    </p>
                                  </div>
                                  <span className="font-mono text-sm font-semibold text-[#282321] tabular-nums">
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
                            <label htmlFor="ticket-qty" className="block text-xs font-medium text-[#282321]">
                              Quantity
                            </label>
                            <input
                              id="ticket-qty"
                              type="number"
                              min={1}
                              max={selectedTicketType?.max_per_order || 5}
                              value={quantity}
                              onChange={(e) => setQuantity(Math.max(1, Number(e.target.value)))}
                              className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <span className="block text-xs font-medium text-[#282321]">Total</span>
                            <div className="rounded-lg border border-[#DDD4C6] bg-[#EEE7DD]/50 px-3 py-2 text-sm font-mono font-semibold text-[#282321] tabular-nums">
                              {selectedTicketType
                                ? `${selectedTicketType.currency} ${(
                                    Number(selectedTicketType.price_amount) * quantity
                                  ).toFixed(2)}`
                                : '—'}
                            </div>
                          </div>
                        </div>

                        {firebaseUser?.emailVerified && (
                          <div className="space-y-3 border-t border-[#DDD4C6] pt-3">
                            <div className="space-y-1">
                              <label htmlFor="buyer-name" className="block text-xs font-medium text-[#282321]">
                                Attendee / Buyer Name
                              </label>
                              <input
                                id="buyer-name"
                                required
                                value={buyerName}
                                onChange={(e) => setBuyerNameDraft(e.target.value)}
                                className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                              />
                            </div>
                            <div className="space-y-1">
                              <label htmlFor="buyer-email" className="block text-xs font-medium text-[#282321]">
                                Email Address
                              </label>
                              <input
                                id="buyer-email"
                                type="email"
                                required
                                value={buyerEmail}
                                onChange={(e) => setBuyerEmailDraft(e.target.value)}
                                className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                              />
                            </div>
                            <div className="space-y-1">
                              <label htmlFor="buyer-phone" className="block text-xs font-medium text-[#282321]">
                                Phone Number
                              </label>
                              <input
                                id="buyer-phone"
                                value={buyerPhone}
                                onChange={(e) => setBuyerPhoneDraft(e.target.value)}
                                className="w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 py-2 text-sm"
                              />
                            </div>
                          </div>
                        )}

                        <button
                          type="submit"
                          disabled={creatingOrder || !selectedTicketType}
                          className="w-full rounded-lg bg-[#571C2C] py-2.5 text-sm font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
                        >
                          {!firebaseUser || !firebaseUser.emailVerified
                            ? 'Sign In to Reserve Tickets'
                            : creatingOrder
                              ? 'Creating Pending Order...'
                              : 'Continue to Payment Instructions'}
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
