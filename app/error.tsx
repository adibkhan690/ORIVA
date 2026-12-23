'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { AlertTriangle, RotateCcw } from 'lucide-react';

export default function GlobalErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('ORIVA route error:', error);
  }, [error]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F8F4ED] px-4 sm:px-6 py-16 text-[#282321]">
      <div className="oriva-page-enter w-full max-w-lg rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-8 sm:p-10 text-center shadow-[0_8px_28px_rgba(40,35,33,0.06)] space-y-6">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-[#9B2C2C]/25 bg-[#FBF2F1] text-[#9B2C2C]">
          <AlertTriangle className="h-6 w-6" aria-hidden="true" />
        </div>
        <div className="space-y-2">
          <p className="font-mono text-xs font-medium tracking-[0.08em] text-[#9B2C2C]">
            Unexpected Error
          </p>
          <h1 className="font-display text-2xl font-bold text-[#282321]">
            Something went wrong
          </h1>
          <p className="text-sm leading-relaxed text-[#665E59]">
            We hit an unexpected problem while loading this view. You can retry loading the page or return to the home screen.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex items-center gap-2 rounded-lg bg-[#571C2C] px-4 py-2.5 text-sm font-medium text-[#F8F4ED] hover:bg-[#38121F]"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            <span>Try Again</span>
          </button>
          <Link
            href="/"
            className="inline-flex items-center rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-4 py-2.5 text-sm font-medium text-[#282321] hover:border-[#571C2C]/40 hover:text-[#571C2C]"
          >
            Return Home
          </Link>
        </div>
      </div>
    </div>
  );
}
