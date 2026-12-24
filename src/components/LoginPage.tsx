import React, { useEffect, useRef, useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import {
  ArrowRight,
  Award,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileCheck2,
  GraduationCap,
  KeyRound,
  Laptop,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Menu,
  Monitor,
  Moon,
  Phone,
  Share,
  ShieldCheck,
  Smartphone,
  Sun,
  User,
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
import { StudentTpaPortalModal } from './StudentTpaPortalModal.tsx';
import { PublicAdmissionStatusModal } from './PublicAdmissionStatusModal.tsx';
import { useMobileBackGuard } from '../hooks/useMobileBackGuard.ts';
import { usePWAInstall, type PwaDeviceType } from '../hooks/usePWAInstall.ts';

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

const SCHOOL_HERO_IMAGE =
  '/assets/aistudio/850d65bc-0034-495e-b5af-c76c64664258_05ea9568.jpg';

const OFFICIAL_REGISTRATION_URL = 'https://smpxaveriusmetro.sch.id/spmb-2027/';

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

  const [setupFullName, setSetupFullName] = useState('');
  const [setupEmail, setSetupEmail] = useState('');
  const [setupUsername, setSetupUsername] = useState('');
  const [setupPassword, setSetupPassword] = useState('');

  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotIdentifier, setForgotIdentifier] = useState('');
  const [forgotReason, setForgotReason] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotMessage, setForgotMessage] = useState<string | null>(null);

  // Header & PWA Install Menu state
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [installMenuOpen, setInstallMenuOpen] = useState(false);
  const [installGuideOpen, setInstallGuideOpen] = useState(false);
  const installDropdownRef = useRef<HTMLDivElement>(null);

  const {
    isInstallable,
    isInstalled,
    isIOS,
    deviceType,
    browserLabel,
    install,
  } = usePWAInstall();
  const [activeInstallTab, setActiveInstallTab] = useState<PwaDeviceType>(deviceType);

  // Student Access Portal modals
  const [tpaPortalOpen, setTpaPortalOpen] = useState(false);
  const [statusModalOpen, setStatusModalOpen] = useState(false);

  useMobileBackGuard(forgotOpen, () => setForgotOpen(false), 300);
  useMobileBackGuard(installGuideOpen, () => setInstallGuideOpen(false), 300);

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

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        installDropdownRef.current &&
        !installDropdownRef.current.contains(event.target as Node)
      ) {
        setInstallMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setInstallMenuOpen(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const scrollToSection = (sectionId: string) => {
    setMobileMenuOpen(false);
    setInstallMenuOpen(false);
    if (sectionId === 'home-top') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const target = document.getElementById(sectionId);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleInstallNow = async () => {
    setInstallMenuOpen(false);

    if (isInstalled) {
      onToast(
        'info',
        'Aplikasi Sudah Terpasang',
        'Aplikasi SPMB SMP Xaverius Metro sudah terinstal di perangkat Anda.',
      );
      return;
    }

    if (isInstallable) {
      const outcome = await install();
      if (outcome === 'accepted') {
        onToast(
          'success',
          'Aplikasi Berhasil Diinstal',
          `${branding.appName} kini tersedia langsung di layar utama perangkat Anda.`,
        );
      } else if (outcome === 'dismissed') {
        onToast(
          'info',
          'Instalasi Dibatalkan',
          'Anda dapat memasang aplikasi kapan saja melalui menu INSTALL APLIKASI.',
        );
      }
      return;
    }

    setActiveInstallTab(deviceType);
    setInstallGuideOpen(true);
    if (isIOS) {
      onToast(
        'info',
        'Instalasi di iPhone / iOS (Safari)',
        'Ketuk tombol Bagikan (Share) lalu pilih Tambah ke Layar Utama (Add to Home Screen).',
      );
    }
  };

  const handleOpenInstallGuide = () => {
    setInstallMenuOpen(false);
    setActiveInstallTab(deviceType);
    setInstallGuideOpen(true);
  };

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
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      let message =
        err instanceof Error ? err.message : 'Tidak dapat menyelesaikan login Google.';
      if (code === 'auth/unauthorized-domain') {
        message =
          'Domain aplikasi belum diizinkan di Firebase Authentication (Authorized domains). Hubungi Administrator untuk menambahkan domain situs ini.';
      } else if (code === 'auth/popup-blocked') {
        message =
          'Popup login Google diblokir oleh browser. Izinkan popup untuk situs ini lalu coba kembali.';
      } else if (
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request'
      ) {
        message = 'Jendela login Google ditutup sebelum selesai. Silakan coba kembali.';
      } else if (code === 'auth/network-request-failed') {
        message =
          'Koneksi jaringan terganggu saat menghubungi layanan login Google. Periksa internet Anda lalu coba lagi.';
      } else if (code === 'auth/account-exists-with-different-credential') {
        message =
          'Email ini sudah terdaftar menggunakan metode masuk lain. Masuk dengan metode sebelumnya terlebih dahulu.';
      } else if (code === 'auth/operation-not-allowed') {
        message =
          'Metode login Google belum diaktifkan pada proyek Firebase. Hubungi Administrator.';
      }
      onToast('error', 'Autentikasi Google Gagal', message);
    } finally {
      setGoogleLoading(false);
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

  const detectedDeviceLabel =
    deviceType === 'ios'
      ? 'iPhone / iPad (iOS)'
      : deviceType === 'android'
        ? 'HP / Tablet Android'
        : 'Laptop / Komputer Desktop';

  const navItems = [
    { id: 'home-top', label: 'Home' },
    { id: 'informasi-spmb', label: 'Informasi SPMB' },
    { id: 'panduan', label: 'Panduan' },
    { id: 'kontak', label: 'Kontak' },
  ];

  return (
    <div id="home-top" className="min-h-screen flex flex-col bg-[#F4F7FC] text-slate-900 dark:bg-[#081226] dark:text-slate-100">
      {/* Header / Top Bar */}
      <header className="sticky top-0 z-40 bg-[#102A56] text-white shadow-md border-b border-white/10">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          {/* Left: Official School Logo + School Name + Philosophy */}
          <button
            type="button"
            onClick={() => scrollToSection('home-top')}
            className="flex items-center gap-3 text-left min-w-0"
          >
            <SchoolLogo
              logoData={branding.logoData}
              schoolName={branding.schoolName}
              sizeClass="h-10 w-10 sm:h-11 sm:w-11"
            />
            <div className="min-w-0">
              <span className="block truncate text-sm sm:text-base font-bold tracking-wide text-white uppercase">
                SMP XAVERIUS METRO
              </span>
              <span className="block truncate text-[10px] sm:text-xs font-normal text-white/90">
                Kreatif, Edukatif, Religius, Elaboratif, dan Nasionalis
              </span>
            </div>
          </button>

          {/* Center: Navigation Links */}
          <nav
            aria-label="Navigasi Utama"
            className="hidden lg:flex items-center gap-1"
          >
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToSection(item.id)}
                className="whitespace-nowrap shrink-0 rounded-lg px-3.5 py-2 text-sm font-medium text-white/90 transition-colors hover:bg-white/10 hover:text-[#FACC15]"
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Right: Yellow/Gold INSTALL APLIKASI Dropdown + Mobile Menu Trigger */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="relative" ref={installDropdownRef}>
              <button
                type="button"
                onClick={() => setInstallMenuOpen((prev) => !prev)}
                aria-expanded={installMenuOpen}
                aria-haspopup="menu"
                className="inline-flex min-h-[40px] items-center gap-1.5 sm:gap-2 rounded-xl bg-[#FACC15] px-3 py-2 sm:px-4 text-xs sm:text-sm font-bold text-[#102A56] shadow-sm transition-colors hover:bg-[#FDE047] whitespace-nowrap shrink-0"
              >
                <Download className="h-4 w-4 shrink-0" />
                <span>INSTALL APLIKASI</span>
                <ChevronDown
                  className={`h-4 w-4 shrink-0 transition-transform ${
                    installMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {installMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-72 sm:w-80 overflow-hidden rounded-2xl border border-slate-200 bg-white p-2 text-slate-800 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 z-50"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      void handleInstallNow();
                    }}
                    className="flex w-full items-start gap-3 rounded-xl px-3.5 py-3 text-left transition-colors hover:bg-[#EFF6FF] dark:hover:bg-slate-800"
                  >
                    <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#102A56] text-[#FACC15]">
                      {isInstalled ? (
                        <CheckCircle2 className="h-4 w-4" />
                      ) : (
                        <Download className="h-4 w-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold tracking-wide text-[#102A56] dark:text-white">
                        A. INSTALL SEKARANG
                      </p>
                      <p className="mt-0.5 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                        {isInstalled
                          ? 'Aplikasi sudah terinstal di perangkat ini.'
                          : isInstallable
                            ? 'Pasang langsung sebagai aplikasi di perangkat Anda.'
                            : isIOS
                              ? 'Buka panduan Share & Tambah ke Layar Utama Safari.'
                              : 'Pasang cepat di HP Android, iPhone, atau Laptop.'}
                      </p>
                    </div>
                  </button>

                  <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleOpenInstallGuide}
                    className="flex w-full items-start gap-3 rounded-xl px-3.5 py-3 text-left transition-colors hover:bg-amber-50/80 dark:hover:bg-slate-800"
                  >
                    <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300">
                      <BookOpen className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold tracking-wide text-[#102A56] dark:text-white">
                        B. PANDUAN INSTALL APLIKASI
                      </p>
                      <p className="mt-0.5 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                        Langkah lengkap instalasi untuk Android, Laptop, dan iPhone.
                      </p>
                    </div>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label={mobileMenuOpen ? 'Tutup menu navigasi' : 'Buka menu navigasi'}
              aria-expanded={mobileMenuOpen}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/15 bg-white/10 text-white hover:bg-white/20 lg:hidden"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Navigation Strip */}
        {mobileMenuOpen && (
          <nav
            aria-label="Navigasi Seluler"
            className="border-t border-white/10 bg-[#0B1E40] px-4 py-3 lg:hidden"
          >
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:gap-2">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => scrollToSection(item.id)}
                  className="rounded-xl bg-white/10 px-3.5 py-2.5 text-left text-xs font-medium text-white transition-colors hover:bg-white/20 hover:text-[#FACC15]"
                >
                  {item.label}
                </button>
              ))}
            </div>
          </nav>
        )}
      </header>

      {/* Hero Section with Real School Building & Garden Photo */}
      <section className="relative overflow-hidden bg-[#102A56] text-white">
        <img
          src={SCHOOL_HERO_IMAGE}
          alt="Gedung sekolah dan taman SMP Xaverius Metro"
          className="absolute inset-0 h-full w-full object-cover object-center"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#091A38]/88 via-[#102A56]/72 to-[#0A1E42]/50" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#091A38]/80 via-transparent to-[#091A38]/35" />

        <div className="relative z-10 mx-auto max-w-7xl px-4 pt-10 pb-16 sm:px-6 sm:pt-14 sm:pb-24 lg:px-8 lg:pt-16 lg:pb-24">
          <div className="max-w-3xl">
            <div className="mb-4 h-1 w-16 rounded-full bg-[#FACC15]" />
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm font-bold tracking-[0.14em] text-[#FACC15] uppercase">
              <span>SPMB SMP XAVERIUS METRO</span>
              <span aria-hidden="true" className="text-white/50">•</span>
              <span>TAHUN AJARAN 2027/2028</span>
            </div>

            <p className="mt-4 text-xs sm:text-sm font-semibold uppercase tracking-[0.18em] text-blue-100">
              SELAMAT DATANG DI
            </p>
            <h1 className="mt-1 text-3xl sm:text-5xl font-extrabold tracking-tight text-white leading-[1.08] drop-shadow-xs">
              SMP XAVERIUS METRO
            </h1>
            <p className="mt-4 max-w-2xl text-sm sm:text-lg font-medium leading-relaxed text-slate-100">
              &ldquo;Bersama Membangun Generasi Unggul untuk Masa Depan yang Lebih Baik&rdquo;
            </p>
          </div>
        </div>
      </section>

      {/* Main Content */}
      <main className="flex-1">
        {/* Two-Column Portal & Admin Login Section */}
        <section
          aria-label="Akses Calon Siswa dan Login Administrator"
          className="relative z-20 mx-auto -mt-8 sm:-mt-12 max-w-7xl px-4 sm:px-6 lg:px-8"
        >
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
            {/* Left/Main Panel: AKSES CALON SISWA */}
            <div className="lg:col-span-7 xl:col-span-8 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
              <div className="bg-gradient-to-r from-[#102A56] via-[#173B7A] to-[#2563EB] px-5 py-4 sm:px-6 sm:py-5 text-white">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/15 text-[#FACC15] ring-1 ring-white/20">
                      <GraduationCap className="h-6 w-6" />
                    </div>
                    <div>
                      <h2 className="text-base sm:text-lg font-extrabold tracking-wide text-white">
                        AKSES CALON SISWA
                      </h2>
                      <p className="text-xs text-blue-100">
                        Pilih layanan resmi SPMB SMP Xaverius Metro TA 2027/2028
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="p-5 sm:p-6">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  {/* Card 1: Pendaftaran SPMB */}
                  <a
                    href={OFFICIAL_REGISTRATION_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-2xs transition-all hover:-translate-y-0.5 hover:border-[#2563EB] hover:shadow-md dark:border-slate-700 dark:bg-slate-800/80 dark:hover:border-blue-500"
                  >
                    <div>
                      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB] ring-1 ring-[#BFDBFE] transition-colors group-hover:bg-[#2563EB] group-hover:text-white dark:bg-blue-950/70 dark:text-blue-300 dark:ring-blue-900">
                        <ClipboardList className="h-6 w-6" />
                      </div>
                      <h3 className="mt-4 text-base font-bold leading-snug text-[#102A56] dark:text-white">
                        Pendaftaran SPMB
                      </h3>
                      <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                        Portal resmi pendaftaran murid baru SMP Xaverius Metro.
                      </p>
                    </div>
                    <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-3 text-xs font-bold text-[#2563EB] dark:border-slate-700 dark:text-blue-400">
                      <span>Daftar Sekarang</span>
                      <ExternalLink className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                    </div>
                  </a>

                  {/* Card 2: Tes Potensi Akademik (TPA) */}
                  <button
                    type="button"
                    onClick={() => setTpaPortalOpen(true)}
                    className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-2xs transition-all hover:-translate-y-0.5 hover:border-[#F59E0B] hover:shadow-md dark:border-slate-700 dark:bg-slate-800/80 dark:hover:border-amber-400"
                  >
                    <div>
                      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-50 text-amber-600 ring-1 ring-amber-200 transition-colors group-hover:bg-[#FACC15] group-hover:text-[#102A56] dark:bg-amber-950/60 dark:text-amber-300 dark:ring-amber-900">
                        <Award className="h-6 w-6" />
                      </div>
                      <h3 className="mt-4 text-base font-bold leading-snug text-[#102A56] dark:text-white">
                        Tes Potensi Akademik (TPA)
                      </h3>
                      <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                        Kerjakan tes menggunakan nomor pendaftaran SPMB.
                      </p>
                    </div>
                    <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-3 text-xs font-bold text-amber-700 dark:border-slate-700 dark:text-amber-300">
                      <span>Buka Portal TPA</span>
                      <ChevronRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                    </div>
                  </button>

                  {/* Card 3: Lihat Informasi Hasil / Status SPMB */}
                  <button
                    type="button"
                    onClick={() => setStatusModalOpen(true)}
                    className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-2xs transition-all hover:-translate-y-0.5 hover:border-[#102A56] hover:shadow-md dark:border-slate-700 dark:bg-slate-800/80 dark:hover:border-blue-400"
                  >
                    <div>
                      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-[#102A56] ring-1 ring-slate-200 transition-colors group-hover:bg-[#102A56] group-hover:text-[#FACC15] dark:bg-slate-700 dark:text-blue-200 dark:ring-slate-600">
                        <FileCheck2 className="h-6 w-6" />
                      </div>
                      <h3 className="mt-4 text-base font-bold leading-snug text-[#102A56] dark:text-white">
                        Lihat Informasi Hasil / Status SPMB
                      </h3>
                      <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                        Cek status berkas, wawancara, dan pengumuman resmi TPA.
                      </p>
                    </div>
                    <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-3 text-xs font-bold text-[#102A56] dark:border-slate-700 dark:text-blue-300">
                      <span>Periksa Status</span>
                      <ChevronRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                    </div>
                  </button>
                </div>

                {/* Helpful Applicant Quick Bar */}
                <div className="mt-5 flex flex-col gap-3 rounded-xl border border-[#DBEAFE] bg-[#F8FAFC] p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-800/50">
                  <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    Gunakan <strong className="text-[#102A56] dark:text-white">Nomor Pendaftaran SPMB</strong> Anda untuk mengikuti Tes Potensi Akademik dan memantau hasil seleksi.
                  </p>
                  <button
                    type="button"
                    onClick={() => scrollToSection('panduan')}
                    className="inline-flex shrink-0 items-center gap-1.5 text-xs font-bold text-[#2563EB] hover:underline dark:text-blue-400"
                  >
                    <span>Lihat Panduan Alur</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Right Panel: LOGIN ADMINISTRATOR */}
            <div className="lg:col-span-5 xl:col-span-4 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
              <div className="border-b border-slate-100 bg-slate-50/80 px-5 py-4 sm:px-6 dark:border-slate-800 dark:bg-slate-800/50">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#102A56] text-[#FACC15]">
                      <ShieldCheck className="h-5 w-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-bold tracking-tight text-[#102A56] dark:text-slate-100">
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
                  <button
                    type="button"
                    onClick={onToggleDarkMode}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#102A56] hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                    aria-label="Ubah mode tampilan"
                    title={darkMode ? 'Beralih ke Mode Terang' : 'Beralih ke Mode Gelap'}
                  >
                    {darkMode ? (
                      <Sun className="h-4 w-4 text-[#FACC15]" />
                    ) : (
                      <Moon className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              <div className="p-5 sm:p-6">
                {checkingStatus ? (
                  <div className="flex flex-col items-center justify-center py-10 text-slate-500">
                    <Loader2 className="h-7 w-7 animate-spin text-[#2563EB] dark:text-[#60A5FA]" />
                    <p className="mt-3 text-sm">Memeriksa kesiapan sistem...</p>
                  </div>
                ) : needsAdminSetup ? (
                  <form onSubmit={handleBootstrapAdmin} className="space-y-3.5">
                    <div className="rounded-xl border border-[#DBEAFE] bg-[#DBEAFE]/40 p-3 text-xs text-[#102A56] dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200">
                      <p className="font-semibold">Pengaturan Pertama Kali</p>
                      <p className="mt-0.5 leading-relaxed">
                        Belum ada akun Administrator terdaftar. Buat akun Administrator utama atau masuk langsung dengan Akun Google sekolah Anda.
                      </p>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Nama Lengkap Administrator
                      </label>
                      <input
                        type="text"
                        required
                        value={setupFullName}
                        onChange={(e) => setSetupFullName(e.target.value)}
                        placeholder="Nama lengkap administrator"
                        className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50/60 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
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
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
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
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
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
                      className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] py-2.5 text-sm font-semibold text-white shadow-xs transition-opacity hover:opacity-95 disabled:opacity-60"
                    >
                      {submitting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-4 w-4 text-[#FACC15]" />
                      )}
                      <span>Aktifkan & Masuk sebagai Administrator</span>
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleLogin} className="space-y-4">
                    <div>
                      <label
                        htmlFor="login-username"
                        className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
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
                      <div className="mb-1.5 flex items-center justify-between">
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
                          className="text-xs font-semibold text-[#2563EB] hover:underline dark:text-[#60A5FA]"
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
                      className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] py-2.5 text-sm font-semibold text-white shadow-xs transition-opacity hover:opacity-95 disabled:opacity-60"
                    >
                      {submitting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ArrowRight className="h-4 w-4 text-[#FACC15]" />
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
                      className="mt-1.5 flex min-h-[44px] w-full items-center justify-center gap-2.5 rounded-xl border border-[#E2E8F0] bg-white py-2.5 text-sm font-semibold text-[#102A56] transition-colors hover:bg-[#EFF6FF] disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      {googleLoading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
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
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Informasi SPMB & Panduan & Kontak Sections */}
        <section className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 space-y-8">
          {/* Informasi SPMB */}
          <div
            id="informasi-spmb"
            className="scroll-mt-24 rounded-2xl border border-[#E2E8F0] bg-white p-6 sm:p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start">
              <div className="lg:col-span-5">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#2563EB] dark:text-blue-400">
                  Informasi SPMB TA 2027/2028
                </p>
                <h2 className="mt-1 text-2xl font-extrabold tracking-tight text-[#102A56] dark:text-white">
                  Sistem Penerimaan Murid Baru SMP Xaverius Metro
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                  SMP Xaverius Metro membuka penerimaan murid baru Tahun Ajaran 2027/2028 dengan alur seleksi terintegrasi mulai dari pendaftaran berkas, wawancara, hingga Tes Potensi Akademik (TPA).
                </p>
                <div className="mt-5">
                  <a
                    href={OFFICIAL_REGISTRATION_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#1D4ED8]"
                  >
                    <span>Menuju Portal Pendaftaran</span>
                    <ExternalLink className="h-4 w-4" />
                  </a>
                </div>
              </div>

              <div className="lg:col-span-7 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/50">
                  <h3 className="text-sm font-bold text-[#102A56] dark:text-white">
                    Persyaratan Umum Calon Murid
                  </h3>
                  <ul className="mt-2.5 space-y-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    <li>1. Fotokopi Akta Kelahiran.</li>
                    <li>2. Fotokopi Kartu Keluarga (KK).</li>
                    <li>3. Fotokopi Ijazah atau Surat Keterangan Lulus (SKL).</li>
                    <li>4. Fotokopi piagam/sertifikat prestasi (jika ada).</li>
                  </ul>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/50">
                  <h3 className="text-sm font-bold text-[#102A56] dark:text-white">
                    Layanan Terpadu untuk Orang Tua &amp; Siswa
                  </h3>
                  <ul className="mt-2.5 space-y-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    <li>• Pendaftaran online melalui portal resmi sekolah.</li>
                    <li>• Pelaksanaan Tes Potensi Akademik (TPA) terhubung nomor pendaftaran.</li>
                    <li>• Pemantauan status berkas, jadwal wawancara, dan hasil resmi secara langsung.</li>
                  </ul>
                </div>
              </div>
            </div>
          </div>

          {/* Panduan Alur Pendaftaran */}
          <div
            id="panduan"
            className="scroll-mt-24 rounded-2xl border border-[#E2E8F0] bg-white p-6 sm:p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between border-b border-slate-100 pb-4 dark:border-slate-800">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#2563EB] dark:text-blue-400">
                  Panduan Resmi
                </p>
                <h2 className="mt-1 text-xl sm:text-2xl font-extrabold tracking-tight text-[#102A56] dark:text-white">
                  Alur Mengikuti SPMB &amp; TPA
                </h2>
              </div>
              <button
                type="button"
                onClick={handleOpenInstallGuide}
                className="inline-flex items-center gap-2 self-start rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-bold text-[#102A56] transition-colors hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
              >
                <Smartphone className="h-4 w-4 text-amber-600 dark:text-amber-300" />
                <span>Panduan Install Aplikasi</span>
              </button>
            </div>

            <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/50">
                <p className="font-mono text-xs font-bold text-[#2563EB] dark:text-blue-400">01.</p>
                <h3 className="mt-1.5 text-sm font-bold text-[#102A56] dark:text-white">
                  Isi Formulir Pendaftaran
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  Klik menu Pendaftaran SPMB untuk mendaftarkan data calon murid baru dan memperoleh nomor pendaftaran.
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/50">
                <p className="font-mono text-xs font-bold text-[#2563EB] dark:text-blue-400">02.</p>
                <h3 className="mt-1.5 text-sm font-bold text-[#102A56] dark:text-white">
                  Verifikasi Berkas &amp; Wawancara
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  Lengkapi berkas persyaratan dan pantau jadwal wawancara melalui menu Cek Status SPMB.
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/50">
                <p className="font-mono text-xs font-bold text-[#2563EB] dark:text-blue-400">03.</p>
                <h3 className="mt-1.5 text-sm font-bold text-[#102A56] dark:text-white">
                  Kerjakan Tes TPA
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  Buka kartu Tes Potensi Akademik (TPA) dan masuk menggunakan Nomor Pendaftaran SPMB Anda.
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/50">
                <p className="font-mono text-xs font-bold text-[#2563EB] dark:text-blue-400">04.</p>
                <h3 className="mt-1.5 text-sm font-bold text-[#102A56] dark:text-white">
                  Cek Pengumuman Resmi
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  Lihat hasil kelulusan TPA dan status penerimaan resmi melalui menu Lihat Informasi Hasil / Status SPMB.
                </p>
              </div>
            </div>
          </div>

          {/* Kontak Sekolah */}
          <div
            id="kontak"
            className="scroll-mt-24 rounded-2xl border border-[#E2E8F0] bg-white p-6 sm:p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#2563EB] dark:text-blue-400">
                  Kontak Panitia SPMB
                </p>
                <h2 className="mt-1 text-xl sm:text-2xl font-extrabold tracking-tight text-[#102A56] dark:text-white">
                  {branding.schoolName}
                </h2>
                <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                  Hubungi sekretariat sekolah apabila memerlukan informasi lebih lanjut terkait pendaftaran murid baru.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:max-w-3xl">
                <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-700 dark:bg-slate-800/50">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#2563EB] dark:text-blue-400" />
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Alamat
                    </p>
                    <p className="mt-0.5 text-xs font-medium text-[#102A56] dark:text-slate-200">
                      {branding.address}
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-700 dark:bg-slate-800/50">
                  <Phone className="mt-0.5 h-4 w-4 shrink-0 text-[#2563EB] dark:text-blue-400" />
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Telepon
                    </p>
                    <p className="mt-0.5 font-mono text-xs font-semibold text-[#102A56] dark:text-slate-200">
                      {branding.phone}
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-700 dark:bg-slate-800/50">
                  <Mail className="mt-0.5 h-4 w-4 shrink-0 text-[#2563EB] dark:text-blue-400" />
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Email
                    </p>
                    <p className="mt-0.5 break-all text-xs font-medium text-[#102A56] dark:text-slate-200">
                      {branding.email}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Footer with Blue & Yellow Wave Design */}
      <footer className="mt-auto relative overflow-hidden bg-[#F4F7FC] dark:bg-[#081226]">
        <div className="relative w-full leading-none" aria-hidden="true">
          <svg
            viewBox="0 0 1440 120"
            preserveAspectRatio="none"
            className="block h-14 w-full sm:h-20"
          >
            <path
              d="M0,48 C240,104 480,0 720,44 C960,88 1200,12 1440,52 L1440,120 L0,120 Z"
              fill="#FACC15"
              fillOpacity="0.92"
            />
            <path
              d="M0,62 C260,12 520,108 780,58 C1040,10 1260,92 1440,42 L1440,120 L0,120 Z"
              fill="#2563EB"
              fillOpacity="0.88"
            />
            <path
              d="M0,74 C320,116 620,24 940,68 C1180,100 1320,56 1440,72 L1440,120 L0,120 Z"
              fill="#102A56"
            />
          </svg>
        </div>
        <div className="bg-[#102A56] px-4 py-5 text-center">
          <p className="text-xs font-normal text-white">2026.SMP Xaverius Metro</p>
        </div>
      </footer>

      {/* Modal: Portal Tes Potensi Akademik (TPA) */}
      <StudentTpaPortalModal
        open={tpaPortalOpen}
        branding={branding}
        onClose={() => setTpaPortalOpen(false)}
        onToast={onToast}
      />

      {/* Modal: Lihat Informasi Hasil / Status SPMB */}
      <PublicAdmissionStatusModal
        open={statusModalOpen}
        branding={branding}
        onClose={() => setStatusModalOpen(false)}
        onToast={onToast}
      />

      {/* Modal: Panduan Install Aplikasi (Android / Laptop / iPhone) */}
      {installGuideOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#102A56]/60 p-3 sm:p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-3 bg-gradient-to-r from-[#102A56] to-[#1D4ED8] px-5 py-4 text-white">
              <div className="flex items-center gap-3">
                <SchoolLogo
                  logoData={branding.logoData}
                  schoolName={branding.schoolName}
                  sizeClass="h-10 w-10"
                />
                <div>
                  <h3 className="text-base font-bold text-white">
                    Panduan Install Aplikasi
                  </h3>
                  <p className="text-xs text-blue-100">
                    {detectedDeviceLabel} · {browserLabel}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInstallGuideOpen(false)}
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20"
                aria-label="Tutup panduan instalasi"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {isInstallable && !isInstalled && (
                <div className="flex flex-col gap-3 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-4 sm:flex-row sm:items-center sm:justify-between dark:border-blue-900 dark:bg-blue-950/50">
                  <div className="text-xs text-[#102A56] dark:text-blue-200">
                    <p className="font-bold">Browser Anda Siap Instalasi Langsung</p>
                    <p className="mt-0.5 text-slate-600 dark:text-blue-300">
                      Klik tombol di samping untuk memasang aplikasi ke layar utama perangkat.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void handleInstallNow();
                    }}
                    className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-[#FACC15] px-4 py-2.5 text-xs font-bold text-[#102A56] shadow-xs hover:bg-[#FDE047]"
                  >
                    <Download className="h-4 w-4" />
                    <span>Install Sekarang</span>
                  </button>
                </div>
              )}

              {/* Platform Tabs */}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setActiveInstallTab('android')}
                  className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                    activeInstallTab === 'android'
                      ? 'bg-[#102A56] text-white shadow-xs'
                      : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  <Smartphone className="h-4 w-4" />
                  <span>Android</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveInstallTab('desktop')}
                  className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                    activeInstallTab === 'desktop'
                      ? 'bg-[#102A56] text-white shadow-xs'
                      : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  <Laptop className="h-4 w-4" />
                  <span>Laptop / Desktop</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveInstallTab('ios')}
                  className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                    activeInstallTab === 'ios'
                      ? 'bg-[#102A56] text-white shadow-xs'
                      : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  <Share className="h-4 w-4" />
                  <span>iPhone / iOS</span>
                </button>
              </div>

              {activeInstallTab === 'android' && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/60">
                  <h4 className="flex items-center gap-2 text-sm font-bold text-[#102A56] dark:text-white">
                    <Smartphone className="h-4 w-4 text-[#2563EB]" />
                    <span>Cara Install di HP / Tablet Android (Chrome / Edge)</span>
                  </h4>
                  <ol className="mt-3 list-decimal space-y-2 pl-5 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
                    <li>
                      Buka halaman aplikasi melalui <strong>Google Chrome</strong> atau <strong>Microsoft Edge</strong>.
                    </li>
                    <li>
                      Ketuk tombol <strong>INSTALL APLIKASI &rarr; INSTALL SEKARANG</strong>, lalu pilih <strong>Instal</strong> jika muncul jendela konfirmasi.
                    </li>
                    <li>
                      Jika belum muncul otomatis, ketuk menu titik tiga (<strong>⋮</strong>) di pojok kanan atas Chrome lalu pilih <strong>Tambahkan ke layar utama / Instal aplikasi</strong>.
                    </li>
                  </ol>
                </div>
              )}

              {activeInstallTab === 'desktop' && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/60">
                  <h4 className="flex items-center gap-2 text-sm font-bold text-[#102A56] dark:text-white">
                    <Monitor className="h-4 w-4 text-[#2563EB]" />
                    <span>Cara Install di Laptop / Desktop (Chrome / Edge)</span>
                  </h4>
                  <ol className="mt-3 list-decimal space-y-2 pl-5 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
                    <li>
                      Buka aplikasi menggunakan <strong>Google Chrome</strong> atau <strong>Microsoft Edge</strong>.
                    </li>
                    <li>
                      Pilih <strong>INSTALL APLIKASI &rarr; INSTALL SEKARANG</strong> atau klik ikon instalasi di sisi kanan bilah alamat browser.
                    </li>
                    <li>
                      Klik <strong>Install</strong> untuk menyematkan aplikasi ke Desktop atau Taskbar.
                    </li>
                  </ol>
                </div>
              )}

              {activeInstallTab === 'ios' && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/60">
                  <h4 className="flex items-center gap-2 text-sm font-bold text-[#102A56] dark:text-white">
                    <Share className="h-4 w-4 text-[#2563EB]" />
                    <span>Cara Install di iPhone / iPad (Safari)</span>
                  </h4>
                  <ol className="mt-3 list-decimal space-y-2 pl-5 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
                    <li>
                      Pastikan halaman ini dibuka menggunakan browser <strong>Safari</strong> bawaan iPhone/iPad.
                    </li>
                    <li>
                      Ketuk tombol <strong>Bagikan (Share)</strong> berbentuk kotak dengan panah ke atas di bilah navigasi Safari.
                    </li>
                    <li>
                      Gulir ke bawah lalu pilih <strong>Tambah ke Layar Utama (Add to Home Screen)</strong>, kemudian ketuk <strong>Tambah (Add)</strong>.
                    </li>
                  </ol>
                </div>
              )}
            </div>

            <div className="border-t border-slate-100 px-5 py-3.5 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setInstallGuideOpen(false)}
                className="w-full rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] py-2.5 text-sm font-semibold text-white hover:opacity-95"
              >
                Tutup Panduan
              </button>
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
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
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
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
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
