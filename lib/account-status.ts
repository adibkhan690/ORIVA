import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AccountClassification,
  AccountRestrictionStatus,
  AccountStateSnapshot,
  DigitalIdStatus,
  MembershipStatus,
  UserRoleType,
} from '@/lib/types';

export interface DeriveAccountStatusInput {
  profile: {
    id: string;
    email?: string | null;
    email_verified?: boolean | null;
    account_status?: string | null;
    account_classification?: string | null;
    is_guest_customer?: boolean | null;
    restriction_status?: string | null;
    restriction_reason?: string | null;
    restriction_expires_at?: string | null;
  } | null;
  systemRole: UserRoleType;
  membership: {
    id?: string;
    member_code?: string | null;
    status?: string | null;
    digital_id_status?: string | null;
    on_hold_started_at?: string | null;
    hold_expires_at?: string | null;
    retired_at?: string | null;
    updated_at?: string | null;
  } | null;
  latestApplication?: {
    id?: string;
    status?: string | null;
  } | null;
  assignedRoles?: { id?: string; name?: string; slug?: string; status?: string }[];
  hasOrdersOrGuestRecord?: boolean;
  now?: Date;
}

const VALID_CLASSIFICATIONS = new Set<AccountClassification>([
  'visitor',
  'guest_customer',
  'organizational_member',
]);

const VALID_RESTRICTIONS = new Set<AccountRestrictionStatus>([
  'normal',
  'temporarily_restricted',
  'permanently_banned',
  'access_restricted',
  'email_blocked',
]);

const VALID_DIGITAL_ID_STATUSES = new Set<DigitalIdStatus>([
  'not_issued',
  'pending_verification',
  'active',
  'on_leave',
  'on_hold',
  'rejoining_pending',
  'suspended',
  'retired',
]);

export function mapMembershipStatusForDefiner(params: {
  rawStatus?: string | null;
  applicationStatus?: string | null;
  emailVerified?: boolean | null;
}): MembershipStatus {
  const { rawStatus, applicationStatus, emailVerified } = params;
  if (rawStatus) {
    switch (rawStatus) {
      case 'active':
      case 'pending_renewal':
        return rawStatus === 'pending_renewal' ? 'pending_renewal' : 'active';
      case 'on_leave':
        return 'on_leave';
      case 'resignation_pending':
        return 'resignation_pending';
      case 'former_member':
      case 'inactive':
      case 'expired':
      case 'revoked':
        return 'former_member';
      case 'rejoining_pending':
        return 'rejoining_pending';
      case 'suspended':
        return 'suspended';
      case 'rejected':
        return 'rejected';
      case 'pending_verification':
        return 'pending_verification';
      case 'applicant':
        return 'applicant';
      default:
        break;
    }
  }

  if (applicationStatus === 'submitted' || applicationStatus === 'under_review') {
    return emailVerified === false ? 'pending_verification' : 'applicant';
  }
  if (applicationStatus === 'rejected') {
    return 'rejected';
  }
  if (emailVerified === false) {
    return 'pending_verification';
  }
  return 'not_applied';
}

