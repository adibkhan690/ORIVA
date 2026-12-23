'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Calendar, MapPin, QrCode } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type { OrivaEvent } from '@/lib/types';

export default function DashboardEventsPage() {
  const { authFetch, role, permissions, firebaseUser } = useAuth();
  const [events, setEvents] = useState<OrivaEvent[]>([]);
  const [loading, setLoading] = useState(true);

  // Quick check-in tool for staff/heads/admins
  const canCheckIn =
    ['department_head', 'administrator', 'super_admin'].includes(role) ||
    permissions.includes('manage_events');
  const [ticketCode, setTicketCode] = useState('');
  const [checkinMsg, setCheckinMsg] = useState('');
  const [checkinErr, setCheckinErr] = useState('');

  const loadEvents = useCallback(async () => {
    try {
      const res = await fetch('/api/public/overview');
      const data = await res.json();
      if (Array.isArray(data.events)) setEvents(data.events);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  useOrivaRealtime(['events', 'ticket_types'], loadEvents, Boolean(firebaseUser?.emailVerified));

  const handleCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setCheckinMsg('');
    setCheckinErr('');
    const res = await authFetch('/api/tickets/checkin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: ticketCode }),
    });
    const data = await res.json();
    if (!res.ok) {
      setCheckinErr(data.error || 'Ticket validation failed.');
    } else {
      setCheckinMsg(
        `Checked in ${data.ticket.holder_name} (${data.ticket.ticket_number}) for ${data.ticket.event?.title || 'Event'}.`
      );
      setTicketCode('');
    }
  };

  return (
    <WorkspaceShell title="Events & Operations" breadcrumb="ORIVA / Workspace / Events">
      <div className="space-y-8">
        {canCheckIn && (
          <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4">
            <div className="flex items-center gap-2">
              <QrCode className="h-4 w-4 text-[#571C2C]" />
              <h2 className="font-display text-base font-semibold text-[#282321]">
                Event Gate Check-In Validator
              </h2>
            </div>
            <form onSubmit={handleCheckIn} className="flex flex-wrap gap-3">
              <input
                required
                value={ticketCode}
                onChange={(e) => setTicketCode(e.target.value)}
                placeholder="Enter Ticket Number (ORV-TKT-...) or scanned QR Token"
                className="flex-1 min-w-[240px] rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3.5 py-2 text-sm font-mono"
              />
              <button
                type="submit"
                className="rounded-lg bg-[#571C2C] px-5 py-2 text-sm font-medium text-[#F8F4ED] hover:bg-[#38121F]"
              >
                Validate &amp; Check In
              </button>
            </form>
            {checkinMsg && (
              <p className="rounded-lg border border-[#245C3E]/30 bg-[#F1F6F3] px-4 py-2 text-xs text-[#245C3E]">
                {checkinMsg}
              </p>
            )}
            {checkinErr && (
              <p className="rounded-lg border border-[#9B2C2C]/30 bg-[#FBF2F1] px-4 py-2 text-xs text-[#9B2C2C]">
                {checkinErr}
              </p>
            )}
          </section>
        )}

        <section className="space-y-4">
          <h2 className="font-display text-lg font-semibold text-[#282321]">
            Published Events
          </h2>
          {loading ? (
            <div className="h-40 oriva-skeleton rounded-xl border border-[#DDD4C6] bg-[#FFFCF7]" />
          ) : events.length === 0 ? (
            <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-8 text-center text-sm text-[#665E59]">
              No published events available right now.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {events.map((ev) => (
                <div
                  key={ev.id}
                  className="flex flex-col justify-between rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-5 space-y-4"
                >
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-[#9C4E39]">
                      {ev.category?.name || 'Event'}
                    </p>
                    <h3 className="font-display text-lg font-semibold text-[#282321]">
                      {ev.title}
                    </h3>
                    <div className="flex flex-wrap gap-4 text-xs text-[#665E59]">
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                        <Calendar className="h-3.5 w-3.5" />
                        {new Date(ev.start_at).toLocaleDateString()}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5" />
                        {ev.venue_name}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between border-t border-[#DDD4C6] pt-3">
                    <span className="font-mono text-xs text-[#665E59] tabular-nums">
                      Capacity: {ev.total_capacity}
                    </span>
                    <Link
                      href={`/events/${ev.slug}`}
                      className="rounded-lg bg-[#571C2C] px-3.5 py-1.5 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F]"
                    >
                      Register / Tickets
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </WorkspaceShell>
  );
}
