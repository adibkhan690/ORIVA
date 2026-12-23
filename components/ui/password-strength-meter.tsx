'use client';

import React from 'react';
import { Check, ShieldCheck, X } from 'lucide-react';
import { evaluatePasswordStrength } from '@/lib/validation/password-strength';

const BAR_COLORS: Record<number, string> = {
  0: 'bg-[#9B2C2C]',
  1: 'bg-[#9C4E39]',
  2: 'bg-[#C5A36B]',
  3: 'bg-[#245C3E]',
  4: 'bg-[#245C3E]',
};

const LABEL_COLORS: Record<number, string> = {
  0: 'text-[#9B2C2C]',
  1: 'text-[#9C4E39]',
  2: 'text-[#82612E]',
  3: 'text-[#245C3E]',
  4: 'text-[#245C3E]',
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
    <div className="mt-2 rounded border border-[#DDD4C6] bg-[#F8F4ED]/55 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#665E59]">
          <ShieldCheck className="h-3.5 w-3.5 text-[#571C2C]" />
          Password Strength
        </span>
        <span
          className={`text-xs font-semibold ${
            password ? LABEL_COLORS[result.score] : 'text-[#665E59]'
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
              segIdx < activeSegments ? BAR_COLORS[result.score] : 'bg-[#DDD4C6]'
            }`}
          />
        ))}
      </div>

      <ul className="mt-2.5 grid grid-cols-1 gap-1 text-[11px] sm:grid-cols-2">
        {criteria.map((item) => (
          <li
            key={item.key}
            className={`inline-flex items-center gap-1.5 ${
              password && item.met ? 'font-medium text-[#245C3E]' : 'text-[#665E59]'
            }`}
          >
            {password && item.met ? (
              <Check className="h-3 w-3 shrink-0 text-[#245C3E]" />
            ) : (
              <X className="h-3 w-3 shrink-0 text-[#82612E]/70" />
            )}
            <span>{item.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
