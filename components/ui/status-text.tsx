import React from 'react';
import { CheckCircle2, Clock, AlertCircle, XCircle } from 'lucide-react';

const STATUS_CONFIG: Record<
  string,
  { label: string; colorClass: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  active: { label: 'Active', colorClass: 'text-[#166534]', Icon: CheckCircle2 },
  approved: { label: 'Approved', colorClass: 'text-[#166534]', Icon: CheckCircle2 },
  verified: { label: 'Verified', colorClass: 'text-[#166534]', Icon: CheckCircle2 },
  valid: { label: 'Valid Ticket', colorClass: 'text-[#166534]', Icon: CheckCircle2 },
  completed: { label: 'Completed', colorClass: 'text-[#166534]', Icon: CheckCircle2 },
  resolved: { label: 'Resolved', colorClass: 'text-[#166534]', Icon: CheckCircle2 },
  checked_in: { label: 'Checked In', colorClass: 'text-[#6B1D2F]', Icon: CheckCircle2 },
  submitted: { label: 'Submitted', colorClass: 'text-[#B45309]', Icon: Clock },
  under_review: { label: 'Under Review', colorClass: 'text-[#B45309]', Icon: Clock },
  pending: { label: 'Pending Review', colorClass: 'text-[#B45309]', Icon: Clock },
  pending_payment: { label: 'Awaiting Payment', colorClass: 'text-[#B45309]', Icon: Clock },
  payment_submitted: { label: 'Payment Submitted', colorClass: 'text-[#B45309]', Icon: Clock },
  pending_renewal: { label: 'Renewal Pending', colorClass: 'text-[#B45309]', Icon: Clock },
  in_progress: { label: 'In Progress', colorClass: 'text-[#C45B3E]', Icon: Clock },
  in_review: { label: 'In Review', colorClass: 'text-[#C45B3E]', Icon: Clock },
  open: { label: 'Open', colorClass: 'text-[#B45309]', Icon: AlertCircle },
  draft: { label: 'Draft', colorClass: 'text-[#5C514E]', Icon: AlertCircle },
  todo: { label: 'To Do', colorClass: 'text-[#5C514E]', Icon: AlertCircle },
  rejected: { label: 'Rejected', colorClass: 'text-[#B91C1C]', Icon: XCircle },
  suspended: { label: 'Suspended', colorClass: 'text-[#B91C1C]', Icon: XCircle },
  cancelled: { label: 'Cancelled', colorClass: 'text-[#B91C1C]', Icon: XCircle },
  withdrawn: { label: 'Withdrawn', colorClass: 'text-[#5C514E]', Icon: XCircle },
  expired: { label: 'Expired', colorClass: 'text-[#B91C1C]', Icon: XCircle },
  closed: { label: 'Closed', colorClass: 'text-[#5C514E]', Icon: CheckCircle2 },
};

export function StatusText({ status }: { status: string }) {
  const cfg = STATUS_CONFIG[status] || {
    label: status.replace(/_/g, ' '),
    colorClass: 'text-[#5C514E]',
    Icon: AlertCircle,
  };
  const Icon = cfg.Icon;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${cfg.colorClass}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span>{cfg.label}</span>
    </span>
  );
}
