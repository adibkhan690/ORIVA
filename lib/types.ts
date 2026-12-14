export type UserRoleType =
  | 'public_visitor'
  | 'applicant'
  | 'member'
  | 'guest_customer'
  | 'department_head'
  | 'administrator'
  | 'super_admin';

export type AccountClassification =
  | 'visitor'
  | 'guest_customer'
  | 'organizational_member';

export type AccountRestrictionStatus =
  | 'normal'
  | 'temporarily_restricted'
  | 'permanently_banned'
  | 'access_restricted'
  | 'email_blocked';

export type DigitalIdStatus =
  | 'not_issued'
  | 'pending_verification'
  | 'active'
  | 'on_leave'
  | 'on_hold'
  | 'rejoining_pending'
  | 'suspended'
  | 'retired';

export type DeletionLifecycleStatus =
  | 'active'
  | 'archived'
  | 'soft_deleted'
  | 'pending_deletion'
  | 'under_review'
  | 'on_legal_hold'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'anonymized'
  | 'permanently_purged';

export type AiActionState =
  | 'none'
  | 'suggested'
  | 'drafted'
  | 'awaiting_approval'
  | 'approved'
  | 'executed'
  | 'failed';

export type MembershipStatus =
  | 'not_applied'
  | 'applicant'
  | 'pending_verification'
  | 'active'
  | 'on_leave'
  | 'resignation_pending'
  | 'former_member'
  | 'rejoining_pending'
  | 'suspended'
  | 'rejected'
  | 'pending_renewal'
  | 'expired'
  | 'inactive'
  | 'revoked';

export type ApplicationStatus =
  | 'draft'
  | 'submitted'
  | 'under_review'
  | 'approved'
  | 'rejected'
  | 'withdrawn';

export type MembershipRequestType =
  | 'temporary_leave'
  | 'leave_extension'
  | 'resignation'
  | 'rejoining';

export type MembershipRequestStatus =
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'cancelled';

export type AttendanceStatus =
  | 'present'
  | 'absent'
  | 'late'
  | 'excused'
  | 'not_recorded';

export type AttendanceActivityType =
  | 'org_meeting'
  | 'dept_meeting'
  | 'event'
  | 'workshop'
  | 'training'
  | 'other';

export type ContributionType =
  | 'task_completion'
  | 'event_participation'
  | 'meeting_attendance'
  | 'responsibility'
  | 'project'
  | 'verified_contribution';

export type NotificationCategory =
  | 'membership'
  | 'approval'
  | 'leave'
  | 'task'
  | 'event'
  | 'attendance'
  | 'policy'
  | 'system';

export type CalendarEventCategory =
  | 'org_meeting'
  | 'dept_meeting'
  | 'training'
  | 'milestone'
  | 'deadline'
  | 'other';

export type OrderStatus =
  | 'pending_payment'
  | 'payment_submitted'
  | 'verified'
  | 'rejected'
  | 'cancelled';

export type PaymentMethod = 'bank_transfer' | 'mobile_financial_service' | 'cash';
export type PaymentStatus = 'pending' | 'verified' | 'rejected';
export type MembershipPaymentStatus =
  | 'pending'
  | 'verified'
  | 'rejected'
  | 'cancelled'
  | 'administratively_waived';

export type TaskStatus = 'todo' | 'in_progress' | 'in_review' | 'completed' | 'cancelled';
export type TaskPriority = 'low' | 'medium' | 'high';

export type CircularStatus = 'scheduled' | 'open' | 'closed' | 'cancelled';

export type TaskSubmissionState =
  | 'pending'
  | 'submitted'
  | 'under_review'
  | 'approved'
  | 'rejected'
  | 'overdue'
  | 'excused';

export type TaskCreditEntryType = 'earned' | 'deducted' | 'reversed' | 'manual_adjustment';

export type MembershipPaymentPurpose = 'activation' | 'renewal';

export type DocumentVisibility = 'public' | 'members' | 'department' | 'admin';
export type DocumentCategory =
  | 'policy'
  | 'guideline'
  | 'sop'
  | 'training'
  | 'event_doc'
  | 'resource'
  | 'template'
  | 'report'
  | 'announcement';