export function deriveDigitalIdStatus(params: {
  membership: DeriveAccountStatusInput['membership'];
  latestApplication?: DeriveAccountStatusInput['latestApplication'];
  now?: Date;
}): {
  digitalIdStatus: DigitalIdStatus;
  onHoldStartedAt: string | null;
  holdExpiresAt: string | null;
  holdDaysRemaining: number | null;
  isHoldExpired: boolean;
  retiredAt: string | null;
} {
  const { membership, latestApplication, now = new Date() } = params;
  if (!membership || !membership.member_code) {
    const appPending =
      latestApplication?.status === 'submitted' || latestApplication?.status === 'under_review';
    return {
      digitalIdStatus: appPending ? 'pending_verification' : 'not_issued',
      onHoldStartedAt: null,
      holdExpiresAt: null,
      holdDaysRemaining: null,
      isHoldExpired: false,
      retiredAt: null,
    };
  }

  const nowMs = now.getTime();
  const rawDid = membership.digital_id_status || '';
  const rawMemStatus = membership.status || '';
  const onHoldStartedAt = membership.on_hold_started_at || null;
  const holdExpiresAt = membership.hold_expires_at || null;
  const retiredAt = membership.retired_at || null;

  let digitalIdStatus: DigitalIdStatus;
  if (rawDid && VALID_DIGITAL_ID_STATUSES.has(rawDid as DigitalIdStatus)) {
    digitalIdStatus = rawDid as DigitalIdStatus;
  } else if (rawMemStatus === 'on_leave') {
    digitalIdStatus = 'on_leave';
  } else if (rawMemStatus === 'suspended') {
    digitalIdStatus = 'suspended';
  } else if (rawMemStatus === 'rejoining_pending') {
    digitalIdStatus = 'rejoining_pending';
  } else if (rawMemStatus === 'revoked') {
    digitalIdStatus = 'retired';
  } else if (['former_member', 'inactive', 'expired'].includes(rawMemStatus)) {
    digitalIdStatus = 'on_hold';
  } else {
    digitalIdStatus = 'active';
  }

  let isHoldExpired = digitalIdStatus === 'retired';
  let holdDaysRemaining: number | null = null;

  if (digitalIdStatus === 'on_hold' || digitalIdStatus === 'rejoining_pending') {
    const expMs = holdExpiresAt ? new Date(holdExpiresAt).getTime() : NaN;
    if (!Number.isNaN(expMs)) {
      const diffMs = expMs - nowMs;
      if (diffMs <= 0) {
        isHoldExpired = true;
        holdDaysRemaining = 0;
        if (digitalIdStatus === 'on_hold') {
          digitalIdStatus = 'retired';
        }
      } else {
        holdDaysRemaining = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
      }
    }
  }

  return {
    digitalIdStatus,
    onHoldStartedAt,
    holdExpiresAt,
    holdDaysRemaining,
    isHoldExpired,
    retiredAt,
  };
}

export function deriveAccountStatusState(input: DeriveAccountStatusInput): AccountStateSnapshot {
  const {
    profile,
    systemRole,
    membership,
    latestApplication,
    assignedRoles = [],
    hasOrdersOrGuestRecord = false,
    now = new Date(),
  } = input;

  const isGuestCustomer = Boolean(
    profile?.is_guest_customer ||
      systemRole === 'guest_customer' ||
      hasOrdersOrGuestRecord
  );

  const rawRestriction = profile?.restriction_status || '';
  let restrictionStatus: AccountRestrictionStatus = VALID_RESTRICTIONS.has(
    rawRestriction as AccountRestrictionStatus
  )
    ? (rawRestriction as AccountRestrictionStatus)
    : profile?.account_status === 'suspended'
      ? 'temporarily_restricted'
      : 'normal';

  const restrictionExpiresAt = profile?.restriction_expires_at || null;
  if (
    restrictionStatus === 'temporarily_restricted' &&
    restrictionExpiresAt &&
    new Date(restrictionExpiresAt).getTime() <= now.getTime()
  ) {
    restrictionStatus = 'normal';
  }

  const membershipStatus = mapMembershipStatusForDefiner({
    rawStatus: membership?.status,
    applicationStatus: latestApplication?.status,
    emailVerified: profile?.email_verified,
  });

  const digitalId = deriveDigitalIdStatus({ membership, latestApplication, now });

  const isOrgRole = ['member', 'department_head', 'administrator', 'super_admin'].includes(systemRole);
  const isOrgMemberStatus = [
    'active',
    'on_leave',
    'resignation_pending',
    'pending_renewal',
    'rejoining_pending',
  ].includes(membershipStatus);

  let accountClassification: AccountClassification;
  if (isOrgRole || isOrgMemberStatus) {
    accountClassification = 'organizational_member';
  } else if (
    profile?.account_classification &&
    VALID_CLASSIFICATIONS.has(profile.account_classification as AccountClassification)
  ) {
    accountClassification = profile.account_classification as AccountClassification;
    if (accountClassification === 'visitor' && isGuestCustomer) {
      accountClassification = 'guest_customer';
    }
  } else if (isGuestCustomer) {
    accountClassification = 'guest_customer';
  } else {
    accountClassification = 'visitor';
  }

  return {
    accountClassification,
    isGuestCustomer,
    membershipStatus,
    digitalIdStatus: digitalId.digitalIdStatus,
    memberCode: membership?.member_code || null,
    onHoldStartedAt: digitalId.onHoldStartedAt,
    holdExpiresAt: digitalId.holdExpiresAt,
    holdDaysRemaining: digitalId.holdDaysRemaining,
    isHoldExpired: digitalId.isHoldExpired,
    retiredAt: digitalId.retiredAt,
    restrictionStatus,
    restrictionReason: profile?.restriction_reason || '',
    restrictionExpiresAt,
    systemRole,
    assignedRoleNames: assignedRoles
      .filter((r) => r.status !== 'inactive' && r.name)
      .map((r) => r.name as string),
  };
}

