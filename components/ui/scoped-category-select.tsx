'use client';

import React from 'react';
import { Plus, RotateCcw } from 'lucide-react';
import { validateScopedCategoryInput } from '@/lib/validation/scoped-category';

export const SCOPED_ADD_NEW_SENTINEL = '__scoped_add_new__';

export interface ScopedCategoryOption {
  value: string;
  label: string;
}

interface ScopedCategorySelectProps {
  label: string;
  options: ScopedCategoryOption[];
  selectedPreset: string;
  customCategory: string;
  useCustom: boolean;
  canAddNew: boolean;
  onSelectPreset: (value: string) => void;
  onToggleCustom: (enabled: boolean) => void;
  onCustomChange: (value: string) => void;
  placeholder?: string;
  helperText?: string;
  errorText?: string;
  emptyOptionLabel?: string;
  disabled?: boolean;
}

export function ScopedCategorySelect({
  label,
  options,
  selectedPreset,
  customCategory,
  useCustom,
  canAddNew,
  onSelectPreset,
  onToggleCustom,
  onCustomChange,
  placeholder = 'e.g., Executive Briefing or Partner Showcase',
  helperText,
  errorText,
  emptyOptionLabel = 'Select category...',
  disabled = false,
}: ScopedCategorySelectProps) {
  const presetLabels = options.map((opt) => opt.label);
  const liveValidation =
    useCustom && customCategory.trim()
      ? validateScopedCategoryInput({
          customCategory,
          presetLabels,
          required: false,
        })
      : null;

  const effectiveError = errorText || (liveValidation && !liveValidation.valid ? liveValidation.error : '');

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <label className="block text-xs font-medium text-[#1E1617]">{label}</label>
        {canAddNew && useCustom && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              onToggleCustom(false);
              onCustomChange('');
            }}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#8A112C] hover:underline disabled:opacity-50"
          >
            <RotateCcw className="h-3 w-3" />
            Use preset list
          </button>
        )}
      </div>

      {!useCustom ? (
        <select
          disabled={disabled}
          value={selectedPreset}
          onChange={(e) => {
            const val = e.target.value;
            if (val === SCOPED_ADD_NEW_SENTINEL && canAddNew) {
              onToggleCustom(true);
              onSelectPreset('');
            } else {
              onToggleCustom(false);
              onCustomChange('');
              onSelectPreset(val);
            }
          }}
          className="w-full rounded border border-[#E3D4B7] bg-white px-3 py-2 text-sm text-[#1E1617] focus:border-[#8A112C] focus:outline-none disabled:opacity-60"
        >
          <option value="">{emptyOptionLabel}</option>
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
          {canAddNew && (
            <option value={SCOPED_ADD_NEW_SENTINEL}>+ Add New (This item only)</option>
          )}
        </select>
      ) : (
        <div className="space-y-1.5">
          <div className="relative">
            <Plus className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-[#8A112C]" />
            <input
              type="text"
              disabled={disabled}
              maxLength={80}
              value={customCategory}
              onChange={(e) => onCustomChange(e.target.value)}
              placeholder={placeholder}
              className="w-full rounded border border-[#8A112C]/60 bg-white py-2 pl-8 pr-3 text-sm text-[#1E1617] placeholder:text-[#5E514F]/60 focus:border-[#8A112C] focus:outline-none disabled:opacity-60"
            />
          </div>
          <p className="text-[11px] text-[#8F6224]">
            Scoped exclusively to this single item — does not alter global category presets.
          </p>
        </div>
      )}

      {effectiveError ? (
        <p className="mt-1 text-xs text-[#B91C1C]">{effectiveError}</p>
      ) : helperText ? (
        <p className="mt-1 text-[11px] text-[#5E514F]">{helperText}</p>
      ) : null}
    </div>
  );
}
