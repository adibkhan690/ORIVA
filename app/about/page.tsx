'use client';

import React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import { CmsSectionsRenderer } from '@/components/cms/cms-sections-renderer';
import { useWebsiteConfig } from '@/components/providers/website-config-provider';
import { OrivaLogo } from '@/components/ui/oriva-logo';
import { getWebsiteThemeTokens } from '@/lib/cms/website-config';

export default function AboutPage() {
  const { config, pages, isPreview } = useWebsiteConfig();
  const themeTokens = getWebsiteThemeTokens(config.theme);
  const previewSuffix = isPreview ? '?preview=draft' : '';
  const aboutCopy = config.pageOverrides.about;
  const visiblePillars = (config.pillars.items || []).filter((item) => item.visible !== false);
  const customPage = pages.find((p) => p.slug === 'about');

  return (
    <div className={`min-h-screen flex flex-col ${themeTokens.canvasClass}`}>
      <PublicHeader />
      <main className="flex-1 mx-auto w-full max-w-6xl px-6 py-14 space-y-16">
        <section className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-6">
            <p className="text-sm font-medium text-[#D05D48]">{aboutCopy.kicker}</p>
            <h1 className="font-display text-4xl font-bold tracking-tight text-[#1E1617] [text-wrap:balance]">
              {aboutCopy.title}
            </h1>
            <p className="text-base leading-relaxed text-[#5E514F]">{aboutCopy.intro}</p>
            <div className="flex flex-wrap gap-3 pt-2">
              <Link
                href={`/membership${previewSuffix}`}
                className={`rounded-lg px-5 py-2.5 text-sm font-medium text-[#FAF1DF] ${themeTokens.accentBgClass}`}
              >
                Apply for Membership
              </Link>
              <Link
                href={`/departments${previewSuffix}`}
                className={`rounded-lg border border-[#E3D4B7] ${themeTokens.surfaceClass} px-5 py-2.5 text-sm font-medium text-[#1E1617] hover:bg-[#F3E7CE]`}
              >
                Explore Departments
              </Link>
            </div>
          </div>

          <div className="relative aspect-[4/3] overflow-hidden rounded-xl border border-[#D29F58]/50 lg:col-span-6">
            <Image
              src="/images/dept-atelier.jpg"
              alt="ORIVA Governance Salon"
              fill
              referrerPolicy="no-referrer"
              className="object-cover"
            />
          </div>
        </section>

        {/* Governance Highlights */}
        {aboutCopy.highlights && aboutCopy.highlights.length > 0 && (
          <section className="grid grid-cols-1 gap-6 md:grid-cols-3">
            {aboutCopy.highlights.map((h) => (
              <div
                key={h.id}
                className={`rounded-xl ${themeTokens.surfaceClass} ${themeTokens.cardShadowClass} p-6 space-y-2`}
              >
                <h2 className="font-display text-lg font-semibold text-[#1E1617]">{h.title}</h2>
                <p className="text-sm leading-relaxed text-[#5E514F]">{h.body}</p>
              </div>
            ))}
          </section>
        )}

        {/* Official Emblem Showcase */}
        <section
          className={`grid grid-cols-1 items-center gap-8 rounded-xl border border-[#D29F58]/50 ${themeTokens.surfaceClass} p-8 md:grid-cols-12`}
        >
          <div className="flex justify-center md:col-span-4">
            <div className="rounded-xl border border-[#E3D4B7] bg-[#FAF1DF] px-8 py-6">
              <OrivaLogo variant="crest" showWordmark={false} />
            </div>
          </div>
          <div className="space-y-2 md:col-span-8">
            <p className="text-xs font-medium text-[#8F6224]">Official Institutional Emblem</p>
            <h2 className="font-display text-2xl font-bold text-[#1E1617]">
              The ORIVA Monogram &amp; Seal
            </h2>
            <p className="text-sm leading-relaxed text-[#5E514F]">
              Our official emblem pairs royal crimson, antique gold, warm terracotta, and deep plum into a single interwoven seal—anchoring every Digital ORIVA ID credential, event ticket, and charter record issued across the platform.
            </p>
          </div>
        </section>

        {customPage && customPage.sections.length > 0 && (
          <CmsSectionsRenderer
            sections={customPage.sections}
            surfaceClass={themeTokens.surfaceClass}
            accentBgClass={themeTokens.accentBgClass}
            accentTextClass={themeTokens.accentTextClass}
          />
        )}

        <section className="border-t border-[#E3D4B7] pt-12 space-y-8">
          <div className="space-y-2">
            <p className="text-sm font-medium text-[#D05D48]">{config.pillars.kicker}</p>
            <h2 className="font-display text-2xl font-bold text-[#1E1617]">
              {config.pillars.heading}
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {visiblePillars.map((m) => (
              <div
                key={m.id}
                className={`rounded-xl ${themeTokens.surfaceClass} ${themeTokens.cardShadowClass} p-6 space-y-3`}
              >
                <p className="font-mono text-xs font-medium text-[#8F6224]">{m.number}. Module</p>
                <h3 className="font-display text-lg font-semibold text-[#1E1617]">{m.title}</h3>
                <p className="text-sm leading-relaxed text-[#5E514F]">{m.description}</p>
              </div>
            ))}
          </div>
        </section>
      </main>
      <PublicFooter />
    </div>
  );
}
