import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  Globe,
  Laptop,
  Monitor,
  Share,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Wifi,
  X,
} from 'lucide-react';
import type { PublicBranding } from '../lib/api.ts';
import { usePWAInstall, type PwaDeviceType } from '../hooks/usePWAInstall.ts';
import { SchoolLogo } from './SchoolLogo.tsx';

interface InstallAppViewProps {
  branding: PublicBranding;
  onToast: (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    description?: string,
  ) => void;
}

export const InstallAppView: React.FC<InstallAppViewProps> = ({
  branding,
  onToast,
}) => {
  const {
    isInstallable,
    isInstalled,
    installStatus,
    isIOS,
    deviceType,
    browserLabel,
    swReady,
    isSecure,
    install,
  } = usePWAInstall();

  const [activeTab, setActiveTab] = useState<PwaDeviceType>(deviceType);
  const [guideModalOpen, setGuideModalOpen] = useState(false);

  const handleInstallNow = async () => {
    if (isInstalled) {
      onToast(
        'info',
        'Aplikasi Sudah Terinstal',
        'Aplikasi sudah terpasang di perangkat Anda dan siap dibuka dari layar utama.',
      );
      return;
    }

    if (isInstallable) {
      const outcome = await install();
      if (outcome === 'accepted') {
        onToast(
          'success',
          'Aplikasi Berhasil Diinstal',
          `${branding.appName} kini terpasang di perangkat Anda.`,
        );
      } else if (outcome === 'dismissed') {
        onToast(
          'info',
          'Instalasi Dibatalkan',
          'Anda dapat memasangnya kapan saja melalui tombol Instal Sekarang.',
        );
      }
      return;
    }

    setActiveTab(deviceType);
    setGuideModalOpen(true);
  };

  const statusMeta =
    installStatus === 'installed'
      ? {
          label: 'Aplikasi sudah terinstal',
          description:
            'Aplikasi berjalan dalam mode standalone atau terdeteksi sudah terpasang pada perangkat ini.',
          badgeClass:
            'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300',
          dotClass: 'bg-emerald-500',
        }
      : installStatus === 'ready'
        ? {
            label: 'Siap diinstal',
            description:
              'Browser mendukung instalasi langsung. Klik tombol Instal Sekarang untuk memasang aplikasi ke perangkat.',
            badgeClass:
              'border-blue-200 bg-[#DBEAFE] text-[#102A56] dark:border-blue-900 dark:bg-blue-950/70 dark:text-blue-200',
            dotClass: 'bg-[#2563EB]',
          }
        : {
            label: 'Aplikasi belum terinstal',
            description: isIOS
              ? 'Pada iPhone/iPad, instalasi dilakukan lewat menu Share > Add to Home Screen di Safari.'
              : 'Ikuti panduan instalasi sesuai perangkat Anda pada tab panduan di bawah ini.',
            badgeClass:
              'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300',
            dotClass: 'bg-amber-500',
          };

  const detectedDeviceLabel =
    deviceType === 'ios'
      ? 'iPhone / iPad (iOS)'
      : deviceType === 'android'
        ? 'HP / Tablet Android'
        : 'Laptop / Komputer Desktop';

  return (
    <div className="space-y-6">
      {/* Hero & Dual-Device Showcase */}
      <section className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-gradient-to-br from-[#102A56] via-[#163B7A] to-[#2563EB] p-6 sm:p-8 text-white shadow-sm dark:border-slate-800">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-7 space-y-5">
            <div className="flex items-center gap-4">
              <SchoolLogo
                logoData={branding.logoData}
                schoolName={branding.schoolName}
                sizeClass="h-16 w-16"
              />
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#DBEAFE]">
                  {branding.schoolName} · Progressive Web App
                </p>
                <h2 className="mt-0.5 text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                  INSTAL APLIKASI
                </h2>
                <p className="text-xs sm:text-sm font-semibold text-[#93C5FD]">
                  {branding.appName}
                </p>
              </div>
            </div>

            <p className="max-w-2xl text-sm leading-relaxed text-slate-100/95">
              Pasang aplikasi {branding.appName} ({branding.schoolName}) pada perangkat Anda agar
              lebih mudah dan cepat diakses tanpa harus membuka alamat website melalui browser
              setiap kali digunakan.
            </p>

            {/* Real Status Indicators */}
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <span
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 font-semibold ${statusMeta.badgeClass}`}
              >
                <span className={`h-2 w-2 rounded-full ${statusMeta.dotClass}`} />
                <span>Status: {statusMeta.label}</span>
              </span>

              <span className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3 py-1.5 font-medium text-[#DBEAFE]">
                <Smartphone className="h-3.5 w-3.5" />
                <span>{detectedDeviceLabel}</span>
              </span>

              <span className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3 py-1.5 font-medium text-[#DBEAFE]">
                <Globe className="h-3.5 w-3.5" />
                <span>{browserLabel}</span>
              </span>
            </div>

            {/* Big Prominent CTA */}
            <div className="pt-1 flex flex-wrap items-center gap-3">
              {isInstalled ? (
                <div className="inline-flex items-center gap-3 rounded-2xl border border-emerald-300/60 bg-emerald-500/20 px-6 py-4 text-sm sm:text-base font-bold text-white shadow-sm">
                  <CheckCircle2 className="h-6 w-6 text-emerald-300" />
                  <span>APLIKASI SUDAH TERINSTAL</span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleInstallNow}
                  className="inline-flex min-h-[52px] items-center justify-center gap-3 rounded-2xl bg-white px-7 py-3.5 text-sm sm:text-base font-extrabold tracking-wide text-[#102A56] shadow-lg hover:bg-[#DBEAFE] active:scale-[0.99] transition-all"
                >
                  <Download className="h-5 w-5 text-[#2563EB]" />
                  <span>INSTAL SEKARANG</span>
                </button>
              )}

              {!isInstalled && (
                <button
                  type="button"
                  onClick={() => setGuideModalOpen(true)}
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-2xl border border-white/25 bg-white/10 px-4 py-3 text-xs sm:text-sm font-semibold text-white hover:bg-white/20 transition-colors"
                >
                  <span>Lihat Panduan Cepat</span>
                </button>
              )}
            </div>
          </div>

          {/* Dual Device Illustration (Laptop + Smartphone) */}
          <div className="lg:col-span-5 flex items-center justify-center">
            <div className="relative w-full max-w-sm py-2">
              {/* Laptop Mockup */}
              <div className="rounded-2xl border border-white/25 bg-[#0B1E40] p-3 shadow-2xl">
                <div className="flex items-center gap-1.5 pb-2">
                  <span className="h-2 w-2 rounded-full bg-red-400/80" />
                  <span className="h-2 w-2 rounded-full bg-amber-300/80" />
                  <span className="h-2 w-2 rounded-full bg-emerald-400/80" />
                  <span className="ml-2 truncate text-[10px] font-medium text-blue-200/80">
                    {branding.appName} — Standalone Desktop
                  </span>
                </div>
                <div className="rounded-xl bg-white p-3.5 text-slate-900">
                  <div className="flex items-center gap-2.5 border-b border-slate-100 pb-2.5">
                    <SchoolLogo
                      logoData={branding.logoData}
                      schoolName={branding.schoolName}
                      sizeClass="h-8 w-8"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-[10px] font-bold text-[#102A56]">
                        {branding.schoolName}
                      </p>
                      <p className="truncate text-[9px] text-[#2563EB] font-semibold">
                        Terhubung Database Online
                      </p>
                    </div>
                  </div>
                  <div className="mt-2.5 grid grid-cols-3 gap-1.5">
                    <div className="rounded-lg bg-[#EFF6FF] p-2">
                      <div className="h-1.5 w-8 rounded bg-[#2563EB]/40" />
                      <div className="mt-1.5 h-3 w-6 rounded bg-[#102A56]" />
                    </div>
                    <div className="rounded-lg bg-[#EFF6FF] p-2">
                      <div className="h-1.5 w-8 rounded bg-[#2563EB]/40" />
                      <div className="mt-1.5 h-3 w-6 rounded bg-[#2563EB]" />
                    </div>
                    <div className="rounded-lg bg-emerald-50 p-2">
                      <div className="h-1.5 w-8 rounded bg-emerald-500/40" />
                      <div className="mt-1.5 h-3 w-6 rounded bg-emerald-600" />
                    </div>
                  </div>
                </div>
              </div>

              {/* Overlapping Smartphone Mockup */}
              <div className="ml-auto -mt-12 mr-1 w-36 rounded-2xl border-2 border-white/40 bg-[#0B1E40] p-2 shadow-2xl relative z-10">
                <div className="mx-auto mb-1.5 h-1 w-8 rounded-full bg-white/30" />
                <div className="rounded-xl bg-white p-2.5 text-center text-slate-900">
                  <div className="flex justify-center">
                    <SchoolLogo
                      logoData={branding.logoData}
                      schoolName={branding.schoolName}
                      sizeClass="h-10 w-10"
                    />
                  </div>
                  <p className="mt-1.5 truncate text-[10px] font-bold text-[#102A56]">
                    SPMB Xavero
                  </p>
                  <p className="text-[8px] font-semibold text-emerald-700">
                    Ikon Layar Utama
                  </p>
                  <div className="mt-2 h-1.5 w-full rounded-full bg-[#DBEAFE]">
                    <div className="h-full w-3/4 rounded-full bg-[#2563EB]" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Real Browser & PWA Status Diagnostics */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#DBEAFE] text-[#102A56] dark:bg-blue-950 dark:text-[#60A5FA]">
              <Sparkles className="h-5 w-5" />
            </span>
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Status Deteksi Instalasi
              </p>
              <p className="text-sm font-bold text-[#102A56] dark:text-slate-100">
                {statusMeta.label}
              </p>
            </div>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            {statusMeta.description}
          </p>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
              <Wifi className="h-5 w-5" />
            </span>
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Service Worker & Cache
              </p>
              <p className="text-sm font-bold text-[#102A56] dark:text-slate-100">
                {swReady ? 'Aktif & Siap Offline Dasar' : 'Terdaftar di Browser'}
              </p>
            </div>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            Tampilan dan aset di-cache otomatis agar halaman dasar tetap dapat dibuka saat koneksi terputus, tanpa menyimpan data sensitif sembarangan di perangkat.
          </p>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#DBEAFE] text-[#2563EB] dark:bg-blue-950 dark:text-[#60A5FA]">
              <ShieldCheck className="h-5 w-5" />
            </span>
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Sinkronisasi & Keamanan
              </p>
              <p className="text-sm font-bold text-[#102A56] dark:text-slate-100">
                {isSecure ? 'Koneksi Aman (HTTPS / Secure)' : 'Konteks Lokal'}
              </p>
            </div>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            Seluruh data tersimpan permanen di database server yang sama antara HP dan laptop dengan satu akun pengguna.
          </p>
        </div>
      </section>

      {/* 3 Interactive Device Guide Tabs */}
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-[#E2E8F0] pb-4 dark:border-slate-800">
          <div>
            <h3 className="text-lg font-bold text-[#102A56] dark:text-slate-100">
              Panduan Instalasi Sesuai Perangkat
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Pilih jenis perangkat yang sedang Anda gunakan untuk melihat langkah pemasangan resmi
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('android')}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
                activeTab === 'android'
                  ? 'bg-gradient-to-r from-[#102A56] to-[#2563EB] text-white shadow-xs'
                  : 'border border-[#E2E8F0] bg-slate-50 text-slate-700 hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              <Smartphone className="h-4 w-4" />
              <span>Android</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('ios')}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
                activeTab === 'ios'
                  ? 'bg-gradient-to-r from-[#102A56] to-[#2563EB] text-white shadow-xs'
                  : 'border border-[#E2E8F0] bg-slate-50 text-slate-700 hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              <Share className="h-4 w-4" />
              <span>iPhone / iOS</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('desktop')}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
                activeTab === 'desktop'
                  ? 'bg-gradient-to-r from-[#102A56] to-[#2563EB] text-white shadow-xs'
                  : 'border border-[#E2E8F0] bg-slate-50 text-slate-700 hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              <Laptop className="h-4 w-4" />
              <span>Laptop / Komputer</span>
            </button>
          </div>
        </div>

        <div className="mt-5">
          {activeTab === 'android' && (
            <div className="rounded-xl border border-[#DBEAFE] bg-[#F8FAFC] p-5 dark:border-slate-800 dark:bg-slate-800/50">
              <h4 className="flex items-center gap-2 text-sm font-bold text-[#102A56] dark:text-blue-200">
                <Smartphone className="h-4 w-4 text-[#2563EB]" />
                <span>Langkah Instalasi di HP / Tablet Android (Google Chrome / Edge)</span>
              </h4>
              <ol className="mt-3 list-decimal space-y-2.5 pl-5 text-sm text-slate-700 dark:text-slate-300">
                <li>
                  Buka alamat website aplikasi melalui browser <strong>Google Chrome</strong> atau{' '}
                  <strong>Microsoft Edge</strong>.
                </li>
                <li>
                  Klik tombol <strong>INSTAL SEKARANG</strong> di atas jika browser menampilkan status{' '}
                  <em>Siap diinstal</em>, lalu pilih <strong>Instal</strong> pada pop-up konfirmasi.
                </li>
                <li>
                  Jika pop-up tidak muncul otomatis, ketuk menu titik tiga (<strong>⋮</strong>) di pojok kanan atas Chrome, lalu pilih{' '}
                  <strong>Tambahkan ke layar utama / Instal aplikasi</strong>.
                </li>
                <li>
                  Ikon resmi <strong>{branding.schoolName}</strong> akan muncul di layar utama HP Android dan terbuka penuh tanpa bilah alamat browser.
                </li>
              </ol>
            </div>
          )}

          {activeTab === 'ios' && (
            <div className="rounded-xl border border-[#DBEAFE] bg-[#F8FAFC] p-5 dark:border-slate-800 dark:bg-slate-800/50">
              <h4 className="flex items-center gap-2 text-sm font-bold text-[#102A56] dark:text-blue-200">
                <Share className="h-4 w-4 text-[#2563EB]" />
                <span>Langkah Instalasi di iPhone / iPad (Safari)</span>
              </h4>
              <ol className="mt-3 list-decimal space-y-2.5 pl-5 text-sm text-slate-700 dark:text-slate-300">
                <li>
                  Pastikan Anda membuka website ini menggunakan browser <strong>Safari</strong> bawaan iPhone/iPad.
                </li>
                <li>
                  Ketuk ikon <strong>Bagikan (Share)</strong> berbentuk kotak dengan panah ke atas di bilah navigasi Safari.
                </li>
                <li>
                  Gulir ke bawah lalu pilih <strong>Tambah ke Layar Utama (Add to Home Screen)</strong>.
                </li>
                <li>
                  Pastikan nama aplikasi sudah sesuai lalu ketuk <strong>Tambah (Add)</strong> di pojok kanan atas. Aplikasi siap dibuka langsung dari Home Screen iPhone Anda.
                </li>
              </ol>
            </div>
          )}

          {activeTab === 'desktop' && (
            <div className="rounded-xl border border-[#DBEAFE] bg-[#F8FAFC] p-5 dark:border-slate-800 dark:bg-slate-800/50">
              <h4 className="flex items-center gap-2 text-sm font-bold text-[#102A56] dark:text-blue-200">
                <Monitor className="h-4 w-4 text-[#2563EB]" />
                <span>Langkah Instalasi di Laptop / Komputer Windows (Chrome / Microsoft Edge)</span>
              </h4>
              <ol className="mt-3 list-decimal space-y-2.5 pl-5 text-sm text-slate-700 dark:text-slate-300">
                <li>
                  Buka aplikasi menggunakan <strong>Google Chrome</strong> atau{' '}
                  <strong>Microsoft Edge</strong> di laptop/komputer Anda.
                </li>
                <li>
                  Klik tombol <strong>INSTAL SEKARANG</strong> di atas, atau klik ikon{' '}
                  <strong>Instal Aplikasi</strong> (monitor dengan tanda panah bawah) di sisi kanan bilah alamat browser.
                </li>
                <li>
                  Klik <strong>Install</strong> pada dialog konfirmasi yang muncul.
                </li>
                <li>
                  Aplikasi akan terbuka dalam jendela desktop tersendiri (standalone) dan dapat disematkan ke Taskbar, Start Menu, atau Desktop.
                </li>
              </ol>
            </div>
          )}
        </div>
      </section>

      {/* Guided Modal for Browsers without Native Prompt */}
      {guideModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#102A56]/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <SchoolLogo
                  logoData={branding.logoData}
                  schoolName={branding.schoolName}
                  sizeClass="h-10 w-10"
                />
                <div>
                  <h3 className="text-base font-bold text-[#102A56] dark:text-slate-100">
                    Panduan Pasang Aplikasi
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {detectedDeviceLabel} · {browserLabel}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setGuideModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Tutup panduan"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-sm text-slate-700 dark:text-slate-300">
              {isIOS ? (
                <ol className="list-decimal space-y-2 pl-5">
                  <li>
                    Buka halaman ini di browser <strong>Safari</strong>.
                  </li>
                  <li>
                    Ketuk tombol <strong>Bagikan (Share)</strong> di bagian bawah layar.
                  </li>
                  <li>
                    Pilih <strong>Tambah ke Layar Utama (Add to Home Screen)</strong>, lalu ketuk{' '}
                    <strong>Tambah</strong>.
                  </li>
                </ol>
              ) : (
                <ol className="list-decimal space-y-2 pl-5">
                  <li>
                    Buka halaman ini lewat <strong>Google Chrome</strong> atau{' '}
                    <strong>Microsoft Edge</strong>.
                  </li>
                  <li>
                    Buka menu browser (ikon titik tiga di kanan atas) atau ikon instal di bilah alamat, lalu pilih{' '}
                    <strong>Instal Aplikasi / Tambahkan ke Layar Utama</strong>.
                  </li>
                  <li>
                    Setelah terpasang, status di halaman ini otomatis berubah menjadi{' '}
                    <strong>Aplikasi sudah terinstal</strong>.
                  </li>
                </ol>
              )}
            </div>

            <button
              type="button"
              onClick={() => setGuideModalOpen(false)}
              className="mt-5 w-full rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] py-2.5 text-sm font-semibold text-white hover:opacity-95"
            >
              Mengerti
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
