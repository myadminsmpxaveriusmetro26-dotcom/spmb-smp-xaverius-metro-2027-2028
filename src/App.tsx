import React, { useCallback, useEffect, useRef, useState } from 'react';
import { onIdTokenChanged, signOut } from 'firebase/auth';
import {
  Award,
  BarChart3,
  Bell,
  CalendarRange,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Plus,
  Settings,
  ShieldCheck,
  Smartphone,
  Sun,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { auth } from './lib/firebase.ts';
import {
  apiFetch,
  getAuthToken,
  setAuthToken,
  setTokenRefresher,
  type AcademicYear,
  type ApplicantDetail,
  type AuthUser,
  type DashboardStats,
  type NotificationItem,
  type PublicBranding,
  type SchoolSettingsData,
} from './lib/api.ts';
import { LoginPage } from './components/LoginPage.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { AcademicYearsView } from './components/AcademicYearsView.tsx';
import { ApplicantsTableView } from './components/ApplicantsTableView.tsx';
import { ApplicantFormModal } from './components/ApplicantFormModal.tsx';
import { ApplicantDetailModal } from './components/ApplicantDetailModal.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { UsersView } from './components/UsersView.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import { InstallAppView } from './components/InstallAppView.tsx';
import { PaymentsOverviewView } from './components/PaymentsOverviewView.tsx';
import { TpaView } from './components/TpaView.tsx';
import { ApplicantPaymentModal } from './components/ApplicantPaymentModal.tsx';
import { SchoolLogo } from './components/SchoolLogo.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { ToastContainer, type ToastMessage } from './components/Toast.tsx';
import { ExitConfirmDialog } from './components/ExitConfirmDialog.tsx';
import { useDashboardExitGuard, useMobileBackGuard } from './hooks/useMobileBackGuard.ts';
import { tryAutoSyncGoogleSheetsIfEnabled } from './lib/workspaceClient.ts';

type NavSection =
  | 'DASHBOARD'
  | 'APPLICANTS'
  | 'TPA'
  | 'PAYMENTS'
  | 'ACADEMIC_YEARS'
  | 'REPORTS'
  | 'USERS'
  | 'SETTINGS'
  | 'INSTALL_APP';

const DEFAULT_BRANDING: PublicBranding = {
  schoolName: 'SMP Xaverius Metro',
  appName: 'SPMB SMP XAVERIUS METRO',
  tagline: 'Smart Admission Management System',
  logoData: null,
  address: 'Jl. Jenderal Sudirman No. 12, Metro Pusat, Kota Metro, Lampung',
  phone: '(0725) 41234',
  email: 'spmb@smpxaveriusmetro.sch.id',
};

export default function App() {
  const [booting, setBooting] = useState(true);
  const [darkMode, setDarkMode] = useState(false);
  const [branding, setBranding] = useState<PublicBranding>(DEFAULT_BRANDING);
  const [settings, setSettings] = useState<SchoolSettingsData | null>(null);

  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeNav, setActiveNav] = useState<NavSection>('DASHBOARD');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [years, setYears] = useState<AcademicYear[]>([]);
  const [selectedYearId, setSelectedYearId] = useState<number | null>(null);
  const [selectedWave, setSelectedWave] = useState<string>('all');

  const [dashboardStats, setDashboardStats] = useState<DashboardStats | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);

  // Modals
  const [formOpen, setFormOpen] = useState(false);
  const [editingApplicant, setEditingApplicant] = useState<ApplicantDetail | null>(null);
  const [detailApplicant, setDetailApplicant] = useState<ApplicantDetail | null>(null);
  const [paymentApplicant, setPaymentApplicant] = useState<ApplicantDetail | null>(null);
  const [refreshCounter, setRefreshCounter] = useState(0);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [exitConfirmLoading, setExitConfirmLoading] = useState(false);

  // Toast stack
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const pushToast = useCallback(
    (
      type: 'success' | 'error' | 'warning' | 'info',
      title: string,
      description?: string,
    ) => {
      const id = Date.now() + Math.floor(Math.random() * 1000);
      setToasts((prev) => [...prev, { id, type, title, description }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    [],
  );

  useMobileBackGuard(
    mobileMenuOpen,
    () => setMobileMenuOpen(false),
    200,
  );
  useMobileBackGuard(
    Boolean(user) && activeNav !== 'DASHBOARD',
    () => setActiveNav('DASHBOARD'),
    100,
  );
  useDashboardExitGuard(
    Boolean(user) && activeNav === 'DASHBOARD',
    () => setExitConfirmOpen(true),
  );

  // Apply dark mode class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  const userRef = useRef<AuthUser | null>(user);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  // Initial branding + Firebase ID token rotation listener + expired session handler
  useEffect(() => {
    let mounted = true;
    apiFetch<PublicBranding>('/api/public/branding')
      .then((res) => {
        if (mounted) setBranding(res);
      })
      .catch(() => {});

    setTokenRefresher(async () => {
      if (!auth.currentUser) return null;
      return auth.currentUser.getIdToken(true);
    });

    const handleAuthExpired = () => {
      if (!mounted || !userRef.current) return;
      setUser(null);
      setDashboardStats(null);
      setYears([]);
      setSelectedYearId(null);
      setSelectedWave('all');
      setSettings(null);
      setNotifications([]);
      setDetailApplicant(null);
      setEditingApplicant(null);
      setPaymentApplicant(null);
      setFormOpen(false);
      setLoadingStats(false);
      pushToast(
        'warning',
        'Sesi Login Berakhir',
        'Silakan login kembali untuk melanjutkan.',
      );
    };
    window.addEventListener('spmb:auth-expired', handleAuthExpired);

    const unsub = onIdTokenChanged(auth, async (fbUser) => {
      try {
        if (fbUser) {
          // Protect an active local administrator session (spmb.*) when connecting Google Workspace OAuth
          if (userRef.current && getAuthToken()?.startsWith('spmb.')) {
            return;
          }
          const idToken = await fbUser.getIdToken();
          setAuthToken(idToken);
          if (!userRef.current) {
            const res = await apiFetch<{ user: AuthUser }>('/api/auth/me');
            if (mounted) {
              setUser(res.user);
              if (res.user.themePreference === 'dark') setDarkMode(true);
            }
          }
        } else if (!getAuthToken()?.startsWith('spmb.')) {
          setAuthToken(null);
        }
      } catch {
        if (!getAuthToken()?.startsWith('spmb.')) {
          setAuthToken(null);
        }
      } finally {
        if (mounted) setBooting(false);
      }
    });

    return () => {
      mounted = false;
      setTokenRefresher(null);
      window.removeEventListener('spmb:auth-expired', handleAuthExpired);
      unsub();
    };
  }, [pushToast]);

  const loadWorkspaceData = useCallback(
    async (overrideYearId?: number | null) => {
      if (!user) return;
      setLoadingStats(true);
      try {
        const [yrRes, stRes, notifRes] = await Promise.all([
          apiFetch<{ years: AcademicYear[] }>('/api/academic-years'),
          apiFetch<{ settings: SchoolSettingsData }>('/api/settings'),
          apiFetch<{ notifications: NotificationItem[] }>('/api/notifications'),
        ]);

        setYears(yrRes.years);
        setSettings(stRes.settings);
        setBranding({
          schoolName: stRes.settings.schoolName,
          appName: stRes.settings.appName,
          tagline: stRes.settings.tagline,
          logoData: stRes.settings.logoData,
          address: stRes.settings.address,
          phone: stRes.settings.phone,
          email: stRes.settings.email,
        });
        setNotifications(notifRes.notifications);

        const targetYearId =
          overrideYearId === undefined ? selectedYearId : overrideYearId;
        const activeYr =
          (targetYearId !== null
            ? yrRes.years.find((y) => y.id === targetYearId)
            : undefined) ||
          yrRes.years.find((y) => y.isActive) ||
          yrRes.years[0] ||
          null;

        if (activeYr) {
          setSelectedYearId(activeYr.id);
          const waveQuery =
            selectedWave && selectedWave !== 'all'
              ? `&registrationWave=${encodeURIComponent(selectedWave)}`
              : '';
          const dashRes = await apiFetch<DashboardStats>(
            `/api/dashboard/stats?academicYearId=${activeYr.id}${waveQuery}`,
          );
          setDashboardStats(dashRes);
        } else {
          setSelectedYearId(null);
          setDashboardStats(null);
        }
      } catch (err) {
        pushToast(
          'error',
          'Gagal Memuat Data Sistem',
          err instanceof Error ? err.message : undefined,
        );
      } finally {
        setLoadingStats(false);
      }
    },
    [user, selectedYearId, selectedWave, pushToast],
  );

  useEffect(() => {
    if (user) {
      void loadWorkspaceData(null);
    }
  }, [user]);

  // Refresh dashboard stats whenever selectedYearId or selectedWave changes
  useEffect(() => {
    if (!user || !selectedYearId) return;
    let active = true;
    setLoadingStats(true);
    const waveQuery =
      selectedWave && selectedWave !== 'all'
        ? `&registrationWave=${encodeURIComponent(selectedWave)}`
        : '';
    apiFetch<DashboardStats>(`/api/dashboard/stats?academicYearId=${selectedYearId}${waveQuery}`)
      .then((res) => {
        if (active) setDashboardStats(res);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingStats(false);
      });
    return () => {
      active = false;
    };
  }, [user, selectedYearId, selectedWave, refreshCounter]);

  // Real-time background polling (30s) for live admission monitoring
  useEffect(() => {
    if (!user) return;
    const interval = setInterval(() => {
      if (selectedYearId) {
        const waveQuery =
          selectedWave && selectedWave !== 'all'
            ? `&registrationWave=${encodeURIComponent(selectedWave)}`
            : '';
        apiFetch<DashboardStats>(`/api/dashboard/stats?academicYearId=${selectedYearId}${waveQuery}`)
          .then(setDashboardStats)
          .catch(() => {});
      }
      apiFetch<{ notifications: NotificationItem[] }>('/api/notifications')
        .then((r) => setNotifications(r.notifications))
        .catch(() => {});
    }, 30000);
    return () => clearInterval(interval);
  }, [user, selectedYearId, selectedWave]);

  // Automatic server re-sync when internet reconnects after offline state
  useEffect(() => {
    if (!user) return;
    const handleOnlineSync = () => {
      setRefreshCounter((c) => c + 1);
      void loadWorkspaceData(selectedYearId);
    };
    window.addEventListener('online', handleOnlineSync);
    return () => window.removeEventListener('online', handleOnlineSync);
  }, [user, selectedYearId, loadWorkspaceData]);

  const handleToggleDarkMode = () => {
    const next = !darkMode;
    setDarkMode(next);
    if (user) {
      apiFetch('/api/auth/profile', {
        method: 'PUT',
        body: JSON.stringify({ themePreference: next ? 'dark' : 'light' }),
      }).catch(() => {});
    }
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
    } catch {
      // ignore if local session only
    }
    setAuthToken(null);
    setUser(null);
    setDashboardStats(null);
    setYears([]);
    setSelectedYearId(null);
    setSelectedWave('all');
    setSettings(null);
    setNotifications([]);
    setDetailApplicant(null);
    setEditingApplicant(null);
    setPaymentApplicant(null);
    setFormOpen(false);
    setExitConfirmOpen(false);
    setExitConfirmLoading(false);
    setLoadingStats(false);
    setActiveNav('DASHBOARD');
    pushToast('info', 'Keluar Sistem', 'Anda telah keluar dengan aman.');
  };

  const handleConfirmExit = async () => {
    setExitConfirmLoading(true);
    try {
      await handleLogout();
    } finally {
      setExitConfirmLoading(false);
      setExitConfirmOpen(false);
    }
  };

  const openApplicantDetail = async (id: number) => {
    try {
      const res = await apiFetch<{ applicant: ApplicantDetail }>(`/api/applicants/${id}`);
      setDetailApplicant(res.applicant);
    } catch (err) {
      pushToast(
        'error',
        'Gagal Memuat Detail',
        err instanceof Error ? err.message : undefined,
      );
    }
  };

  const openEditApplicant = async (id: number) => {
    try {
      const res = await apiFetch<{ applicant: ApplicantDetail }>(`/api/applicants/${id}`);
      setDetailApplicant(null);
      setEditingApplicant(res.applicant);
      setFormOpen(true);
    } catch (err) {
      pushToast(
        'error',
        'Gagal Memuat Data Edit',
        err instanceof Error ? err.message : undefined,
      );
    }
  };

  const openPaymentModal = async (id: number) => {
    try {
      const res = await apiFetch<{ applicant: ApplicantDetail }>(`/api/applicants/${id}`);
      setPaymentApplicant(res.applicant);
    } catch (err) {
      pushToast(
        'error',
        'Gagal Memuat Rincian Pembayaran',
        err instanceof Error ? err.message : undefined,
      );
    }
  };

  const handleAllDataChanged = async () => {
    setRefreshCounter((c) => c + 1);
    await loadWorkspaceData(selectedYearId);
    if (detailApplicant) {
      try {
        const res = await apiFetch<{ applicant: ApplicantDetail }>(
          `/api/applicants/${detailApplicant.id}`,
        );
        setDetailApplicant(res.applicant);
      } catch {
        setDetailApplicant(null);
      }
    }
    if (paymentApplicant) {
      try {
        const res = await apiFetch<{ applicant: ApplicantDetail }>(
          `/api/applicants/${paymentApplicant.id}`,
        );
        setPaymentApplicant(res.applicant);
      } catch {
        setPaymentApplicant(null);
      }
    }
    // Optional non-blocking auto-sync to Google Sheets if enabled and token active in session
    void tryAutoSyncGoogleSheetsIfEnabled(selectedYearId);
  };

  const handleMarkNotificationRead = async (n: NotificationItem) => {
    if (!n.isRead) {
      await apiFetch(`/api/notifications/${n.id}/read`, { method: 'PATCH' }).catch(
        () => {},
      );
      setNotifications((prev) =>
        prev.map((item) => (item.id === n.id ? { ...item, isRead: true } : item)),
      );
    }
    setNotifOpen(false);
    if (n.relatedApplicantId) {
      openApplicantDetail(n.relatedApplicantId);
    }
  };

  const handleMarkAllRead = async () => {
    await apiFetch('/api/notifications/read-all', { method: 'POST' }).catch(() => {});
    setNotifications((prev) => prev.map((item) => ({ ...item, isRead: true })));
  };

  // Attractive branded opening splash while booting
  if (booting) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-[#102A56] via-[#173B7A] to-[#2563EB] px-6 text-white">
        <div className="flex flex-col items-center text-center">
          <SchoolLogo
            logoData={branding.logoData}
            schoolName={branding.schoolName}
            sizeClass="h-24 w-24"
          />
          <h1 className="mt-5 text-2xl font-bold tracking-tight">{branding.appName}</h1>
          <p className="mt-1 text-xs font-medium text-[#DBEAFE]">{branding.tagline}</p>
          <div className="mt-6 h-1.5 w-44 overflow-hidden rounded-full bg-white/20">
            <div className="h-full w-1/2 animate-pulse rounded-full bg-[#93C5FD]" />
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <LoginPage
          branding={branding}
          darkMode={darkMode}
          onToggleDarkMode={handleToggleDarkMode}
          onLoginSuccess={(u) => {
            setUser(u);
            if (u.themePreference === 'dark') setDarkMode(true);
          }}
          onToast={pushToast}
        />
        <OfflineIndicator />
        <ToastContainer
          toasts={toasts}
          onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))}
        />
      </>
    );
  }

  const unreadCount = notifications.filter((n) => !n.isRead).length;
  const activeYearObj =
    years.find((y) => y.id === selectedYearId) ||
    years.find((y) => y.isActive) ||
    years[0];

  const navItems: Array<{
    id: NavSection;
    label: string;
    icon: React.ReactNode;
    visible: boolean;
  }> = [
    {
      id: 'DASHBOARD',
      label: 'Dashboard Utama',
      icon: <LayoutDashboard className="h-4 w-4" />,
      visible: true,
    },
    {
      id: 'APPLICANTS',
      label: 'Data Pendaftar',
      icon: <Users className="h-4 w-4" />,
      visible: true,
    },
    {
      id: 'TPA',
      label: 'Tes Potensi Akademik (TPA)',
      icon: <Award className="h-4 w-4" />,
      visible: true,
    },
    {
      id: 'PAYMENTS',
      label: 'Pembayaran & Seragam',
      icon: <Wallet className="h-4 w-4" />,
      visible: true,
    },
    {
      id: 'ACADEMIC_YEARS',
      label: 'Tahun Ajaran',
      icon: <CalendarRange className="h-4 w-4" />,
      visible: true,
    },
    {
      id: 'REPORTS',
      label: 'Laporan & Rekap',
      icon: <FileSpreadsheet className="h-4 w-4" />,
      visible: user.permissions.canViewReports,
    },
    {
      id: 'USERS',
      label: 'Manajemen Pengguna',
      icon: <ShieldCheck className="h-4 w-4" />,
      visible: user.role === 'ADMINISTRATOR',
    },
    {
      id: 'SETTINGS',
      label: 'Pengaturan',
      icon: <Settings className="h-4 w-4" />,
      visible: true,
    },
    {
      id: 'INSTALL_APP',
      label: 'Instal Aplikasi',
      icon: <Smartphone className="h-4 w-4" />,
      visible: true,
    },
  ];

  const pageTitleMap: Record<NavSection, string> = {
    DASHBOARD: 'Dashboard Pemantauan SPMB',
    APPLICANTS: 'Manajemen Data Pendaftar',
    TPA: 'Tes Potensi Akademik (TPA) & Pengumuman',
    PAYMENTS: 'Pembayaran, SPP, UPP & Seragam',
    ACADEMIC_YEARS: 'Manajemen Tahun Ajaran',
    REPORTS: 'Laporan & Rekapitulasi Resmi',
    USERS: 'Manajemen Pengguna & Hak Akses',
    SETTINGS: 'Pengaturan Aplikasi & Database',
    INSTALL_APP: 'Instal Aplikasi ke Perangkat',
  };

  return (
    <div className="min-h-screen bg-[#F4F7FC] text-slate-900 dark:bg-[#081226] dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-[#E2E8F0] bg-white dark:border-slate-800 dark:bg-[#0F1E3A]">
        <div className="flex items-center gap-3 border-b border-[#E2E8F0] bg-gradient-to-r from-[#102A56] to-[#1D4ED8] px-5 py-4 text-white dark:border-slate-800">
          <SchoolLogo
            logoData={branding.logoData}
            schoolName={branding.schoolName}
            sizeClass="h-10 w-10"
          />
          <div className="min-w-0">
            <p className="truncate text-[11px] font-semibold text-[#DBEAFE]">
              {branding.schoolName}
            </p>
            <p className="truncate text-sm font-bold text-white">
              SPMB Xaverius
            </p>
          </div>
        </div>

        {/* Active Year Selector in Sidebar */}
        <div className="border-b border-[#E2E8F0] px-4 py-3 dark:border-slate-800">
          <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
            Periode Tahun Ajaran
          </label>
          <select
            value={selectedYearId ?? ''}
            onChange={(e) => setSelectedYearId(Number(e.target.value))}
            className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs font-bold text-[#102A56] focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            {years.map((y) => (
              <option key={y.id} value={y.id}>
                {y.code} {y.isActive ? '(Aktif)' : `(${y.status})`}
              </option>
            ))}
          </select>
        </div>

        {/* Nav Links */}
        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {navItems
            .filter((item) => item.visible)
            .map((item) => {
              const active = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveNav(item.id)}
                  className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-all whitespace-nowrap ${
                    active
                      ? 'bg-gradient-to-r from-[#102A56] to-[#2563EB] text-white shadow-sm'
                      : 'text-slate-600 hover:bg-[#EFF6FF] hover:text-[#102A56] dark:text-slate-300 dark:hover:bg-slate-800/80 dark:hover:text-white'
                  }`}
                >
                  <span className={active ? 'text-[#DBEAFE]' : 'text-slate-400'}>
                    {item.icon}
                  </span>
                  <span>{item.label}</span>
                </button>
              );
            })}
        </nav>

        <div className="space-y-3 border-t border-[#E2E8F0] p-4 dark:border-slate-800">
          <PWAInstallButton
            compact
            onOpenInstallPage={() => setActiveNav('INSTALL_APP')}
          />
          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="min-w-0">
              <p className="truncate text-xs font-bold text-[#102A56] dark:text-slate-100">
                {user.fullName}
              </p>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                {user.role.replace('_', ' ')}
              </p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="rounded-xl p-2 text-slate-500 hover:bg-red-50 hover:text-red-700 dark:text-slate-400 dark:hover:bg-red-950/60 dark:hover:text-red-400"
              title="Keluar dari Aplikasi"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#102A56]/50 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative flex w-72 max-w-[85vw] flex-col bg-white dark:bg-[#0F1E3A] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] bg-gradient-to-r from-[#102A56] to-[#1D4ED8] px-4 py-4 text-white dark:border-slate-800">
              <div className="flex items-center gap-3">
                <SchoolLogo
                  logoData={branding.logoData}
                  schoolName={branding.schoolName}
                  sizeClass="h-9 w-9"
                />
                <div>
                  <p className="text-[11px] font-semibold text-[#DBEAFE]">
                    {branding.schoolName}
                  </p>
                  <p className="text-sm font-bold text-white">SPMB Xaverius</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-blue-100 hover:bg-white/15 hover:text-white"
                aria-label="Tutup menu navigasi"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="border-b border-[#E2E8F0] px-4 py-3 dark:border-slate-800">
              <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                Tahun Ajaran
              </label>
              <select
                value={selectedYearId ?? ''}
                onChange={(e) => setSelectedYearId(Number(e.target.value))}
                className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-bold text-[#102A56] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                {years.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.code} {y.isActive ? '(Aktif)' : `(${y.status})`}
                  </option>
                ))}
              </select>
            </div>

            <nav className="flex-1 space-y-1 overflow-y-auto p-3">
              {navItems
                .filter((item) => item.visible)
                .map((item) => {
                  const active = activeNav === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveNav(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium ${
                        active
                          ? 'bg-gradient-to-r from-[#102A56] to-[#2563EB] text-white'
                          : 'text-slate-700 hover:bg-[#EFF6FF] dark:text-slate-300 dark:hover:bg-slate-800'
                      }`}
                    >
                      {item.icon}
                      <span>{item.label}</span>
                    </button>
                  );
                })}
            </nav>

            <div className="border-t border-[#E2E8F0] p-4 space-y-3 dark:border-slate-800">
              <PWAInstallButton
                compact
                onOpenInstallPage={() => {
                  setActiveNav('INSTALL_APP');
                  setMobileMenuOpen(false);
                }}
              />
              <button
                type="button"
                onClick={handleLogout}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-red-200 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-400"
              >
                <LogOut className="h-4 w-4" />
                <span>Keluar Sistem</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex flex-1 flex-col lg:pl-64 min-w-0">
        {/* Top Bar */}
        <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-[#E2E8F0] bg-white/95 px-4 py-3 backdrop-blur-xs sm:px-6 dark:border-slate-800 dark:bg-[#0F1E3A]/95">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-xl border border-[#E2E8F0] p-2 text-slate-700 hover:bg-[#EFF6FF] lg:hidden dark:border-slate-700 dark:text-slate-200"
              aria-label="Buka menu navigasi"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="hidden sm:block">
              <SchoolLogo
                logoData={branding.logoData}
                schoolName={branding.schoolName}
                sizeClass="h-9 w-9"
              />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-base sm:text-lg font-bold text-[#102A56] dark:text-white">
                {pageTitleMap[activeNav]}
              </h1>
              <p className="hidden sm:block text-xs text-slate-500 dark:text-slate-400">
                {branding.appName} · Tahun Ajaran{' '}
                <span className="font-mono font-semibold text-[#2563EB] dark:text-blue-300">
                  {activeYearObj?.code || '-'}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {user.permissions.canCreateApplicant && (
              <button
                type="button"
                onClick={() => {
                  setEditingApplicant(null);
                  setFormOpen(true);
                }}
                className="hidden sm:inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-95 shadow-xs whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5 text-[#DBEAFE]" />
                <span>Daftar Baru</span>
              </button>
            )}

            {/* Notifications Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((prev) => !prev)}
                className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white text-slate-700 hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                aria-label="Notifikasi"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#2563EB] px-1 text-[10px] font-bold text-white">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 max-w-[90vw] rounded-2xl border border-[#E2E8F0] bg-white p-3 shadow-xl dark:border-slate-800 dark:bg-[#0F1E3A] z-50">
                  <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-2 dark:border-slate-800">
                    <span className="text-xs font-bold text-[#102A56] dark:text-white">
                      Notifikasi Sistem
                    </span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={handleMarkAllRead}
                        className="text-[11px] font-semibold text-[#2563EB] hover:underline dark:text-blue-300"
                      >
                        Tandai semua dibaca
                      </button>
                    )}
                  </div>
                  <div className="mt-2 max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {notifications.length === 0 ? (
                      <p className="py-6 text-center text-xs text-slate-400">
                        Belum ada notifikasi
                      </p>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => handleMarkNotificationRead(n)}
                          className={`w-full py-2.5 px-2 text-left rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/50 ${
                            !n.isRead ? 'bg-[#DBEAFE]/45 dark:bg-blue-950/40' : ''
                          }`}
                        >
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {n.title}
                          </p>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                            {n.message}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={handleToggleDarkMode}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white text-slate-700 hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              aria-label="Ubah mode warna"
            >
              {darkMode ? (
                <Sun className="h-4 w-4 text-blue-300" />
              ) : (
                <Moon className="h-4 w-4 text-[#102A56]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveNav('SETTINGS')}
              className="hidden md:flex items-center gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-left hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-800"
            >
              <BarChart3 className="h-3.5 w-3.5 text-[#2563EB] dark:text-blue-300" />
              <span className="max-w-[120px] truncate text-xs font-semibold text-[#102A56] dark:text-slate-100">
                {user.fullName}
              </span>
            </button>
          </div>
        </header>

        {/* Active View Content */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {activeNav === 'DASHBOARD' && (
            <DashboardView
              user={user}
              branding={branding}
              settings={settings}
              stats={dashboardStats}
              loading={loadingStats}
              years={years}
              selectedYearId={selectedYearId}
              selectedWave={selectedWave}
              onSelectYear={(id) => setSelectedYearId(id)}
              onSelectWave={(wave) => setSelectedWave(wave)}
              onAddApplicant={() => {
                setEditingApplicant(null);
                setFormOpen(true);
              }}
              onOpenApplicants={() => setActiveNav('APPLICANTS')}
              onOpenPayments={() => setActiveNav('PAYMENTS')}
              onViewApplicant={openApplicantDetail}
              onOpenInstallPage={() => setActiveNav('INSTALL_APP')}
            />
          )}

          {activeNav === 'APPLICANTS' && (
            <ApplicantsTableView
              user={user}
              years={years}
              selectedYearId={selectedYearId}
              selectedWave={selectedWave}
              settings={settings}
              logoData={branding.logoData}
              schoolName={branding.schoolName}
              onSelectYear={(val) => {
                if (val !== 'all') setSelectedYearId(val);
              }}
              onSelectWave={(wave) => setSelectedWave(wave)}
              onAddApplicant={() => {
                setEditingApplicant(null);
                setFormOpen(true);
              }}
              onViewApplicant={openApplicantDetail}
              onEditApplicant={openEditApplicant}
              onOpenPaymentModal={openPaymentModal}
              refreshTrigger={refreshCounter}
              onToast={pushToast}
              onDataChanged={handleAllDataChanged}
            />
          )}

          {activeNav === 'TPA' && (
            <TpaView
              user={user}
              years={years}
              selectedYearId={selectedYearId}
              onSelectYear={(id) => setSelectedYearId(id)}
              settings={settings}
              refreshTrigger={refreshCounter}
              onToast={pushToast}
            />
          )}

          {activeNav === 'PAYMENTS' && (
            <PaymentsOverviewView
              user={user}
              years={years}
              selectedYearId={selectedYearId}
              onSelectYear={(id) => setSelectedYearId(id)}
              settings={settings}
              refreshTrigger={refreshCounter}
              onOpenPaymentModal={openPaymentModal}
              onSettingsUpdated={() => loadWorkspaceData(selectedYearId)}
              onToast={pushToast}
            />
          )}

          {activeNav === 'ACADEMIC_YEARS' && (
            <AcademicYearsView
              user={user}
              years={years}
              selectedYearId={selectedYearId}
              onSelectWorkingYear={(id) => {
                setSelectedYearId(id);
                setActiveNav('DASHBOARD');
              }}
              onRefreshYears={() => loadWorkspaceData(selectedYearId)}
              onToast={pushToast}
            />
          )}

          {activeNav === 'REPORTS' && user.permissions.canViewReports && (
            <ReportsView
              user={user}
              years={years}
              selectedYearId={selectedYearId}
              onSelectYear={(id) => setSelectedYearId(id)}
              settings={settings}
              onToast={pushToast}
            />
          )}

          {activeNav === 'USERS' && user.role === 'ADMINISTRATOR' && (
            <UsersView currentUser={user} onToast={pushToast} />
          )}

          {activeNav === 'SETTINGS' && (
            <SettingsView
              user={user}
              settings={settings}
              selectedYearId={selectedYearId}
              darkMode={darkMode}
              onToggleDarkMode={handleToggleDarkMode}
              onSettingsUpdated={() => loadWorkspaceData(selectedYearId)}
              onUserUpdated={(updated) => setUser(updated)}
              onDataRestored={async () => {
                setRefreshCounter((c) => c + 1);
                await loadWorkspaceData(null);
              }}
              onToast={pushToast}
            />
          )}

          {activeNav === 'INSTALL_APP' && (
            <InstallAppView branding={branding} onToast={pushToast} />
          )}
        </main>
      </div>

      {/* Add / Edit Applicant Modal */}
      <ApplicantFormModal
        open={formOpen}
        years={years}
        defaultYearId={selectedYearId}
        defaultInitialPaymentAmount={settings?.defaultInitialPaymentAmount ?? 0}
        incomeOptions={settings?.incomeOptions}
        editingApplicant={editingApplicant}
        onClose={() => {
          setFormOpen(false);
          setEditingApplicant(null);
        }}
        onSaved={handleAllDataChanged}
        onToast={pushToast}
      />

      {/* Applicant Detail Modal */}
      <ApplicantDetailModal
        applicant={detailApplicant}
        user={user}
        settings={settings}
        onClose={() => setDetailApplicant(null)}
        onEdit={(app) => {
          setDetailApplicant(null);
          setEditingApplicant(app);
          setFormOpen(true);
        }}
        onOpenPaymentModal={(app) => setPaymentApplicant(app)}
        onStatusUpdated={handleAllDataChanged}
        onToast={pushToast}
      />

      {/* Applicant Payment & Uniform Modal */}
      <ApplicantPaymentModal
        applicant={paymentApplicant}
        user={user}
        settings={settings}
        onClose={() => setPaymentApplicant(null)}
        onUpdated={async (updated) => {
          setPaymentApplicant(updated);
          await handleAllDataChanged();
        }}
        onToast={pushToast}
      />

      <ExitConfirmDialog
        open={exitConfirmOpen}
        loading={exitConfirmLoading}
        onCancel={() => setExitConfirmOpen(false)}
        onConfirm={handleConfirmExit}
      />
      <OfflineIndicator />
      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))}
      />
    </div>
  );
}
