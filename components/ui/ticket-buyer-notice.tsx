import React from 'react';
import Link from 'next/link';
import { Ticket, Info } from 'lucide-react';

export function TicketBuyerNotice({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={`rounded border border-[#DDD4C6] bg-[#F8F4ED]/75 ${
        compact ? 'p-3 text-xs' : 'p-4 text-xs sm:text-sm'
      } text-[#282321]`}
    >
      <div className="flex items-start gap-2.5">
        <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[#DDD4C6] bg-[#FFFCF7] text-[#571C2C]">
          <Ticket className="h-3.5 w-3.5" />
        </div>
        <div className="space-y-1">
          <p className="font-semibold text-[#282321]">
            Buying an event ticket? Guest &amp; Ticket-Buyer Accounts
          </p>
          <p className="leading-relaxed text-[#665E59]">
            Registering creates a verified ORIVA account. You can purchase event tickets immediately
            as an <strong className="font-semibold text-[#282321]">Event Guest / Ticket Buyer</strong>{' '}
            without applying for organizational membership — or submit a separate{' '}
            <Link href="/membership" className="font-medium text-[#571C2C] underline underline-offset-2">
              Membership Application
            </Link>{' '}
            when ready.
          </p>
          <p className="inline-flex items-start gap-1.5 pt-0.5 text-[11px] text-[#82612E]">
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
