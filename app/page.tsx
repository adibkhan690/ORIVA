'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, Calendar, MapPin, ShieldCheck, Ticket } from 'lucide-react';
import { motion } from 'motion/react';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import { UpcomingEventPopup } from '@/components/events/upcoming-event-popup';
import { useWebsiteConfig } from '@/components/providers/website-config-provider';
import { OrivaLogo } from '@/components/ui/oriva-logo';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import {
  getWebsiteThemeTokens,
  isNextImageSafeUrl,
  sanitizeCmsUrl,
  sanitizeMediaUrl,
} from '@/lib/cms/website-config';
import type { Department, OrivaEvent } from '@/lib/types';

export default function HomePage() {
  const { config, isPreview } = useWebsiteConfig();
  const [departments, setDepartments] = useState<Department[]>([]);
  const [events, setEvents] = useState<OrivaEvent[]>([]);
  const [stats, setStats] = useState({ activeMembers: 0, publishedEvents: 0, departments: 4 });
  const [loading, setLoading] = useState(true);

  const loadOverview = useCallback(() => {
    fetch('/api/public/overview', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data.departments)) setDepartments(data.departments);
        if (Array.isArray(data.events)) setEvents(data.events);
        if (data.stats) setStats(data.stats);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useOrivaRealtime(
    ['departments', 'department_members', 'memberships', 'events'],
    loadOverview,
    true
  );

  const themeTokens = getWebsiteThemeTokens(config.theme);
  const previewSuffix = isPreview ? '?preview=draft' : '';
  const heroImage = sanitizeMediaUrl(config.hero.heroImageUrl, '/images/hero-oriva.jpg');
  const visiblePillars = (config.pillars.items || []).filter((item) => item.visible !== false);

  return (
    <div className={`min-h-screen flex flex-col ${themeTokens.canvasClass}`}>
      <PublicHeader />
      {!loading && !isPreview && <UpcomingEventPopup events={events} />}

      <main className="flex-1">
        {/* Hero Section */}
        <section className={`mx-auto max-w-7xl px-6 ${themeTokens.sectionPyClass}`}>
          <div className="grid grid-cols-1 items-stretch gap-10 lg:grid-cols-12 lg:gap-12">
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
              className="flex flex-col justify-between space-y-8 lg:col-span-6 lg:py-4"
            >
              <div className="space-y-6">
                <div className="flex items-center gap-3">
                  <OrivaLogo variant="sidebar" showWordmark={false} priority />
                  <span className="h-4 w-px bg-[#C5A36B]" aria-hidden="true" />
                  <p className="text-sm font-medium text-[#9C4E39]">{config.hero.kicker}</p>
                </div>
                <h1 className="font-display text-4xl font-bold leading-[1.12] tracking-tight text-[#282321] sm:text-5xl [text-wrap:balance]">
                  {config.hero.headline}
                </h1>
                <p className="max-w-xl text-base leading-relaxed text-[#665E59]">
                  {config.hero.subheadline}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3.5 pt-2">
                <Link
                  href={`${sanitizeCmsUrl(config.hero.primaryCtaHref, '/membership')}${previewSuffix}`}
                  className={`group inline-flex items-center gap-2 rounded-lg px-6 py-3 text-sm font-medium text-[#FFFCF7] shadow-xs hover:shadow-sm whitespace-nowrap shrink-0 ${themeTokens.accentBgClass}`}
                >
                  <span>{config.hero.primaryCtaLabel}</span>
                  <ArrowRight className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5" />
                </Link>
                {config.hero.secondaryCtaLabel && (
                  <Link
                    href={`${sanitizeCmsUrl(config.hero.secondaryCtaHref, '/events')}${previewSuffix}`}
                    className={`inline-flex items-center gap-2 rounded-lg px-5 py-3 text-sm font-medium text-[#282321] shadow-[0_1px_2px_rgba(40,35,33,0.03)] hover:border-[#571C2C]/35 hover:bg-[#EEE7DD]/70 whitespace-nowrap shrink-0 ${themeTokens.cardShadowClass} ${themeTokens.surfaceClass}`}
                  >
                    <span>{config.hero.secondaryCtaLabel}</span>
                  </Link>
                )}
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.38, delay: 0.06, ease: [0.16, 1, 0.3, 1] }}
              className="relative min-h-[300px] overflow-hidden rounded-xl border border-[#DDD4C6] shadow-[0_6px_24px_rgba(40,35,33,0.08)] lg:col-span-6 lg:min-h-[450px]"
            >
              {isNextImageSafeUrl(heroImage) ? (
                <Image
                  src={heroImage}
                  alt={config.hero.heroImageAlt || 'ORIVA Organization Pavilion'}
                  fill
                  priority
                  referrerPolicy="no-referrer"
                  className="object-cover"
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={heroImage}
                  alt={config.hero.heroImageAlt || 'ORIVA Organization Pavilion'}
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 h-full w-full object-cover"
                />
              )}
              <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 bg-gradient-to-t from-[#282321]/85 via-[#282321]/38 to-transparent p-6 sm:p-7">
                <div>
                  <p className="text-xs font-medium text-[#F8F4ED]/85">
                    Official Governance Registry
                  </p>
                  <p className="mt-1 font-display text-lg font-semibold text-[#FFFCF7]">
                    Verified Identity · Coordinated Operations
                  </p>
                </div>
                <OrivaLogo variant="card-dark" showWordmark={false} className="hidden sm:inline-flex" />
              </div>
            </motion.div>
          </div>

          {/* Full-width 4-column institutional strip */}
          {config.theme.showStatsBand && (
            <div
              className={`mt-12 grid grid-cols-2 divide-y divide-[#DDD4C6] overflow-hidden rounded-xl shadow-[0_1px_3px_rgba(40,35,33,0.04)] sm:grid-cols-4 sm:divide-x sm:divide-y-0 ${themeTokens.cardShadowClass} ${themeTokens.surfaceClass}`}
            >
              <div className="p-6 sm:p-7">
                <p className="text-xs font-medium text-[#665E59]">Official Departments</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-[#282321] tabular-nums">
                  {stats.departments}
                </p>
              </div>
              <div className="p-6 sm:p-7">
                <p className="text-xs font-medium text-[#665E59]">Active Members</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-[#282321] tabular-nums">
                  {loading ? '—' : stats.activeMembers}
                </p>
              </div>
              <div className="p-6 sm:p-7">
                <p className="text-xs font-medium text-[#665E59]">Published Events</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-[#282321] tabular-nums">
                  {loading ? '—' : stats.publishedEvents}
                </p>
              </div>
              <div className="p-6 sm:p-7">
                <p className="text-xs font-medium text-[#665E59]">
                  {config.stats[2]?.label || 'Check-In & ID Standard'}
                </p>
                <p className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${themeTokens.accentTextClass}`}>
                  {config.stats[2]?.value || 'QR Verified'}
                </p>
              </div>
            </div>
          )}
        </section>

        {/* Official Modules Section */}
        {config.theme.showModulesSection && visiblePillars.length > 0 && (
          <section className={`border-t border-[#DDD4C6] ${themeTokens.surfaceClass} ${themeTokens.sectionPyClass}`}>
            <div className="mx-auto max-w-7xl px-6 space-y-10">
              <div className="space-y-2.5 max-w-2xl">
                <p className="text-sm font-medium text-[#9C4E39]">{config.pillars.kicker}</p>
                <h2 className="font-display text-3xl font-bold tracking-tight text-[#282321]">
                  {config.pillars.heading}
                </h2>
              </div>
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
                {visiblePillars.map((pillar) => (
                  <div
                    key={pillar.id}
                    className={`rounded-xl ${themeTokens.canvasClass} ${themeTokens.cardShadowClass} p-6 sm:p-7 space-y-3`}
                  >
                    <p className="font-mono text-xs font-medium text-[#82612E] tabular-nums">
                      {pillar.number}. Module
                    </p>
                    <h3 className="font-display text-lg font-semibold text-[#282321]">
                      {pillar.title}
                    </h3>
                    <p className="text-sm leading-relaxed text-[#665E59]">{pillar.description}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* Official Departments Section */}
        {config.theme.showDepartmentsSection && (
          <section className={`border-t border-[#DDD4C6] ${themeTokens.canvasClass} ${themeTokens.sectionPyClass}`}>
            <div className="mx-auto max-w-7xl px-6">
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
                <div className="space-y-2.5">
                  <p className="text-sm font-medium text-[#9C4E39]">Organizational Structure</p>
                  <h2 className="font-display text-3xl font-bold tracking-tight text-[#282321]">
                    Official ORIVA Departments
                  </h2>
                </div>
                <Link
                  href={`/departments${previewSuffix}`}
                  className={`group oriva-link-underline inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap shrink-0 ${themeTokens.accentTextClass}`}
                >
                  <span>View all department mandates</span>
                  <ArrowRight className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5" />
                </Link>
              </div>

              <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2">
                {departments.map((dept, index) => (
                  <div
                    key={dept.id}
                    className={`flex flex-col justify-between rounded-xl ${themeTokens.surfaceClass} ${themeTokens.cardShadowClass} p-6 sm:p-7 shadow-[0_1px_2px_rgba(40,35,33,0.03)]`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between text-xs text-[#665E59]">
                        <span className="font-mono font-medium text-[#82612E] tabular-nums">
                          {String(index + 1).padStart(2, '0')}. Department
                        </span>
                        <span className="font-mono tabular-nums">
                          {dept.member_count ?? 0} assigned members
                        </span>
                      </div>
                      <h3 className="font-display text-xl font-semibold text-[#282321]">
                        {dept.name}
                      </h3>
                      <p className="text-sm leading-relaxed text-[#665E59]">{dept.description}</p>
                    </div>
                    <div className="mt-6 border-t border-[#DDD4C6] pt-4 text-xs leading-relaxed text-[#665E59]">
                      <span className="font-medium text-[#282321]">Mandate: </span>
                      <span>{dept.mandate}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* Upcoming Events Section */}
        {config.theme.showEventsSection && (
          <section className={`border-t border-[#DDD4C6] ${themeTokens.surfaceClass} ${themeTokens.sectionPyClass}`}>
            <div className="mx-auto max-w-7xl px-6">
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
                <div className="space-y-2.5">
                  <p className="text-sm font-medium text-[#9C4E39]">Assemblies &amp; Symposia</p>
                  <h2 className="font-display text-3xl font-bold tracking-tight text-[#282321]">
                    Upcoming Events
                  </h2>
                </div>
                <Link
                  href={`/events${previewSuffix}`}
                  className={`group oriva-link-underline inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap shrink-0 ${themeTokens.accentTextClass}`}
                >
                  <span>Browse event calendar</span>
                  <ArrowRight className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5" />
                </Link>
              </div>

              {events.length === 0 ? (
                <div className={`mt-8 rounded-xl ${themeTokens.canvasClass} ${themeTokens.cardShadowClass} p-10 text-center`}>
                  <p className="font-display text-lg font-semibold text-[#282321]">
                    No published events scheduled yet
                  </p>
                  <p className="mx-auto mt-2 max-w-md text-sm text-[#665E59]">
                    Once administrators publish an assembly or symposium in the Event Operations Centre, tickets and guest registration appear here automatically.
                  </p>
                  <div className="mt-6 flex flex-wrap justify-center gap-3">
                    <Link
                      href="/membership"
                      className={`rounded-lg px-5 py-2.5 text-sm font-medium text-[#FFFCF7] shadow-xs ${themeTokens.accentBgClass}`}
                    >
                      Apply for Membership
                    </Link>
                    <Link
                      href="/tickets/lookup"
                      className="rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-5 py-2.5 text-sm font-medium text-[#282321] hover:bg-[#EEE7DD]"
                    >
                      Look Up Existing Order
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-3">
                  {events.slice(0, 3).map((ev) => (
                    <Link
                      key={ev.id}
                      href={`/events/${ev.slug}`}
                      className="oriva-card-interactive group overflow-hidden rounded-xl"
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
                      <div className="space-y-3 p-5 sm:p-6">
                        <div className="flex items-center gap-2 text-xs text-[#665E59]">
                          <span>{ev.custom_category || ev.category?.name || 'Assembly'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {new Date(ev.start_at).toLocaleDateString()}
                          </span>
                        </div>
                        <h3 className="font-display text-lg font-semibold text-[#282321] transition-colors group-hover:text-[#571C2C]">
                          {ev.title}
                        </h3>
                        <div className="flex items-center gap-4 border-t border-[#DDD4C6] pt-3 text-xs text-[#665E59]">
                          <span className="inline-flex items-center gap-1.5 truncate">
                            <MapPin className="h-3.5 w-3.5 shrink-0 text-[#C47760]" />
                            <span className="truncate">{ev.venue_name}</span>
                          </span>
                          <span className="inline-flex items-center gap-1.5 shrink-0 font-mono tabular-nums">
                            <Calendar className="h-3.5 w-3.5 text-[#571C2C]" />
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
        )}

        {/* Quick Verification, CTA & Ticketing Strip — Refined Solid Burgundy Anchor */}
        <section className="border-t border-[#C5A36B]/30 bg-[#571C2C] py-16 text-[#F8F4ED]">
          <div className="mx-auto max-w-7xl space-y-10 px-6">
            {config.ctaSection.enabled && (
              <div className="flex flex-col justify-between gap-6 border-b border-[#C5A36B]/25 pb-10 md:flex-row md:items-center">
                <div className="space-y-2.5 max-w-2xl">
                  <h2 className="font-display text-2xl font-bold text-[#FFFCF7] sm:text-3xl">
                    {config.ctaSection.heading}
                  </h2>
                  <p className="text-sm leading-relaxed text-[#F8F4ED]/85">
                    {config.ctaSection.body}
                  </p>
                </div>
                <div className="flex flex-wrap gap-3 shrink-0">
                  <Link
                    href={sanitizeCmsUrl(config.ctaSection.primaryHref, '/membership')}
                    className="group inline-flex items-center gap-2 rounded-lg bg-[#FFFCF7] px-5 py-2.5 text-sm font-medium text-[#571C2C] shadow-xs hover:bg-[#F8F4ED]"
                  >
                    <span>{config.ctaSection.primaryLabel}</span>
                    <ArrowRight className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5" />
                  </Link>
                  {config.ctaSection.secondaryLabel && (
                    <Link
                      href={sanitizeCmsUrl(config.ctaSection.secondaryHref, '/contact')}
                      className="inline-flex items-center gap-2 rounded-lg border border-[#C5A36B]/50 px-5 py-2.5 text-sm font-medium text-[#FFFCF7] hover:bg-[#38121F]/60"
                    >
                      <span>{config.ctaSection.secondaryLabel}</span>
                    </Link>
                  )}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-4">
              <OrivaLogo variant="card-dark" />
              <p className="text-xs font-medium text-[#F8F4ED]/80">
                Order Tracking &amp; Instant Credential Verification
              </p>
            </div>

            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <div className="flex flex-col justify-between space-y-5 rounded-xl border border-[#C5A36B]/25 bg-[#38121F]/70 p-7">
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-medium text-[#C5A36B]">
                    <Ticket className="h-4 w-4" />
                    <span>Guest &amp; Member Ticketing</span>
                  </div>
                  <h3 className="font-display text-xl font-semibold text-[#FFFCF7]">
                    Check Order Status &amp; Download QR Tickets
                  </h3>
                  <p className="text-sm leading-relaxed text-[#F8F4ED]/80">
                    Purchased tickets as a guest? Look up your order using your Order Number and email, upload a manual payment receipt, or claim verified tickets into your ORIVA account.
                  </p>
                </div>
                <div>
                  <Link
                    href="/tickets/lookup"
                    className="group inline-flex items-center gap-2 rounded-lg bg-[#FFFCF7] px-4.5 py-2.5 text-sm font-medium text-[#571C2C] hover:bg-[#F8F4ED]"
                  >
                    <span>Find My Order</span>
                    <ArrowRight className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5" />
                  </Link>
                </div>
              </div>

              <div className="flex flex-col justify-between space-y-5 rounded-xl border border-[#C5A36B]/25 bg-[#38121F]/70 p-7">
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-medium text-[#C5A36B]">
                    <ShieldCheck className="h-4 w-4" />
                    <span>Public Credential Verification</span>
                  </div>
                  <h3 className="font-display text-xl font-semibold text-[#FFFCF7]">
                    Verify a Digital ORIVA Member ID or Event Pass
                  </h3>
                  <p className="text-sm leading-relaxed text-[#F8F4ED]/80">
                    Confirm active member standing or validate an issued event ticket code instantaneously through the official ORIVA verification registry.
                  </p>
                </div>
                <div>
                  <Link
                    href="/verify/lookup"
                    className="group inline-flex items-center gap-2 rounded-lg border border-[#C5A36B]/50 px-4.5 py-2.5 text-sm font-medium text-[#FFFCF7] hover:bg-[#FFFCF7]/10"
                  >
                    <span>Open Verification Portal</span>
                    <ArrowRight className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5" />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
