'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { Calendar, MapPin, Search, Ticket } from 'lucide-react';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import { CmsSectionsRenderer } from '@/components/cms/cms-sections-renderer';
import { useWebsiteConfig } from '@/components/providers/website-config-provider';
import { StatusText } from '@/components/ui/status-text';
import { getWebsiteThemeTokens } from '@/lib/cms/website-config';
import type { Department, EventCategory, OrivaEvent } from '@/lib/types';

export default function EventsDirectoryPage() {
  const { config, pages } = useWebsiteConfig();
  const [events, setEvents] = useState<OrivaEvent[]>([]);
  const [categories, setCategories] = useState<EventCategory[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedDept, setSelectedDept] = useState('all');
  const [loading, setLoading] = useState(true);
  const themeTokens = getWebsiteThemeTokens(config.theme);
  const eventsCopy = config.pageOverrides.events;
  const customPage = pages.find((p) => p.slug === 'events');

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
    <div className={`min-h-screen flex flex-col ${themeTokens.canvasClass}`}>
      <PublicHeader />
      <main className="oriva-page-enter flex-1 mx-auto w-full max-w-7xl px-6 py-14 space-y-10">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <div className="space-y-2.5">
            <p className="text-sm font-medium text-[#9C4E39]">{eventsCopy.kicker}</p>
            <h1 className="font-display text-4xl font-bold tracking-tight text-[#282321]">
              {eventsCopy.title}
            </h1>
            <p className="max-w-2xl text-sm leading-relaxed text-[#665E59]">{eventsCopy.intro}</p>
          </div>
          <Link
            href="/tickets/lookup"
            className="inline-flex items-center gap-2 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-4 py-2.5 text-sm font-medium text-[#282321] shadow-[0_1px_2px_rgba(40,35,33,0.03)] hover:border-[#571C2C]/35 hover:bg-[#EEE7DD]/70 whitespace-nowrap shrink-0"
          >
            <Ticket className="h-4 w-4 text-[#571C2C]" />
            <span>Look Up My Order</span>
          </Link>
        </div>

        {/* Search & Filter Controls */}
        <div className="grid grid-cols-1 gap-3.5 rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-4 shadow-[0_1px_2px_rgba(40,35,33,0.03)] md:grid-cols-12">
          <div className="relative md:col-span-6">
            <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-[#665E59]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search events by title, venue, or topic..."
              aria-label="Search events"
              className="h-10 w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] pl-10 pr-3 text-sm text-[#282321]"
            />
          </div>

          <div className="md:col-span-3">
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              aria-label="Filter by category"
              className="h-10 w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 text-sm text-[#282321]"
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
              className="h-10 w-full rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3 text-sm text-[#282321]"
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
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="overflow-hidden rounded-xl border border-[#DDD4C6] bg-[#FFFCF7]">
                <div className="oriva-skeleton aspect-[4/3] w-full" />
                <div className="space-y-3 p-5">
                  <div className="oriva-skeleton h-3 w-1/2 rounded" />
                  <div className="oriva-skeleton h-5 w-4/5 rounded" />
                  <div className="oriva-skeleton h-4 w-full rounded" />
                </div>
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-12 text-center shadow-[0_1px_2px_rgba(40,35,33,0.03)]">
            <p className="font-display text-lg font-semibold text-[#282321]">No matching events found</p>
            <p className="mx-auto mt-2 max-w-md text-sm text-[#665E59]">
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
                  className="oriva-card-interactive group flex flex-col overflow-hidden rounded-xl"
                >
                  <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#EEE7DD]">
                    <Image
                      src={ev.image_url || '/images/event-summit.jpg'}
                      alt={ev.title}
                      fill
                      referrerPolicy="no-referrer"
                      className="object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
                    />
                  </div>
                  <div className="flex flex-1 flex-col justify-between space-y-4 p-5 sm:p-6">
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#665E59]">
                        <span>{ev.custom_category || ev.category?.name || 'Event'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {new Date(ev.start_at).toLocaleDateString()}
                        </span>
                        {ev.is_cancelled && (
                          <>
                            <span aria-hidden="true">·</span>
                            <StatusText status="cancelled" />
                          </>
                        )}
                      </div>
                      <h2 className="font-display text-xl font-semibold text-[#282321] transition-colors group-hover:text-[#571C2C]">
                        {ev.title}
                      </h2>
                      <p className="line-clamp-2 text-sm text-[#665E59]">{ev.summary || ev.description}</p>
                    </div>

                    <div className="flex items-center justify-between gap-3 border-t border-[#DDD4C6] pt-3.5 text-xs text-[#665E59]">
                      <span className="inline-flex items-center gap-1.5 truncate">
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-[#C47760]" />
                        <span className="truncate">{ev.venue_name}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-mono font-medium text-[#282321] tabular-nums shrink-0">
                        <Calendar className="h-3.5 w-3.5 text-[#571C2C]" />
                        {ev.is_cancelled
                          ? 'Cancelled'
                          : ev.ticketing_mode === 'external'
                            ? 'External Tickets'
                            : lowestPrice === null
                              ? 'Open'
                              : lowestPrice === 0
                                ? 'Free'
                                : `From ${lowestPrice}`}
                      </span>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}

        {customPage && customPage.sections.length > 0 && (
          <CmsSectionsRenderer
            sections={customPage.sections}
            surfaceClass={themeTokens.surfaceClass}
            accentBgClass={themeTokens.accentBgClass}
            accentTextClass={themeTokens.accentTextClass}
          />
        )}
      </main>
      <PublicFooter />
    </div>
  );
}
