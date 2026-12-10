import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';

export default function TermsPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#FAF1DF]">
      <PublicHeader />
      <main className="flex-1 mx-auto w-full max-w-3xl px-6 py-14 space-y-6">
        <p className="text-sm font-medium text-[#D05D48]">Institutional Terms</p>
        <h1 className="font-display text-3xl font-bold text-[#1E1617]">Terms and Conditions</h1>
        <div className="space-y-5 text-sm leading-relaxed text-[#5E514F]">
          <p>
            By accessing ORIVA, applying for membership, or purchasing event tickets, you agree to abide by the organizational governance rules below.
          </p>
          <h2 className="font-display text-lg font-semibold text-[#1E1617]">1. Membership Standing</h2>
          <p>
            Membership is granted solely upon formal review and approval by authorized administrators. Digital ORIVA IDs remain property of the organization and may be suspended if governance standards are breached.
          </p>
          <h2 className="font-display text-lg font-semibold text-[#1E1617]">2. Manual Payment &amp; Ticket Issuance</h2>
          <p>
            Orders placed via Bank Transfer, Mobile Financial Services, or Cash remain pending until reviewed and verified by an authorized finance administrator. Valid QR tickets are issued strictly upon verified settlement.
          </p>
          <h2 className="font-display text-lg font-semibold text-[#1E1617]">3. Event Check-In</h2>
          <p>
            Each issued QR ticket permits single-entry validation at the designated event venue unless otherwise noted. Duplicate or unverified passes will be rejected at check-in.
          </p>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
