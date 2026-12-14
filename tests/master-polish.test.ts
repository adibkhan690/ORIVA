import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_SOCIAL_LINKS,
  mergeWebsiteConfig,
  sanitizeSocialLinks,
  validateSocialMediaUrl,
} from '../lib/cms/website-config';
import {
  getEffectiveMembershipPaymentStatus,
  getMembershipPaymentActionCapabilities,
  isMembershipPaymentRevenueExcluded,
  isWaivedMembershipPayment,
} from '../lib/payments/helpers';
import { evaluatePasswordStrength } from '../lib/validation/password-strength';
import {
  CIRCULAR_PRESET_CATEGORIES,
  TASK_PRESET_CATEGORIES,
  validateScopedCategoryInput,
} from '../lib/validation/scoped-category';

test('Password Strength Evaluator: scores criteria accurately and rejects common/weak passwords', () => {
  const empty = evaluatePasswordStrength('');
  assert.equal(empty.score, 0);
  assert.equal(empty.label, 'Very Weak');
  assert.equal(empty.meetsMinimum, false);

  const common = evaluatePasswordStrength('password123');
  assert.equal(common.checks.notCommon, false);
  assert.equal(common.score, 0);
  assert.equal(common.meetsMinimum, false);

  const repeated = evaluatePasswordStrength('aaaaa11111');
  assert.equal(repeated.checks.notCommon, false);
  assert.equal(repeated.meetsMinimum, false);

  const tooShort = evaluatePasswordStrength('Ab1!x');
  assert.equal(tooShort.checks.minLength, false);
  assert.equal(tooShort.meetsMinimum, false);

  const commonOriva = evaluatePasswordStrength('Oriva123');
  assert.equal(commonOriva.checks.notCommon, false);
  assert.equal(commonOriva.score, 0);
  assert.equal(commonOriva.meetsMinimum, false);

  const fair = evaluatePasswordStrength('civic920');
  assert.equal(fair.score, 2);
  assert.equal(fair.label, 'Fair');
  assert.equal(fair.meetsMinimum, true);

  const strong = evaluatePasswordStrength('Civic@2029');
  assert.equal(strong.score, 3);
  assert.equal(strong.label, 'Strong');
  assert.equal(strong.meetsMinimum, true);

  const veryStrong = evaluatePasswordStrength('CivicCouncil#2029!');
  assert.equal(veryStrong.score, 4);
  assert.equal(veryStrong.label, 'Very Strong');
  assert.equal(veryStrong.meetsMinimum, true);
});

