import React from 'react';
import Link from 'next/link';
import { ArrowLeft, Compass } from 'lucide-react';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';

export default function NotFoundPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#F8F4ED] text-[#282321]">
      <PublicHeader />
      <main className="oriva-page-enter flex-1 flex items-center justify-center px-4 sm:px-6 py-16">
        <div className="w-full max-w-lg rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-8 sm:p-10 text-center shadow-[0_8px_28px_rgba(40,35,33,0.06)] space-y-6">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-[#DDD4C6] bg-[#F8F4ED] text-[#571C2C]">
            <Compass className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="space-y-2">
            <p className="font-mono text-xs font-medium tracking-[0.08em] text-[#9C4E39]">
              Error 404
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#282321]">
              Page Not Found
            </h1>
            <p className="text-sm leading-relaxed text-[#665E59]">
              The page you requested does not exist, may have been moved, or is no longer available.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <Link
              href="/"
              className="inline-flex items-center gap-2 rounded-lg bg-[#571C2C] px-4 py-2.5 text-sm font-medium text-[#F8F4ED] hover:bg-[#38121F]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Return Home</span>
            </Link>
            <Link
              href="/events"
              className="inline-flex items-center rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-4 py-2.5 text-sm font-medium text-[#282321] hover:border-[#571C2C]/40 hover:text-[#571C2C]"
            >
              Browse Events
            </Link>
          </div>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
