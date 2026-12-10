'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';

export function ConfirmDialog({
  open,
  title,
  description,
  consequence,
  impactNote,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'danger',
  loading = false,
  onConfirm,
  onCancel,
  onClose,
}: {
  open: boolean;
  title: string;
  description: string;
  consequence?: string;
  impactNote?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'warning' | 'primary';
  loading?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel?: () => void;
  onClose?: () => void;
}) {
  const [internalLoading, setInternalLoading] = useState(false);
  const busy = loading || internalLoading;
  const note = consequence || impactNote;

  const handleClose = useCallback(() => {
    if (onCancel) onCancel();
    else if (onClose) onClose();
  }, [onCancel, onClose]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, busy, handleClose]);

  if (!open) return null;

  const handleConfirmClick = async () => {
    try {
      setInternalLoading(true);
      await onConfirm();
      handleClose();
    } finally {
      setInternalLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-[#1E1617]/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) handleClose();
      }}
    >
      <div className="w-full max-w-md overflow-hidden rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] shadow-xl">
        <div
          className={`h-1 w-full ${
            variant === 'danger'
              ? 'bg-[#B91C1C]'
              : variant === 'warning'
              ? 'bg-[#D29F58]'
              : 'bg-[#8A112C]'
          }`}
        />
        <div className="space-y-4 p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div
                className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                  variant === 'danger'
                    ? 'bg-[#FEF2F2] text-[#B91C1C]'
                    : variant === 'warning'
                    ? 'bg-[#FFFBEB] text-[#B45309]'
                    : 'bg-[#FAF1DF] text-[#8A112C]'
                }`}
              >
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h2
                  id="confirm-dialog-title"
                  className="font-display text-lg font-semibold text-[#1E1617]"
                >
                  {title}
                </h2>
                <p className="text-sm leading-relaxed text-[#5E514F]">{description}</p>
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleClose}
              aria-label="Close confirmation dialog"
              className="rounded-lg p-1 text-[#5E514F] hover:bg-[#F3E7CE] disabled:opacity-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {note && (
            <div className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2.5 text-xs leading-relaxed text-[#1E1617]">
              <span className="font-semibold">Impact: </span>
              {note}
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleClose}
              className="rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-4 py-2 text-xs font-medium text-[#1E1617] hover:bg-[#F3E7CE] disabled:opacity-50"
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleConfirmClick()}
              className={`rounded-lg px-4 py-2 text-xs font-medium text-white disabled:opacity-60 ${
                variant === 'danger'
                  ? 'bg-[#B91C1C] hover:bg-[#991B1B]'
                  : variant === 'warning'
                  ? 'bg-[#B45309] hover:bg-[#92400E]'
                  : 'bg-[#8A112C] hover:bg-[#680C21]'
              }`}
            >
              {busy ? 'Processing...' : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