export async function loadAccountState(
  supabase: SupabaseClient,
  userId: string
): Promise<AccountStateSnapshot> {
  const [profileRes, roleRes, memRes, appRes, assignRes, ordersRes, guestRes] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
    supabase.from('user_roles').select('role').eq('user_id', userId).maybeSingle(),
    supabase.from('memberships').select('*').eq('user_id', userId).maybeSingle(),
    supabase
      .from('membership_applications')
      .select('id, status')
      .eq('applicant_user_id', userId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from('user_role_assignments').select('role:roles(id, name, slug, status)').eq('user_id', userId),
    supabase.from('orders').select('id', { count: 'exact', head: true }).eq('buyer_user_id', userId),
    supabase.from('guest_customers').select('id', { count: 'exact', head: true }).eq('user_id', userId),
  ]);

  const assignedRoles = (assignRes.data || [])
    .map((row) => {
      const r = (row as { role?: { id: string; name: string; slug: string; status: string } | { id: string; name: string; slug: string; status: string }[] | null }).role;
      return Array.isArray(r) ? r[0] : r;
    })
    .filter((r): r is { id: string; name: string; slug: string; status: string } => Boolean(r));

  return deriveAccountStatusState({
    profile: profileRes.data || null,
    systemRole: (roleRes.data?.role as UserRoleType) || 'public_visitor',
    membership: memRes.data || null,
    latestApplication: appRes.data || null,
    assignedRoles,
    hasOrdersOrGuestRecord: (ordersRes.count || 0) > 0 || (guestRes.count || 0) > 0,
  });
}

/**
 * Ensures Guest Customer entitlement stays independent and preserved even when the user
 * is also a Visitor, Applicant, Active Member, or Former Member.
 */
export async function markGuestCustomerEntitlement(
  supabase: SupabaseClient,
  params: {
    userId?: string | null;
    email: string;
    fullName: string;
    phone?: string;
  }
) {
  const emailLower = params.email.trim().toLowerCase();
  if (!emailLower) return;

  try {
    // Upsert guest_customers directory record without altering user roles or memberships
    const { data: existingGuest } = await supabase
      .from('guest_customers')
      .select('id, user_id')
      .eq('email', emailLower)
      .maybeSingle();

    if (existingGuest) {
      await supabase
        .from('guest_customers')
        .update({
          ...(params.userId && !existingGuest.user_id ? { user_id: params.userId } : {}),
          ...(params.fullName ? { full_name: params.fullName.trim() } : {}),
          ...(params.phone ? { phone: params.phone.trim() } : {}),
        })
        .eq('id', existingGuest.id);
    } else {
      await supabase.from('guest_customers').insert({
        user_id: params.userId || null,
        full_name: params.fullName.trim() || emailLower,
        email: emailLower,
        phone: (params.phone || '').trim(),
        status: 'active',
      });
    }

    if (params.userId) {
      const { data: prof } = await supabase
        .from('profiles')
        .select('id, account_classification, is_guest_customer')
        .eq('id', params.userId)
        .maybeSingle();

      if (prof) {
        const nextClassification =
          prof.account_classification === 'organizational_member'
            ? 'organizational_member'
            : 'guest_customer';
        await supabase
          .from('profiles')
          .update({
            is_guest_customer: true,
            account_classification: nextClassification,
          })
          .eq('id', params.userId);
      }
    }
  } catch {
    // Ignore safely if migration 0005/0006 is pending in a staging DB
  }
}

export function getRestrictionMessage(status: AccountRestrictionStatus, reason?: string): string {
  const suffix = reason ? ` Reason: ${reason}` : '';
  switch (status) {
    case 'permanently_banned':
      return `Your ORIVA account is permanently banned.${suffix}`;
    case 'email_blocked':
      return `Access for this email address has been blocked by administration.${suffix}`;
    case 'access_restricted':
      return `Your account access has been restricted by administration.${suffix}`;
    case 'temporarily_restricted':
      return `Your account is temporarily restricted.${suffix}`;
    default:
      return '';
  }
}