export type SupportStatus = 'open' | 'in_progress' | 'resolved' | 'closed';

export type DepartmentStatus = 'active' | 'inactive' | 'archived';

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  phone: string;
  avatar_url: string;
  bio: string;
  organization_title: string;
  email_verified: boolean;
  account_status: 'active' | 'suspended' | 'pending_verification';
  account_classification?: AccountClassification;
  is_guest_customer?: boolean;
  restriction_status?: AccountRestrictionStatus;
  restriction_reason?: string;
  restriction_expires_at?: string | null;
  prior_membership_status?: string;
  created_at: string;
  updated_at: string;
}

export interface UserRoleRecord {
  id: string;
  user_id: string;
  role: UserRoleType;
  granted_permissions: string[];
  assigned_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface CustomRoleRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  department_id: string | null;
  status: 'active' | 'inactive';
  permissions: string[];
  is_system: boolean;
  is_protected: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  department?: { id: string; name: string; slug: string } | null;
  member_count?: number;
}

export interface Department {
  id: string;
  slug: string;
  name: string;
  description: string;
  mandate: string;
  head_user_id: string | null;
  default_role_id?: string | null;
  image_url: string;
  status?: DepartmentStatus;
  is_core?: boolean;
  is_publicly_visible?: boolean;
  display_order?: number;
  created_at: string;
  updated_at: string;
  head_profile?: Pick<Profile, 'id' | 'full_name' | 'email' | 'organization_title'> | null;
  default_role?: Pick<CustomRoleRecord, 'id' | 'name' | 'slug' | 'status'> | null;
  member_count?: number;
  pending_assignments_count?: number;
  total_tasks_count?: number;
  completed_tasks_count?: number;
}

export interface MembershipApplication {
  id: string;
  applicant_user_id: string;
  full_name: string;
  email: string;
  phone: string;
  whatsapp_country_code?: string;
  whatsapp_number?: string;
  whatsapp_normalized?: string;
  instagram_input?: string;
  instagram_handle?: string;
  date_of_birth?: string | null;
  city_country?: string;
  education_background?: string;
  current_occupation?: string;
  skills?: string;
  availability_hours?: string;
  cv_optional_path?: string;
  accuracy_confirmed?: boolean;
  preferred_department_id: string | null;
  requested_department_id?: string | null;
  approved_department_id?: string | null;
  circular_id?: string | null;
  motivation: string;
  experience_summary: string;
  document_paths: string[];
  status: ApplicationStatus;
  review_notes: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
  department?: { id: string; name: string; slug: string } | null;
  circular?: { id: string; title: string; recruitment_cycle: string; status: CircularStatus } | null;
}

export interface ApplicationCircularRecord {
  id: string;
  title: string;
  description: string;
  recruitment_cycle: string;
  custom_category?: string;
  department_id: string | null;
  status: CircularStatus;
  opens_at: string;
  closes_at: string;
  max_applicants: number | null;
  created_by: string | null;
  created_by_email: string;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  department?: { id: string; name: string; slug: string } | null;
  application_count?: number;
}

export type ApplicationCircular = ApplicationCircularRecord;

export interface MembershipRecord {
  id: string;
  user_id: string;
  member_code: string;
  status: MembershipStatus;
  digital_id_status?: DigitalIdStatus;
  on_hold_started_at?: string | null;
  hold_expires_at?: string | null;
  retired_at?: string | null;
  tier: string;
  joined_at: string;
  expires_at: string | null;
  renewal_enabled: boolean;
  approved_by: string | null;
  profile?: Profile | null;
}

export interface MembershipHistoryRecord {
  id: string;
  user_id: string;
  membership_id: string | null;
  previous_status: string;
  new_status: string;
  actor_user_id: string | null;
  actor_email: string;
  reason: string;
  admin_note: string;
  created_at: string;
}

