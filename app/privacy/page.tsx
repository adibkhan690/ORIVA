import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#FAF1DF]">
      <PublicHeader />
      <main className="flex-1 mx-auto w-full max-w-3xl px-6 py-14 space-y-6">
        <p className="text-sm font-medium text-[#D05D48]">Legal &amp; Data Protection</p>
        <h1 className="font-display text-3xl font-bold text-[#1E1617]">Privacy Policy</h1>
        <div className="space-y-5 text-sm leading-relaxed text-[#5E514F]">
          <p>
            ORIVA processes organizational, membership, and event ticketing records strictly to administer member credentials, departmental coordination, and verified event attendance.
          </p>
          <h2 className="font-display text-lg font-semibold text-[#1E1617]">1. Authentication &amp; Identity</h2>
          <p>
            User authentication and email verification are handled through Firebase Authentication. Verified account identifiers map directly to organizational records stored in PostgreSQL with Row Level Security.
          </p>
          <h2 className="font-display text-lg font-semibold text-[#1E1617]">2. Private Documents &amp; Payment Receipts</h2>
          <p>
            Membership application documents and manual payment receipts are stored in private storage buckets and accessed solely via time-limited signed URLs restricted to the uploader and authorized administrators.
          </p>
          <h2 className="font-display text-lg font-semibold text-[#1E1617]">3. Auditability &amp; Retention</h2>
          <p>
            Administrative approvals, role updates, and payment verifications are recorded in immutable audit logs to preserve institutional accountability.
          </p>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
