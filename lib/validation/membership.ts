import type { SupabaseClient } from '@supabase/supabase-js';
import type { UserRoleType } from '@/lib/types';

export interface CountryDialOption {
  code: string;
  label: string;
}

export const COUNTRY_CALLING_CODES: CountryDialOption[] = [
  { code: '+880', label: 'BD (+880)' },
  { code: '+1', label: 'US / CA (+1)' },
  { code: '+44', label: 'UK (+44)' },
  { code: '+91', label: 'IN (+91)' },
  { code: '+61', label: 'AU (+61)' },
  { code: '+65', label: 'SG (+65)' },
  { code: '+60', label: 'MY (+60)' },
  { code: '+971', label: 'UAE (+971)' },
  { code: '+966', label: 'SA (+966)' },
  { code: '+92', label: 'PK (+92)' },
  { code: '+49', label: 'DE (+49)' },
  { code: '+33', label: 'FR (+33)' },
  { code: '+39', label: 'IT (+39)' },
  { code: '+34', label: 'ES (+34)' },
  { code: '+81', label: 'JP (+81)' },
  { code: '+82', label: 'KR (+82)' },
  { code: '+62', label: 'ID (+62)' },
  { code: '+63', label: 'PH (+63)' },
  { code: '+234', label: 'NG (+234)' },
  { code: '+27', label: 'ZA (+27)' },
  { code: '+20', label: 'EG (+20)' },
  { code: '+90', label: 'TR (+90)' },
];

export function hasNonWhitespaceText(value: string | null | undefined, minLength = 1): boolean {
  if (typeof value !== 'string') return false;
  return value.trim().length >= minLength;
}

export function normalizeWhatsAppNumber(
  countryCode: string,
  rawNumber: string
): {
  valid: boolean;
  countryCode: string;
  nationalNumber: string;
  normalized: string;
  error?: string;
} {
  const cleanCode = (countryCode || '').trim();
  const codeMatch = cleanCode.match(/^\+[1-9]\d{0,3}$/);
  if (!codeMatch) {
    return {
      valid: false,
      countryCode: cleanCode,
      nationalNumber: '',
      normalized: '',
      error: 'Select a valid international country calling code (e.g., +880 or +1).',
    };
  }

  const trimmedRaw = (rawNumber || '').trim();
  if (!trimmedRaw) {
    return {
      valid: false,
      countryCode: cleanCode,
      nationalNumber: '',
      normalized: '',
      error: 'WhatsApp contact number is mandatory.',
    };
  }

  // Reject alphabetic characters or passwords/URLs in phone number
  if (/[a-zA-Z@]/.test(trimmedRaw)) {
    return {
      valid: false,
      countryCode: cleanCode,
      nationalNumber: '',
      normalized: '',
      error: 'WhatsApp number may only contain digits, spaces, parentheses, or hyphens.',
    };
  }

  let digits = trimmedRaw.replace(/[^\d]/g, '');
  const codeDigits = cleanCode.slice(1);

  // Strip accidental repeated country code prefix or single leading zero
  if (trimmedRaw.startsWith('+') && digits.startsWith(codeDigits)) {
    digits = digits.slice(codeDigits.length);
  } else if (digits.startsWith('0') && digits.length >= 8) {
    digits = digits.replace(/^0+/, '');
  }

  const fullDigits = `${codeDigits}${digits}`;
  if (digits.length < 6 || fullDigits.length < 8 || fullDigits.length > 15) {
    return {
      valid: false,
      countryCode: cleanCode,
      nationalNumber: digits,
      normalized: '',
      error: 'Enter a valid international WhatsApp phone number (8 to 15 total digits).',
    };
  }

  return {
    valid: true,
    countryCode: cleanCode,
    nationalNumber: digits,
    normalized: `+${fullDigits}`,
  };
}

