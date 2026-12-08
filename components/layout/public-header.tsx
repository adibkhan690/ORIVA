'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';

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
    <header className="sticky top-0 z-40 border-b border-[#E5DDD0] bg-[#FAF7F2]/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-6 py-4">
        {/* Zone 1: Brand wordmark */}
        <Link
          href="/"
          className="font-display text-xl font-bold tracking-tight text-[#6B1D2F] whitespace-nowrap shrink-0"
        >
          ORIVA
        </Link>

        {/* Zone 2: 5 concise single-line nav links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-medium text-[#5C514E]"
        >
          {NAV_LINKS.map((link) => {
            const active = pathname === link.href || pathname.startsWith(`${link.href}/`);
            return (
              <Link
                key={link.href}
                href={link.href}
                className={`whitespace-nowrap shrink-0 transition-colors duration-150 hover:text-[#1B1615] ${
                  active ? 'text-[#6B1D2F] underline underline-offset-8 decoration-[#C45B3E] decoration-2' : ''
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
            className="hidden md:inline-flex items-center justify-center rounded-lg bg-[#6B1D2F] px-4 py-2 text-sm font-medium text-[#FAF7F2] transition-colors duration-150 hover:bg-[#541524] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6B1D2F]"
          >
            {loading ? 'Loading...' : ctaLabel}
          </Link>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E5DDD0] text-[#1B1615] md:hidden"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="border-t border-[#E5DDD0] bg-[#FAF7F2] px-6 py-4 md:hidden">
          <nav className="flex flex-col gap-3">
            {NAV_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className="py-2 text-sm font-medium text-[#1B1615] hover:text-[#6B1D2F]"
              >
                {link.label}
              </Link>
            ))}
            <Link
              href={ctaHref}
              onClick={() => setMobileOpen(false)}
              className="mt-2 inline-flex items-center justify-center rounded-lg bg-[#6B1D2F] px-4 py-2.5 text-sm font-medium text-[#FAF7F2]"
            >
              {ctaLabel}
            </Link>
          </nav>
        </div>
      )}
    </header>
  );
}
