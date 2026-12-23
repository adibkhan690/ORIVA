'use client';

import React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, CheckCircle2, HelpCircle } from 'lucide-react';
import { isNextImageSafeUrl, sanitizeCmsUrl, sanitizeMediaUrl } from '@/lib/cms/website-config';
import type { SiteCmsSectionBlock } from '@/lib/types';

function SafeCmsImage({
  src,
  alt,
  className = 'object-cover',
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  const safeSrc = sanitizeMediaUrl(src, '');
  if (!safeSrc) return null;
  if (isNextImageSafeUrl(safeSrc)) {
    return (
      <Image
        src={safeSrc}
        alt={alt || 'ORIVA visual asset'}
        fill
        referrerPolicy="no-referrer"
        className={className}
      />
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={safeSrc}
      alt={alt || 'ORIVA visual asset'}
      referrerPolicy="no-referrer"
      className={`absolute inset-0 h-full w-full ${className}`}
    />
  );
}

export function CmsSectionsRenderer({
  sections,
  surfaceClass = 'bg-[#FFFCF7]',
  accentBgClass = 'bg-[#571C2C] hover:bg-[#38121F]',
  accentTextClass = 'text-[#571C2C]',
}: {
  sections: SiteCmsSectionBlock[];
  surfaceClass?: string;
  accentBgClass?: string;
  accentTextClass?: string;
}) {
  const visibleBlocks = (sections || []).filter((s) => s.visible !== false);
  if (visibleBlocks.length === 0) return null;

  return (
    <div className="space-y-10">
      {visibleBlocks.map((block) => {
        const safeCtaHref = sanitizeCmsUrl(block.ctaHref, '', { allowBlank: true });
        const safeImg = sanitizeMediaUrl(block.imageUrl, '');

        if (block.type === 'hero_banner') {
          return (
            <section
              key={block.id}
              className={`overflow-hidden rounded-xl border border-[#DDD4C6] ${surfaceClass}`}
            >
              <div className="grid grid-cols-1 items-stretch lg:grid-cols-12">
                <div className="flex flex-col justify-between space-y-5 p-8 lg:col-span-7">
                  <div className="space-y-3">
                    <h2 className="font-display text-2xl font-bold tracking-tight text-[#282321] sm:text-3xl [text-wrap:balance]">
                      {block.title}
                    </h2>
                    <p className="text-sm leading-relaxed text-[#665E59] whitespace-pre-line">
                      {block.body}
                    </p>
                  </div>
                  {block.ctaLabel && safeCtaHref && (
                    <div>
                      <Link
                        href={safeCtaHref}
                        className={`inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-medium text-[#F8F4ED] ${accentBgClass}`}
                      >
                        <span>{block.ctaLabel}</span>
                        <ArrowRight className="h-4 w-4" />
                      </Link>
                    </div>
                  )}
                </div>
                {safeImg && (
                  <div className="relative min-h-[240px] bg-[#EEE7DD] lg:col-span-5">
                    <SafeCmsImage src={safeImg} alt={block.imageAlt || block.title} />
                  </div>
                )}
              </div>
            </section>
          );
        }

        if (block.type === 'image_callout') {
          return (
            <section
              key={block.id}
              className={`grid grid-cols-1 items-center gap-8 rounded-xl border border-[#DDD4C6] ${surfaceClass} p-6 md:grid-cols-12 md:p-8`}
            >
              {safeImg && (
                <div className="relative aspect-[4/3] overflow-hidden rounded-lg border border-[#DDD4C6] bg-[#EEE7DD] md:col-span-5">
                  <SafeCmsImage src={safeImg} alt={block.imageAlt || block.title} />
                </div>
              )}
              <div className={`space-y-4 ${safeImg ? 'md:col-span-7' : 'md:col-span-12'}`}>
                <h2 className="font-display text-2xl font-bold text-[#282321]">{block.title}</h2>
                <p className="text-sm leading-relaxed text-[#665E59] whitespace-pre-line">
                  {block.body}
                </p>
                {block.ctaLabel && safeCtaHref && (
                  <Link
                    href={safeCtaHref}
                    className={`inline-flex items-center gap-1.5 text-sm font-medium hover:underline ${accentTextClass}`}
                  >
                    <span>{block.ctaLabel}</span>
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                )}
              </div>
            </section>
          );
        }

        if (block.type === 'feature_list') {
          return (
            <section
              key={block.id}
              className={`rounded-xl border border-[#DDD4C6] ${surfaceClass} p-6 sm:p-8 space-y-6`}
            >
              <div className="space-y-2">
                <h2 className="font-display text-2xl font-bold text-[#282321]">{block.title}</h2>
                {block.body && (
                  <p className="text-sm leading-relaxed text-[#665E59] max-w-3xl">{block.body}</p>
                )}
              </div>
              <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
                {(block.items || []).map((item) => (
                  <div
                    key={item.id}
                    className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/60 p-5 space-y-2"
                  >
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className={`h-4 w-4 shrink-0 ${accentTextClass}`} />
                      <h3 className="font-display text-base font-semibold text-[#282321]">
                        {item.title}
                      </h3>
                    </div>
                    <p className="text-xs leading-relaxed text-[#665E59]">{item.detail}</p>
                  </div>
                ))}
              </div>
            </section>
          );
        }

        if (block.type === 'faq_list') {
          return (
            <section
              key={block.id}
              className={`rounded-xl border border-[#DDD4C6] ${surfaceClass} p-6 sm:p-8 space-y-6`}
            >
              <div className="space-y-1">
                <h2 className="font-display text-2xl font-bold text-[#282321]">{block.title}</h2>
                {block.body && <p className="text-sm text-[#665E59]">{block.body}</p>}
              </div>
              <div className="divide-y divide-[#DDD4C6]">
                {(block.items || []).map((item) => (
                  <div key={item.id} className="py-4 first:pt-0 last:pb-0 space-y-1.5">
                    <h3 className="text-sm font-semibold text-[#282321] flex items-center gap-2">
                      <HelpCircle className={`h-4 w-4 shrink-0 ${accentTextClass}`} />
                      <span>{item.title}</span>
                    </h3>
                    <p className="text-sm leading-relaxed text-[#665E59] pl-6">{item.detail}</p>
                  </div>
                ))}
              </div>
            </section>
          );
        }

        if (block.type === 'cta_band') {
          return (
            <section
              key={block.id}
              className="rounded-xl border border-[#C5A36B]/30 bg-[#571C2C] p-8 text-[#F8F4ED] space-y-4 shadow-[0_2px_10px_rgba(40,35,33,0.08)]"
            >
              <h2 className="font-display text-2xl font-bold text-[#FFFCF7]">{block.title}</h2>
              {block.body && (
                <p className="max-w-2xl text-sm leading-relaxed text-[#F8F4ED]/85">{block.body}</p>
              )}
              {block.ctaLabel && safeCtaHref && (
                <div>
                  <Link
                    href={safeCtaHref}
                    className="group inline-flex items-center gap-2 rounded-lg bg-[#FFFCF7] px-5 py-2.5 text-sm font-medium text-[#571C2C] shadow-xs hover:bg-[#F8F4ED]"
                  >
                    <span>{block.ctaLabel}</span>
                    <ArrowRight className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5" />
                  </Link>
                </div>
              )}
            </section>
          );
        }

        // Default: rich_text
        return (
          <section
            key={block.id}
            className={`rounded-xl border border-[#DDD4C6] ${surfaceClass} p-6 sm:p-8 space-y-3`}
          >
            <h2 className="font-display text-2xl font-bold text-[#282321]">{block.title}</h2>
            <p className="text-sm leading-relaxed text-[#665E59] whitespace-pre-line">{block.body}</p>
            {block.ctaLabel && safeCtaHref && (
              <div className="pt-2">
                <Link
                  href={safeCtaHref}
                  className={`inline-flex items-center gap-1.5 text-sm font-medium hover:underline ${accentTextClass}`}
                >
                  <span>{block.ctaLabel}</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