export function normalizeInstagramAccount(rawInput: string): {
  valid: boolean;
  handle: string;
  normalizedUrl: string;
  error?: string;
} {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      handle: '',
      normalizedUrl: '',
      error: 'Instagram account username or profile URL is mandatory.',
    };
  }

  let candidate = trimmed;

  // Accept full URL (with or without protocol)
  if (/instagram\.com/i.test(candidate)) {
    try {
      const withProto = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`;
      const parsed = new URL(withProto);
      const host = parsed.hostname.toLowerCase();
      if (host !== 'instagram.com' && host !== 'www.instagram.com') {
        return {
          valid: false,
          handle: '',
          normalizedUrl: '',
          error: 'Enter a valid Instagram profile URL (https://www.instagram.com/username/).',
        };
      }
      const segments = parsed.pathname.split('/').filter(Boolean);
      const reserved = new Set(['p', 'reel', 'reels', 'stories', 'explore', 'accounts', 'direct']);
      if (segments.length === 0 || reserved.has(segments[0].toLowerCase())) {
        return {
          valid: false,
          handle: '',
          normalizedUrl: '',
          error: 'Enter your Instagram profile link (not a post, reel, or login page).',
        };
      }
      candidate = segments[0];
    } catch {
      return {
        valid: false,
        handle: '',
        normalizedUrl: '',
        error: 'Invalid Instagram URL format.',
      };
    }
  } else if (/^https?:\/\//i.test(candidate)) {
    return {
      valid: false,
      handle: '',
      normalizedUrl: '',
      error: 'URL must belong to instagram.com or be an @username handle.',
    };
  }

  candidate = candidate.replace(/^@+/, '').trim();

  // Official Instagram handle rules: 1-30 chars, letters, numbers, underscores, periods; no consecutive periods, cannot start/end with period
  const igRegex = /^(?!.*\.\.)(?!^\.)(?!.*\.$)[a-zA-Z0-9._]{1,30}$/;
  if (!igRegex.test(candidate)) {
    return {
      valid: false,
      handle: '',
      normalizedUrl: '',
      error: 'Use a valid Instagram handle (e.g. @username or https://www.instagram.com/username/).',
    };
  }

  const normalizedHandle = `@${candidate.toLowerCase()}`;
  return {
    valid: true,
    handle: normalizedHandle,
    normalizedUrl: `https://www.instagram.com/${candidate.toLowerCase()}/`,
  };
}

export interface EligibilityResult {
  eligibleForNewApplication: boolean;
  reasonCode:
    | 'eligible'
    | 'super_admin'
    | 'applications_disabled'
    | 'no_open_circular'
    | 'active_guest_customer'
    | 'reapplication_blocked'
    | 'restricted'
    | 'pending_application'
    | 'active_member'
    | 'on_leave'
    | 'resignation_pending'
    | 'former_member'
    | 'rejoining_pending'
    | 'suspended';
  message: string;
  redirectAction?: 'membership_services' | 'rejoining' | 'none';
  applicationsEnabled?: boolean;
  digitalIdStatus?: string;
  holdExpiresAt?: string | null;
  openCircularsCount?: number;
  reapplyBlockedUntil?: string | null;
}

