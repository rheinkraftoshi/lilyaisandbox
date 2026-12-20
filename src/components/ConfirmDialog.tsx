import React, { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import type { ConfirmState } from '../types';

interface ConfirmDialogProps {
  state: ConfirmState | null;
  onClose: () => void;
}

export function ConfirmDialog({ state, onClose }: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!state) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [state, busy, onClose]);

  if (!state) return null;

  const handleConfirm = async () => {
    setBusy(true);
    try {
      await state.onConfirm();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="w-full max-w-md rounded-xl border border-white/[0.12] bg-[#12141a] p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div
              className={`mt-0.5 rounded-lg border p-2 ${
                state.destructive
                  ? 'border-red-500/30 bg-red-950/30 text-red-400'
                  : 'border-amber-500/30 bg-amber-950/30 text-amber-400'
              }`}
            >
              <AlertTriangle className="h-4 w-4" />
            </div>
            <div>
              <h2 id="confirm-dialog-title" className="text-base font-semibold text-[#f4f4f5]">
                {state.title}
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-[#a1a1aa]">
                {state.description}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close confirmation"
            className="rounded-md p-1 text-[#71717a] hover:bg-[#181b23] hover:text-[#f4f4f5]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-6 flex items-center justify-end gap-3 border-t border-white/[0.08] pt-4">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-lg border border-white/[0.12] bg-transparent px-4 py-2 text-xs font-medium text-[#f4f4f5] hover:bg-[#181b23] whitespace-nowrap shrink-0"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={busy}
            className={`rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50 ${
              state.destructive
                ? 'bg-red-600 text-white hover:bg-red-500'
                : 'bg-[#f4f4f5] text-[#0a0b0e] hover:bg-white'
            }`}
          >
            {busy ? 'Processing...' : state.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
