import Link from 'next/link';
import Image from 'next/image';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';
import { OrivaLogo } from '@/components/ui/oriva-logo';

const MODULES = [
  {
    code: '01',
    title: 'Organizational Command Centre',
    description:
      'Real-time visibility across membership approvals, pending manual payment reviews, upcoming events, announcements, and departmental execution.',
  },
  {
    code: '02',
    title: 'Digital ORIVA ID',
    description:
      'Cryptographically verifiable member credentials with unique member numbers, department assignments, and instant public QR verification.',
  },
  {
    code: '03',
    title: 'Event Operations Centre',
    description:
      'End-to-end management of published assemblies, ticket categories, attendee rosters, and live QR ticket check-in validation.',
  },
  {
    code: '04',
    title: 'ORIVA Knowledge Base',
    description:
      'Centralized organizational charters, policies, templates, and departmental guidelines governed by role-scoped permissions.',
  },
  {
    code: '05',
    title: 'Organizational Performance Analytics',
    description:
      'Live quantitative summaries across membership standing, ticket revenue, payment verification queues, and department task completion.',
  },
  {
    code: '06',
    title: 'Support and Issue Reporting',
    description:
      'Structured support intake for members, applicants, and event guests with categorized routing and administrative resolution tracking.',
  },
];

export default function AboutPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#FAF1DF]">
      <PublicHeader />
      <main className="flex-1 mx-auto w-full max-w-6xl px-6 py-14 space-y-16">
        <section className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-6">
            <p className="text-sm font-medium text-[#D05D48]">About ORIVA</p>
            <h1 className="font-display text-4xl font-bold tracking-tight text-[#1E1617] [text-wrap:balance]">
              Built for accountable institutional operations.
            </h1>
            <p className="text-base leading-relaxed text-[#5E514F]">
              ORIVA replaces fragmented spreadsheets, ad-hoc ticketing forms, and unverified member lists with a unified governance platform. Every membership decision, manual payment verification, ticket issuance, and departmental task is tracked in an auditable single source of truth.
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <Link
                href="/membership"
                className="rounded-lg bg-[#8A112C] px-5 py-2.5 text-sm font-medium text-[#FAF1DF] hover:bg-[#680C21]"
              >
                Apply for Membership
              </Link>
              <Link
                href="/departments"
                className="rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-5 py-2.5 text-sm font-medium text-[#1E1617] hover:bg-[#F3E7CE]"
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

        {/* Official Emblem Showcase */}
        <section className="grid grid-cols-1 items-center gap-8 rounded-xl border border-[#D29F58]/50 bg-[#FFFDF8] p-8 md:grid-cols-12">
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

        <section className="border-t border-[#E3D4B7] pt-12 space-y-8">
          <div className="space-y-2">
            <p className="text-sm font-medium text-[#D05D48]">Platform Architecture</p>
            <h2 className="font-display text-2xl font-bold text-[#1E1617]">
              Six Integrated Operational Modules
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {MODULES.map((m) => (
              <div key={m.code} className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-3">
                <p className="font-mono text-xs font-medium text-[#8F6224]">{m.code}. Module</p>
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
