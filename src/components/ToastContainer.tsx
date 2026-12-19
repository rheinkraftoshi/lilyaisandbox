import React from 'react';
import { CheckCircle2, Info, X, XCircle } from 'lucide-react';
import type { ToastItem } from '../types';

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-full max-w-sm flex-col gap-2"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="pointer-events-auto flex items-start gap-3 rounded-lg border border-[#293548] bg-[#0f172a] px-4 py-3 shadow-lg"
        >
          {toast.tone === 'success' && (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          )}
          {toast.tone === 'error' && (
            <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          )}
          {toast.tone === 'info' && (
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#8b5cf6]" />
          )}
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-[#f1f5f9]">{toast.title}</div>
            {toast.detail && (
              <div className="mt-0.5 truncate text-xs text-[#94a3b8]">{toast.detail}</div>
            )}
          </div>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss notification"
            className="rounded p-0.5 text-[#64748b] hover:text-[#f1f5f9]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
