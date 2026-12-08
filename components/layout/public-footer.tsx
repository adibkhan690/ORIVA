import Link from 'next/link';

export function PublicFooter() {
  return (
    <footer className="border-t border-[#E5DDD0] bg-[#F3EDE4]/70">
      <div className="mx-auto max-w-7xl px-6 py-12">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-4">
          <div className="space-y-3">
            <p className="font-display text-lg font-bold tracking-tight text-[#6B1D2F]">ORIVA</p>
            <p className="text-sm leading-relaxed text-[#5C514E]">
              Organizational operating platform for structured membership governance, departmental execution, and verified event operations.
            </p>
          </div>

          <div className="space-y-2.5">
            <p className="text-sm font-semibold text-[#1B1615]">Organization</p>
            <ul className="space-y-2 text-sm text-[#5C514E]">
              <li><Link href="/about" className="hover:text-[#6B1D2F]">About ORIVA</Link></li>
              <li><Link href="/departments" className="hover:text-[#6B1D2F]">Official Departments</Link></li>
              <li><Link href="/membership" className="hover:text-[#6B1D2F]">Apply for Membership</Link></li>
              <li><Link href="/contact" className="hover:text-[#6B1D2F]">Contact &amp; Support</Link></li>
            </ul>
          </div>

          <div className="space-y-2.5">
            <p className="text-sm font-semibold text-[#1B1615]">Events &amp; Verification</p>
            <ul className="space-y-2 text-sm text-[#5C514E]">
              <li><Link href="/events" className="hover:text-[#6B1D2F]">Upcoming Events</Link></li>
              <li><Link href="/tickets/lookup" className="hover:text-[#6B1D2F]">Find My Tickets</Link></li>
              <li><Link href="/verify/lookup" className="hover:text-[#6B1D2F]">Verify Member ID / Ticket</Link></li>
            </ul>
          </div>

          <div className="space-y-2.5">
            <p className="text-sm font-semibold text-[#1B1615]">Governance &amp; Legal</p>
            <ul className="space-y-2 text-sm text-[#5C514E]">
              <li><Link href="/privacy" className="hover:text-[#6B1D2F]">Privacy Policy</Link></li>
              <li><Link href="/terms" className="hover:text-[#6B1D2F]">Terms and Conditions</Link></li>
              <li><Link href="/login" className="hover:text-[#6B1D2F]">Member Sign In</Link></li>
            </ul>
          </div>
        </div>

        <div className="mt-10 flex flex-col items-start justify-between gap-4 border-t border-[#E5DDD0] pt-6 text-xs text-[#5C514E] sm:flex-row sm:items-center">
          <p>© {new Date().getFullYear()} ORIVA. All organizational records verified.</p>
          <p>Civic Operations Center · Official Member &amp; Event Registry</p>
        </div>
      </div>
    </footer>
  );
}
