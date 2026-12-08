'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowRight, CheckCircle2, FileCheck2, ShieldCheck } from 'lucide-react';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import { useAuth } from '@/components/providers/auth-provider';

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

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF7F2]">
      <PublicHeader />
      <main className="flex-1 mx-auto w-full max-w-6xl px-6 py-14 space-y-14">
        <section className="max-w-3xl space-y-5">
          <p className="text-sm font-medium text-[#C45B3E]">Application-Based Membership</p>
          <h1 className="font-display text-4xl font-bold tracking-tight text-[#1B1615] [text-wrap:balance]">
            Join ORIVA through a transparent, verified application workflow.
          </h1>
          <p className="text-base leading-relaxed text-[#5C514E]">
            Membership in ORIVA is reviewed by authorized administrators to maintain organizational integrity. Track your status in real time from draft to approval.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            {firebaseUser?.emailVerified ? (
              <Link
                href="/dashboard/membership"
                className="inline-flex items-center gap-2 rounded-lg bg-[#6B1D2F] px-5 py-2.5 text-sm font-medium text-[#FAF7F2] hover:bg-[#541524]"
              >
                <span>Open Membership Application Portal</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            ) : (
              <>
                <Link
                  href="/register"
                  className="inline-flex items-center gap-2 rounded-lg bg-[#6B1D2F] px-5 py-2.5 text-sm font-medium text-[#FAF7F2] hover:bg-[#541524]"
                >
                  <span>Create Verified Account to Apply</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/login"
                  className="rounded-lg border border-[#E5DDD0] bg-white px-5 py-2.5 text-sm font-medium text-[#1B1615] hover:bg-[#F3EDE4]"
                >
                  Sign In to Track Application
                </Link>
              </>
            )}
          </div>
        </section>

        <section className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s) => (
            <div key={s.step} className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-3">
              <p className="font-mono text-xs font-medium text-[#C45B3E]">Step {s.step}</p>
              <h2 className="font-display text-lg font-semibold text-[#1B1615]">{s.title}</h2>
              <p className="text-sm leading-relaxed text-[#5C514E]">{s.desc}</p>
            </div>
          ))}
        </section>

        <section className="grid grid-cols-1 gap-6 rounded-xl border border-[#E5DDD0] bg-white p-8 md:grid-cols-3">
          <div className="space-y-2">
            <ShieldCheck className="h-5 w-5 text-[#6B1D2F]" />
            <h3 className="font-display text-base font-semibold text-[#1B1615]">
              Private Document Storage
            </h3>
            <p className="text-sm text-[#5C514E]">
              Supporting application PDFs and IDs are stored in private buckets accessible only to you and authorized reviewers.
            </p>
          </div>
          <div className="space-y-2">
            <FileCheck2 className="h-5 w-5 text-[#6B1D2F]" />
            <h3 className="font-display text-base font-semibold text-[#1B1615]">
              Real-Time Status Tracking
            </h3>
            <p className="text-sm text-[#5C514E]">
              Monitor Draft, Submitted, Under Review, Approved, Rejected, or Withdrawn statuses without refreshing.
            </p>
          </div>
          <div className="space-y-2">
            <CheckCircle2 className="h-5 w-5 text-[#6B1D2F]" />
            <h3 className="font-display text-base font-semibold text-[#1B1615]">
              Renewal Governance
            </h3>
            <p className="text-sm text-[#5C514E]">
              Active members can request annual standing renewals directly inside their workspace when enabled by administrators.
            </p>
          </div>
        </section>
      </main>
      <PublicFooter />
    </div>
  );
}
