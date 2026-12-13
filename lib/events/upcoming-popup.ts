import type { OrivaEvent } from '@/lib/types';

export const POPUP_DISMISS_STORAGE_PREFIX = 'oriva_upcoming_event_popup_dismissed_';

export interface CalendarCountdown {
  expired: boolean;
  months: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  totalMs: number;
}

export function selectNearestUpcomingEvent(
  events: OrivaEvent[],
  nowMs: number = Date.now()
): OrivaEvent | null {
  const eligible = (events || [])
    .filter((ev) => {
      if (!ev || !ev.is_published || ev.is_cancelled) return false;
      const startMs = new Date(ev.start_at).getTime();
      return !Number.isNaN(startMs) && startMs > nowMs;
    })
    .sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime());

  return eligible[0] || null;
}

export function computeCalendarCountdown(
  targetIso: string,
  nowMs: number = Date.now()
): CalendarCountdown {
  const targetDate = new Date(targetIso);
  const targetMs = targetDate.getTime();
  if (Number.isNaN(targetMs) || targetMs <= nowMs) {
    return {
      expired: true,
      months: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      totalMs: 0,
    };
  }

  const nowDate = new Date(nowMs);
  let months =
    (targetDate.getUTCFullYear() - nowDate.getUTCFullYear()) * 12 +
    (targetDate.getUTCMonth() - nowDate.getUTCMonth());

  const anchor = new Date(nowMs);
  anchor.setUTCMonth(anchor.getUTCMonth() + months);
  if (anchor.getTime() > targetMs) {
    months = Math.max(0, months - 1);
    anchor.setTime(nowMs);
    anchor.setUTCMonth(anchor.getUTCMonth() + months);
  }

  let remainingMs = Math.max(0, targetMs - anchor.getTime());
  const dayMs = 24 * 60 * 60 * 1000;
  const hourMs = 60 * 60 * 1000;
  const minMs = 60 * 1000;

  const days = Math.floor(remainingMs / dayMs);
  remainingMs -= days * dayMs;
  const hours = Math.floor(remainingMs / hourMs);
  remainingMs -= hours * hourMs;
  const minutes = Math.floor(remainingMs / minMs);
  remainingMs -= minutes * minMs;
  const seconds = Math.floor(remainingMs / 1000);

  return {
    expired: false,
    months,
    days,
    hours,
    minutes,
    seconds,
    totalMs: targetMs - nowMs,
  };
}

export function formatEventScheduleInTimezone(
  iso: string,
  timezone?: string | null
): { dateLabel: string; timeLabel: string; tzLabel: string } {
  const safeTz = timezone?.trim() || 'Asia/Dhaka';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return { dateLabel: 'Date TBA', timeLabel: '', tzLabel: safeTz };
  }

  const tryFormat = (tz: string) => {
    const dateLabel = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(d);
    const timeLabel = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(d);
    return { dateLabel, timeLabel, tzLabel: tz };
  };

  try {
    return tryFormat(safeTz);
  } catch {
    return tryFormat('Asia/Dhaka');
  }
}
