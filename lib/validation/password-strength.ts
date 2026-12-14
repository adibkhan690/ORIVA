export type PasswordStrengthLabel =
  | 'Very Weak'
  | 'Weak'
  | 'Fair'
  | 'Strong'
  | 'Very Strong';

export interface PasswordStrengthResult {
  score: 0 | 1 | 2 | 3 | 4;
  label: PasswordStrengthLabel;
  checks: {
    minLength: boolean;
    hasUppercase: boolean;
    hasLowercase: boolean;
    hasNumber: boolean;
    hasSpecial: boolean;
    notCommon: boolean;
  };
  passedCount: number;
  meetsMinimum: boolean;
}

const COMMON_WEAK_PASSWORDS = new Set([
  '123456',
  '12345678',
  '123456789',
  '1234567890',
  'password',
  'password1',
  'password123',
  'qwerty',
  'qwerty123',
  'abc123',
  'admin',
  'admin123',
  'letmein',
  'welcome',
  'iloveyou',
  'oriva123',
  'oriva2026',
  'test1234',
  'passw0rd',
  '11111111',
  '00000000',
]);

/**
 * Pure client-side password strength evaluator.
 * Password values and strength evaluations MUST never be stored in Supabase or audit logs.
 */
export function evaluatePasswordStrength(password: string): PasswordStrengthResult {
  const value = String(password || '');
  const trimmedLower = value.trim().toLowerCase();

  const minLength = value.length >= 8;
  const hasUppercase = /[A-Z]/.test(value);
  const hasLowercase = /[a-z]/.test(value);
  const hasNumber = /\d/.test(value);
  const hasSpecial = /[^A-Za-z0-9\s]/.test(value);
  const notCommon =
    value.length > 0 &&
    !COMMON_WEAK_PASSWORDS.has(trimmedLower) &&
    !/(.)\1{4,}/.test(value);

  const checks = {
    minLength,
    hasUppercase,
    hasLowercase,
    hasNumber,
    hasSpecial,
    notCommon,
  };

  const criteriaFlags = [minLength, hasUppercase, hasLowercase, hasNumber, hasSpecial];
  const passedCount = criteriaFlags.filter(Boolean).length;

  if (!value) {
    return {
      score: 0,
      label: 'Very Weak',
      checks,
      passedCount: 0,
      meetsMinimum: false,
    };
  }

  if (!notCommon || value.length < 6 || passedCount <= 1) {
    return {
      score: 0,
      label: 'Very Weak',
      checks,
      passedCount,
      meetsMinimum: false,
    };
  }

  if (!minLength || passedCount === 2) {
    return {
      score: 1,
      label: 'Weak',
      checks,
      passedCount,
      meetsMinimum: false,
    };
  }

  if (passedCount === 3) {
    return {
      score: 2,
      label: 'Fair',
      checks,
      passedCount,
      meetsMinimum: minLength && notCommon,
    };
  }

  if (passedCount === 4 || value.length < 12) {
    return {
      score: 3,
      label: 'Strong',
      checks,
      passedCount,
      meetsMinimum: true,
    };
  }

  return {
    score: 4,
    label: 'Very Strong',
    checks,
    passedCount,
    meetsMinimum: true,
  };
}
