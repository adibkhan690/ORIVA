'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowRight, CheckCircle2, FileCheck2, ShieldCheck } from 'lucide-react';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import { CmsSectionsRenderer } from '@/components/cms/cms-sections-renderer';
import { useAuth } from '@/components/providers/auth-provider';
import { useWebsiteConfig } from '@/components/providers/website-config-provider';
import { getWebsiteThemeTokens } from '@/lib/cms/website-config';

const STEPS = [
  {
    step: '01',
    title: 'Verify Your Account',
    desc: 'Register with your email and complete Firebase email verification to ensure verified applicant identity.',
  },
  {
    step: '02',
    title: 'Submit Application & Documents',
    desc: 'Select your preferred department, share your experience and motivation, and upload supporting credentials.',
  },
  {
    step: '03',
    title: 'Administrative Review',
    desc: 'HR & Administration or authorized reviewers inspect your dossier and record an approval decision.',
  },
  {
    step: '04',
    title: 'Receive Digital ORIVA ID',
    desc: 'Approved applicants automatically receive an active membership record, department placement, and scannable ORIVA ID.',
  },
];

export default function MembershipPublicPage() {
  const { firebaseUser } = useAuth();
  const { config, pages } = useWebsiteConfig();
  const themeTokens = getWebsiteThemeTokens(config.theme);
  const memCopy = config.pageOverrides.membership;
  const customPage = pages.find((p) => p.slug === 'membership');

  return (
    <div className={`min-h-screen flex flex-col ${themeTokens.canvasClass}`}>
      <PublicHeader />
      <main className="flex-1 mx-auto w-full max-w-6xl px-6 py-14 space-y-14">
        <section className="max-w-3xl space-y-5">
          <p className="text-sm font-medium text-[#9C4E39]">{memCopy.kicker}</p>
          <h1 className="font-display text-4xl font-bold tracking-tight text-[#282321] [text-wrap:balance]">
            {memCopy.title}
          </h1>
          <p className="text-base leading-relaxed text-[#665E59]">{memCopy.intro}</p>
          <div className="flex flex-wrap gap-3 pt-2">
            {firebaseUser?.emailVerified ? (
              <Link
                href="/dashboard/membership"
                className={`inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-medium text-[#F8F4ED] ${themeTokens.accentBgClass}`}
              >
                <span>Open Membership Application Portal</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            ) : (
              <>
                <Link
                  href="/register"
                  className={`inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-medium text-[#F8F4ED] ${themeTokens.accentBgClass}`}
                >
                  <span>Create Verified Account to Apply</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/login"
                  className="rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-5 py-2.5 text-sm font-medium text-[#282321] hover:bg-[#EEE7DD]"
                >
                  Sign In to Track Application
                </Link>
              </>
            )}
          </div>
        </section>

        <section className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s) => (
            <div key={s.step} className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-3">
              <p className="font-mono text-xs font-medium text-[#9C4E39]">Step {s.step}</p>
              <h2 className="font-display text-lg font-semibold text-[#282321]">{s.title}</h2>
              <p className="text-sm leading-relaxed text-[#665E59]">{s.desc}</p>
            </div>
          ))}
        </section>

        <section className="grid grid-cols-1 gap-6 rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-8 md:grid-cols-3">
          <div className="space-y-2">
            <ShieldCheck className="h-5 w-5 text-[#571C2C]" />
            <h3 className="font-display text-base font-semibold text-[#282321]">
              Private Document Storage
            </h3>
            <p className="text-sm text-[#665E59]">
              Supporting application PDFs and IDs are stored in private buckets accessible only to you and authorized reviewers.
            </p>
          </div>
          <div className="space-y-2">
            <FileCheck2 className="h-5 w-5 text-[#571C2C]" />
            <h3 className="font-display text-base font-semibold text-[#282321]">
              Real-Time Status Tracking
            </h3>
            <p className="text-sm text-[#665E59]">
              Monitor Draft, Submitted, Under Review, Approved, Rejected, or Withdrawn statuses without refreshing.
            </p>
          </div>
          <div className="space-y-2">
            <CheckCircle2 className="h-5 w-5 text-[#571C2C]" />
            <h3 className="font-display text-base font-semibold text-[#282321]">
              Renewal Governance
            </h3>
            <p className="text-sm text-[#665E59]">
              Active members can request annual standing renewals directly inside their workspace when enabled by administrators.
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
      </main>
      <PublicFooter />
    </div>
  );
}
