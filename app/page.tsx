'use client';

import React, { useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, Calendar, MapPin, ShieldCheck, Ticket } from 'lucide-react';
import { motion } from 'motion/react';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import type { Department, OrivaEvent } from '@/lib/types';

export default function HomePage() {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [events, setEvents] = useState<OrivaEvent[]>([]);
  const [stats, setStats] = useState({ activeMembers: 0, publishedEvents: 0, departments: 4 });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/public/overview')
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data.departments)) setDepartments(data.departments);
        if (Array.isArray(data.events)) setEvents(data.events);
        if (data.stats) setStats(data.stats);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF7F2]">
      <PublicHeader />

      <main className="flex-1">
        {/* Hero Section */}
        <section className="mx-auto max-w-7xl px-6 py-12 lg:py-16">
          <div className="grid grid-cols-1 items-stretch gap-10 lg:grid-cols-12">
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
              className="flex flex-col justify-between space-y-8 lg:col-span-6 lg:py-4"
            >
              <div className="space-y-5">
                <p className="text-sm font-medium text-[#C45B3E]">
                  Organizational Operating Platform
                </p>
                <h1 className="font-display text-4xl font-bold tracking-tight text-[#1B1615] sm:text-5xl [text-wrap:balance]">
                  Structured governance, membership, and live event operations in one place.
                </h1>
                <p className="max-w-xl text-base leading-relaxed text-[#5C514E]">
                  ORIVA coordinates application-based membership, four operational departments, manual-verified event ticketing, digital member credentials, and institutional records without scattered spreadsheets.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <Link
                  href="/membership"
                  className="inline-flex items-center gap-2 rounded-lg bg-[#6B1D2F] px-6 py-3 text-sm font-medium text-[#FAF7F2] transition-colors duration-150 hover:bg-[#541524] whitespace-nowrap shrink-0"
                >
                  <span>Apply for Membership</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/events"
                  className="inline-flex items-center gap-2 rounded-lg border border-[#E5DDD0] bg-white px-5 py-3 text-sm font-medium text-[#1B1615] transition-colors duration-150 hover:bg-[#F3EDE4] whitespace-nowrap shrink-0"
                >
                  <span>Explore Upcoming Events</span>
                </Link>
              </div>
            </motion.div>

            <div className="relative min-h-[300px] overflow-hidden rounded-xl border border-[#E5DDD0] lg:col-span-6 lg:min-h-[440px]">
              <Image
                src="/images/hero-oriva.jpg"
                alt="ORIVA Civic Leadership Pavilion"
                fill
                priority
                referrerPolicy="no-referrer"
                className="object-cover"
              />
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent p-6">
                <p className="text-xs font-medium text-[#FAF7F2]/80">
                  Civic Operations Center · Official Governance Registry
                </p>
                <p className="mt-1 font-display text-lg font-semibold text-[#FAF7F2]">
                  Verified Identity · Real-Time Coordination
                </p>
              </div>
            </div>
          </div>

          {/* Full-width 4-column institutional strip */}
          <div className="mt-12 grid grid-cols-2 divide-y divide-[#E5DDD0] rounded-xl border border-[#E5DDD0] bg-white sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            <div className="p-6">
              <p className="text-xs font-medium text-[#5C514E]">Official Departments</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-[#1B1615] tabular-nums">
                {stats.departments}
              </p>
            </div>
            <div className="p-6">
              <p className="text-xs font-medium text-[#5C514E]">Active Members</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-[#1B1615] tabular-nums">
                {loading ? '—' : stats.activeMembers}
              </p>
            </div>
            <div className="p-6">
              <p className="text-xs font-medium text-[#5C514E]">Published Events</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-[#1B1615] tabular-nums">
                {loading ? '—' : stats.publishedEvents}
              </p>
            </div>
            <div className="p-6">
              <p className="text-xs font-medium text-[#5C514E]">Check-In &amp; ID Standard</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-[#6B1D2F] tabular-nums">
                QR Verified
              </p>
            </div>
          </div>
        </section>

        {/* Official Departments Section */}
        <section className="border-t border-[#E5DDD0] bg-white py-16">
          <div className="mx-auto max-w-7xl px-6">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <div className="space-y-2">
                <p className="text-sm font-medium text-[#C45B3E]">Organizational Structure</p>
                <h2 className="font-display text-3xl font-bold tracking-tight text-[#1B1615]">
                  Four Core Departments
                </h2>
              </div>
              <Link
                href="/departments"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-[#6B1D2F] hover:underline whitespace-nowrap shrink-0"
              >
                <span>View all department mandates</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2">
              {departments.map((dept, index) => (
                <div
                  key={dept.id}
                  className="flex flex-col justify-between rounded-xl border border-[#E5DDD0] bg-[#FAF7F2] p-6 transition-colors hover:border-[#6B1D2F]/40"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-xs text-[#5C514E]">
                      <span className="font-mono font-medium text-[#C45B3E]">
                        0{index + 1}. Department
                      </span>
                      <span className="font-mono tabular-nums">
                        {dept.member_count ?? 0} assigned members
                      </span>
                    </div>
                    <h3 className="font-display text-xl font-semibold text-[#1B1615]">
                      {dept.name}
                    </h3>
                    <p className="text-sm leading-relaxed text-[#5C514E]">{dept.description}</p>
                  </div>
                  <div className="mt-5 border-t border-[#E5DDD0] pt-4 text-xs text-[#5C514E]">
                    <span>Mandate: {dept.mandate}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Upcoming Events Section */}
        <section className="border-t border-[#E5DDD0] bg-[#FAF7F2] py-16">
          <div className="mx-auto max-w-7xl px-6">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <div className="space-y-2">
                <p className="text-sm font-medium text-[#C45B3E]">Assemblies &amp; Symposia</p>
                <h2 className="font-display text-3xl font-bold tracking-tight text-[#1B1615]">
                  Upcoming Events
                </h2>
              </div>
              <Link
                href="/events"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-[#6B1D2F] hover:underline whitespace-nowrap shrink-0"
              >
                <span>Browse event calendar</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>

            {events.length === 0 ? (
              <div className="mt-8 rounded-xl border border-[#E5DDD0] bg-white p-10 text-center">
                <p className="font-display text-lg font-semibold text-[#1B1615]">
                  No published events scheduled yet
                </p>
                <p className="mx-auto mt-2 max-w-md text-sm text-[#5C514E]">
                  Once administrators publish an assembly or symposium in the Event Operations Centre, tickets and guest registration appear here automatically.
                </p>
                <div className="mt-6 flex flex-wrap justify-center gap-3">
                  <Link
                    href="/membership"
                    className="rounded-lg bg-[#6B1D2F] px-4 py-2 text-sm font-medium text-[#FAF7F2] hover:bg-[#541524]"
                  >
                    Apply for Membership
                  </Link>
                  <Link
                    href="/tickets/lookup"
                    className="rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-4 py-2 text-sm font-medium text-[#1B1615] hover:bg-[#F3EDE4]"
                  >
                    Look Up Existing Order
                  </Link>
                </div>
              </div>
            ) : (
              <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-3">
                {events.slice(0, 3).map((ev) => (
                  <Link
                    key={ev.id}
                    href={`/events/${ev.slug}`}
                    className="group overflow-hidden rounded-xl border border-[#E5DDD0] bg-white transition-colors hover:border-[#6B1D2F]"
                  >
                    <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#F3EDE4]">
                      <Image
                        src={ev.image_url || '/images/event-summit.jpg'}
                        alt={ev.title}
                        fill
                        referrerPolicy="no-referrer"
                        className="object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                      />
                    </div>
                    <div className="space-y-3 p-5">
                      <div className="flex items-center gap-2 text-xs text-[#5C514E]">
                        <span>{ev.category?.name || 'Assembly'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {new Date(ev.start_at).toLocaleDateString()}
                        </span>
                      </div>
                      <h3 className="font-display text-lg font-semibold text-[#1B1615] group-hover:text-[#6B1D2F]">
                        {ev.title}
                      </h3>
                      <div className="flex items-center gap-4 text-xs text-[#5C514E]">
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5" />
                          {ev.venue_name}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="h-3.5 w-3.5" />
                          {ev.total_capacity} seats
                        </span>
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Quick Verification & Ticketing Strip */}
        <section className="border-t border-[#E5DDD0] bg-[#6B1D2F] py-14 text-[#FAF7F2]">
          <div className="mx-auto grid max-w-7xl grid-cols-1 gap-8 px-6 md:grid-cols-2">
            <div className="flex flex-col justify-between space-y-4 rounded-xl border border-[#FAF7F2]/15 bg-[#541524]/60 p-7">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-[#FAF7F2]/80">
                  <Ticket className="h-4 w-4 text-[#C45B3E]" />
                  <span>Guest &amp; Member Ticketing</span>
                </div>
                <h3 className="font-display text-xl font-semibold">
                  Check Order Status &amp; Download QR Tickets
                </h3>
                <p className="text-sm leading-relaxed text-[#FAF7F2]/80">
                  Purchased tickets as a guest? Look up your order using your Order Number and email, upload a manual payment receipt, or claim verified tickets into your ORIVA account.
                </p>
              </div>
              <div>
                <Link
                  href="/tickets/lookup"
                  className="inline-flex items-center gap-2 rounded-lg bg-[#FAF7F2] px-4 py-2 text-sm font-medium text-[#6B1D2F] hover:bg-[#F3EDE4]"
                >
                  <span>Find My Order</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </div>

            <div className="flex flex-col justify-between space-y-4 rounded-xl border border-[#FAF7F2]/15 bg-[#541524]/60 p-7">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-[#FAF7F2]/80">
                  <ShieldCheck className="h-4 w-4 text-[#C45B3E]" />
                  <span>Public Credential Verification</span>
                </div>
                <h3 className="font-display text-xl font-semibold">
                  Verify a Digital ORIVA Member ID or Event Pass
                </h3>
                <p className="text-sm leading-relaxed text-[#FAF7F2]/80">
                  Confirm active member standing or validate an issued event ticket code instantaneously through the official ORIVA verification registry.
                </p>
              </div>
              <div>
                <Link
                  href="/verify/lookup"
                  className="inline-flex items-center gap-2 rounded-lg border border-[#FAF7F2]/30 px-4 py-2 text-sm font-medium text-[#FAF7F2] hover:bg-[#FAF7F2]/10"
                >
                  <span>Open Verification Portal</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
