'use client';

import React, { use } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import { CmsSectionsRenderer } from '@/components/cms/cms-sections-renderer';
import { useWebsiteConfig } from '@/components/providers/website-config-provider';
import { getWebsiteThemeTokens } from '@/lib/cms/website-config';

export default function DynamicCmsPublicPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const resolved = use(params);
  let slug = '';
  try {
    slug = decodeURIComponent(resolved.slug || '').toLowerCase();
  } catch {
    slug = '';
  }
  const { config, pages, loading } = useWebsiteConfig();
  const themeTokens = getWebsiteThemeTokens(config.theme);

  const page = slug ? pages.find((p) => p.slug === slug) : undefined;

  return (
    <div className={`min-h-screen flex flex-col ${themeTokens.canvasClass}`}>
      <PublicHeader />
      <main className="flex-1 mx-auto w-full max-w-6xl px-6 py-14 space-y-10">
        {loading ? (
          <div className="space-y-4">
            <div className="h-10 w-64 oriva-skeleton rounded-lg bg-[#FFFCF7]" />
            <div className="h-48 oriva-skeleton rounded-xl border border-[#DDD4C6] bg-[#FFFCF7]" />
          </div>
        ) : !page ? (
          <div
            className={`rounded-xl ${themeTokens.cardShadowClass} ${themeTokens.surfaceClass} p-12 text-center space-y-4`}
          >
            <h1 className="font-display text-2xl font-bold text-[#282321]">Page Not Found</h1>
            <p className="mx-auto max-w-md text-sm text-[#665E59]">
              This public page is not published or does not exist. Contact an ORIVA administrator if you expected content at /{slug}.
            </p>
            <div>
              <Link
                href="/"
                className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-[#F8F4ED] ${themeTokens.accentBgClass}`}
              >
                <ArrowLeft className="h-4 w-4" />
                <span>Return Home</span>
              </Link>
            </div>
          </div>
        ) : (
          <>
            <header className="max-w-3xl space-y-3">
              <p className="text-sm font-medium text-[#9C4E39]">ORIVA Public Page</p>
              <h1 className="font-display text-4xl font-bold tracking-tight text-[#282321] [text-wrap:balance]">
                {page.title}
              </h1>
              {page.subtitle && (
                <p className="text-base leading-relaxed text-[#665E59]">{page.subtitle}</p>
              )}
            </header>

            {page.sections && page.sections.length > 0 ? (
              <CmsSectionsRenderer
                sections={page.sections}
                surfaceClass={themeTokens.surfaceClass}
                accentBgClass={themeTokens.accentBgClass}
                accentTextClass={themeTokens.accentTextClass}
              />
            ) : (
              <div
                className={`rounded-xl ${themeTokens.cardShadowClass} ${themeTokens.surfaceClass} p-8 text-sm text-[#665E59]`}
              >
                No visible sections have been added to this page yet.
              </div>
            )}
          </>
        )}
      </main>
      <PublicFooter />
    </div>
  );
}
