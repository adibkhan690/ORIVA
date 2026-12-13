'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, Calendar, MapPin, Ticket, X } from 'lucide-react';
import {
  computeCalendarCountdown,
  formatEventScheduleInTimezone,
  POPUP_DISMISS_STORAGE_PREFIX,
  selectNearestUpcomingEvent,
} from '@/lib/events/upcoming-popup';
import type { OrivaEvent } from '@/lib/types';

export function UpcomingEventPopup({ events }: { events: OrivaEvent[] }) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [hydrated, setHydrated] = useState(false);
  const [dismissedEventId, setDismissedEventId] = useState<string | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  const upcomingEvent = useMemo(() => selectNearestUpcomingEvent(events, nowMs), [events, nowMs]);

  useEffect(() => {
    const eventId = upcomingEvent?.id || null;
    const timer = window.setTimeout(() => {
      if (eventId) {
        try {
          const dismissed = sessionStorage.getItem(`${POPUP_DISMISS_STORAGE_PREFIX}${eventId}`);
          if (dismissed === '1') {
            setDismissedEventId(eventId);
          }
        } catch {
          // sessionStorage unavailable
        }
      }
      setHydrated(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [upcomingEvent?.id]);

  const isVisible = Boolean(hydrated && upcomingEvent && dismissedEventId !== upcomingEvent.id);

  const handleClose = useCallback(() => {
    if (!upcomingEvent) return;
    setDismissedEventId(upcomingEvent.id);
    try {
      sessionStorage.setItem(`${POPUP_DISMISS_STORAGE_PREFIX}${upcomingEvent.id}`, '1');
    } catch {
      // ignore storage failure
    }
  }, [upcomingEvent]);

  // Update 1-second live countdown only while visible
  useEffect(() => {
    if (!isVisible) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isVisible]);

  // Focus & Escape key accessibility
  useEffect(() => {
    if (!isVisible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    const focusId = window.setTimeout(() => closeButtonRef.current?.focus(), 60);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.clearTimeout(focusId);
    };
  }, [isVisible, handleClose]);

  if (!isVisible || !upcomingEvent) return null;

  const countdown = computeCalendarCountdown(upcomingEvent.start_at, nowMs);
  if (countdown.expired) return null;

  const schedule = formatEventScheduleInTimezone(upcomingEvent.start_at, upcomingEvent.timezone);
  const availableTiers = (upcomingEvent.ticket_types || []).filter(
    (t) => t.quantity_total - t.quantity_sold > 0
  );
  const minPriceTier = [...availableTiers].sort((a, b) => a.price_amount - b.price_amount)[0] || null;

  const countdownBlocks = [
    { label: 'Months', value: countdown.months },
    { label: 'Days', value: countdown.days },
    { label: 'Hours', value: countdown.hours },
    { label: 'Mins', value: countdown.minutes },
    { label: 'Secs', value: countdown.seconds },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1E1617]/65 p-4 backdrop-blur-[2px] motion-safe:animate-[fadeIn_180ms_ease-out]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="oriva-upcoming-event-popup-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className="relative w-full max-w-lg overflow-hidden rounded-2xl border border-[#D29F58]/60 bg-[#FFFDF8] shadow-2xl">
        <button
          ref={closeButtonRef}
          type="button"
          onClick={handleClose}
          aria-label="Close upcoming event announcement"
          className="absolute right-3 top-3 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E3D4B7] bg-[#FFFDF8]/95 text-[#1E1617] shadow-sm transition-colors hover:bg-[#8A112C] hover:text-[#FAF1DF] focus:outline-none focus:ring-2 focus:ring-[#8A112C]"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="relative h-44 w-full bg-[#FAF1DF] sm:h-48">
          <Image
            src={upcomingEvent.image_url || '/images/event-summit.jpg'}
            alt={upcomingEvent.title}
            fill
            referrerPolicy="no-referrer"
            className="object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#1E1617]/85 via-[#1E1617]/25 to-transparent" />
          <div className="absolute bottom-3 left-5 right-12 space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#FAF1DF]/90">
              Next Upcoming ORIVA Assembly
            </p>
            <h2
              id="oriva-upcoming-event-popup-title"
              className="font-display text-xl font-bold leading-snug text-[#FAF1DF]"
            >
              {upcomingEvent.title}
            </h2>
          </div>
        </div>

        <div className="space-y-4 p-5 sm:p-6">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#5E514F]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[#1E1617]">
              <Calendar className="h-3.5 w-3.5 text-[#8A112C]" />
              {schedule.dateLabel} · {schedule.timeLabel} ({schedule.tzLabel})
            </span>
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 text-[#D05D48]" />
              {upcomingEvent.venue_name}
            </span>
          </div>

          {upcomingEvent.summary && (
            <p className="text-xs leading-relaxed text-[#5E514F]">{upcomingEvent.summary}</p>
          )}

          {/* Live Countdown Grid */}
          <div className="rounded-xl border border-[#E3D4B7] bg-[#FAF1DF] p-3">
            <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-[#8A112C]">
              Countdown to Start
            </p>
            <div className="grid grid-cols-5 gap-2 text-center">
              {countdownBlocks.map((block) => (
                <div
                  key={block.label}
                  className="rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-1.5 py-2"
                >
                  <p className="font-mono text-lg font-bold leading-none text-[#1E1617] tabular-nums sm:text-xl">
                    {String(block.value).padStart(2, '0')}
                  </p>
                  <p className="mt-1 text-[10px] font-medium text-[#5E514F]">{block.label}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-1.5 text-xs text-[#5E514F]">
              <Ticket className="h-3.5 w-3.5 text-[#8A112C]" />
              {upcomingEvent.ticketing_mode === 'external' ? (
                <span>External Registration Open</span>
              ) : minPriceTier ? (
                <span>
                  Tickets from{' '}
                  <strong className="font-mono text-[#1E1617]">
                    {minPriceTier.price_amount <= 0
                      ? 'Free'
                      : `${minPriceTier.currency} ${minPriceTier.price_amount}`}
                  </strong>
                </span>
              ) : (
                <span>Event Registration Open</span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleClose}
                className="rounded-lg border border-[#E3D4B7] px-3 py-2 text-xs font-medium text-[#5E514F] hover:bg-[#FAF1DF]"
              >
                Dismiss
              </button>
              <Link
                href={`/events/${upcomingEvent.slug}`}
                onClick={handleClose}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF] transition-colors hover:bg-[#680C21]"
              >
                <span>View Event &amp; Register</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
