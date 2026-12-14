export interface ScopedCategoryValidationResult {
  valid: boolean;
  value: string;
  error?: string;
}

/**
 * Validates and normalizes an operation-scoped custom category for a single item
 * (Event, Task, Circular, or Knowledge Base Document).
 * Scoped categories are stored ONLY on that item and never mutate global lists.
 */
export function validateScopedCategoryInput(params: {
  customCategory: string | null | undefined;
  presetLabels?: string[];
  required?: boolean;
}): ScopedCategoryValidationResult {
  const cleaned = String(params.customCategory || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    if (params.required) {
      return {
        valid: false,
        value: '',
        error: 'Enter a custom category name between 2 and 80 characters.',
      };
    }
    return { valid: true, value: '' };
  }

  if (cleaned.length < 2) {
    return {
      valid: false,
      value: cleaned,
      error: 'Custom category must be at least 2 characters.',
    };
  }

  if (cleaned.length > 80) {
    return {
      valid: false,
      value: cleaned.slice(0, 80),
      error: 'Custom category cannot exceed 80 characters.',
    };
  }

  const normalized = cleaned.toLowerCase();
  const duplicatePreset = (params.presetLabels || []).find(
    (label) => label.trim().toLowerCase() === normalized
  );
  if (duplicatePreset) {
    return {
      valid: false,
      value: cleaned,
      error: `"${duplicatePreset}" already exists in the standard category list. Select it directly instead.`,
    };
  }

  return {
    valid: true,
    value: cleaned,
  };
}

export const TASK_PRESET_CATEGORIES = [
  { value: 'Operations', label: 'Operations' },
  { value: 'Research', label: 'Research' },
  { value: 'Partnerships', label: 'Partnerships' },
  { value: 'Marketing', label: 'Marketing' },
  { value: 'Administration', label: 'Administration' },
  { value: 'Event Delivery', label: 'Event Delivery' },
] as const;

export const CIRCULAR_PRESET_CATEGORIES = [
  { value: 'General Recruitment', label: 'General Recruitment' },
  { value: 'Department Intake', label: 'Department Intake' },
  { value: 'Fellowship / Cohort', label: 'Fellowship / Cohort' },
  { value: 'Volunteer Drive', label: 'Volunteer Drive' },
  { value: 'Executive / Leadership', label: 'Executive / Leadership' },
] as const;