export async function checkMembershipApplicationEligibility(
  supabase: SupabaseClient,
  userId: string,
  role: UserRoleType
): Promise<EligibilityResult> {
  if (role === 'super_admin') {
    return {
      eligibleForNewApplication: false,
      reasonCode: 'super_admin',
      message: 'Super Admin accounts are automatically verified and do not submit standard membership applications.',
      redirectAction: 'membership_services',
      applicationsEnabled: true,
    };
  }

  const nowIso = new Date().toISOString();

  const [
    { data: membership },
    { data: pendingApps },
    { data: rejectedApps },
    { data: profile },
    { data: appToggleSetting },
    { data: reapplyPolicySetting },
    { data: activeOrders },
    { data: openCirculars },
  ] = await Promise.all([
    supabase
      .from('memberships')
      .select('id, status, member_code, digital_id_status, hold_expires_at, retired_at')
      .eq('user_id', userId)
      .maybeSingle(),
    supabase
      .from('membership_applications')
      .select('id, status')
      .eq('applicant_user_id', userId)
      .in('status', ['submitted', 'under_review']),
    supabase
      .from('membership_applications')
      .select('id, status, circular_id, reviewed_at, created_at')
      .eq('applicant_user_id', userId)
      .eq('status', 'rejected')
      .order('reviewed_at', { ascending: false })
      .limit(1),
    supabase
      .from('profiles')
      .select('account_status, account_classification, is_guest_customer, restriction_status, restriction_reason')
      .eq('id', userId)
      .maybeSingle(),
    supabase
      .from('platform_settings')
      .select('value')
      .eq('key', 'membership_applications_enabled')
      .maybeSingle(),
    supabase
      .from('platform_settings')
      .select('value')
      .eq('key', 'reapplication_policy')
      .maybeSingle(),
    supabase
      .from('orders')
      .select('id, status, event:events(id, title, end_at, is_cancelled)')
      .eq('buyer_user_id', userId)
      .in('status', ['pending_payment', 'payment_submitted', 'verified']),
    supabase
      .from('application_circulars')
      .select('id, title, status, opens_at, closes_at, recruitment_cycle')
      .in('status', ['open', 'scheduled'])
      .lte('opens_at', nowIso)
      .gte('closes_at', nowIso),
  ]);

  const rawEnabled = (appToggleSetting?.value as { enabled?: boolean | string } | undefined)?.enabled;
  const applicationsEnabled = rawEnabled === false || rawEnabled === 'false' ? false : true;
  const openCircularsCount = (openCirculars || []).length;

  if (
    profile?.account_status === 'suspended' ||
    (profile?.restriction_status && profile.restriction_status !== 'normal')
  ) {
    return {
      eligibleForNewApplication: false,
      reasonCode: 'restricted',
      message: profile?.restriction_reason
        ? `Account is restricted (${profile.restriction_reason}) and ineligible to submit applications.`
        : 'Your account is currently restricted and ineligible to submit membership applications.',
      redirectAction: 'none',
      applicationsEnabled,
      openCircularsCount,
    };
  }

  if (membership) {
    const didStatus = (membership as { digital_id_status?: string }).digital_id_status || undefined;
    const holdExpiresAt = (membership as { hold_expires_at?: string | null }).hold_expires_at || null;
    const holdExpired =
      didStatus === 'retired' ||
      Boolean(holdExpiresAt && new Date(holdExpiresAt).getTime() <= Date.now());

    switch (membership.status) {
      case 'active':
      case 'pending_renewal':
        return {
          eligibleForNewApplication: false,
          reasonCode: 'active_member',
          message: `You already hold an active ORIVA membership (${membership.member_code}). Standard applications are unavailable; use Membership Services for leave or resignation requests.`,
          redirectAction: 'membership_services',
          applicationsEnabled,
          digitalIdStatus: didStatus,
          holdExpiresAt,
          openCircularsCount,
        };
      case 'on_leave':
        return {
          eligibleForNewApplication: false,
          reasonCode: 'on_leave',
          message: `Your membership (${membership.member_code}) is currently On Leave. Use Membership Services below to request a leave extension or confirm your return.`,
          redirectAction: 'membership_services',
          applicationsEnabled,
          digitalIdStatus: didStatus,
          holdExpiresAt,
          openCircularsCount,
        };
      case 'resignation_pending':
        return {
          eligibleForNewApplication: false,
          reasonCode: 'resignation_pending',
          message: `Your resignation request for ${membership.member_code} is currently Pending Review. Standard membership applications are disabled.`,
          redirectAction: 'membership_services',
          applicationsEnabled,
          digitalIdStatus: didStatus,
          holdExpiresAt,
          openCircularsCount,
        };
      case 'former_member':
      case 'inactive':
      case 'revoked':
      case 'expired':
        return {
          eligibleForNewApplication: false,
          reasonCode: 'former_member',
          message: holdExpired
            ? `Your former Digital ORIVA ID (${membership.member_code}) is now Retired after the 3-month post-resignation hold window. Contact administration if you require review.`
            : `Former members (${membership.member_code}) cannot submit a new standard application. Use the Rejoining Request workflow in Membership Services before the 3-month hold expires to reactivate your original Digital ORIVA ID.`,
          redirectAction: holdExpired ? 'none' : 'rejoining',
          applicationsEnabled,
          digitalIdStatus: holdExpired ? 'retired' : didStatus || 'on_hold',
          holdExpiresAt,
          openCircularsCount,
        };
      case 'rejoining_pending':
        return {
          eligibleForNewApplication: false,
          reasonCode: 'rejoining_pending',
          message: `Your Rejoining Request for ${membership.member_code} is currently under Super Admin review.`,
          redirectAction: 'membership_services',
          applicationsEnabled,
          digitalIdStatus: didStatus,
          holdExpiresAt,
          openCircularsCount,
        };
      case 'suspended':
        return {
          eligibleForNewApplication: false,
          reasonCode: 'suspended',
          message: `Suspended accounts (${membership.member_code}) are ineligible to submit a membership application. Contact ORIVA Support for standing review.`,
          redirectAction: 'none',
          applicationsEnabled,
          digitalIdStatus: didStatus,
          holdExpiresAt,
          openCircularsCount,
        };
      default:
        break;
    }
  }

  if (pendingApps && pendingApps.length > 0) {
    return {
      eligibleForNewApplication: false,
      reasonCode: 'pending_application',
      message: 'You already have a pending membership application under review. Duplicate applications are not permitted.',
      redirectAction: 'none',
      applicationsEnabled,
      openCircularsCount,
    };
  }

  // Block standard membership application if user holds an active non-ended event ticket/order as a Guest Customer
  const hasNonEndedOrder = (activeOrders || []).some((ord) => {
    const evtRaw = (ord as { event?: { end_at?: string; is_cancelled?: boolean } | { end_at?: string; is_cancelled?: boolean }[] | null }).event;
    const evt = Array.isArray(evtRaw) ? evtRaw[0] : evtRaw;
    if (!evt || evt.is_cancelled) return false;
    return evt.end_at ? new Date(evt.end_at).getTime() > Date.now() : true;
  });

  if (hasNonEndedOrder || (role === 'guest_customer' && !membership)) {
    return {
      eligibleForNewApplication: false,
      reasonCode: 'active_guest_customer',
      message:
        'Accounts currently holding active Guest Customer event tickets/orders cannot submit an organizational membership application until all purchased events have ended.',
      redirectAction: 'none',
      applicationsEnabled,
      openCircularsCount,
    };
  }

  if (!applicationsEnabled) {
    return {
      eligibleForNewApplication: false,
      reasonCode: 'applications_disabled',
      message:
        'ORIVA membership intake is currently paused by administration. Your existing account, guest purchases, and event tickets remain active.',
      redirectAction: 'none',
      applicationsEnabled: false,
      openCircularsCount,
    };
  }

  if (openCircularsCount === 0) {
    return {
      eligibleForNewApplication: false,
      reasonCode: 'no_open_circular',
      message:
        'There are currently no open ORIVA Application Circulars. Membership applications are accepted only during an active published circular window.',
      redirectAction: 'none',
      applicationsEnabled,
      openCircularsCount: 0,
    };
  }

  // Enforce Reapplication Policy for previously rejected applicants
  const lastRejected = rejectedApps && rejectedApps[0];
  if (lastRejected) {
    const policy = (reapplyPolicySetting?.value as {
      mode?: 'next_circular' | 'cooldown_days' | 'immediate';
      cooldownDays?: number;
    } | undefined) || { mode: 'next_circular', cooldownDays: 30 };

    if (policy.mode === 'cooldown_days') {
      const cooldownDays = Math.max(1, Number(policy.cooldownDays || 30));
      const baseDate = lastRejected.reviewed_at || lastRejected.created_at;
      const unlockAt = new Date(new Date(baseDate).getTime() + cooldownDays * 24 * 60 * 60 * 1000);
      if (unlockAt.getTime() > Date.now()) {
        return {
          eligibleForNewApplication: false,
          reasonCode: 'reapplication_blocked',
          message: `Previous membership application was not approved. Reapplication is permitted after the ${cooldownDays}-day cooldown (${unlockAt.toLocaleDateString()}).`,
          redirectAction: 'none',
          applicationsEnabled,
          openCircularsCount,
          reapplyBlockedUntil: unlockAt.toISOString(),
        };
      }
    } else if (policy.mode === 'next_circular' && lastRejected.circular_id) {
      const hasDifferentOpenCircular = (openCirculars || []).some(
        (c) => c.id !== lastRejected.circular_id
      );
      if (!hasDifferentOpenCircular) {
        return {
          eligibleForNewApplication: false,
          reasonCode: 'reapplication_blocked',
          message:
            'Your application in the current recruitment circular was rejected. You may reapply once the next Application Circular opens.',
          redirectAction: 'none',
          applicationsEnabled,
          openCircularsCount,
        };
      }
    }
  }

  return {
    eligibleForNewApplication: true,
    reasonCode: 'eligible',
    message: 'Eligible to submit a membership application.',
    applicationsEnabled: true,
    openCircularsCount,
  };
}
