'use client';

import React, { useMemo, useState } from 'react';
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
  const [mobileOpen, setMobileOpen] = useState(false);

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
      ? 'bg-[#B84733] text-[#FAF1DF]'
      : config.announcementBanner.tone === 'plum'
        ? 'bg-[#633056] text-[#FAF1DF]'
        : 'bg-[#8A112C] text-[#FAF1DF]';

  const accentButtonClass =
    config.theme.accentTone === 'terracotta_warm'
      ? 'bg-[#B84733] hover:bg-[#993625]'
      : config.theme.accentTone === 'plum_deep'
        ? 'bg-[#633056] hover:bg-[#4D2443]'
        : 'bg-[#8A112C] hover:bg-[#680C21]';

  return (
    <header className={`${stickyClass} border-b border-[#E3D4B7] bg-[#FAF1DF]/95`}>
      {isPreview && (
        <div className="bg-[#1E1617] px-4 py-1.5 text-center text-xs text-[#FAF1DF] flex flex-wrap items-center justify-center gap-3">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Eye className="h-3.5 w-3.5 text-[#D29F58]" />
            Draft Preview Mode Active — Unpublished changes visible only to authorized editors
          </span>
          <Link
            href={pathname || '/'}
            className="underline text-[#D29F58] hover:text-[#FAF1DF] whitespace-nowrap"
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
        className="h-[2px] w-full bg-gradient-to-r from-[#8A112C] via-[#D29F58] to-[#633056]"
        aria-hidden="true"
      />
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-6 py-3.5">
        {/* Zone 1: Brand mark & wordmark */}
        <Link
          href={`/${previewSuffix}`}
          className="inline-flex items-center whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#8A112C]"
          aria-label="ORIVA Home"
        >
          <OrivaLogo variant="header" priority />
        </Link>

        {/* Zone 2: Concise single-line nav links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-medium text-[#5E514F]"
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
                className="whitespace-nowrap shrink-0 transition-colors duration-150 hover:text-[#1E1617]"
              >
                {link.label}
              </a>
            ) : (
              <Link
                key={link.id}
                href={finalHref}
                className={`whitespace-nowrap shrink-0 transition-colors duration-150 hover:text-[#1E1617] ${
                  active
                    ? 'text-[#8A112C] underline underline-offset-8 decoration-[#D29F58] decoration-2'
                    : ''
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
            className={`hidden md:inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-medium text-[#FAF1DF] transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8A112C] ${accentButtonClass}`}
          >
            {loading ? 'Loading...' : ctaLabel}
          </Link>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E3D4B7] text-[#1E1617] md:hidden"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="border-t border-[#E3D4B7] bg-[#FAF1DF] px-6 py-4 md:hidden">
          <nav className="flex flex-col gap-3">
            {navLinks.map((link) => (
              <Link
                key={link.id}
                href={link.href.startsWith('http') ? link.href : `${link.href}${previewSuffix}`}
                onClick={() => setMobileOpen(false)}
                className="py-2 text-sm font-medium text-[#1E1617] hover:text-[#8A112C]"
              >
                {link.label}
              </Link>
            ))}
            <Link
              href={ctaHref}
              onClick={() => setMobileOpen(false)}
              className={`mt-2 inline-flex items-center justify-center rounded-lg px-4 py-2.5 text-sm font-medium text-[#FAF1DF] ${accentButtonClass}`}
            >
              {ctaLabel}
            </Link>
          </nav>
        </div>
      )}
    </header>
  );
}
