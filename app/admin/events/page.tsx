'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Plus, QrCode } from 'lucide-react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { StatusText } from '@/components/ui/status-text';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import type { EventCategory, OrivaEvent, TicketRecord } from '@/lib/types';

export default function AdminEventsPage() {
  const { authFetch, firebaseUser, hasPermission, loading: authLoading } = useAuth();
  const notify = useNotify();

  const [events, setEvents] = useState<OrivaEvent[]>([]);
  const [categories, setCategories] = useState<EventCategory[]>([]);
  const [tickets, setTickets] = useState<TicketRecord[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [venueName, setVenueName] = useState('');
  const [venueAddress, setVenueAddress] = useState('');
  const [startAt, setStartAt] = useState('');
  const [endAt, setEndAt] = useState('');
  const [deadline, setDeadline] = useState('');
  const [capacity, setCapacity] = useState(150);
  const [isPublished, setIsPublished] = useState(true);
  const [ticketName, setTicketName] = useState('General Admission');
  const [ticketPrice, setTicketPrice] = useState(25);
  const [ticketQty, setTicketQty] = useState(100);
  const [membersOnly, setMembersOnly] = useState(false);

  const [checkinCode, setCheckinCode] = useState('');

  const canManageEvents = hasPermission('events.create') || hasPermission('events.edit');

  const loadData = useCallback(async () => {
    const res = await authFetch('/api/admin/events');
    if (res.ok) {
      const data = await res.json();
      setEvents(data.events || []);
      setCategories(data.categories || []);
      setTickets(data.tickets || []);
    }
  }, [authFetch]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && canManageEvents) {
      void Promise.resolve().then(() => loadData());
    }
  }, [firebaseUser, canManageEvents, loadData]);

  useOrivaRealtime(
    ['events', 'tickets', 'event_checkins'],
    loadData,
    Boolean(firebaseUser?.emailVerified && canManageEvents)
  );

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await authFetch('/api/admin/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          summary,
          description,
          categoryId: categoryId || null,
          venueName,
          venueAddress,
          startAt: new Date(startAt).toISOString(),
          endAt: new Date(endAt).toISOString(),
          registrationDeadline: new Date(deadline).toISOString(),
          totalCapacity: Number(capacity),
          imageUrl: '/images/event-summit.jpg',
          isPublished,
          ticketTypes: [
            {
              name: ticketName,
              priceAmount: Number(ticketPrice),
              currency: 'USD',
              quantityTotal: Number(ticketQty),
              maxPerOrder: 5,
              membersOnly,
            },
          ],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify.error('Could not create event', data.error || 'Check required fields.');
      } else {
        notify.success('Event created', `${title} is saved and ready.`);
        setShowCreate(false);
        setTitle('');
        setSummary('');
        await loadData();
      }
    } catch {
      notify.error('Network connection error', 'Unable to create event.');
    } finally {
      setSubmitting(false);
    }
  };

  const togglePublish = async (ev: OrivaEvent) => {
    const res = await authFetch('/api/admin/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: ev.id,
        title: ev.title,
        summary: ev.summary,
        description: ev.description,
        categoryId: ev.category_id,
        departmentId: ev.department_id,
        venueName: ev.venue_name,
        venueAddress: ev.venue_address,
        startAt: ev.start_at,
        endAt: ev.end_at,
        registrationDeadline: ev.registration_deadline,
        totalCapacity: ev.total_capacity,
        imageUrl: ev.image_url,
        isPublished: !ev.is_published,
        ticketTypes: [],
      }),
    });
    if (res.ok) {
      notify.info(
        ev.is_published ? 'Event unpublished' : 'Event published',
        `${ev.title} visibility updated.`
      );
      await loadData();
    } else {
      notify.error('Update failed', 'Unable to change event visibility.');
    }
  };

  const handleCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/tickets/checkin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: checkinCode }),
    });
    const data = await res.json();
    if (!res.ok) {
      notify.error('Check-in failed', data.error || 'Invalid or already used ticket.');
    } else {
      notify.success(
        'Attendee checked in',
        `${data.ticket.holder_name} (${data.ticket.ticket_number})`
      );
      setCheckinCode('');
      await loadData();
    }
  };

  return (
    <WorkspaceShell
      title="Event Operations Centre"
      breadcrumb="ORIVA / Admin / Events"
      actions={
        canManageEvents ? (
          <button
            type="button"
            onClick={() => setShowCreate((s) => !s)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#8A112C] px-3.5 py-1.5 text-xs font-medium text-[#FAF1DF]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{showCreate ? 'Close Form' : 'Create Event'}</span>
          </button>
        ) : undefined
      }
    >
      {!authLoading && !canManageEvents ? (
        <AccessDeniedPanel message="Event operations require authorized event creation or management permissions." />
      ) : (
        <div className="space-y-8">
          {showCreate && (
            <form
              onSubmit={handleCreateEvent}
              className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-4"
            >
              <h2 className="font-display text-base font-semibold text-[#1E1617]">
                Create Event &amp; Primary Ticket Category
              </h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Event title"
                  className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                />
                <select
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                >
                  <option value="">Select category...</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <input
                  required
                  value={venueName}
                  onChange={(e) => setVenueName(e.target.value)}
                  placeholder="Venue name"
                  className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                />
                <input
                  value={venueAddress}
                  onChange={(e) => setVenueAddress(e.target.value)}
                  placeholder="Venue address"
                  className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                />
                <div>
                  <label className="block text-[11px] text-[#5E514F]">Start Date &amp; Time</label>
                  <input
                    type="datetime-local"
                    required
                    value={startAt}
                    onChange={(e) => setStartAt(e.target.value)}
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#5E514F]">End Date &amp; Time</label>
                  <input
                    type="datetime-local"
                    required
                    value={endAt}
                    onChange={(e) => setEndAt(e.target.value)}
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#5E514F]">Registration Deadline</label>
                  <input
                    type="datetime-local"
                    required
                    value={deadline}
                    onChange={(e) => setDeadline(e.target.value)}
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#5E514F]">Total Venue Capacity</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={capacity}
                    onChange={(e) => setCapacity(Number(e.target.value))}
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <input
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="One-line summary"
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
              />
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Full event agenda and speaker notes..."
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
              />

              <div className="grid grid-cols-1 gap-3 border-t border-[#E3D4B7] pt-4 sm:grid-cols-4">
                <input
                  required
                  value={ticketName}
                  onChange={(e) => setTicketName(e.target.value)}
                  placeholder="Ticket Category Name"
                  className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                />
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={ticketPrice}
                  onChange={(e) => setTicketPrice(Number(e.target.value))}
                  placeholder="Price (USD)"
                  className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                />
                <input
                  type="number"
                  min={1}
                  required
                  value={ticketQty}
                  onChange={(e) => setTicketQty(Number(e.target.value))}
                  placeholder="Quantity"
                  className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
                />
                <label className="flex items-center gap-2 text-xs text-[#1E1617]">
                  <input
                    type="checkbox"
                    checked={membersOnly}
                    onChange={(e) => setMembersOnly(e.target.checked)}
                  />
                  Members Only
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-xs text-[#1E1617]">
                  <input
                    type="checkbox"
                    checked={isPublished}
                    onChange={(e) => setIsPublished(e.target.checked)}
                  />
                  Publish immediately to public Events page
                </label>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-[#8A112C] px-5 py-2 text-xs font-medium text-[#FAF1DF] disabled:opacity-60"
                >
                  {submitting ? 'Saving...' : 'Save Event'}
                </button>
              </div>
            </form>
          )}

          <form
            onSubmit={handleCheckIn}
            className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-3"
          >
            <div className="flex items-center gap-2">
              <QrCode className="h-4 w-4 text-[#8A112C]" />
              <h2 className="font-display text-sm font-semibold text-[#1E1617]">
                Attendee Check-In Scanner
              </h2>
            </div>
            <div className="flex flex-wrap gap-3">
              <input
                required
                value={checkinCode}
                onChange={(e) => setCheckinCode(e.target.value)}
                placeholder="ORV-TKT-... or ORVQR-..."
                className="flex-1 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm font-mono"
              />
              <button
                type="submit"
                className="rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF]"
              >
                Validate Check-In
              </button>
            </div>
          </form>

          <div className="overflow-x-auto rounded-xl border border-[#E3D4B7] bg-[#FFFDF8]">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#E3D4B7] bg-[#FAF1DF] text-xs font-medium text-[#5E514F]">
                <tr>
                  <th className="px-4 py-3">Event</th>
                  <th className="px-4 py-3">Date &amp; Venue</th>
                  <th className="px-4 py-3">Ticket Sales</th>
                  <th className="px-4 py-3">Visibility</th>
                  <th className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3D4B7]">
                {events.map((ev) => {
                  const sold = (ev.ticket_types || []).reduce((a, t) => a + t.quantity_sold, 0);
                  return (
                    <tr key={ev.id}>
                      <td className="px-4 py-3 font-medium text-[#1E1617]">{ev.title}</td>
                      <td className="px-4 py-3 text-xs text-[#5E514F] font-mono tabular-nums">
                        {new Date(ev.start_at).toLocaleDateString()} · {ev.venue_name}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">
                        {sold} / {ev.total_capacity}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {ev.is_published ? 'Published' : 'Draft'}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => togglePublish(ev)}
                          className="text-xs font-medium text-[#8A112C] hover:underline"
                        >
                          {ev.is_published ? 'Unpublish' : 'Publish'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-3">
            <h2 className="font-display text-base font-semibold text-[#1E1617]">
              Issued Attendee Tickets ({tickets.length})
            </h2>
            {tickets.length === 0 ? (
              <p className="text-sm text-[#5E514F]">No tickets issued yet.</p>
            ) : (
              <div className="divide-y divide-[#E3D4B7]">
                {tickets.slice(0, 20).map((t) => (
                  <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                    <div>
                      <span className="font-mono font-semibold text-[#8A112C]">{t.ticket_number}</span>{' '}
                      · <span className="font-medium text-[#1E1617]">{t.holder_name}</span> ({t.holder_email})
                    </div>
                    <StatusText status={t.status} />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </WorkspaceShell>
  );
}
