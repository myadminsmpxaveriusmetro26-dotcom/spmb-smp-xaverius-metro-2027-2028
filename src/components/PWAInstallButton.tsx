import React, { useState } from 'react';
import { CheckCircle2, Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

interface PWAInstallButtonProps {
  compact?: boolean;
  onOpenInstallPage?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
  onOpenInstallPage,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return (
      <div
        className={`inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 font-semibold text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300 whitespace-nowrap shrink-0 ${
          compact ? 'w-full justify-center px-3 py-2 text-xs' : 'px-3.5 py-2 text-xs'
        }`}
      >
        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <span>Aplikasi Sudah Terpasang</span>
      </div>
    );
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => {
          void install();
        }}
        className={`inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] text-white font-semibold shadow-xs hover:opacity-95 transition-opacity whitespace-nowrap shrink-0 ${
          compact ? 'w-full px-3 py-2 text-xs' : 'px-4 py-2 text-sm'
        }`}
      >
        <Download className="h-4 w-4 text-[#DBEAFE]" />
        <span>INSTALL APLIKASI</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (onOpenInstallPage) onOpenInstallPage();
          else setShowGuide(true);
        }}
        className={`inline-flex items-center justify-center gap-2 rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 text-[#102A56] dark:text-slate-200 font-semibold hover:bg-[#DBEAFE]/40 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 ${
          compact ? 'w-full px-3 py-2 text-xs' : 'px-3.5 py-2 text-xs'
        }`}
      >
        <Smartphone className="h-4 w-4 text-[#2563EB] dark:text-[#60A5FA]" />
        <span>{isIOS ? 'INSTALL APLIKASI (iOS)' : 'INSTALL APLIKASI'}</span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#102A56]/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-[#E2E8F0] dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-[#102A56] dark:text-slate-100">
                  Pasang Aplikasi di Layar Utama
                </h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Akses cepat di HP Android, iPhone, dan Laptop
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                aria-label="Tutup panduan"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-sm text-slate-700 dark:text-slate-300">
              {isIOS ? (
                <ol className="list-decimal space-y-2 pl-5">
                  <li>
                    Buka halaman ini menggunakan browser <strong>Safari</strong> di iPhone atau iPad.
                  </li>
                  <li>
                    Ketuk tombol <strong>Bagikan (Share)</strong> di bilah bawah Safari.
                  </li>
                  <li>
                    Pilih <strong>Tambahkan ke Layar Utama (Add to Home Screen)</strong>, lalu ketuk{' '}
                    <strong>Tambah</strong>.
                  </li>
                </ol>
              ) : (
                <ol className="list-decimal space-y-2 pl-5">
                  <li>
                    Buka aplikasi ini melalui <strong>Google Chrome</strong> atau <strong>Microsoft Edge</strong>.
                  </li>
                  <li>
                    Ketuk ikon instal di bilah alamat (laptop) atau menu titik tiga lalu pilih{' '}
                    <strong>Tambahkan ke Layar Utama / Instal Aplikasi</strong>.
                  </li>
                  <li>
                    Seluruh data tetap tersimpan aman di database online pada semua perangkat.
                  </li>
                </ol>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] py-2.5 text-sm font-semibold text-white hover:opacity-95 transition-opacity"
            >
              Mengerti
            </button>
          </div>
        </div>
      )}
    </>
  );
};
