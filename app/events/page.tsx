'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { Calendar, MapPin, Search, Ticket } from 'lucide-react';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import type { Department, EventCategory, OrivaEvent } from '@/lib/types';

export default function EventsDirectoryPage() {
  const [events, setEvents] = useState<OrivaEvent[]>([]);
  const [categories, setCategories] = useState<EventCategory[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedDept, setSelectedDept] = useState('all');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/public/overview')
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data.events)) setEvents(data.events);
        if (Array.isArray(data.categories)) setCategories(data.categories);
        if (Array.isArray(data.departments)) setDepartments(data.departments);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    return events.filter((ev) => {
      const q = search.trim().toLowerCase();
      const matchesSearch =
        !q ||
        ev.title.toLowerCase().includes(q) ||
        ev.venue_name.toLowerCase().includes(q) ||
        ev.summary.toLowerCase().includes(q);
      const matchesCategory = selectedCategory === 'all' || ev.category_id === selectedCategory;
      const matchesDept = selectedDept === 'all' || ev.department_id === selectedDept;
      return matchesSearch && matchesCategory && matchesDept;
    });
  }, [events, search, selectedCategory, selectedDept]);

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF7F2]">
      <PublicHeader />
      <main className="flex-1 mx-auto w-full max-w-7xl px-6 py-14 space-y-10">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <div className="space-y-2">
            <p className="text-sm font-medium text-[#C45B3E]">Assemblies, Symposia &amp; Forums</p>
            <h1 className="font-display text-4xl font-bold tracking-tight text-[#1B1615]">
              ORIVA Events
            </h1>
            <p className="max-w-2xl text-sm text-[#5C514E]">
              Register for published ORIVA assemblies as a guest or active member. Verified manual payments issue instant scannable QR tickets.
            </p>
          </div>
          <Link
            href="/tickets/lookup"
            className="inline-flex items-center gap-2 rounded-lg border border-[#E5DDD0] bg-white px-4 py-2 text-sm font-medium text-[#1B1615] hover:bg-[#F3EDE4] whitespace-nowrap shrink-0"
          >
            <Ticket className="h-4 w-4 text-[#6B1D2F]" />
            <span>Look Up My Order</span>
          </Link>
        </div>

        {/* Search & Filter Controls */}
        <div className="grid grid-cols-1 gap-4 rounded-xl border border-[#E5DDD0] bg-white p-4 md:grid-cols-12">
          <div className="relative md:col-span-6">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#5C514E]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search events by title, venue, or topic..."
              aria-label="Search events"
              className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] py-2 pl-9 pr-3 text-sm focus:border-[#6B1D2F] focus:outline-none"
            />
          </div>

          <div className="md:col-span-3">
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              aria-label="Filter by category"
              className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm focus:border-[#6B1D2F] focus:outline-none"
            >
              <option value="all">All Categories</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              value={selectedDept}
              onChange={(e) => setSelectedDept(e.target.value)}
              aria-label="Filter by department"
              className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm focus:border-[#6B1D2F] focus:outline-none"
            >
              <option value="all">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-80 animate-pulse rounded-xl border border-[#E5DDD0] bg-white" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-xl border border-[#E5DDD0] bg-white p-12 text-center">
            <p className="font-display text-lg font-semibold text-[#1B1615]">No matching events found</p>
            <p className="mt-2 text-sm text-[#5C514E]">
              {events.length === 0
                ? 'No events have been published yet. Administrators can create and publish events from the Event Operations Centre.'
                : 'Try adjusting your search keywords or category filters.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {filtered.map((ev) => {
              const lowestPrice =
                ev.ticket_types && ev.ticket_types.length > 0
                  ? Math.min(...ev.ticket_types.map((t) => Number(t.price_amount)))
                  : null;
              return (
                <Link
                  key={ev.id}
                  href={`/events/${ev.slug}`}
                  className="group flex flex-col overflow-hidden rounded-xl border border-[#E5DDD0] bg-white transition-colors hover:border-[#6B1D2F]"
                >
                  <div className="relative aspect-[4/3] w-full bg-[#F3EDE4]">
                    <Image
                      src={ev.image_url || '/images/event-summit.jpg'}
                      alt={ev.title}
                      fill
                      referrerPolicy="no-referrer"
                      className="object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                    />
                  </div>
                  <div className="flex flex-1 flex-col justify-between space-y-4 p-5">
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2 text-xs text-[#5C514E]">
                        <span>{ev.category?.name || 'Event'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {new Date(ev.start_at).toLocaleDateString()}
                        </span>
                      </div>
                      <h2 className="font-display text-xl font-semibold text-[#1B1615] group-hover:text-[#6B1D2F]">
                        {ev.title}
                      </h2>
                      <p className="line-clamp-2 text-sm text-[#5C514E]">{ev.summary || ev.description}</p>
                    </div>

                    <div className="flex items-center justify-between border-t border-[#E5DDD0] pt-3 text-xs text-[#5C514E]">
                      <span className="inline-flex items-center gap-1 truncate">
                        <MapPin className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{ev.venue_name}</span>
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono font-medium text-[#1B1615] tabular-nums shrink-0">
                        <Calendar className="h-3.5 w-3.5 text-[#C45B3E]" />
                        {lowestPrice === null
                          ? 'Open'
                          : lowestPrice === 0
                            ? 'Free'
                            : `From $${lowestPrice}`}
                      </span>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </main>
      <PublicFooter />
    </div>
  );
}