test('Scoped Category Validation: normalizes custom item categories and prevents preset duplicates', () => {
  const presetLabels = TASK_PRESET_CATEGORIES.map((c) => c.label);

  const valid = validateScopedCategoryInput({
    customCategory: '  Civic   Outreach\u0007  ',
    presetLabels,
    required: true,
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.value, 'Civic Outreach');

  const duplicate = validateScopedCategoryInput({
    customCategory: 'operations',
    presetLabels,
    required: true,
  });
  assert.equal(duplicate.valid, false);
  assert.ok(duplicate.error?.includes('already exists'));

  const duplicateCircular = validateScopedCategoryInput({
    customCategory: 'GENERAL RECRUITMENT',
    presetLabels: CIRCULAR_PRESET_CATEGORIES.map((c) => c.label),
    required: true,
  });
  assert.equal(duplicateCircular.valid, false);

  const tooShort = validateScopedCategoryInput({
    customCategory: 'A',
    presetLabels,
    required: true,
  });
  assert.equal(tooShort.valid, false);

  const tooLong = validateScopedCategoryInput({
    customCategory: 'X'.repeat(85),
    presetLabels,
    required: true,
  });
  assert.equal(tooLong.valid, false);

  const optionalBlank = validateScopedCategoryInput({
    customCategory: '   ',
    presetLabels,
    required: false,
  });
  assert.equal(optionalBlank.valid, true);
  assert.equal(optionalBlank.value, '');
});

test('Membership Fee Waiver: enforces Super Admin capability gating and zero-revenue exclusion', () => {
  const pendingRow = {
    status: 'pending' as const,
    verification_notes: '',
    is_administratively_waived: false,
  };
  const verifiedRow = {
    status: 'verified' as const,
    verification_notes: 'Receipt confirmed',
    is_administratively_waived: false,
  };
  const waivedRow = {
    status: 'administratively_waived' as const,
    verification_notes: 'Sponsored fellowship waiver',
    is_administratively_waived: true,
  };
  const cancelledRow = {
    status: 'rejected' as const,
    verification_notes: '[CANCELLED] Duplicate request',
    is_administratively_waived: false,
  };

  assert.equal(getEffectiveMembershipPaymentStatus(waivedRow), 'administratively_waived');
  assert.equal(isWaivedMembershipPayment(waivedRow), true);
  assert.equal(getEffectiveMembershipPaymentStatus(cancelledRow), 'cancelled');

  // Only verified paid rows count toward collected revenue
  assert.equal(isMembershipPaymentRevenueExcluded(verifiedRow), false);
  assert.equal(isMembershipPaymentRevenueExcluded(waivedRow), true);
  assert.equal(isMembershipPaymentRevenueExcluded(pendingRow), true);
  assert.equal(isMembershipPaymentRevenueExcluded(cancelledRow), true);

  // Non-Super Admin cannot waive membership fees
  const regularAdminCaps = getMembershipPaymentActionCapabilities(pendingRow, {
    isSuperAdmin: false,
  });
  assert.equal(regularAdminCaps.canApprove, true);
  assert.equal(regularAdminCaps.canWaive, false);

  // Super Admin can waive pending fees
  const superAdminPendingCaps = getMembershipPaymentActionCapabilities(pendingRow, {
    isSuperAdmin: true,
  });
  assert.equal(superAdminPendingCaps.canWaive, true);
  assert.equal(superAdminPendingCaps.canDelete, true);

  // Waived records are financially protected and immutable
  const waivedCaps = getMembershipPaymentActionCapabilities(waivedRow, {
    isSuperAdmin: true,
  });
  assert.equal(waivedCaps.canWaive, false);
  assert.equal(waivedCaps.canApprove, false);
  assert.equal(waivedCaps.canCancel, false);
  assert.equal(waivedCaps.canDelete, false);
});

test('Social Media CMS & URL Validation: enforces strict HTTPS, deduplication, and default ORIVA handle', () => {
  assert.equal(validateSocialMediaUrl('').valid, false);
  assert.equal(validateSocialMediaUrl('http://instagram.com/oriva').valid, false);
  assert.equal(validateSocialMediaUrl('javascript:alert(1)').valid, false);
  assert.equal(validateSocialMediaUrl('https://localhost').valid, false);
  assert.equal(validateSocialMediaUrl('https://instagram.com/my page').valid, false);

  const validIg = validateSocialMediaUrl('https://www.instagram.com/_orivaofficial.com_/');
  assert.equal(validIg.valid, true);
  assert.equal(validIg.url, 'https://www.instagram.com/_orivaofficial.com_/');

  const sanitized = sanitizeSocialLinks([
    {
      id: 's1',
      platform: 'instagram',
      label: 'Instagram',
      url: 'https://www.instagram.com/_orivaofficial.com_/',
      visible: true,
    },
    {
      id: 's-dup',
      platform: 'instagram',
      label: 'Duplicate IG',
      url: 'https://www.instagram.com/_orivaofficial.com_',
      visible: true,
    },
    {
      id: 's-bad',
      platform: 'facebook',
      label: 'Insecure',
      url: 'http://facebook.com/oriva',
      visible: true,
    },
    {
      id: 's2',
      platform: 'linkedin',
      label: 'LinkedIn',
      url: 'https://www.linkedin.com/company/oriva',
      visible: false,
    },
  ]);

  assert.equal(sanitized.length, 2);
  assert.equal(sanitized[0]?.platform, 'instagram');
  assert.equal(sanitized[1]?.platform, 'linkedin');
  assert.equal(sanitized[1]?.visible, false);

  const mergedDefault = mergeWebsiteConfig({});
  assert.equal(mergedDefault.navigation.socialLinks?.length, DEFAULT_SOCIAL_LINKS.length);
  assert.equal(
    mergedDefault.navigation.socialLinks?.[0]?.url,
    'https://www.instagram.com/_orivaofficial.com_/'
  );
});
