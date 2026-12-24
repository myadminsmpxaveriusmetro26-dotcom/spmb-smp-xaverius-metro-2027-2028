import React, { useEffect } from 'react';
import { Loader2, LogOut } from 'lucide-react';
import { useMobileBackGuard } from '../hooks/useMobileBackGuard.ts';

interface ExitConfirmDialogProps {
  open: boolean;
  loading?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export const ExitConfirmDialog: React.FC<ExitConfirmDialogProps> = ({
  open,
  loading = false,
  onCancel,
  onConfirm,
}) => {
  useMobileBackGuard(
    open,
    () => {
      if (!loading) onCancel();
    },
    500,
  );

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !loading) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, loading, onCancel]);

  if (!open) return null;

  return (
    <div
      className="no-print fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="exit-confirm-title"
      aria-describedby="exit-confirm-desc"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) {
          onCancel();
        }
      }}
    >
      <div className="w-full max-w-sm rounded-2xl border border-[#E2E8F0] bg-white p-6 text-center shadow-2xl sm:max-w-md sm:p-7 dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-red-600 ring-1 ring-red-100 dark:bg-red-950/60 dark:text-red-400 dark:ring-red-900/50">
          <LogOut className="h-7 w-7" aria-hidden="true" />
        </div>

        <h3
          id="exit-confirm-title"
          className="mt-4 text-lg font-bold leading-snug text-[#102A56] dark:text-slate-100"
        >
          Apakah Anda Yakin Ingin Keluar?
        </h3>

        <p
          id="exit-confirm-desc"
          className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400"
        >
          Anda akan meninggalkan halaman Dashboard Utama SPMB.
        </p>

        <div className="mt-6 grid grid-cols-2 gap-3">
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-300 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            TIDAK
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onConfirm}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-red-400 disabled:opacity-60"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>YA, KELUAR</span>
          </button>
        </div>
      </div>
    </div>
  );
};