export interface MembershipRequestRecord {
  id: string;
  user_id: string;
  membership_id: string | null;
  request_type: MembershipRequestType;
  status: MembershipRequestStatus;
  reason: string;
  additional_explanation: string;
  start_date: string | null;
  expected_return_date: string | null;
  effective_date: string | null;
  requested_department_id: string | null;
  supporting_doc_path: string;
  parent_request_id: string | null;
  return_confirmed_at: string | null;
  return_confirmed_by: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  decision_note: string;
  created_at: string;
  updated_at: string;
  profile?: Pick<Profile, 'id' | 'full_name' | 'email'> | null;
  department?: Pick<Department, 'id' | 'name' | 'slug'> | null;
}

export type AttendanceSessionLifecycleStatus =
  | 'scheduled'
  | 'in_progress'
  | 'ended_pending_finalization'
  | 'finalized'
  | 'points_processed';

export interface AttendanceSessionRecord {
  id: string;
  title: string;
  activity_type: AttendanceActivityType;
  department_id: string | null;
  event_id: string | null;
  session_date: string;
  end_date: string | null;
  location: string;
  notes: string;
  created_by: string | null;
  created_by_role?: string;
  editing_scope?: 'organization' | 'department';
  finalized_at?: string | null;
  finalized_by?: string | null;
  points_processed_at?: string | null;
  points_processed_by?: string | null;
  lifecycle_status?: AttendanceSessionLifecycleStatus;
  created_at: string;
  updated_at?: string;
  can_manage_session?: boolean;
  can_delete_session?: boolean;
  department?: Pick<Department, 'id' | 'name' | 'slug'> | null;
  records?: AttendanceRecordItem[];
}

export interface AttendanceRecordItem {
  id: string;
  session_id: string;
  user_id: string;
  status: AttendanceStatus;
  is_on_approved_leave: boolean;
  note: string;
  recorded_by: string | null;
  updated_at: string;
  profile?: Pick<Profile, 'id' | 'full_name' | 'email' | 'organization_title'> | null;
}

export interface MemberContributionRecord {
  id: string;
  user_id: string;
  department_id: string | null;
  contribution_type: ContributionType;
  title: string;
  description: string;
  reference_id: string;
  activity_date: string;
  verified: boolean;
  evidence_paths?: string[];
  verification_note?: string;
  verified_by?: string | null;
  verified_at?: string | null;
  recorded_by: string | null;
  created_at: string;
  profile?: Pick<Profile, 'id' | 'full_name' | 'email'> | null;
  department?: Pick<Department, 'id' | 'name' | 'slug'> | null;
}

export interface DocumentAcknowledgementRecord {
  id: string;
  document_id: string;
  document_version: number;
  user_id: string;
  acknowledged_at: string;
  profile?: Pick<Profile, 'id' | 'full_name' | 'email'> | null;
}

export interface CalendarEventRecord {
  id: string;
  title: string;
  description: string;
  category: CalendarEventCategory;
  department_id: string | null;
  visibility: DocumentVisibility;
  start_at: string;
  end_at: string;
  timezone: string;
  location: string;
  created_by: string | null;
  created_at: string;
  department?: Pick<Department, 'id' | 'name' | 'slug'> | null;
}

