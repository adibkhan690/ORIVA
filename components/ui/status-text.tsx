import React from 'react';
import { CheckCircle2, Clock, AlertCircle, XCircle, PauseCircle, UserMinus } from 'lucide-react';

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
  present: { label: 'Present', colorClass: 'text-[#166534]', Icon: CheckCircle2 },
  excused: { label: 'Excused', colorClass: 'text-[#633056]', Icon: CheckCircle2 },
  checked_in: { label: 'Checked In', colorClass: 'text-[#8A112C]', Icon: CheckCircle2 },
  applicant: { label: 'Applicant', colorClass: 'text-[#5E514F]', Icon: Clock },
  pending_verification: { label: 'Pending Verification', colorClass: 'text-[#8F6224]', Icon: Clock },
  submitted: { label: 'Submitted', colorClass: 'text-[#8F6224]', Icon: Clock },
  under_review: { label: 'Under Review', colorClass: 'text-[#8F6224]', Icon: Clock },
  pending: { label: 'Pending Review', colorClass: 'text-[#8F6224]', Icon: Clock },
  pending_review: { label: 'Pending Review', colorClass: 'text-[#8F6224]', Icon: Clock },
  pending_payment: { label: 'Awaiting Payment', colorClass: 'text-[#8F6224]', Icon: Clock },
  payment_submitted: { label: 'Payment Submitted', colorClass: 'text-[#8F6224]', Icon: Clock },
  pending_renewal: { label: 'Renewal Pending', colorClass: 'text-[#8F6224]', Icon: Clock },
  on_leave: { label: 'On Leave', colorClass: 'text-[#8F6224]', Icon: PauseCircle },
  resignation_pending: { label: 'Resignation Pending', colorClass: 'text-[#D05D48]', Icon: Clock },
  rejoining_pending: { label: 'Rejoining Pending', colorClass: 'text-[#8F6224]', Icon: Clock },
  former_member: { label: 'Former Member', colorClass: 'text-[#5E514F]', Icon: UserMinus },
  late: { label: 'Late', colorClass: 'text-[#D05D48]', Icon: Clock },
  in_progress: { label: 'In Progress', colorClass: 'text-[#D05D48]', Icon: Clock },
  in_review: { label: 'In Review', colorClass: 'text-[#633056]', Icon: Clock },
  open: { label: 'Open', colorClass: 'text-[#8F6224]', Icon: AlertCircle },
  draft: { label: 'Draft', colorClass: 'text-[#5E514F]', Icon: AlertCircle },
  todo: { label: 'To Do', colorClass: 'text-[#5E514F]', Icon: AlertCircle },
  not_recorded: { label: 'Not Recorded', colorClass: 'text-[#5E514F]', Icon: AlertCircle },
  absent: { label: 'Absent', colorClass: 'text-[#B91C1C]', Icon: XCircle },
  rejected: { label: 'Rejected', colorClass: 'text-[#B91C1C]', Icon: XCircle },
  suspended: { label: 'Suspended', colorClass: 'text-[#B91C1C]', Icon: XCircle },
  revoked: { label: 'Revoked', colorClass: 'text-[#B91C1C]', Icon: XCircle },
  cancelled: { label: 'Cancelled', colorClass: 'text-[#B91C1C]', Icon: XCircle },
  withdrawn: { label: 'Withdrawn', colorClass: 'text-[#5E514F]', Icon: XCircle },
  expired: { label: 'Expired', colorClass: 'text-[#B91C1C]', Icon: XCircle },
  inactive: { label: 'Inactive', colorClass: 'text-[#5E514F]', Icon: PauseCircle },
  closed: { label: 'Closed', colorClass: 'text-[#5E514F]', Icon: CheckCircle2 },
};

export function StatusText({ status }: { status: string }) {
  const cfg = STATUS_CONFIG[status] || {
    label: status.replace(/_/g, ' '),
    colorClass: 'text-[#5E514F]',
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
