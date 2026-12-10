'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { OrivaLogo } from '@/components/ui/oriva-logo';

const NAV_LINKS = [
  { href: '/about', label: 'About' },
  { href: '/departments', label: 'Departments' },
  { href: '/events', label: 'Events' },
  { href: '/membership', label: 'Membership' },
  { href: '/contact', label: 'Contact' },
];

export function PublicHeader() {
  const pathname = usePathname();
  const { firebaseUser, loading } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const ctaHref = firebaseUser
    ? firebaseUser.emailVerified
      ? '/dashboard'
      : '/verify-email'
    : '/login';

  const ctaLabel = firebaseUser
    ? firebaseUser.emailVerified
      ? 'Open Workspace'
      : 'Verify Email'
    : 'Sign In';

  return (
    <header className="sticky top-0 z-40 border-b border-[#E3D4B7] bg-[#FAF1DF]/95 backdrop-blur-sm">
      <div
        className="h-[2px] w-full bg-gradient-to-r from-[#8A112C] via-[#D29F58] to-[#633056]"
        aria-hidden="true"
      />
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-6 py-3.5">
        {/* Zone 1: Brand mark & wordmark */}
        <Link
          href="/"
          className="inline-flex items-center whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#8A112C]"
          aria-label="ORIVA Home"
        >
          <OrivaLogo variant="header" priority />
        </Link>

        {/* Zone 2: 5 concise single-line nav links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-medium text-[#5E514F]"
        >
          {NAV_LINKS.map((link) => {
            const active = pathname === link.href || pathname.startsWith(`${link.href}/`);
            return (
              <Link
                key={link.href}
                href={link.href}
                className={`whitespace-nowrap shrink-0 transition-colors duration-150 hover:text-[#1E1617] ${
                  active ? 'text-[#8A112C] underline underline-offset-8 decoration-[#D29F58] decoration-2' : ''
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
            className="hidden md:inline-flex items-center justify-center rounded-lg bg-[#8A112C] px-4 py-2 text-sm font-medium text-[#FAF1DF] transition-colors duration-150 hover:bg-[#680C21] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8A112C]"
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
            {NAV_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className="py-2 text-sm font-medium text-[#1E1617] hover:text-[#8A112C]"
              >
                {link.label}
              </Link>
            ))}
            <Link
              href={ctaHref}
              onClick={() => setMobileOpen(false)}
              className="mt-2 inline-flex items-center justify-center rounded-lg bg-[#8A112C] px-4 py-2.5 text-sm font-medium text-[#FAF1DF]"
            >
              {ctaLabel}
            </Link>
          </nav>
        </div>
      )}
    </header>
  );
}
