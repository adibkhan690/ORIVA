'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import { CmsSectionsRenderer } from '@/components/cms/cms-sections-renderer';
import { useWebsiteConfig } from '@/components/providers/website-config-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import { getWebsiteThemeTokens } from '@/lib/cms/website-config';
import type { Department } from '@/lib/types';

export default function DepartmentsPage() {
  const { config, pages, isPreview } = useWebsiteConfig();
  const [departments, setDepartments] = useState<Department[]>([]);
  const themeTokens = getWebsiteThemeTokens(config.theme);
  const previewSuffix = isPreview ? '?preview=draft' : '';
  const deptCopy = config.pageOverrides.departments;
  const customPage = pages.find((p) => p.slug === 'departments');

  const loadDepts = useCallback(() => {
    fetch('/api/public/overview', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data.departments)) setDepartments(data.departments);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadDepts();
  }, [loadDepts]);

  useOrivaRealtime(
    ['departments', 'department_members', 'memberships'],
    loadDepts,
    true
  );

  return (
    <div className={`min-h-screen flex flex-col ${themeTokens.canvasClass}`}>
      <PublicHeader />
      <main className="flex-1 mx-auto w-full max-w-6xl px-6 py-14 space-y-12">
        <div className="max-w-2xl space-y-3">
          <p className="text-sm font-medium text-[#D05D48]">{deptCopy.kicker}</p>
          <h1 className="font-display text-4xl font-bold tracking-tight text-[#1E1617]">
            {deptCopy.title}
          </h1>
          <p className="text-base leading-relaxed text-[#5E514F]">{deptCopy.intro}</p>
        </div>

        <div className="space-y-8">
          {departments.map((dept, index) => (
            <article
              key={dept.id}
              className={`grid grid-cols-1 overflow-hidden rounded-xl ${themeTokens.cardShadowClass} ${themeTokens.surfaceClass} md:grid-cols-12`}
            >
              <div className="relative min-h-[220px] bg-[#F3E7CE] md:col-span-4">
                <Image
                  src={dept.image_url || '/images/dept-atelier.jpg'}
                  alt={dept.name}
                  fill
                  referrerPolicy="no-referrer"
                  className="object-cover"
                />
              </div>
              <div className="flex flex-col justify-between space-y-4 p-6 md:col-span-8 md:p-8">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-3 text-xs text-[#5E514F]">
                    <span className="font-mono font-medium text-[#D05D48]">
                      {String(index + 1).padStart(2, '0')}. Official Unit
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {dept.member_count ?? 0} Members
                    </span>
                    {dept.head_profile?.full_name && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Head: {dept.head_profile.full_name}</span>
                      </>
                    )}
                  </div>
                  <h2 className="font-display text-2xl font-bold text-[#1E1617]">{dept.name}</h2>
                  <p className="text-sm leading-relaxed text-[#5E514F]">{dept.description}</p>
                  <p className="text-sm text-[#1E1617]">
                    <span className="font-semibold">Mandate: </span>
                    {dept.mandate}
                  </p>
                </div>

                <div className="flex items-center gap-4 border-t border-[#E3D4B7] pt-4">
                  <Link
                    href={`/membership${previewSuffix}`}
                    className={`text-sm font-medium hover:underline ${themeTokens.accentTextClass}`}
                  >
                    Apply to join this department
                  </Link>
                </div>
              </div>
            </article>
          ))}
        </div>

        {customPage && customPage.sections.length > 0 && (
          <CmsSectionsRenderer
            sections={customPage.sections}
            surfaceClass={themeTokens.surfaceClass}
            accentBgClass={themeTokens.accentBgClass}
            accentTextClass={themeTokens.accentTextClass}
          />
        )}
      </main>
      <PublicFooter />
    </div>
  );
}
