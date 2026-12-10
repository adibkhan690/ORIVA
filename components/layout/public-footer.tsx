import Link from 'next/link';
import { OrivaLogo } from '@/components/ui/oriva-logo';

export function PublicFooter() {
  return (
    <footer className="border-t border-[#E3D4B7] bg-[#F3E7CE]/75">
      <div className="mx-auto max-w-7xl px-6 py-12">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-4">
          <div className="space-y-3">
            <Link href="/" className="inline-flex items-center">
              <OrivaLogo variant="footer" />
            </Link>
            <p className="text-sm leading-relaxed text-[#5E514F]">
              Organizational operating platform for structured membership governance, departmental execution, and verified event operations.
            </p>
          </div>

          <div className="space-y-2.5">
            <p className="text-sm font-semibold text-[#1E1617]">Organization</p>
            <ul className="space-y-2 text-sm text-[#5E514F]">
              <li><Link href="/about" className="hover:text-[#8A112C]">About ORIVA</Link></li>
              <li><Link href="/departments" className="hover:text-[#8A112C]">Official Departments</Link></li>
              <li><Link href="/membership" className="hover:text-[#8A112C]">Apply for Membership</Link></li>
              <li><Link href="/contact" className="hover:text-[#8A112C]">Contact &amp; Support</Link></li>
            </ul>
          </div>

          <div className="space-y-2.5">
            <p className="text-sm font-semibold text-[#1E1617]">Events &amp; Verification</p>
            <ul className="space-y-2 text-sm text-[#5E514F]">
              <li><Link href="/events" className="hover:text-[#8A112C]">Upcoming Events</Link></li>
              <li><Link href="/tickets/lookup" className="hover:text-[#8A112C]">Find My Tickets</Link></li>
              <li><Link href="/verify/lookup" className="hover:text-[#8A112C]">Verify Member ID / Ticket</Link></li>
            </ul>
          </div>

          <div className="space-y-2.5">
            <p className="text-sm font-semibold text-[#1E1617]">Governance &amp; Legal</p>
            <ul className="space-y-2 text-sm text-[#5E514F]">
              <li><Link href="/privacy" className="hover:text-[#8A112C]">Privacy Policy</Link></li>
              <li><Link href="/terms" className="hover:text-[#8A112C]">Terms and Conditions</Link></li>
              <li><Link href="/login" className="hover:text-[#8A112C]">Member Sign In</Link></li>
            </ul>
          </div>
        </div>

        <div className="mt-10 flex flex-col items-start justify-between gap-4 border-t border-[#E3D4B7] pt-6 text-xs text-[#5E514F] sm:flex-row sm:items-center">
          <p>© {new Date().getFullYear()} ORIVA. All organizational records verified.</p>
          <p>Civic Operations Center · Official Member &amp; Event Registry</p>
        </div>
      </div>
    </footer>
  );
}