export interface NotificationRecord {
  id: string;
  user_id: string;
  category: NotificationCategory;
  title: string;
  body: string;
  action_href: string;
  is_read: boolean;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface EventCategory {
  id: string;
  slug: string;
  name: string;
  description: string;
}

export interface TicketType {
  id: string;
  event_id: string;
  name: string;
  description: string;
  price_amount: number;
  currency: string;
  quantity_total: number;
  quantity_sold: number;
  max_per_order: number;
  members_only: boolean;
  available_from?: string | null;
  available_until?: string | null;
}

export interface OrivaEvent {
  id: string;
  slug: string;
  title: string;
  summary: string;
  description: string;
  category_id: string | null;
  custom_category?: string;
  department_id: string | null;
  venue_name: string;
  venue_address: string;
  start_at: string;
  end_at: string;
  registration_deadline: string;
  total_capacity: number;
  image_url: string;
  is_published: boolean;
  timezone?: string;
  show_google_maps?: boolean;
  ticketing_mode?: 'manual' | 'external';
  external_ticket_url?: string;
  is_cancelled?: boolean;
  cancelled_reason?: string;
  cancelled_at?: string | null;
  created_by: string | null;
  created_at: string;
  category?: EventCategory | null;
  department?: Pick<Department, 'id' | 'name' | 'slug'> | null;
  ticket_types?: TicketType[];
}

export interface AttachmentVerificationInfo {
  status: 'unverified' | 'verified' | 'flagged';
  verifiedByEmail: string;
  verifiedAt: string | null;
  note: string;
}

export interface OrderRecord {
  id: string;
  order_number: string;
  buyer_user_id: string | null;
  buyer_name: string;
  buyer_email: string;
  buyer_phone: string;
  event_id: string;
  ticket_type_id: string;
  quantity: number;
  total_amount: number;
  currency: string;
  status: OrderStatus;
  is_guest_order: boolean;
  claimed_at: string | null;
  created_at: string;
  event?: Pick<OrivaEvent, 'id' | 'title' | 'slug' | 'start_at' | 'venue_name'> | null;
  ticket_type?: Pick<TicketType, 'id' | 'name' | 'price_amount' | 'currency'> | null;
  payment?: PaymentRecord | null;
  tickets?: TicketRecord[];
  attachment_verification?: AttachmentVerificationInfo | null;
}

export interface PaymentRecord {
  id: string;
  order_id: string;
  method: PaymentMethod;
  amount: number;
  transaction_reference: string;
  payer_account_note: string;
  receipt_path: string;
  status: PaymentStatus;
  verification_notes: string;
  verified_by: string | null;
  verified_at: string | null;
  submitted_at: string;
  attachment_verification?: AttachmentVerificationInfo | null;
}

export interface TicketRecord {
  id: string;
  ticket_number: string;
  qr_token: string;
  order_id: string;
  event_id: string;
  ticket_type_id: string;
  holder_user_id: string | null;
  holder_name: string;
  holder_email: string;
  status: 'valid' | 'checked_in' | 'cancelled';
  issued_at: string;
  event?: Pick<OrivaEvent, 'id' | 'title' | 'slug' | 'start_at' | 'venue_name'> | null;
  ticket_type?: Pick<TicketType, 'id' | 'name'> | null;
}

export interface AnnouncementRecord {
  id: string;
  title: string;
  body: string;
  priority: 'normal' | 'important' | 'urgent';
  target_department_id: string | null;
  author_id: string | null;
  published_at: string;
  is_pinned: boolean;
}

export interface TaskAssignmentRecord {
  id: string;
  task_id: string;
  user_id: string;
  assigned_via_type: 'direct' | 'role' | 'department';
  assigned_via_id: string;
  created_at: string;
  profile?: Pick<Profile, 'id' | 'full_name' | 'email'> | null;
}

export interface TaskHistoryRecord {
  id: string;
  task_id: string;
  actor_user_id: string | null;
  actor_email: string;
  event_type: string;
  previous_value: string;
  new_value: string;
  note: string;
  created_at: string;
}

export interface TaskRecord {
  id: string;
  title: string;
  description: string;
  custom_category?: string;
  department_id: string;
  assigned_to: string | null;
  created_by: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  start_date?: string | null;
  due_date: string | null;
  grace_period_hours?: number;
  additional_instructions?: string;
  attachment_paths?: string[];
  target_department_ids?: string[];
  target_role_ids?: string[];
  created_at: string;
  updated_at: string;
  can_edit_task?: boolean;
  can_delete_task?: boolean;
  can_verify_task?: boolean;
  department?: Pick<Department, 'id' | 'name' | 'slug'> | null;
  assignee?: Pick<Profile, 'id' | 'full_name' | 'email'> | null;
  assignments?: TaskAssignmentRecord[];
  submissions?: TaskSubmissionRecord[];
}

export interface TaskSubmissionRecord {
  id: string;
  task_id: string;
  user_id: string;
  submission_state: TaskSubmissionState;
  proof_paths: string[];
  submission_note: string;
  submitted_at: string | null;
  extended_until: string | null;
  is_excused: boolean;
  excuse_reason: string;
  reviewed_by: string | null;
  reviewed_by_email: string;
  reviewed_at: string | null;
  review_note: string;
  created_at: string;
  updated_at: string;
  profile?: Pick<Profile, 'id' | 'full_name' | 'email' | 'avatar_url'> | null;
}

export interface TaskCreditLedgerRecord {
  id: string;
  user_id: string;
  task_id: string | null;
  submission_id: string | null;
  entry_type: TaskCreditEntryType;
  delta: number;
  reason: string;
  actor_user_id: string | null;
  actor_email: string;
  idempotency_key: string | null;
  created_at: string;
  task?: { id: string; title: string } | null;
}

export type TaskCreditLedgerEntry = TaskCreditLedgerRecord;

export type AttendancePointEntryType =
  | 'earned'
  | 'deducted'
  | 'adjustment'
  | 'reversal'
  | 'manual_adjustment';

export interface AttendancePointLedgerEntry {
  id: string;
  user_id: string | null;
  session_id: string | null;
  attendance_record_id: string | null;
  entry_type: AttendancePointEntryType;
  attendance_status: string;
  delta: number;
  reason: string;
  actor_user_id: string | null;
  actor_email: string;
  idempotency_key: string | null;
  created_at: string;
  session?: { id: string; title: string; session_date: string } | null;
}

export interface LeaderboardRow {
  rank: number;
  user_id: string;
  full_name: string;
  avatar_url: string;
  email?: string;
  department_id: string | null;
  department_name: string;
  primary_role_name: string;
  membership_status: MembershipStatus;
  total_credit: number;
  credits_earned: number;
  credits_deducted: number;
  attendance_points_balance: number;
  attendance_points_earned: number;
  attendance_points_deducted: number;
  attendance_sessions_counted: number;
  overall_score: number;
  approved_tasks_count: number;
  earliest_achievement: string | null;
}

export interface MembershipPaymentRecord {
  id: string;
  user_id: string;
  membership_id: string | null;
  purpose: MembershipPaymentPurpose;
  tier_name: string;
  amount: number;
  original_amount?: number | null;
  waived_amount?: number;
  currency: string;
  method: PaymentMethod;
  transaction_reference: string;
  payer_account_note: string;
  receipt_path: string;
  status: MembershipPaymentStatus;
  effective_status?: MembershipPaymentStatus;
  verification_notes: string;
  verified_by: string | null;
  verified_at: string | null;
  is_administratively_waived?: boolean;
  waiver_reason?: string;
  waived_by?: string | null;
  waived_by_email?: string;
  waived_at?: string | null;
  submitted_at: string;
  created_at: string;
  profile?: Pick<Profile, 'id' | 'full_name' | 'email'> | null;
  membership?: Pick<MembershipRecord, 'id' | 'member_code' | 'status' | 'expires_at'> | null;
  attachment_verification?: AttachmentVerificationInfo | null;
}

export type MembershipPayment = MembershipPaymentRecord;

export interface MembershipFeePolicySetting {
  enabled: boolean;
  amount: number;
  currency: string;
  purposeLabel?: string;
  instructions?: string;
}

export interface OrgDocument {
  id: string;
  title: string;
  description: string;
  category: DocumentCategory;
  custom_category?: string;
  department_id: string | null;
  visibility: DocumentVisibility;
  file_path: string;
  file_name: string;
  file_size_bytes: number;
  mime_type: string;
  uploaded_by: string | null;
  version_number?: number;
  requires_acknowledgement?: boolean;
  acknowledgement_deadline?: string | null;
  created_at: string;
  updated_at?: string;
  department?: Pick<Department, 'id' | 'name'> | null;
}

export interface SupportRequestRecord {
  id: string;
  ticket_code: string;
  requester_user_id: string | null;
  requester_name: string;
  requester_email: string;
  category: 'general' | 'membership' | 'ticketing' | 'payment' | 'technical' | 'governance';
  subject: string;
  description: string;
  status: SupportStatus;
  priority: 'low' | 'normal' | 'high';
  assigned_to: string | null;
  resolution_notes: string;
  created_at: string;
  updated_at: string;
}

export type AuditLogCategory = 'operational' | 'security';
export type AuditOutcome = 'success' | 'failure' | 'denied';

export interface AuditLogRecord {
  id: string;
  actor_user_id: string | null;
  actor_email: string;
  action: string;
  entity_type: string;
  entity_id: string;
  metadata: Record<string, unknown>;
  log_category?: AuditLogCategory;
  outcome?: AuditOutcome;
  is_financial_protected?: boolean;
  under_investigation?: boolean;
  retention_days?: number;
  target_summary?: string;
  created_at: string;
}

export interface DepartmentPermissionRecord {
  id: string;
  department_id: string;
  permission_code: string;
  effect: 'allow' | 'deny';
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface UserPermissionExceptionRecord {
  id: string;
  user_id: string;
  department_id: string | null;
  permission_code: string;
  effect: 'allow' | 'deny';
  reason: string;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  user_profile?: Pick<Profile, 'id' | 'full_name' | 'email'> | null;
  department?: Pick<Department, 'id' | 'name' | 'slug'> | null;
}

export interface TemporaryPermissionGrantRecord {
  id: string;
  user_id: string;
  department_id: string | null;
  permissions: string[];
  starts_at: string;
  expires_at: string;
  revoked_at: string | null;
  revoked_by: string | null;
  reason: string;
  granted_by: string | null;
  created_at: string;
  user_profile?: Pick<Profile, 'id' | 'full_name' | 'email'> | null;
  department?: Pick<Department, 'id' | 'name' | 'slug'> | null;
}

export type DepartmentRoleKey = 'member' | 'department_head' | 'hr_member' | 'hr_head';

export interface DepartmentRolePermissionRecord {
  id: string;
  department_id: string;
  role_slug: DepartmentRoleKey;
  permission_code: string;
  effect: 'allow' | 'deny';
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface PermissionChangeHistoryRecord {
  id: string;
  target_type:
    | 'department'
    | 'department_role'
    | 'role'
    | 'user_exception'
    | 'temporary_grant'
    | 'user_role'
    | 'defaults_reset'
    | 'website';
  target_id: string;
  target_label: string;
  actor_user_id: string | null;
  actor_email: string;
  previous_state: Record<string, unknown>;
  new_state: Record<string, unknown>;
  reason: string;
  created_at: string;
}

export interface GuestCustomerRecord {
  id: string;
  user_id: string | null;
  full_name: string;
  email: string;
  phone: string;
  organization_affiliation: string;
  notes: string;
  status: 'active' | 'archived';
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface CleanupExecutionLogRecord {
  id: string;
  triggered_by: string;
  actor_email: string;
  deleted_count: number;
  retention_days_used: number;
  cutoff_at: string;
  status: 'success' | 'failed';
  error_message: string;
  executed_at: string;
}

export interface AuditRetentionPolicy {
  operationalRetentionDays: number;
  securityRetentionDays: number;
  protectFinancialLogs: boolean;
  protectInvestigationLogs: boolean;
  batchSize: number;
}

export interface DeptMemberDetail {
  id: string;
  user_id: string;
  department_id: string;
  role_title: string;
  joined_at: string;
  hierarchy_rank: 1 | 2 | 3 | 4 | 5;
  hierarchy_label: string;
  membership_status: MembershipStatus;
  member_code: string | null;
  tier: string | null;
  is_head: boolean;
  is_on_leave: boolean;
  profile: {
    id: string;
    full_name: string;
    organization_title: string;
    email?: string;
    phone?: string;
    whatsapp_normalized?: string;
    instagram_handle?: string;
    avatar_url?: string;
    account_status?: string;
  };
  assigned_roles?: string[];
  attendance_summary?: {
    total_sessions: number;
    present: number;
    late: number;
    absent: number;
    excused: number;
    rate_percent: number;
  };
  task_summary?: {
    total: number;
    completed: number;
    in_progress: number;
    overdue: number;
  };
  membership_history?: {
    previous_status: string;
    new_status: string;
    reason: string;
    created_at: string;
  }[];
}

export interface AccountStateSnapshot {
  accountClassification: AccountClassification;
  isGuestCustomer: boolean;
  membershipStatus: MembershipStatus;
  digitalIdStatus: DigitalIdStatus;
  memberCode: string | null;
  onHoldStartedAt: string | null;
  holdExpiresAt: string | null;
  holdDaysRemaining: number | null;
  isHoldExpired: boolean;
  retiredAt: string | null;
  restrictionStatus: AccountRestrictionStatus;
  restrictionReason: string;
  restrictionExpiresAt: string | null;
  systemRole: UserRoleType;
  assignedRoleNames: string[];
}

export interface DeletionRequestRecord {
  id: string;
  entity_type:
    | 'user_account'
    | 'membership'
    | 'department'
    | 'event'
    | 'document'
    | 'guest_customer'
    | 'support_request'
    | 'order';
  entity_id: string;
  entity_label: string;
  lifecycle_status: DeletionLifecycleStatus;
  action_mode: 'archive' | 'soft_delete' | 'anonymize' | 'purge';
  reason: string;
  legal_hold: boolean;
  legal_hold_reason: string;
  impact_summary: Record<string, unknown>;
  dependency_checks: Record<string, unknown>;
  requested_by: string | null;
  requested_by_email: string;
  approved_by: string | null;
  approved_at: string | null;
  scheduled_purge_at: string | null;
  executed_at: string | null;
  execution_note: string;
  created_at: string;
  updated_at: string;
}

export interface AutomationJobRunRecord {
  id: string;
  job_name: string;
  triggered_by: string;
  actor_email: string;
  dry_run: boolean;
  status: 'running' | 'success' | 'partial_failure' | 'failed';
  attempt_count: number;
  summary: Record<string, unknown>;
  error_message: string;
  started_at: string;
  completed_at: string | null;
}

export interface AiInteractionLogRecord {
  id: string;
  user_id: string | null;
  actor_email: string;
  actor_role: string;
  module: string;
  prompt_summary: string;
  action_state: AiActionState;
  model: string;
  latency_ms: number;
  status: 'success' | 'denied' | 'failed';
  error_message: string;
  created_at: string;
}

export interface AccountDeletionImpact {
  userId: string;
  fullName: string;
  email: string;
  memberCode: string | null;
  accountClassification: AccountClassification;
  membershipStatus: MembershipStatus;
  systemRole: UserRoleType;
  departments: string[];
  counts: {
    tasksCreatedOrAssigned: number;
    taskSubmissions: number;
    attendanceRecords: number;
    membershipApplications: number;
    membershipPayments: number;
    eventOrders: number;
    supportRequests: number;
    storageFiles: number;
  };
  pendingWorkflowWarnings: string[];
  blockers: string[];
  canDelete: boolean;
}

export interface AccountDeletionOutcomeReport {
  deletionRequestId: string;
  targetUserId: string;
  anonymizedRef: string;
  status: 'completed' | 'failed';
  firebaseDeleted: boolean;
  firebaseStatusNote: string;
  storageObjectsDeleted: number;
  outcomes: {
    category: string;
    disposition: 'deleted' | 'anonymized' | 'retained' | 'skipped';
    count: number;
    note: string;
  }[];
  completedAt: string;
}

export interface WebsiteNavLink {
  id: string;
  label: string;
  href: string;
  visible: boolean;
  openInNewTab?: boolean;
}

export interface WebsiteFooterColumn {
  id: string;
  title: string;
  links: { id: string; label: string; href: string; visible: boolean }[];
}

export interface WebsitePillarItem {
  id: string;
  number: string;
  title: string;
  description: string;
  visible: boolean;
}

export interface WebsiteStatItem {
  id: string;
  label: string;
  value: string;
  detail: string;
}

export type SocialPlatform =
  | 'instagram'
  | 'facebook'
  | 'youtube'
  | 'tiktok'
  | 'linkedin'
  | 'x'
  | 'whatsapp'
  | 'telegram'
  | 'website'
  | 'other';

export interface WebsiteSocialLink {
  id: string;
  platform: SocialPlatform;
  label: string;
  url: string;
  visible: boolean;
}

export interface WebsiteConfig {
  announcementBanner: {
    enabled: boolean;
    text: string;
    linkLabel: string;
    linkHref: string;
    tone: 'burgundy' | 'terracotta' | 'plum';
  };
  hero: {
    kicker: string;
    headline: string;
    subheadline: string;
    primaryCtaLabel: string;
    primaryCtaHref: string;
    secondaryCtaLabel: string;
    secondaryCtaHref: string;
    heroImageUrl: string;
    heroImageAlt: string;
  };
  stats: WebsiteStatItem[];
  pillars: {
    kicker: string;
    heading: string;
    items: WebsitePillarItem[];
  };
  ctaSection: {
    enabled: boolean;
    heading: string;
    body: string;
    primaryLabel: string;
    primaryHref: string;
    secondaryLabel: string;
    secondaryHref: string;
  };
  navigation: {
    brandTitle: string;
    brandImageUrl: string;
    primaryActionLabel: string;
    primaryActionHref: string;
    headerLinks: WebsiteNavLink[];
    footerColumns: WebsiteFooterColumn[];
    socialLinks?: WebsiteSocialLink[];
    footerTagline: string;
    copyrightText: string;
  };
  theme: {
    preset: 'oriva_burgundy' | 'editorial_slate' | 'forest_heritage';
    surfaceTone: 'cream_warm' | 'alabaster' | 'parchment';
    accentTone: 'burgundy_classic' | 'terracotta_warm' | 'plum_deep';
    headerStyle: 'sticky_clean' | 'static_clean';
    cardBorderStyle: 'hairline' | 'elevated';
    density: 'editorial' | 'compact';
    showStatsBand: boolean;
    showModulesSection: boolean;
    showEventsSection: boolean;
    showDepartmentsSection: boolean;
  };
  pageOverrides: {
    about: {
      kicker: string;
      title: string;
      intro: string;
      highlights: { id: string; title: string; body: string }[];
    };
    departments: {
      kicker: string;
      title: string;
      intro: string;
    };
    events: {
      kicker: string;
      title: string;
      intro: string;
    };
    membership: {
      kicker: string;
      title: string;
      intro: string;
    };
    contact: {
      kicker: string;
      title: string;
      intro: string;
      officialEmail: string;
      officeHours: string;
      locationNote: string;
    };
  };
}

export interface SiteCmsSectionBlock {
  id: string;
  type: 'hero_banner' | 'rich_text' | 'feature_list' | 'image_callout' | 'cta_band' | 'faq_list';
  title: string;
  body: string;
  imageUrl?: string;
  imageAlt?: string;
  ctaLabel?: string;
  ctaHref?: string;
  items?: { id: string; title: string; detail: string }[];
  visible: boolean;
}

export interface SiteCmsPageRecord {
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  sections: SiteCmsSectionBlock[];
  draft_sections: SiteCmsSectionBlock[];
  seo: { metaTitle?: string; metaDescription?: string };
  status: 'draft' | 'published' | 'archived';
  show_in_nav: boolean;
  nav_order: number;
  is_system_page: boolean;
  updated_at: string;
}

export interface SiteCmsVersionRecord {
  id: string;
  version_number: number;
  action_type: 'publish' | 'revert' | 'backup';
  summary: string;
  config_snapshot: WebsiteConfig;
  pages_snapshot: SiteCmsPageRecord[];
  actor_email: string;
  created_at: string;
}

export interface SiteMediaAssetRecord {
  id: string;
  bucket: string;
  storage_path: string;
  public_url: string;
  file_name: string;
  mime_type: string;
  file_size_bytes: number;
  alt_text: string;
  category: string;
  uploaded_by_email: string;
  created_at: string;
}

export const ROLE_LABELS: Record<UserRoleType, string> = {
  public_visitor: 'Visitor',
  applicant: 'Applicant',
  member: 'Member',
  guest_customer: 'Guest Customer',
  department_head: 'Department Head',
  administrator: 'Administrator',
  super_admin: 'Super Admin',
};
