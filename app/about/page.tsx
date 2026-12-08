import Link from 'next/link';
import Image from 'next/image';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';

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
    <div className="min-h-screen flex flex-col bg-[#FAF7F2]">
      <PublicHeader />
      <main className="flex-1 mx-auto w-full max-w-6xl px-6 py-14 space-y-16">
        <section className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-6">
            <p className="text-sm font-medium text-[#C45B3E]">About ORIVA</p>
            <h1 className="font-display text-4xl font-bold tracking-tight text-[#1B1615] [text-wrap:balance]">
              Built for accountable institutional operations.
            </h1>
            <p className="text-base leading-relaxed text-[#5C514E]">
              ORIVA replaces fragmented spreadsheets, ad-hoc ticketing forms, and unverified member lists with a unified governance platform. Every membership decision, manual payment verification, ticket issuance, and departmental task is tracked in an auditable single source of truth.
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <Link
                href="/membership"
                className="rounded-lg bg-[#6B1D2F] px-5 py-2.5 text-sm font-medium text-[#FAF7F2] hover:bg-[#541524]"
              >
                Apply for Membership
              </Link>
              <Link
                href="/departments"
                className="rounded-lg border border-[#E5DDD0] bg-white px-5 py-2.5 text-sm font-medium text-[#1B1615] hover:bg-[#F3EDE4]"
              >
                Explore Departments
              </Link>
            </div>
          </div>

          <div className="relative aspect-[4/3] overflow-hidden rounded-xl border border-[#E5DDD0] lg:col-span-6">
            <Image
              src="/images/dept-atelier.jpg"
              alt="ORIVA Governance Salon"
              fill
              referrerPolicy="no-referrer"
              className="object-cover"
            />
          </div>
        </section>

        <section className="border-t border-[#E5DDD0] pt-12 space-y-8">
          <div className="space-y-2">
            <p className="text-sm font-medium text-[#C45B3E]">Platform Architecture</p>
            <h2 className="font-display text-2xl font-bold text-[#1B1615]">
              Six Integrated Operational Modules
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {MODULES.map((m) => (
              <div key={m.code} className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-3">
                <p className="font-mono text-xs font-medium text-[#C45B3E]">{m.code}. Module</p>
                <h3 className="font-display text-lg font-semibold text-[#1B1615]">{m.title}</h3>
                <p className="text-sm leading-relaxed text-[#5C514E]">{m.description}</p>
              </div>
            ))}
          </div>
        </section>
      </main>
      <PublicFooter />
    </div>
  );
}
