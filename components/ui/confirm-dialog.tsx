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
      className="oriva-modal-overlay fixed inset-0 z-[90] flex items-center justify-center bg-[#282321]/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) handleClose();
      }}
    >
      <div className="oriva-modal-panel w-full max-w-md overflow-hidden rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] shadow-[0_16px_40px_rgba(40,35,33,0.16)]">
        <div
          className={`h-1 w-full ${
            variant === 'danger'
              ? 'bg-[#9B2C2C]'
              : variant === 'warning'
              ? 'bg-[#C5A36B]'
              : 'bg-[#571C2C]'
          }`}
        />
        <div className="space-y-4 p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div
                className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                  variant === 'danger'
                    ? 'bg-[#FBF2F1] text-[#9B2C2C]'
                    : variant === 'warning'
                    ? 'bg-[#FAF4E8] text-[#8A5618]'
                    : 'bg-[#F8F4ED] text-[#571C2C]'
                }`}
              >
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h2
                  id="confirm-dialog-title"
                  className="font-display text-lg font-semibold text-[#282321]"
                >
                  {title}
                </h2>
                <p className="text-sm leading-relaxed text-[#665E59]">{description}</p>
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleClose}
              aria-label="Close confirmation dialog"
              className="rounded-lg p-1.5 text-[#665E59] hover:bg-[#EEE7DD] hover:text-[#282321] disabled:opacity-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {note && (
            <div className="rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] px-3.5 py-2.5 text-xs leading-relaxed text-[#282321]">
              <span className="font-semibold">Impact: </span>
              {note}
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2.5 pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleClose}
              className="rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-4 py-2 text-xs font-medium text-[#282321] hover:bg-[#EEE7DD] disabled:opacity-50"
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleConfirmClick()}
              className={`rounded-lg px-4 py-2 text-xs font-medium text-[#FFFCF7] shadow-xs disabled:opacity-60 ${
                variant === 'danger'
                  ? 'bg-[#9B2C2C] hover:bg-[#7D2020]'
                  : variant === 'warning'
                  ? 'bg-[#8A5618] hover:bg-[#704512]'
                  : 'bg-[#571C2C] hover:bg-[#38121F]'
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
