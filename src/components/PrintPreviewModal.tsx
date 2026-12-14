import React, { useRef, useState } from 'react';
import { Download, Loader2, Printer, X } from 'lucide-react';
import { triggerIframePrint } from '../lib/printDocument.ts';
import { useMobileBackGuard } from '../hooks/useMobileBackGuard.ts';

interface PrintPreviewModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  html: string;
  onClose: () => void;
  onDownloadPdf?: () => Promise<void> | void;
  onPrintError?: (message: string) => void;
}

export const PrintPreviewModal: React.FC<PrintPreviewModalProps> = ({
  open,
  title,
  subtitle,
  html,
  onClose,
  onDownloadPdf,
  onPrintError,
}) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [printing, setPrinting] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  useMobileBackGuard(open, onClose, 400);

  if (!open) return null;

  const handlePrintNow = async () => {
    setPrinting(true);
    try {
      const win = iframeRef.current?.contentWindow;
      if (win) {
        win.focus();
        win.print();
      } else {
        await triggerIframePrint(html);
      }
    } catch (err) {
      onPrintError?.(
        err instanceof Error ? err.message : 'Gagal membuka dialog cetak browser.',
      );
    } finally {
      setPrinting(false);
    }
  };

  const handlePdf = async () => {
    if (!onDownloadPdf) return;
    setDownloadingPdf(true);
    try {
      await onDownloadPdf();
    } finally {
      setDownloadingPdf(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#102A56]/70 p-2 sm:p-4 backdrop-blur-xs">
      <div className="flex max-h-[95vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Modal Header */}
        <div className="flex flex-col gap-2.5 border-b border-[#E2E8F0] bg-gradient-to-r from-[#102A56] to-[#1D4ED8] px-4 py-3 sm:px-5 sm:py-3.5 text-white dark:border-slate-800">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1 pt-0.5">
              <h3 className="truncate text-sm sm:text-base font-bold text-white">{title}</h3>
              {subtitle && (
                <p className="truncate text-[11px] text-[#DBEAFE]">{subtitle}</p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="flex min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] shrink-0 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/25"
              aria-label="Tutup pratinjau cetak"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onDownloadPdf && (
              <button
                type="button"
                disabled={downloadingPdf}
                onClick={handlePdf}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/25 bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25 disabled:opacity-60"
              >
                {downloadingPdf ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span>Simpan PDF</span>
              </button>
            )}
            <button
              type="button"
              disabled={printing}
              onClick={handlePrintNow}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-white px-3.5 py-1.5 text-xs font-bold text-[#102A56] hover:bg-[#DBEAFE] disabled:opacity-60 shadow-xs"
            >
              {printing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB]" />
              ) : (
                <Printer className="h-3.5 w-3.5 text-[#2563EB]" />
              )}
              <span>Cetak Dokumen</span>
            </button>
          </div>
        </div>

        {/* WYSIWYG A4 Document Preview */}
        <div className="flex-1 overflow-auto bg-slate-200/80 p-3 sm:p-5 dark:bg-slate-950">
          <div className="mx-auto max-w-[900px] overflow-hidden rounded-xl border border-slate-300 bg-white shadow-lg">
            <iframe
              ref={iframeRef}
              title={title}
              srcDoc={html}
              className="h-[72vh] w-full border-0 bg-white"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
