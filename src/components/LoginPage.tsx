import React, { useEffect, useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import {
  ArrowRight,
  Award,
  CalendarRange,
  ChevronRight,
  ClipboardList,
  Download,
  Eye,
  EyeOff,
  FileCheck2,
  GraduationCap,
  KeyRound,
  Loader2,
  Lock,
  MapPin,
  Moon,
  Phone,
  Printer,
  Search,
  ShieldCheck,
  Sun,
  User,
  Users,
  X,
} from 'lucide-react';
import { auth, googleAuthProvider } from '../lib/firebase.ts';
import {
  apiFetch,
  setAuthToken,
  type AuthUser,
  type PublicBranding,
} from '../lib/api.ts';
import { SchoolLogo } from './SchoolLogo.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import { StudentTpaPortalModal } from './StudentTpaPortalModal.tsx';
import { useMobileBackGuard } from '../hooks/useMobileBackGuard.ts';

interface LoginPageProps {
  branding: PublicBranding;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onLoginSuccess: (user: AuthUser) => void;
  onToast: (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    description?: string,
  ) => void;
}

interface PublicAdmissionStatusResponse {
  registrationNumber: string;
  fullName: string;
  originSchoolName: string;
  academicYearCode: string;
  academicYearName: string;
  registrationPath: string;
  currentStatus: string;
  fileReturnStatus: string;
  interviewStatus: string;
  interviewDate: string | null;
  interviewTime: string | null;
  interviewNotes: string | null;
  tpaAttendanceStatus: string;
  publishedTpaResult: {
    announcementNumber: string;
    announcementDate: string;
    resultStatus: string;
    score: number | null;
  } | null;
}

export const LoginPage: React.FC<LoginPageProps> = ({
  branding,
  darkMode,
  onToggleDarkMode,
  onLoginSuccess,
  onToast,
}) => {
  const [needsAdminSetup, setNeedsAdminSetup] = useState<boolean>(false);
  const [checkingStatus, setCheckingStatus] = useState<boolean>(true);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [backupDownloading, setBackupDownloading] = useState(false);
  const [backupDownloadedInfo, setBackupDownloadedInfo] = useState<{
    fileName: string;
    sizeBytes: number;
  } | null>(null);

  const [setupFullName, setSetupFullName] = useState('');
  const [setupEmail, setSetupEmail] = useState('');
  const [setupUsername, setSetupUsername] = useState('');
  const [setupPassword, setSetupPassword] = useState('');

  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotIdentifier, setForgotIdentifier] = useState('');
  const [forgotReason, setForgotReason] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotMessage, setForgotMessage] = useState<string | null>(null);

  // Student Access Portal modals
  const [tpaPortalOpen, setTpaPortalOpen] = useState(false);
  const [statusModalOpen, setStatusModalOpen] = useState(false);

  // Public Admission Status lookup state
  const [statusRegInput, setStatusRegInput] = useState('');
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusResult, setStatusResult] =
    useState<PublicAdmissionStatusResponse | null>(null);

  useMobileBackGuard(forgotOpen, () => setForgotOpen(false), 300);
  useMobileBackGuard(statusModalOpen, () => setStatusModalOpen(false), 300);

  useEffect(() => {
    let active = true;
    apiFetch<{ needsAdminSetup: boolean }>('/api/auth/bootstrap-status')
      .then((res) => {
        if (active) setNeedsAdminSetup(res.needsAdminSetup);
      })
      .catch(() => {
        if (active) setNeedsAdminSetup(false);
      })
      .finally(() => {
        if (active) setCheckingStatus(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      onToast('warning', 'Lengkapi Data Login', 'Masukkan username dan password Anda.');
      return;
    }

    setSubmitting(true);
    try {
      const data = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), password }),
      });
      setAuthToken(data.token);
      onToast('success', 'Berhasil Masuk', `Selamat datang, ${data.user.fullName}.`);
      onLoginSuccess(data.user);
    } catch (err) {
      onToast(
        'error',
        'Login Gagal',
        err instanceof Error ? err.message : 'Periksa kembali username dan password.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrapAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const data = await apiFetch<{ token: string; user: AuthUser }>(
        '/api/auth/bootstrap-admin',
        {
          method: 'POST',
          body: JSON.stringify({
            fullName: setupFullName,
            email: setupEmail,
            username: setupUsername,
            password: setupPassword,
          }),
        },
      );
      setAuthToken(data.token);
      onToast(
        'success',
        'Akun Administrator Aktif',
        `Selamat datang, ${data.user.fullName}. Sistem siap digunakan.`,
      );
      onLoginSuccess(data.user);
    } catch (err) {
      onToast(
        'error',
        'Aktivasi Gagal',
        err instanceof Error ? err.message : 'Periksa kembali data aktivasi.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleLogin = async () => {
    setGoogleLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await cred.user.getIdToken();
      setAuthToken(idToken);
      const data = await apiFetch<{ user: AuthUser }>('/api/auth/firebase-sync', {
        method: 'POST',
      });
      onToast('success', 'Berhasil Masuk dengan Google', `Selamat datang, ${data.user.fullName}.`);
      onLoginSuccess(data.user);
    } catch (err) {
      setAuthToken(null);
      onToast(
        'error',
        'Autentikasi Google Gagal',
        err instanceof Error ? err.message : 'Tidak dapat menyelesaikan login Google.',
      );
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleDownloadBackupCopy = async () => {
    setBackupDownloading(true);
    try {
      let idToken: string | null = null;
      const currentUser = auth.currentUser;
      if (
        currentUser &&
        currentUser.email?.toLowerCase() === 'thomasanggian94@gmail.com'
      ) {
        idToken = await currentUser.getIdToken(true);
      } else {
        const cred = await signInWithPopup(auth, googleAuthProvider);
        idToken = await cred.user.getIdToken(true);
      }

      const response = await fetch('/api/recovery/download-backup', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });

      if (!response.ok) {
        let message = 'Gagal mengunduh salinan backup.';
        try {
          const payload = (await response.json()) as { error?: string };
          if (payload.error) message = payload.error;
        } catch {
          // ignore non-json error body
        }
        throw new Error(message);
      }

      const blob = await response.blob();
      const fileName = 'spmb-backup-before-master-upgrade-copy.json';
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1500);

      setBackupDownloadedInfo({ fileName, sizeBytes: blob.size });
      onToast(
        'success',
        'Salinan Backup Diunduh',
        `${fileName} (${blob.size.toLocaleString('id-ID')} byte) berhasil diunduh ke perangkat Anda.`,
      );
    } catch (err) {
      onToast(
        'error',
        'Gagal Mengunduh Backup',
        err instanceof Error ? err.message : 'Verifikasi Google diperlukan untuk mengunduh backup.',
      );
    } finally {
      setBackupDownloading(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forgotIdentifier.trim()) return;
    setForgotLoading(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({
          identifier: forgotIdentifier.trim(),
          reason: forgotReason.trim(),
        }),
      });
      setForgotMessage(res.message);
      onToast('info', 'Permintaan Terkirim', 'Permintaan reset password diteruskan ke Administrator.');
    } catch (err) {
      onToast(
        'error',
        'Gagal Mengirim Permintaan',
        err instanceof Error ? err.message : 'Silakan coba lagi.',
      );
    } finally {
      setForgotLoading(false);
    }
  };

  const handleStatusLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = statusRegInput.trim();
    if (!trimmed) {
      onToast(
        'warning',
        'Nomor Pendaftaran Kosong',
        'Masukkan Nomor Pendaftaran Anda untuk memeriksa status.',
      );
      return;
    }
    setStatusLoading(true);
    setStatusError(null);
    try {
      const data = await apiFetch<PublicAdmissionStatusResponse>(
        '/api/public/admission-status',
        {
          method: 'POST',
          body: JSON.stringify({ registrationNumber: trimmed }),
        },
      );
      setStatusResult(data);
    } catch (err) {
      setStatusResult(null);
      setStatusError(
        err instanceof Error
          ? err.message
          : 'Nomor pendaftaran tidak ditemukan dalam data SPMB.',
      );
    } finally {
      setStatusLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F7FC] dark:bg-[#081226] flex flex-col lg:flex-row">
      {/* Left Architectural Institutional Showcase - Navy/Royal Blue & Gold Accents */}
      <div className="relative hidden lg:flex lg:w-[54%] xl:w-[56%] flex-col justify-between overflow-hidden bg-[#102A56] px-10 py-8 xl:px-12 xl:py-10 text-white">
        <img
          src="/src/assets/images/school_campus_editorial_1795609902798.jpg"
          alt="Lingkungan Sekolah SMP Xaverius Metro"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover object-right opacity-15 mix-blend-luminosity"
        />
        <div className="absolute inset-0 bg-gradient-to-br from-[#102A56]/95 via-[#173B7A]/92 to-[#0B1E40]/98" />
        <div className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-[#2563EB]/25 blur-3xl" />
        <div className="pointer-events-none absolute -left-24 bottom-16 h-72 w-72 rounded-full bg-amber-400/10 blur-3xl" />
        <svg
          className="pointer-events-none absolute right-0 top-0 h-64 w-64 text-amber-400/25"
          viewBox="0 0 200 200"
          fill="none"
          aria-hidden="true"
        >
          <path d="M40 0 C120 30 170 80 200 160" stroke="currentColor" strokeWidth="2.5" />
        </svg>

        {/* Top Branding */}
        <div className="relative z-10 flex items-center gap-4">
          <div className="rounded-2xl bg-white/10 p-1.5 ring-1 ring-white/20 backdrop-blur-xs">
            <SchoolLogo
              logoData={branding.logoData}
              schoolName={branding.schoolName}
              sizeClass="h-14 w-14"
            />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-slate-200">
              {branding.schoolName}
            </p>
            <h1 className="text-xl xl:text-2xl font-bold tracking-tight text-white">
              {branding.appName}
            </h1>
            <p className="text-xs font-semibold text-[#FACC15]">
              {branding.tagline}
            </p>
          </div>
        </div>

        {/* Center Hero Headline + Artwork */}
        <div className="relative z-10 my-auto py-6 space-y-5 max-w-2xl">
          <div className="h-0.5 w-16 bg-gradient-to-r from-[#FACC15] to-transparent" />
          <h2 className="text-3xl xl:text-[38px] font-bold leading-[1.15] tracking-tight text-white [text-wrap:balance]">
            Administrasi Penerimaan Murid Baru yang Terstruktur,{' '}
            <span className="text-[#FACC15]">Akurat</span>, dan{' '}
            <span className="text-[#FACC15]">Berkelanjutan.</span>
          </h2>
          <p className="max-w-xl text-sm leading-relaxed text-slate-200/90">
            Pantau alur pendaftaran Online dan Offline, pengembalian berkas, jadwal wawancara, konfirmasi pembayaran awal, hingga pelaksanaan TPA dalam satu portal terpadu.
          </p>

          {/* Academic Portal Artwork */}
          <div className="relative overflow-hidden rounded-2xl border border-white/15 bg-[#0B1E40]/50 shadow-2xl">
            <img
              src="/src/assets/images/spmb_students_hero_1795854609550.jpg"
              alt="Calon Murid SMP Xaverius Metro dalam Portal Pendidikan Modern"
              className="h-44 xl:h-52 w-full object-cover object-center"
            />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0B1E40]/85 via-transparent to-transparent" />
            <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between text-[11px] font-medium text-blue-100">
              <span className="inline-flex items-center gap-1.5">
                <GraduationCap className="h-4 w-4 text-[#FACC15]" />
                <span>Portal Resmi SPMB & Seleksi Tes Potensi Akademik</span>
              </span>
              <span className="rounded-md border border-amber-400/40 bg-amber-400/15 px-2 py-0.5 font-semibold text-[#FDE68A]">
                Terintegrasi
              </span>
            </div>
          </div>

          {/* 3-Column Feature Strip */}
          <div className="grid grid-cols-3 gap-3 rounded-2xl border border-white/15 bg-white/[0.06] p-4 backdrop-blur-xs">
            <div className="flex items-start gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-400/40 bg-amber-400/10 text-[#FACC15]">
                <CalendarRange className="h-4 w-4" />
              </div>
              <div>
                <p className="text-xs font-bold text-white">Multi-Tahun</p>
                <p className="mt-0.5 text-[11px] leading-snug text-slate-300">
                  Arsip aman lintas angkatan
                </p>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-400/40 bg-amber-400/10 text-[#FACC15]">
                <Users className="h-4 w-4" />
              </div>
              <div>
                <p className="text-xs font-bold text-white">Tracking Terpadu</p>
                <p className="mt-0.5 text-[11px] leading-snug text-slate-300">
                  Berkas, wawancara & pembayaran
                </p>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-400/40 bg-amber-400/10 text-[#FACC15]">
                <Printer className="h-4 w-4" />
              </div>
              <div>
                <p className="text-xs font-bold text-white">Siap Cetak</p>
                <p className="mt-0.5 text-[11px] leading-snug text-slate-300">
                  Ekspor Excel, PDF & Formulir
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Footer School Address & Phone */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-4 border-t border-white/15 pt-4 text-xs text-slate-200/90">
          <span className="inline-flex items-center gap-2">
            <MapPin className="h-4 w-4 shrink-0 text-[#FACC15]" />
            <span>{branding.address}</span>
          </span>
          <span className="inline-flex items-center gap-2 font-mono">
            <Phone className="h-4 w-4 shrink-0 text-[#FACC15]" />
            <span>{branding.phone}</span>
          </span>
        </div>
      </div>

      {/* Right Authentication & Student Portal Panel */}
      <div className="flex flex-1 flex-col justify-between p-4 sm:p-6 lg:p-8 xl:p-10">
        {/* Top Bar */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 lg:hidden">
            <SchoolLogo
              logoData={branding.logoData}
              schoolName={branding.schoolName}
              sizeClass="h-10 w-10"
            />
            <div>
              <p className="text-[11px] font-semibold text-[#2563EB] dark:text-[#60A5FA]">
                {branding.schoolName}
              </p>
              <p className="text-sm font-bold text-[#102A56] dark:text-slate-100">
                {branding.appName}
              </p>
            </div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white text-[#102A56] hover:bg-[#DBEAFE]/40 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              aria-label="Ubah mode tampilan"
              title={darkMode ? 'Beralih ke Light Mode' : 'Beralih ke Dark Mode'}
            >
              {darkMode ? <Sun className="h-4 w-4 text-[#60A5FA]" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Compact Branded Summary Card */}
        <div className="mt-4 overflow-hidden rounded-2xl bg-gradient-to-r from-[#102A56] via-[#173B7A] to-[#0B1E40] p-4 text-white shadow-sm lg:hidden">
          <div className="flex items-center gap-3">
            <img
              src="/src/assets/images/spmb_students_hero_1795854609550.jpg"
              alt="SPMB SMP Xaverius Metro"
              className="h-16 w-20 shrink-0 rounded-xl object-cover border border-white/20"
            />
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-[#FACC15]">{branding.tagline}</p>
              <p className="mt-0.5 text-sm font-bold leading-snug">
                Portal Administrasi & Tes Potensi Akademik (TPA) SPMB
              </p>
            </div>
          </div>
        </div>

        {/* Center Cards Column */}
        <div className="mx-auto my-5 lg:my-auto w-full max-w-md space-y-4">
          {/* Card 1: LOGIN ADMINISTRATOR */}
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-3.5 border-b border-slate-100 pb-4 dark:border-slate-800">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] dark:border-blue-900 dark:bg-blue-950/60 dark:text-[#60A5FA]">
                <ShieldCheck className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-bold tracking-tight text-[#102A56] dark:text-slate-100">
                  {needsAdminSetup
                    ? 'AKTIVASI ADMINISTRATOR AWAL'
                    : 'LOGIN ADMINISTRATOR'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {needsAdminSetup
                    ? 'Pengaturan akun utama pengelola SPMB'
                    : 'Masuk untuk mengelola sistem SPMB'}
                </p>
              </div>
            </div>

            {checkingStatus ? (
              <div className="flex flex-col items-center justify-center py-10 text-slate-500">
                <Loader2 className="h-7 w-7 animate-spin text-[#2563EB] dark:text-[#60A5FA]" />
                <p className="mt-3 text-sm">Memeriksa kesiapan sistem...</p>
              </div>
            ) : needsAdminSetup ? (
              <form onSubmit={handleBootstrapAdmin} className="mt-5 space-y-3.5">
                <div className="rounded-xl border border-[#DBEAFE] bg-[#DBEAFE]/40 p-3 text-xs text-[#102A56] dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200">
                  <p className="font-semibold">Pengaturan Pertama Kali</p>
                  <p className="mt-0.5 leading-relaxed">
                    Belum ada akun Administrator terdaftar. Buat akun Administrator utama atau masuk langsung dengan Akun Google sekolah Anda.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Nama Lengkap Administrator
                  </label>
                  <input
                    type="text"
                    required
                    value={setupFullName}
                    onChange={(e) => setSetupFullName(e.target.value)}
                    placeholder="Contoh: Thomas Anggian"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50/60 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Email Sekolah / Pribadi
                  </label>
                  <input
                    type="email"
                    required
                    value={setupEmail}
                    onChange={(e) => setSetupEmail(e.target.value)}
                    placeholder="admin@smpxaveriusmetro.sch.id"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50/60 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Username Login
                  </label>
                  <input
                    type="text"
                    required
                    value={setupUsername}
                    onChange={(e) => setSetupUsername(e.target.value)}
                    placeholder="admin"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50/60 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Password (Minimal 6 Karakter)
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={setupPassword}
                      onChange={(e) => setSetupPassword(e.target.value)}
                      placeholder="Buat password yang kuat"
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50/60 px-3.5 py-2.5 pr-11 text-sm text-slate-900 focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] py-2.5 text-sm font-semibold text-white shadow-xs hover:opacity-95 disabled:opacity-60 transition-opacity"
                >
                  {submitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="h-4 w-4 text-[#DBEAFE]" />
                  )}
                  <span>Aktifkan & Masuk sebagai Administrator</span>
                </button>
              </form>
            ) : (
              <form onSubmit={handleLogin} className="mt-4 space-y-3.5">
                <div>
                  <label
                    htmlFor="login-username"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Username atau Email
                  </label>
                  <div className="relative">
                    <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="login-username"
                      type="text"
                      autoComplete="username"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Masukkan username atau email"
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50/70 py-2.5 pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="login-password"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      Password
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setForgotMessage(null);
                        setForgotOpen(true);
                      }}
                      className="text-xs font-medium text-[#2563EB] hover:underline dark:text-[#60A5FA]"
                    >
                      Lupa Password?
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Masukkan password"
                      className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50/70 py-2.5 pl-10 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#1D4ED8] py-2.5 text-sm font-semibold text-white shadow-xs hover:opacity-95 disabled:opacity-60 transition-opacity"
                >
                  {submitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ArrowRight className="h-4 w-4 text-[#DBEAFE]" />
                  )}
                  <span>Login ke Sistem</span>
                </button>
              </form>
            )}

            {!checkingStatus && (
              <div className="mt-4">
                <div className="relative flex items-center py-1.5">
                  <div className="flex-grow border-t border-[#E2E8F0] dark:border-slate-800" />
                  <span className="mx-3 shrink text-xs text-slate-400">atau masuk dengan</span>
                  <div className="flex-grow border-t border-[#E2E8F0] dark:border-slate-800" />
                </div>

                <button
                  type="button"
                  disabled={googleLoading}
                  onClick={handleGoogleLogin}
                  className="mt-1.5 flex w-full items-center justify-center gap-2.5 rounded-xl border border-[#E2E8F0] bg-white py-2.5 text-sm font-semibold text-[#102A56] hover:bg-[#EFF6FF] disabled:opacity-60 transition-colors dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  {googleLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <svg className="h-4 w-4" viewBox="0 0 24 24">
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                      />
                    </svg>
                  )}
                  <span>Masuk dengan Akun Google</span>
                </button>

                <div className="mt-3.5 rounded-xl border border-amber-200/80 bg-amber-50/70 p-3 dark:border-amber-900/50 dark:bg-amber-950/30">
                  <p className="text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                    Pengamanan Salinan Backup Data SPMB
                  </p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-amber-800/90 dark:text-amber-300/90">
                    Unduh salinan identik <span className="font-mono font-medium">spmb-backup-before-master-upgrade-copy.json</span> (verifikasi akun Google pemilik). File asli di server tetap utuh.
                  </p>
                  <button
                    type="button"
                    disabled={backupDownloading}
                    onClick={handleDownloadBackupCopy}
                    className="mt-2.5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs font-semibold text-amber-950 shadow-2xs transition-colors hover:bg-amber-100/60 disabled:opacity-60 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200 dark:hover:bg-amber-950/60"
                  >
                    {backupDownloading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Download className="h-4 w-4" />
                    )}
                    <span>
                      {backupDownloading
                        ? 'Memverifikasi & Menyiapkan Unduhan...'
                        : 'Unduh Salinan Backup Data (.json)'}
                    </span>
                  </button>
                  {backupDownloadedInfo && (
                    <p className="mt-2 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                      Tersimpan: {backupDownloadedInfo.fileName} ({backupDownloadedInfo.sizeBytes.toLocaleString('id-ID')} byte)
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Card 2: AKSES CALON SISWA */}
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-3.5 pb-3.5 border-b border-slate-100 dark:border-slate-800">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-400">
                <GraduationCap className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-sm sm:text-base font-bold tracking-tight text-emerald-700 dark:text-emerald-400">
                  AKSES CALON SISWA
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Pilih layanan yang ingin Anda akses
                </p>
              </div>
            </div>

            <div className="mt-3.5 space-y-2.5">
              {/* 1. Pendaftaran SPMB */}
              <a
                href="https://smpxaveriusmetro.sch.id/spmb-2027/"
                target="_blank"
                rel="noopener noreferrer"
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF]/75 px-3.5 py-2.5 text-left transition-colors hover:bg-[#DBEAFE] dark:border-blue-900/60 dark:bg-blue-950/30 dark:hover:bg-blue-950/60"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-[#2563EB] shadow-2xs dark:bg-slate-800 dark:text-blue-400">
                    <ClipboardList className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#102A56] dark:text-white">
                      Pendaftaran SPMB
                    </p>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      Portal resmi pendaftaran murid baru SMP Xaverius Metro
                    </p>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-[#2563EB] dark:text-blue-400" />
              </a>

              {/* 2. Tes Potensi Akademik (TPA) */}
              <button
                type="button"
                onClick={() => setTpaPortalOpen(true)}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/75 px-3.5 py-2.5 text-left transition-colors hover:bg-amber-100/80 dark:border-amber-900/60 dark:bg-amber-950/30 dark:hover:bg-amber-950/50"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-amber-600 shadow-2xs dark:bg-slate-800 dark:text-amber-400">
                    <Award className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#102A56] dark:text-white">
                      Tes Potensi Akademik (TPA)
                    </p>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      Kerjakan tes menggunakan nomor pendaftaran SPMB
                    </p>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              </button>

              {/* 3. Lihat Informasi Hasil / Status SPMB */}
              <button
                type="button"
                onClick={() => {
                  setStatusError(null);
                  setStatusResult(null);
                  setStatusModalOpen(true);
                }}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/75 px-3.5 py-2.5 text-left transition-colors hover:bg-emerald-100/80 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:hover:bg-emerald-950/50"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-emerald-700 shadow-2xs dark:bg-slate-800 dark:text-emerald-400">
                    <FileCheck2 className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#102A56] dark:text-white">
                      Lihat Informasi Hasil / Status SPMB
                    </p>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      Cek status berkas, wawancara & pengumuman resmi TPA
                    </p>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="text-center text-xs text-slate-500 dark:text-slate-400">
          2026 · SMP Xaverius Metro · SPMB SMP XAVERIUS METRO
        </div>
      </div>

      {/* Modal 2: Portal Tes Potensi Akademik (TPA) */}
      <StudentTpaPortalModal
        open={tpaPortalOpen}
        branding={branding}
        onClose={() => setTpaPortalOpen(false)}
        onToast={onToast}
      />

      {/* Modal 3: Lihat Informasi Hasil / Status SPMB */}
      {statusModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#102A56]/60 p-3 sm:p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] bg-gradient-to-r from-[#102A56] to-[#1D4ED8] px-5 py-4 text-white dark:border-slate-800">
              <div className="flex items-center gap-3">
                <SchoolLogo
                  logoData={branding.logoData}
                  schoolName={branding.schoolName}
                  sizeClass="h-10 w-10"
                />
                <div>
                  <p className="text-[11px] font-semibold text-[#DBEAFE]">{branding.schoolName}</p>
                  <h3 className="text-base font-bold text-white">
                    Cek Status & Pengumuman Hasil SPMB
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setStatusModalOpen(false)}
                className="flex min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/25"
                aria-label="Tutup cek status"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <form onSubmit={handleStatusLookup} className="space-y-2.5">
                <label
                  htmlFor="public-status-reg"
                  className="block text-xs font-bold text-[#102A56] dark:text-slate-200"
                >
                  Masukkan Nomor Pendaftaran SPMB
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="public-status-reg"
                      type="text"
                      value={statusRegInput}
                      onChange={(e) => setStatusRegInput(e.target.value)}
                      placeholder="Contoh: SPMB-2627-001"
                      className="w-full rounded-xl border border-[#CBD5E1] bg-slate-50 py-2.5 pl-10 pr-4 font-mono text-sm font-semibold uppercase text-[#102A56] placeholder:normal-case placeholder:font-sans focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={statusLoading}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2 text-xs font-bold text-white hover:opacity-95 disabled:opacity-60"
                  >
                    {statusLoading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Search className="h-4 w-4" />
                    )}
                    <span>Periksa Status</span>
                  </button>
                </div>
              </form>

              {statusError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
                  {statusError}
                </div>
              )}

              {statusResult && (
                <div className="space-y-3 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-xs dark:border-slate-700 dark:bg-slate-800/60">
                  <div className="border-b border-slate-200 pb-3 dark:border-slate-700">
                    <p className="font-mono text-[11px] font-bold text-[#2563EB] dark:text-blue-300">
                      {statusResult.registrationNumber} · TA {statusResult.academicYearCode}
                    </p>
                    <p className="mt-0.5 text-base font-bold text-[#102A56] dark:text-white">
                      {statusResult.fullName}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {statusResult.originSchoolName} · Jalur {statusResult.registrationPath}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div className="rounded-xl bg-white p-3 dark:bg-slate-900">
                      <span className="block text-[10px] font-semibold text-slate-500">
                        Status Penerimaan
                      </span>
                      <strong className="text-xs text-[#102A56] dark:text-white">
                        {statusResult.currentStatus}
                      </strong>
                    </div>
                    <div className="rounded-xl bg-white p-3 dark:bg-slate-900">
                      <span className="block text-[10px] font-semibold text-slate-500">
                        Pengembalian Berkas
                      </span>
                      <strong className="text-xs text-slate-800 dark:text-slate-200">
                        {statusResult.fileReturnStatus}
                      </strong>
                    </div>
                    <div className="rounded-xl bg-white p-3 dark:bg-slate-900">
                      <span className="block text-[10px] font-semibold text-slate-500">
                        Jadwal & Status Wawancara
                      </span>
                      <strong className="text-xs text-slate-800 dark:text-slate-200">
                        {statusResult.interviewStatus}
                      </strong>
                      {statusResult.interviewDate || statusResult.interviewTime ? (
                        <div className="mt-1 space-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                          {statusResult.interviewDate && (
                            <p>
                              Tanggal:{' '}
                              <span className="font-mono font-semibold text-[#102A56] dark:text-blue-300">
                                {statusResult.interviewDate}
                              </span>
                            </p>
                          )}
                          {statusResult.interviewTime && (
                            <p>
                              Jam:{' '}
                              <span className="font-mono font-semibold text-[#102A56] dark:text-blue-300">
                                {statusResult.interviewTime}
                              </span>
                            </p>
                          )}
                        </div>
                      ) : (
                        <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                          Jadwal wawancara belum ditentukan
                        </p>
                      )}
                      {statusResult.interviewNotes && (
                        <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                          Catatan: {statusResult.interviewNotes}
                        </p>
                      )}
                    </div>
                    <div className="rounded-xl bg-white p-3 dark:bg-slate-900">
                      <span className="block text-[10px] font-semibold text-slate-500">
                        Keikutsertaan TPA
                      </span>
                      <strong className="text-xs text-slate-800 dark:text-slate-200">
                        {statusResult.tpaAttendanceStatus}
                      </strong>
                    </div>
                  </div>

                  {statusResult.publishedTpaResult ? (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 dark:border-emerald-900/60 dark:bg-emerald-950/40">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                            Pengumuman Resmi TPA ({statusResult.publishedTpaResult.announcementNumber})
                          </p>
                          <p className="mt-0.5 text-sm font-bold text-[#102A56] dark:text-white">
                            Hasil: {statusResult.publishedTpaResult.resultStatus}
                          </p>
                        </div>
                        {statusResult.publishedTpaResult.score !== null && (
                          <div className="rounded-xl bg-white px-3 py-1.5 text-center shadow-2xs dark:bg-slate-900">
                            <span className="block text-[10px] text-slate-500">Nilai</span>
                            <strong className="font-mono text-base font-bold text-[#102A56] dark:text-blue-300">
                              {statusResult.publishedTpaResult.score}
                            </strong>
                          </div>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300">
                        Tanggal pengumuman: {statusResult.publishedTpaResult.announcementDate}
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-slate-200 bg-white p-3 text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
                      Pengumuman resmi hasil Tes Potensi Akademik belum diterbitkan untuk peserta ini.
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Forgot Password Modal */}
      {forgotOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#102A56]/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#DBEAFE] text-[#102A56] dark:bg-blue-950 dark:text-[#60A5FA]">
                  <KeyRound className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#102A56] dark:text-slate-100">
                    Pemulihan Kata Sandi
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Ajukan reset password ke Administrator SPMB
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setForgotOpen(false)}
                className="flex min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Tutup"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {forgotMessage ? (
              <div className="mt-5 space-y-4">
                <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200">
                  {forgotMessage}
                </p>
                <button
                  type="button"
                  onClick={() => setForgotOpen(false)}
                  className="w-full rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] py-2.5 text-sm font-semibold text-white hover:opacity-95"
                >
                  Kembali ke Halaman Login
                </button>
              </div>
            ) : (
              <form onSubmit={handleForgotSubmit} className="mt-5 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Username atau Email Akun Anda
                  </label>
                  <input
                    type="text"
                    required
                    value={forgotIdentifier}
                    onChange={(e) => setForgotIdentifier(e.target.value)}
                    placeholder="Contoh: operator_tu"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Catatan Verifikasi (Opsional)
                  </label>
                  <input
                    type="text"
                    value={forgotReason}
                    onChange={(e) => setForgotReason(e.target.value)}
                    placeholder="Contoh: Lupa password setelah ganti perangkat"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setForgotOpen(false)}
                    className="rounded-xl border border-[#E2E8F0] px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={forgotLoading}
                    className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
                  >
                    {forgotLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                    <span>Kirim Permintaan</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
