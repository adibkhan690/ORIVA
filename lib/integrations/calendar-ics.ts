export interface IcsEventInput {
  id: string;
  title: string;
  description?: string;
  location?: string;
  startAt: string; // ISO string
  endAt: string; // ISO string
  timezone?: string; // e.g., Asia/Dhaka
  method?: 'PUBLISH' | 'CANCEL';
  sequence?: number;
  url?: string;
  organizerEmail?: string;
}

function escapeIcsText(value: string): string {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function formatUtcTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  }
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Generates an RFC 5545 compliant iCalendar (.ics) string for external calendar import
 * (Google Calendar, Apple Calendar, Outlook). Uses a stable UID so updates/cancellations reconcile.
 */
export function buildEventIcsCalendar(event: IcsEventInput): string {
  const method = event.method === 'CANCEL' ? 'CANCEL' : 'PUBLISH';
  const status = method === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED';
  const sequence = Math.max(0, Math.floor(event.sequence ?? 0));
  const tz = event.timezone || 'Asia/Dhaka';
  const uid = `oriva-event-${event.id.replace(/[^a-zA-Z0-9_-]/g, '')}@oriva.org`;
  const dtStamp = formatUtcTimestamp(new Date().toISOString());
  const dtStart = formatUtcTimestamp(event.startAt);
  const dtEnd = formatUtcTimestamp(event.endAt);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ORIVA//Event Operations Calendar//EN',
    'CALSCALE:GREGORIAN',
    `METHOD:${method}`,
    `X-WR-TIMEZONE:${escapeIcsText(tz)}`,
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `SEQUENCE:${sequence}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `STATUS:${status}`,
    `SUMMARY:${escapeIcsText(event.title)}`,
    ...(event.description ? [`DESCRIPTION:${escapeIcsText(event.description)}`] : []),
    ...(event.location ? [`LOCATION:${escapeIcsText(event.location)}`] : []),
    ...(event.url && /^https?:\/\//i.test(event.url) ? [`URL:${event.url}`] : []),
    ...(event.organizerEmail
      ? [`ORGANIZER;CN=ORIVA:mailto:${escapeIcsText(event.organizerEmail)}`]
      : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return `${lines.join('\r\n')}\r\n`;
}
