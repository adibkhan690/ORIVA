'use client';

import React from 'react';
import { Check, ShieldCheck, X } from 'lucide-react';
import { evaluatePasswordStrength } from '@/lib/validation/password-strength';

const BAR_COLORS: Record<number, string> = {
  0: 'bg-[#B91C1C]',
  1: 'bg-[#D05D48]',
  2: 'bg-[#D29F58]',
  3: 'bg-[#2E7D32]',
  4: 'bg-[#166534]',
};

const LABEL_COLORS: Record<number, string> = {
  0: 'text-[#B91C1C]',
  1: 'text-[#D05D48]',
  2: 'text-[#8F6224]',
  3: 'text-[#166534]',
  4: 'text-[#166534]',
};

export function PasswordStrengthMeter({ password }: { password: string }) {
  const result = evaluatePasswordStrength(password);
  const activeSegments = password ? result.score + 1 : 0;

  const criteria = [
    { key: 'minLength', label: 'At least 8 characters', met: result.checks.minLength },
    { key: 'upper', label: 'Uppercase letter (A–Z)', met: result.checks.hasUppercase },
    { key: 'lower', label: 'Lowercase letter (a–z)', met: result.checks.hasLowercase },
    { key: 'number', label: 'Number (0–9)', met: result.checks.hasNumber },
    { key: 'special', label: 'Special symbol (!@#...)', met: result.checks.hasSpecial },
    { key: 'notCommon', label: 'Avoids common weak patterns', met: result.checks.notCommon },
  ];

  return (
    <div className="mt-2 rounded border border-[#E3D4B7] bg-[#FAF1DF]/55 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#5E514F]">
          <ShieldCheck className="h-3.5 w-3.5 text-[#8A112C]" />
          Password Strength
        </span>
        <span
          className={`text-xs font-semibold ${
            password ? LABEL_COLORS[result.score] : 'text-[#5E514F]'
          }`}
          aria-live="polite"
        >
          {password ? result.label : 'Enter a password'}
        </span>
      </div>

      <div className="mt-2 grid grid-cols-5 gap-1.5" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((segIdx) => (
          <div
            key={segIdx}
            className={`h-1.5 rounded-full transition-colors duration-200 ${
              segIdx < activeSegments ? BAR_COLORS[result.score] : 'bg-[#E3D4B7]'
            }`}
          />
        ))}
      </div>

      <ul className="mt-2.5 grid grid-cols-1 gap-1 text-[11px] sm:grid-cols-2">
        {criteria.map((item) => (
          <li
            key={item.key}
            className={`inline-flex items-center gap-1.5 ${
              password && item.met ? 'font-medium text-[#166534]' : 'text-[#5E514F]'
            }`}
          >
            {password && item.met ? (
              <Check className="h-3 w-3 shrink-0 text-[#166534]" />
            ) : (
              <X className="h-3 w-3 shrink-0 text-[#8F6224]/70" />
            )}
            <span>{item.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
