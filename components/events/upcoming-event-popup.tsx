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

  // Focus, body scroll lock & Escape key accessibility
  useEffect(() => {
    if (!isVisible) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    const focusId = window.setTimeout(() => closeButtonRef.current?.focus(), 60);
    return () => {
      document.body.style.overflow = prevOverflow;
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
      className="oriva-modal-overlay fixed inset-0 z-50 flex items-center justify-center bg-[#282321]/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="oriva-upcoming-event-popup-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className="oriva-modal-panel relative w-full max-w-lg overflow-hidden rounded-2xl border border-[#C5A36B]/50 bg-[#FFFCF7] shadow-[0_20px_50px_rgba(40,35,33,0.2)]">
        <button
          ref={closeButtonRef}
          type="button"
          onClick={handleClose}
          aria-label="Close upcoming event announcement"
          className="absolute right-3 top-3 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#DDD4C6] bg-[#FFFCF7]/95 text-[#282321] shadow-sm hover:bg-[#571C2C] hover:text-[#FFFCF7] hover:border-[#571C2C]"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="relative h-44 w-full bg-[#EEE7DD] sm:h-48">
          <Image
            src={upcomingEvent.image_url || '/images/event-summit.jpg'}
            alt={upcomingEvent.title}
            fill
            referrerPolicy="no-referrer"
            className="object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#282321]/85 via-[#282321]/30 to-transparent" />
          <div className="absolute bottom-3.5 left-5 right-12 space-y-1">
            <p className="text-[11px] font-medium tracking-wide text-[#F8F4ED]/90">
              Upcoming Assembly
            </p>
            <h2
              id="oriva-upcoming-event-popup-title"
              className="font-display text-xl font-bold leading-snug text-[#FFFCF7]"
            >
              {upcomingEvent.title}
            </h2>
          </div>
        </div>

        <div className="space-y-4 p-5 sm:p-6">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#665E59]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[#282321]">
              <Calendar className="h-3.5 w-3.5 text-[#571C2C]" />
              {schedule.dateLabel} · {schedule.timeLabel} ({schedule.tzLabel})
            </span>
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 text-[#C47760]" />
              {upcomingEvent.venue_name}
            </span>
          </div>

          {upcomingEvent.summary && (
            <p className="text-xs leading-relaxed text-[#665E59]">{upcomingEvent.summary}</p>
          )}

          {/* Live Countdown Grid */}
          <div className="rounded-xl border border-[#DDD4C6] bg-[#F8F4ED] p-3.5">
            <p className="mb-2.5 text-[11px] font-medium text-[#571C2C]">
              Countdown to Start
            </p>
            <div className="grid grid-cols-5 gap-2 text-center">
              {countdownBlocks.map((block) => (
                <div
                  key={block.label}
                  className="rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-1.5 py-2.5"
                >
                  <p className="font-mono text-lg font-semibold leading-none text-[#282321] tabular-nums sm:text-xl">
                    {String(block.value).padStart(2, '0')}
                  </p>
                  <p className="mt-1.5 text-[10px] font-medium text-[#665E59]">{block.label}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-1.5 text-xs text-[#665E59]">
              <Ticket className="h-3.5 w-3.5 text-[#571C2C]" />
              {upcomingEvent.ticketing_mode === 'external' ? (
                <span>External Registration Open</span>
              ) : minPriceTier ? (
                <span>
                  Tickets from{' '}
                  <strong className="font-mono text-[#282321] tabular-nums">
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
                className="rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3.5 py-2 text-xs font-medium text-[#665E59] hover:bg-[#EEE7DD] hover:text-[#282321]"
              >
                Dismiss
              </button>
              <Link
                href={`/events/${upcomingEvent.slug}`}
                onClick={handleClose}
                className="group inline-flex items-center gap-1.5 rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#FFFCF7] shadow-xs hover:bg-[#38121F]"
              >
                <span>View Event &amp; Register</span>
                <ArrowRight className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
