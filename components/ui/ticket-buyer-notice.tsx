import React from 'react';
import Link from 'next/link';
import { Ticket, Info } from 'lucide-react';

export function TicketBuyerNotice({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={`rounded border border-[#E3D4B7] bg-[#FAF1DF]/75 ${
        compact ? 'p-3 text-xs' : 'p-4 text-xs sm:text-sm'
      } text-[#1E1617]`}
    >
      <div className="flex items-start gap-2.5">
        <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[#E3D4B7] bg-[#FFFDF8] text-[#8A112C]">
          <Ticket className="h-3.5 w-3.5" />
        </div>
        <div className="space-y-1">
          <p className="font-semibold text-[#1E1617]">
            Buying an event ticket? Guest &amp; Ticket-Buyer Accounts
          </p>
          <p className="leading-relaxed text-[#5E514F]">
            Registering creates a verified ORIVA account. You can purchase event tickets immediately
            as an <strong className="font-semibold text-[#1E1617]">Event Guest / Ticket Buyer</strong>{' '}
            without applying for organizational membership — or submit a separate{' '}
            <Link href="/membership" className="font-medium text-[#8A112C] underline underline-offset-2">
              Membership Application
            </Link>{' '}
            when ready.
          </p>
          <p className="inline-flex items-start gap-1.5 pt-0.5 text-[11px] text-[#8F6224]">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Tip: If you previously purchased a ticket as a guest, sign up with the exact same
              email address to claim your past orders and QR passes automatically.
            </span>
          </p>
        </div>
      </div>
    </div>
  );
}
