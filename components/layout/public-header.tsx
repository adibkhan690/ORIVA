'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Eye, Menu, X } from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { useWebsiteConfig } from '@/components/providers/website-config-provider';
import { OrivaLogo } from '@/components/ui/oriva-logo';
import { sanitizeCmsUrl } from '@/lib/cms/website-config';

export function PublicHeader() {
  const pathname = usePathname();
  const { firebaseUser, loading } = useAuth();
  const { config, pages, isPreview } = useWebsiteConfig();
  const [mobileOpenPathname, setMobileOpenPathname] = useState<string | null>(null);
  const mobileOpen = mobileOpenPathname === pathname;
  const setMobileOpen = (value: boolean | ((prev: boolean) => boolean)) => {
    setMobileOpenPathname((prev) => {
      const currentlyOpen = prev === pathname;
      const next = typeof value === 'function' ? value(currentlyOpen) : value;
      return next ? pathname : null;
    });
  };

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpenPathname(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  const navLinks = useMemo(() => {
    const baseLinks = (config.navigation.headerLinks || [])
      .filter((l) => l.visible !== false && l.label.trim().length > 0)
      .map((l) => ({
        id: l.id,
        label: l.label,
        href: sanitizeCmsUrl(l.href, '/'),
        openInNewTab: Boolean(l.openInNewTab),
      }));

    const existingHrefs = new Set(baseLinks.map((l) => l.href));
    const customPageLinks = (pages || [])
      .filter((p) => !p.is_system_page && p.show_in_nav && p.status !== 'archived')
      .map((p) => ({
        id: `page-${p.id}`,
        label: p.title,
        href: `/p/${p.slug}`,
        openInNewTab: false,
      }))
      .filter((l) => !existingHrefs.has(l.href));

    return [...baseLinks, ...customPageLinks].slice(0, 7);
  }, [config.navigation.headerLinks, pages]);

  const defaultGuestHref = sanitizeCmsUrl(config.navigation.primaryActionHref, '/login');
  const defaultGuestLabel = config.navigation.primaryActionLabel || 'Sign In';

  const ctaHref = firebaseUser
    ? firebaseUser.emailVerified
      ? '/dashboard'
      : '/verify-email'
    : defaultGuestHref;

  const ctaLabel = firebaseUser
    ? firebaseUser.emailVerified
      ? 'Open Workspace'
      : 'Verify Email'
    : defaultGuestLabel;

  const previewSuffix = isPreview ? '?preview=draft' : '';
  const stickyClass =
    config.theme.headerStyle === 'static_clean'
      ? 'relative'
      : 'sticky top-0 z-40 backdrop-blur-sm';

  const bannerToneClass =
    config.announcementBanner.tone === 'terracotta'
      ? 'bg-[#9C4E39] text-[#FFFCF7]'
      : config.announcementBanner.tone === 'plum'
        ? 'bg-[#72283D] text-[#FFFCF7]'
        : 'bg-[#571C2C] text-[#FFFCF7]';

  const accentButtonClass =
    config.theme.accentTone === 'terracotta_warm'
      ? 'bg-[#9C4E39] hover:bg-[#823F2D] shadow-xs hover:shadow-sm'
      : config.theme.accentTone === 'plum_deep'
        ? 'bg-[#72283D] hover:bg-[#38121F] shadow-xs hover:shadow-sm'
        : 'bg-[#571C2C] hover:bg-[#38121F] shadow-xs hover:shadow-sm';

  return (
    <header className={`${stickyClass} border-b border-[#DDD4C6] bg-[#F8F4ED]/95 shadow-[0_1px_2px_rgba(40,35,33,0.03)]`}>
      {isPreview && (
        <div className="bg-[#282321] px-4 py-1.5 text-center text-xs text-[#F8F4ED] flex flex-wrap items-center justify-center gap-3">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Eye className="h-3.5 w-3.5 text-[#C5A36B]" />
            Draft Preview Mode Active — Unpublished changes visible only to authorized editors
          </span>
          <Link
            href={pathname || '/'}
            className="underline text-[#C5A36B] hover:text-[#FFFCF7] whitespace-nowrap"
          >
            Exit Preview
          </Link>
        </div>
      )}

      {config.announcementBanner.enabled && config.announcementBanner.text && (
        <div className={`px-4 py-2 text-center text-xs font-medium ${bannerToneClass}`}>
          <span>{config.announcementBanner.text}</span>
          {config.announcementBanner.linkLabel && (
            <Link
              href={sanitizeCmsUrl(config.announcementBanner.linkHref, '/membership')}
              className="ml-2 underline underline-offset-2 font-semibold hover:opacity-85"
            >
              {config.announcementBanner.linkLabel}
            </Link>
          )}
        </div>
      )}

      <div
        className="h-[2px] w-full bg-[#571C2C]"
        aria-hidden="true"
      />
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-6 py-3.5">
        {/* Zone 1: Brand mark & wordmark */}
        <Link
          href={`/${previewSuffix}`}
          className="inline-flex items-center whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#571C2C]"
          aria-label="ORIVA Home"
        >
          <OrivaLogo variant="header" priority />
        </Link>

        {/* Zone 2: Concise single-line nav links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-medium text-[#665E59]"
        >
          {navLinks.map((link) => {
            const active = pathname === link.href || pathname.startsWith(`${link.href}/`);
            const isExternal = link.href.startsWith('http://') || link.href.startsWith('https://');
            const finalHref = isExternal ? link.href : `${link.href}${previewSuffix}`;
            return isExternal ? (
              <a
                key={link.id}
                href={finalHref}
                target={link.openInNewTab ? '_blank' : undefined}
                rel={link.openInNewTab ? 'noopener noreferrer' : undefined}
                className="oriva-nav-link whitespace-nowrap shrink-0 hover:text-[#282321]"
              >
                {link.label}
              </a>
            ) : (
              <Link
                key={link.id}
                href={finalHref}
                data-active={active ? 'true' : undefined}
                className={`oriva-nav-link whitespace-nowrap shrink-0 hover:text-[#282321] ${
                  active ? 'text-[#571C2C] font-semibold' : ''
                }`}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center gap-3 shrink-0">
          <Link
            href={ctaHref}
            className={`hidden md:inline-flex items-center justify-center rounded-lg px-4.5 py-2 text-sm font-medium text-[#FFFCF7] whitespace-nowrap shrink-0 ${accentButtonClass}`}
          >
            {loading ? 'Loading...' : ctaLabel}
          </Link>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] text-[#282321] hover:bg-[#EEE7DD] md:hidden"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="border-t border-[#DDD4C6] bg-[#FFFCF7] px-6 py-4 shadow-sm motion-safe:animate-[fadeIn_160ms_cubic-bezier(0.16,1,0.3,1)] md:hidden">
          <nav className="flex flex-col gap-1">
            {navLinks.map((link) => {
              const active = pathname === link.href || pathname.startsWith(`${link.href}/`);
              const isExternal = link.href.startsWith('http://') || link.href.startsWith('https://');
              const finalHref = isExternal ? link.href : `${link.href}${previewSuffix}`;
              return isExternal ? (
                <a
                  key={link.id}
                  href={finalHref}
                  target={link.openInNewTab ? '_blank' : undefined}
                  rel={link.openInNewTab ? 'noopener noreferrer' : undefined}
                  onClick={() => setMobileOpen(false)}
                  className="rounded-lg px-2 py-2.5 text-sm font-medium text-[#282321] hover:bg-[#EEE7DD] hover:text-[#571C2C]"
                >
                  {link.label}
                </a>
              ) : (
                <Link
                  key={link.id}
                  href={finalHref}
                  onClick={() => setMobileOpen(false)}
                  className={`rounded-lg px-2 py-2.5 text-sm font-medium hover:bg-[#EEE7DD] ${
                    active ? 'bg-[#EEE7DD]/70 text-[#571C2C] font-semibold' : 'text-[#282321]'
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
            <Link
              href={ctaHref}
              onClick={() => setMobileOpen(false)}
              className={`mt-3 inline-flex items-center justify-center rounded-lg px-4 py-2.5 text-sm font-medium text-[#FFFCF7] ${accentButtonClass}`}
            >
              {loading ? 'Loading...' : ctaLabel}
            </Link>
          </nav>
        </div>
      )}
    </header>
  );
}
