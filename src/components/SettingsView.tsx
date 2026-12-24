import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Cloud,
  Database,
  Download,
  Edit3,
  History,
  Image as ImageIcon,
  Loader2,
  Moon,
  PenTool,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Stamp,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  apiFetch,
  formatRupiah,
  getAuthToken,
  type ActivityLogItem,
  type AuthUser,
  type SchoolSettingsData,
} from '../lib/api.ts';
import { DEFAULT_INCOME_OPTIONS, resolveIncomeOptions } from '../lib/constants.ts';
import {
  DEFAULT_FEE_CONFIG,
  resolveFeeConfig,
  sanitizeNonNegInt,
  UNIFORM_CATALOG,
  type FeeConfig,
} from '../lib/finance.ts';
import {
  DEFAULT_SIGNATURE_ASSETS,
  validateSignatureImageDataUrl,
  type SchoolSignatureAssets,
} from '../lib/signatureAssets.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { GoogleWorkspacePanel } from './GoogleWorkspacePanel.tsx';
import { SchoolLogo } from './SchoolLogo.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import { TreasurerStampModal } from './TreasurerStampModal.tsx';

interface SettingsViewProps {
  user: AuthUser;
  settings: SchoolSettingsData | null;
  selectedYearId?: number | null;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onSettingsUpdated: () => Promise<void>;
  onUserUpdated: (user: AuthUser) => void;
  onDataRestored: () => Promise<void>;
  onToast: (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    description?: string,
  ) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  user,
  settings,
  selectedYearId,
  darkMode,
  onToggleDarkMode,
  onSettingsUpdated,
  onUserUpdated,
  onDataRestored,
  onToast,
}) => {
  const canManageSettings = user.permissions.canManageSettings;
  const canManageStamp =
    user.role === 'ADMINISTRATOR' ||
    Boolean(user.permissions.canManageStamp) ||
    canManageSettings;

  const [subTab, setSubTab] = useState<
    'SCHOOL' | 'SIGNATURES' | 'GOOGLE_WORKSPACE' | 'ACCOUNT' | 'BACKUP' | 'LOGS'
  >(canManageSettings ? 'SCHOOL' : canManageStamp ? 'SIGNATURES' : 'ACCOUNT');

  // School settings form
  const [schoolName, setSchoolName] = useState(settings?.schoolName || 'SMP Xaverius Metro');
  const [appName, setAppName] = useState(settings?.appName || 'SPMB SMP XAVERIUS METRO');
  const [tagline, setTagline] = useState(
    settings?.tagline || 'Smart Admission Management System',
  );
  const [logoData, setLogoData] = useState<string | null>(settings?.logoData || null);
  const [address, setAddress] = useState(settings?.address || '');
  const [phone, setPhone] = useState(settings?.phone || '');
  const [email, setEmail] = useState(settings?.email || '');
  const [website, setWebsite] = useState(settings?.website || '');
  const [principalName, setPrincipalName] = useState(settings?.principalName || '');
  const [principalNip, setPrincipalNip] = useState(settings?.principalNip || '');
  const [committeeHeadName, setCommitteeHeadName] = useState(
    settings?.committeeHeadName || '',
  );
  const [secretaryNiy, setSecretaryNiy] = useState(settings?.secretaryNiy || '');
  const [treasurerName, setTreasurerName] = useState(
    settings?.treasurerName || 'Bendahara Sekolah',
  );
  const [treasurerNiy, setTreasurerNiy] = useState(settings?.treasurerNiy || '');
  const [editingTreasurer, setEditingTreasurer] = useState(true);
  const [regNumberFormat, setRegNumberFormat] = useState(
    settings?.regNumberFormat || 'SPMB-{TAHUN}-{URUT}',
  );
  const [defaultInitialPaymentAmount, setDefaultInitialPaymentAmount] = useState(
    String(settings?.defaultInitialPaymentAmount ?? 0),
  );
  const [notifyOnNewApplicant, setNotifyOnNewApplicant] = useState(
    settings?.notifyOnNewApplicant ?? true,
  );
  const [notifyOnIncompleteDocs, setNotifyOnIncompleteDocs] = useState(
    settings?.notifyOnIncompleteDocs ?? true,
  );
  const [notifyOnDuplicateNisn, setNotifyOnDuplicateNisn] = useState(
    settings?.notifyOnDuplicateNisn ?? true,
  );
  const [incomeOptions, setIncomeOptions] = useState<string[]>(() =>
    resolveIncomeOptions(settings?.incomeOptions),
  );
  const [feeConfig, setFeeConfig] = useState<FeeConfig>(() =>
    resolveFeeConfig(settings?.feeConfig),
  );
  const [signatureAssets, setSignatureAssets] = useState<SchoolSignatureAssets>(() => ({
    ...DEFAULT_SIGNATURE_ASSETS,
    ...(settings?.signatureAssets || {}),
  }));
  const [applyToYear, setApplyToYear] = useState(false);
  const [newIncomeOption, setNewIncomeOption] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  const [togglingActiveField, setTogglingActiveField] = useState<string | null>(null);
  const [stampModalOpen, setStampModalOpen] = useState(false);

  // Personal profile & password form
  const [myFullName, setMyFullName] = useState(user.fullName);
  const [myPhone, setMyPhone] = useState(user.phone || '');
  const [myPosition, setMyPosition] = useState(user.position || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Backup & Restore
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [pendingRestoreData, setPendingRestoreData] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreReport, setRestoreReport] = useState<{
    success: boolean;
    schemaVersion?: string;
    safetyBackupPath?: string | null;
    beforeCounts?: Record<string, number>;
    afterCounts?: Record<string, number>;
    restoredCounts?: Record<string, number>;
    invalidRecords?: Array<{ table: string; field?: string; reason: string }>;
    missingRelations?: Array<{ table: string; field?: string; reason: string }>;
    warnings?: string[];
    firebaseAuthStatus?: { status: string; message: string; missingUids?: string[] };
    errorMessage?: string;
  } | null>(null);

  // Activity logs
  const [logs, setLogs] = useState<ActivityLogItem[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [pendingSubTab, setPendingSubTab] = useState<
    'SCHOOL' | 'SIGNATURES' | 'GOOGLE_WORKSPACE' | 'ACCOUNT' | 'BACKUP' | 'LOGS' | null
  >(null);

  const isSchoolDirty = useMemo(() => {
    if (!settings || subTab !== 'SCHOOL') return false;
    return (
      schoolName !== settings.schoolName ||
      appName !== settings.appName ||
      tagline !== settings.tagline ||
      (logoData || null) !== (settings.logoData || null) ||
      address !== settings.address ||
      phone !== settings.phone ||
      email !== settings.email ||
      website !== (settings.website || '') ||
      principalName !== settings.principalName ||
      principalNip !== (settings.principalNip || '') ||
      committeeHeadName !== settings.committeeHeadName ||
      secretaryNiy !== (settings.secretaryNiy || '') ||
      treasurerName !== (settings.treasurerName || 'Bendahara Sekolah') ||
      treasurerNiy !== (settings.treasurerNiy || '') ||
      regNumberFormat !== settings.regNumberFormat ||
      defaultInitialPaymentAmount !== String(settings.defaultInitialPaymentAmount ?? 0) ||
      notifyOnNewApplicant !== settings.notifyOnNewApplicant ||
      notifyOnIncompleteDocs !== settings.notifyOnIncompleteDocs ||
      notifyOnDuplicateNisn !== settings.notifyOnDuplicateNisn ||
      JSON.stringify(incomeOptions) !== JSON.stringify(resolveIncomeOptions(settings.incomeOptions)) ||
      JSON.stringify(feeConfig) !== JSON.stringify(resolveFeeConfig(settings.feeConfig))
    );
  }, [
    settings,
    subTab,
    schoolName,
    appName,
    tagline,
    logoData,
    address,
    phone,
    email,
    website,
    principalName,
    principalNip,
    committeeHeadName,
    secretaryNiy,
    treasurerName,
    treasurerNiy,
    regNumberFormat,
    defaultInitialPaymentAmount,
    notifyOnNewApplicant,
    notifyOnIncompleteDocs,
    notifyOnDuplicateNisn,
    incomeOptions,
    feeConfig,
  ]);

  const isSignaturesDirty = useMemo(() => {
    if (!settings || subTab !== 'SIGNATURES') return false;
    return (
      principalName !== settings.principalName ||
      principalNip !== (settings.principalNip || '') ||
      committeeHeadName !== settings.committeeHeadName ||
      secretaryNiy !== (settings.secretaryNiy || '') ||
      treasurerName !== (settings.treasurerName || 'Bendahara Sekolah') ||
      treasurerNiy !== (settings.treasurerNiy || '') ||
      JSON.stringify(signatureAssets) !==
        JSON.stringify({
          ...DEFAULT_SIGNATURE_ASSETS,
          ...(settings.signatureAssets || {}),
        })
    );
  }, [
    settings,
    subTab,
    principalName,
    principalNip,
    committeeHeadName,
    secretaryNiy,
    treasurerName,
    treasurerNiy,
    signatureAssets,
  ]);

  const isAccountDirty = useMemo(() => {
    if (subTab !== 'ACCOUNT') return false;
    return (
      myFullName !== user.fullName ||
      myPhone !== (user.phone || '') ||
      myPosition !== (user.position || '') ||
      currentPassword !== '' ||
      newPassword !== ''
    );
  }, [subTab, myFullName, myPhone, myPosition, currentPassword, newPassword, user]);

  const requestSwitchSubTab = (
    target: 'SCHOOL' | 'SIGNATURES' | 'GOOGLE_WORKSPACE' | 'ACCOUNT' | 'BACKUP' | 'LOGS',
  ) => {
    if (target === subTab) return;
    if (isSchoolDirty || isSignaturesDirty || isAccountDirty) {
      setPendingSubTab(target);
      return;
    }
    setSubTab(target);
  };

  useEffect(() => {
    if (!settings) return;
    setSchoolName(settings.schoolName);
    setAppName(settings.appName);
    setTagline(settings.tagline);
    setLogoData(settings.logoData);
    setAddress(settings.address);
    setPhone(settings.phone);
    setEmail(settings.email);
    setWebsite(settings.website || '');
    setPrincipalName(settings.principalName);
    setPrincipalNip(settings.principalNip || '');
    setCommitteeHeadName(settings.committeeHeadName);
    setSecretaryNiy(settings.secretaryNiy || '');
    setTreasurerName(settings.treasurerName || 'Bendahara Sekolah');
    setTreasurerNiy(settings.treasurerNiy || '');
    setRegNumberFormat(settings.regNumberFormat);
    setDefaultInitialPaymentAmount(String(settings.defaultInitialPaymentAmount ?? 0));
    setNotifyOnNewApplicant(settings.notifyOnNewApplicant);
    setNotifyOnIncompleteDocs(settings.notifyOnIncompleteDocs);
    setNotifyOnDuplicateNisn(settings.notifyOnDuplicateNisn);
    setIncomeOptions(resolveIncomeOptions(settings.incomeOptions));
    setFeeConfig(resolveFeeConfig(settings.feeConfig));
    setSignatureAssets({
      ...DEFAULT_SIGNATURE_ASSETS,
      ...(settings.signatureAssets || {}),
    });
  }, [settings]);

  useEffect(() => {
    if (subTab !== 'LOGS') return;
    setLoadingLogs(true);
    apiFetch<{ logs: ActivityLogItem[] }>('/api/activity-logs?limit=150')
      .then((res) => setLogs(res.logs))
      .catch(() => {})
      .finally(() => setLoadingLogs(false));
  }, [subTab]);

  const handleLogoUpload = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      onToast('warning', 'Logo Terlalu Besar', 'Maksimal ukuran file logo adalah 2 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setLogoData(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  type SignatureImageSlotKey =
    | 'principalSignatureData'
    | 'officialStampData'
    | 'secretarySignatureData'
    | 'secretaryStampData'
    | 'treasurerSignatureData'
    | 'treasurerStampData';

  type SignatureActiveFlagKey =
    | 'principalSignatureActive'
    | 'officialStampActive'
    | 'secretarySignatureActive'
    | 'secretaryStampActive'
    | 'treasurerSignatureActive'
    | 'treasurerStampActive';

  const handleSignatureAssetUpload = (
    field: SignatureImageSlotKey,
    activeField: SignatureActiveFlagKey,
    label: string,
    file: File | undefined,
  ) => {
    if (!file) return;
    const allowedMime = ['image/png', 'image/jpeg', 'image/jpg'];
    const lowerName = file.name.toLowerCase();
    const hasAllowedExt =
      lowerName.endsWith('.png') || lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg');
    if (!allowedMime.includes(file.type.toLowerCase()) && !hasAllowedExt) {
      onToast(
        'warning',
        'Format Gambar Tidak Didukung',
        `${label} harus berformat PNG, JPG, atau JPEG.`,
      );
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      onToast(
        'warning',
        'Ukuran Gambar Terlalu Besar',
        `Maksimal ukuran file ${label} adalah 2 MB.`,
      );
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const validation = validateSignatureImageDataUrl(reader.result, label);
        if (!validation.valid) {
          onToast('warning', 'File Tidak Valid', validation.error);
          return;
        }
        setSignatureAssets((prev) => ({
          ...prev,
          [field]: validation.value,
          [activeField]: true,
        }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleToggleSignatureAssetActive = async (
    activeField: SignatureActiveFlagKey,
    label: string,
  ) => {
    const nextActive = signatureAssets[activeField] === false;
    setTogglingActiveField(activeField);
    try {
      let res: { settings: SchoolSettingsData };
      if (canManageSettings) {
        res = await apiFetch<{ settings: SchoolSettingsData }>('/api/settings', {
          method: 'PUT',
          body: JSON.stringify({
            signatureAssets: {
              [activeField]: nextActive,
            },
          }),
        });
      } else if (
        canManageStamp &&
        (activeField === 'treasurerStampActive' ||
          activeField === 'officialStampActive' ||
          activeField === 'secretaryStampActive')
      ) {
        res = await apiFetch<{ settings: SchoolSettingsData }>(
          '/api/treasurer/stamp/settings',
          {
            method: 'PUT',
            body: JSON.stringify({
              [activeField]: nextActive,
            }),
          },
        );
      } else {
        onToast(
          'error',
          'Akses Terbatas',
          'Anda tidak memiliki hak akses untuk mengubah status tampilan tanda tangan atau stempel ini.',
        );
        return;
      }

      if (res.settings?.signatureAssets) {
        setSignatureAssets({
          ...DEFAULT_SIGNATURE_ASSETS,
          ...res.settings.signatureAssets,
        });
      } else {
        setSignatureAssets((prev) => ({
          ...prev,
          [activeField]: nextActive,
        }));
      }
      await onSettingsUpdated();
      onToast(
        'success',
        nextActive ? `${label} Diaktifkan` : `${label} Dinonaktifkan`,
        nextActive
          ? `${label} akan otomatis tampil pada dokumen cetak & PDF pejabat terkait.`
          : `${label} disembunyikan dari cetakan pejabat terkait tanpa menghapus gambar tersimpan.`,
      );
    } catch (err) {
      onToast(
        'error',
        'Gagal Menyimpan Status',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setTogglingActiveField(null);
    }
  };

  const handleAddIncomeOption = () => {
    const trimmed = newIncomeOption.trim();
    if (!trimmed) return;
    if (incomeOptions.includes(trimmed)) {
      onToast('warning', 'Pilihan Sudah Ada', `"${trimmed}" sudah terdaftar.`);
      return;
    }
    setIncomeOptions((prev) => [...prev, trimmed]);
    setNewIncomeOption('');
  };

  const persistSettings = async () => {
    const cleanedIncomeOptions = incomeOptions.map((o) => o.trim()).filter(Boolean);
    if (cleanedIncomeOptions.length === 0) {
      onToast(
        'warning',
        'Pilihan Penghasilan Kosong',
        'Minimal harus ada 1 pilihan penghasilan orang tua/wali.',
      );
      return;
    }
    setSavingSettings(true);
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          schoolName,
          appName,
          tagline,
          logoData,
          address,
          phone,
          email,
          website,
          principalName,
          principalNip,
          committeeHeadName,
          secretaryNiy,
          treasurerName: treasurerName.trim() || 'Bendahara Sekolah',
          treasurerNiy: treasurerNiy.trim() || '-',
          regNumberFormat,
          defaultInitialPaymentAmount: Math.max(0, Number(defaultInitialPaymentAmount) || 0),
          notifyOnNewApplicant,
          notifyOnIncompleteDocs,
          notifyOnDuplicateNisn,
          incomeOptions: cleanedIncomeOptions,
          feeConfig,
          signatureAssets,
          ...(applyToYear && selectedYearId
            ? { applyFeeConfigToYearId: selectedYearId }
            : {}),
        }),
      });
      await onSettingsUpdated();
      onToast(
        'success',
        'Pengaturan Disimpan',
        'Profil sekolah, identitas pejabat, tanda tangan & stempel resmi, tarif biaya SPMB, dan harga seragam telah disimpan permanen.',
      );
    } catch (err) {
      onToast(
        'error',
        'Gagal Menyimpan Pengaturan',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistSettings();
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await apiFetch<{ user: AuthUser }>('/api/auth/profile', {
        method: 'PUT',
        body: JSON.stringify({
          fullName: myFullName,
          phone: myPhone,
          position: myPosition,
          ...(newPassword.trim() ? { currentPassword, newPassword } : {}),
        }),
      });
      onUserUpdated(res.user);
      setCurrentPassword('');
      setNewPassword('');
      onToast('success', 'Profil Diperbarui', 'Data akun Anda telah disimpan.');
    } catch (err) {
      onToast(
        'error',
        'Gagal Memperbarui Profil',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const handleDownloadBackup = async () => {
    try {
      const token = getAuthToken();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (backupPassphrase.trim()) {
        headers['x-backup-passphrase'] = backupPassphrase.trim();
      }
      const res = await fetch('/api/backup/export', { headers });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(
          typeof errBody?.error === 'string'
            ? errBody.error
            : 'Gagal mengunduh cadangan database.',
        );
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `spmb-xaverius-metro-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onToast(
        'success',
        'Backup Database Diunduh',
        backupPassphrase.trim()
          ? 'File backup terenkripsi penuh (AES-256-GCM) siap disimpan di tempat aman.'
          : 'File JSON lengkap (14 tabel termasuk users dengan hash terproteksi) berhasil diunduh.',
      );
    } catch (err) {
      onToast(
        'error',
        'Gagal Ekspor Backup',
        err instanceof Error ? err.message : undefined,
      );
    }
  };

  const handleSelectBackupFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        const isEncrypted =
          parsed?.format === 'SPMB_ENCRYPTED_BACKUP' && parsed?.encrypted === true;
        if (!isEncrypted && !parsed?.data?.academicYears) {
          onToast('error', 'Format Backup Tidak Valid', 'Gunakan file ekspor JSON resmi SPMB.');
          return;
        }
        setRestoreReport(null);
        setRestorePassphrase('');
        setPendingRestoreData(parsed);
      } catch {
        onToast('error', 'File Rusak', 'Tidak dapat membaca file JSON backup.');
      }
    };
    reader.readAsText(file);
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestoreData) return;
    setRestoring(true);
    setRestoreReport(null);
    try {
      const res = await apiFetch<{
        success: boolean;
        schemaVersion: string;
        safetyBackupPath: string | null;
        beforeCounts: Record<string, number>;
        afterCounts: Record<string, number>;
        restoredCounts: Record<string, number>;
        invalidRecords: Array<{ table: string; field?: string; reason: string }>;
        missingRelations: Array<{ table: string; field?: string; reason: string }>;
        warnings: string[];
        firebaseAuthStatus: { status: string; message: string; missingUids?: string[] };
        restoredYears: number;
        restoredApplicants: number;
      }>('/api/backup/restore', {
        method: 'POST',
        body: JSON.stringify({
          backup: pendingRestoreData,
          confirmed: true,
          passphrase: restorePassphrase.trim() || undefined,
        }),
      });
      setPendingRestoreData(null);
      setRestorePassphrase('');
      setRestoreReport(res);
      await onDataRestored();
      onToast(
        'success',
        'Database Berhasil Dipulihkan',
        `${res.restoredYears} tahun ajaran dan ${res.restoredApplicants} pendaftar telah dipulihkan secara utuh.`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memulihkan database.';
      setRestoreReport({
        success: false,
        errorMessage: message,
      });
      onToast('error', 'Pemulihan Gagal', message);
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xl font-bold text-[#102A56] dark:text-slate-100">
              Pengaturan Aplikasi & Keamanan
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Profil sekolah, nominal pembayaran awal, unggah logo, backup database, dan riwayat aktivitas permanen
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="inline-flex items-center gap-2 rounded-xl border border-[#E2E8F0] px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-[#DBEAFE]/40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {darkMode ? <Sun className="h-4 w-4 text-[#60A5FA]" /> : <Moon className="h-4 w-4" />}
              <span>{darkMode ? 'Light Mode' : 'Dark Mode'}</span>
            </button>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
          {user.permissions.canManageSettings && (
            <button
              type="button"
              onClick={() => requestSwitchSubTab('SCHOOL')}
              className={`rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
                subTab === 'SCHOOL'
                  ? 'bg-gradient-to-r from-[#102A56] to-[#2563EB] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              Profil Sekolah & Nominal Pembayaran
            </button>
          )}
          {(canManageSettings || canManageStamp) && (
            <button
              type="button"
              onClick={() => requestSwitchSubTab('SIGNATURES')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
                subTab === 'SIGNATURES'
                  ? 'bg-gradient-to-r from-[#102A56] to-[#2563EB] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              <Stamp className="h-3.5 w-3.5" />
              <span>PENGATURAN TANDA TANGAN DAN STEMPEL</span>
            </button>
          )}
          {user.permissions.canManageSettings && (
            <button
              type="button"
              onClick={() => requestSwitchSubTab('GOOGLE_WORKSPACE')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
                subTab === 'GOOGLE_WORKSPACE'
                  ? 'bg-gradient-to-r from-[#102A56] to-[#2563EB] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              <Cloud className="h-3.5 w-3.5" />
              <span>INTEGRASI GOOGLE WORKSPACE</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => requestSwitchSubTab('ACCOUNT')}
            className={`rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
              subTab === 'ACCOUNT'
                ? 'bg-gradient-to-r from-[#102A56] to-[#2563EB] text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            Profil Saya & Password
          </button>
          {user.permissions.canBackupRestore && (
            <button
              type="button"
              onClick={() => requestSwitchSubTab('BACKUP')}
              className={`rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
                subTab === 'BACKUP'
                  ? 'bg-gradient-to-r from-[#102A56] to-[#2563EB] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              Backup & Pemulihan DB
            </button>
          )}
          <button
            type="button"
            onClick={() => requestSwitchSubTab('LOGS')}
            className={`rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
              subTab === 'LOGS'
                ? 'bg-gradient-to-r from-[#102A56] to-[#2563EB] text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            Riwayat Aktivitas (Audit Log)
          </button>
        </div>
      </section>

      {/* SCHOOL SETTINGS */}
      {subTab === 'SCHOOL' && user.permissions.canManageSettings && (
        <form
          onSubmit={handleSaveSettings}
          className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 space-y-6 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center border-b border-slate-100 pb-6 dark:border-slate-800">
            <SchoolLogo logoData={logoData} schoolName={schoolName} sizeClass="h-20 w-20" />
            <div className="space-y-2">
              <p className="text-sm font-bold text-[#102A56] dark:text-slate-100">
                Logo Resmi Sekolah
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Logo akan tampil di halaman login, header dashboard, formulir pendaftaran, dan seluruh kop laporan PDF/cetak.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-[#DBEAFE]/40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                  <Upload className="h-3.5 w-3.5 text-[#2563EB]" />
                  <span>Unggah Logo Baru</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleLogoUpload(e.target.files?.[0])}
                  />
                </label>
                {logoData && (
                  <button
                    type="button"
                    onClick={() => setLogoData(null)}
                    className="rounded-xl border border-[#E2E8F0] px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-400"
                  >
                    Gunakan Logo Bawaan
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Nama Sekolah</label>
              <input
                type="text"
                required
                value={schoolName}
                onChange={(e) => setSchoolName(e.target.value)}
                className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Nama Aplikasi</label>
              <input
                type="text"
                required
                value={appName}
                onChange={(e) => setAppName(e.target.value)}
                className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Tagline</label>
              <input
                type="text"
                required
                value={tagline}
                onChange={(e) => setTagline(e.target.value)}
                className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
          </div>

          <div className="rounded-xl border border-[#DBEAFE] bg-[#DBEAFE]/25 p-4 dark:border-blue-900/60 dark:bg-blue-950/20">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 items-center">
              <div>
                <p className="text-xs font-bold text-[#102A56] dark:text-[#93C5FD]">
                  Nominal Pembayaran Awal Default (Configurable)
                </p>
                <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
                  Nilai ini digunakan otomatis saat pendaftaran baru jika tahun ajaran tidak mengatur nominal khusus. Saat ini:{' '}
                  <strong className="font-mono text-[#102A56] dark:text-white">
                    {formatRupiah(Number(defaultInitialPaymentAmount) || 0)}
                  </strong>
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Nominal Pembayaran Awal (Rupiah)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={defaultInitialPaymentAmount}
                  onChange={(e) => setDefaultInitialPaymentAmount(e.target.value)}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2.5 text-sm font-mono font-semibold text-[#102A56] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Alamat Sekolah</label>
            <input
              type="text"
              required
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Nomor Telepon</label>
              <input
                type="text"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm font-mono dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Email Sekolah</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Format Nomor Pendaftaran</label>
              <input
                type="text"
                required
                value={regNumberFormat}
                onChange={(e) => setRegNumberFormat(e.target.value)}
                className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm font-mono dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold mb-1">Nama Kepala Sekolah</label>
              <input
                type="text"
                value={principalName}
                onChange={(e) => setPrincipalName(e.target.value)}
                placeholder="Nama lengkap Kepala Sekolah"
                className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">NIY Kepala Sekolah</label>
              <input
                type="text"
                value={principalNip}
                onChange={(e) => setPrincipalNip(e.target.value)}
                placeholder="Nomor Induk Yayasan Kepala Sekolah"
                className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm font-mono dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Nama Sekretaris Sekolah</label>
              <input
                type="text"
                value={committeeHeadName}
                onChange={(e) => setCommitteeHeadName(e.target.value)}
                placeholder="Nama lengkap Sekretaris Sekolah"
                className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Tampil otomatis sebagai penandatangan Sekretaris Sekolah pada seluruh laporan resmi & rekapitulasi SPMB.
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">NIY Sekretaris Sekolah</label>
              <input
                type="text"
                value={secretaryNiy}
                onChange={(e) => setSecretaryNiy(e.target.value)}
                placeholder="Nomor Induk Yayasan Sekretaris Sekolah"
                className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm font-mono dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
          </div>

          {/* IDENTITAS BENDAHARA SEKOLAH */}
          <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF]/60 p-4 sm:p-5 space-y-4 dark:border-blue-900/60 dark:bg-blue-950/25">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DBEAFE] pb-3 dark:border-blue-900/50">
              <div>
                <h3 className="text-sm font-bold tracking-wide text-[#102A56] dark:text-[#93C5FD]">
                  IDENTITAS BENDAHARA SEKOLAH
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                  Digunakan pada kolom Petugas Penerima dan tanda tangan Bendahara Sekolah pada kuitansi pembayaran, rincian biaya pendidikan, pembelian seragam, dan laporan keuangan SPMB.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingTreasurer((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    editingTreasurer
                      ? 'border-[#2563EB] bg-white text-[#2563EB] dark:bg-slate-900'
                      : 'border-[#E2E8F0] bg-white text-[#102A56] hover:bg-[#DBEAFE]/50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                  }`}
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  <span>{editingTreasurer ? 'Selesai Ubah' : 'Edit Data'}</span>
                </button>
                <button
                  type="button"
                  disabled={savingSettings}
                  onClick={persistSettings}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-60"
                >
                  {savingSettings ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5 text-[#DBEAFE]" />
                  )}
                  <span>Simpan Pengaturan</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="treasurer-name-input"
                  className="block text-xs font-semibold mb-1 text-[#102A56] dark:text-slate-200"
                >
                  Nama Bendahara Sekolah
                </label>
                <input
                  id="treasurer-name-input"
                  type="text"
                  disabled={!editingTreasurer}
                  value={treasurerName}
                  onChange={(e) => setTreasurerName(e.target.value)}
                  placeholder="Nama lengkap Bendahara Sekolah"
                  className={`w-full rounded-xl border px-3.5 py-2.5 text-sm transition-colors ${
                    editingTreasurer
                      ? 'border-[#2563EB] bg-white text-[#0F172A] dark:border-blue-500 dark:bg-slate-900 dark:text-white'
                      : 'border-[#E2E8F0] bg-slate-100/80 text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300'
                  }`}
                />
              </div>
              <div>
                <label
                  htmlFor="treasurer-niy-input"
                  className="block text-xs font-semibold mb-1 text-[#102A56] dark:text-slate-200"
                >
                  NIY Bendahara Sekolah
                </label>
                <input
                  id="treasurer-niy-input"
                  type="text"
                  disabled={!editingTreasurer}
                  value={treasurerNiy}
                  onChange={(e) => setTreasurerNiy(e.target.value)}
                  placeholder="Nomor Induk Yayasan Bendahara Sekolah"
                  className={`w-full rounded-xl border px-3.5 py-2.5 text-sm font-mono transition-colors ${
                    editingTreasurer
                      ? 'border-[#2563EB] bg-white text-[#0F172A] dark:border-blue-500 dark:bg-slate-900 dark:text-white'
                      : 'border-[#E2E8F0] bg-slate-100/80 text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300'
                  }`}
                />
              </div>
            </div>
          </div>

          {/* Shortcut info to dedicated Tanda Tangan & Stempel submenu */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#BFDBFE] bg-[#F8FAFC] p-4 dark:border-blue-900/60 dark:bg-slate-800/40">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#102A56] text-white dark:bg-blue-600">
                <Stamp className="h-4 w-4" />
              </div>
              <div>
                <p className="text-xs font-bold text-[#102A56] dark:text-[#93C5FD]">
                  PENGATURAN TANDA TANGAN DAN STEMPEL
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Kelola unggahan tanda tangan Kepala Sekolah, Sekretaris, Bendahara, dan Stempel resmi SMP Xaverius Metro.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => requestSwitchSubTab('SIGNATURES')}
              className="rounded-xl border border-[#2563EB] bg-white px-3.5 py-2 text-xs font-semibold text-[#102A56] hover:bg-[#EFF6FF] dark:bg-slate-900 dark:text-blue-300"
            >
              Buka Pengaturan Tanda Tangan & Stempel
            </button>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] p-4 space-y-2.5 dark:border-slate-800">
            <p className="text-xs font-bold text-[#102A56] dark:text-slate-200">
              Pengaturan Notifikasi Sistem
            </p>
            <label className="flex items-center gap-2.5 text-xs">
              <input
                type="checkbox"
                checked={notifyOnNewApplicant}
                onChange={(e) => setNotifyOnNewApplicant(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#2563EB]"
              />
              <span>Buat notifikasi setiap ada calon murid baru yang didaftarkan</span>
            </label>
            <label className="flex items-center gap-2.5 text-xs">
              <input
                type="checkbox"
                checked={notifyOnIncompleteDocs}
                onChange={(e) => setNotifyOnIncompleteDocs(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#2563EB]"
              />
              <span>Peringatkan jika pendaftar berstatus Berkas Belum Lengkap</span>
            </label>
            <label className="flex items-center gap-2.5 text-xs">
              <input
                type="checkbox"
                checked={notifyOnDuplicateNisn}
                onChange={(e) => setNotifyOnDuplicateNisn(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#2563EB]"
              />
              <span>Kirim peringatan otomatis jika terdeteksi NISN ganda</span>
            </label>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] p-4 space-y-3 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-[#102A56] dark:text-slate-200">
                  Pilihan Penghasilan Orang Tua / Wali per Bulan
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Daftar pilihan ini muncul pada kolom Penghasilan Ayah dan Penghasilan Ibu di formulir pendaftaran.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIncomeOptions([...DEFAULT_INCOME_OPTIONS])}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-[#102A56] hover:bg-[#DBEAFE]/50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <RotateCcw className="h-3.5 w-3.5 text-[#2563EB]" />
                <span>Reset Standar</span>
              </button>
            </div>

            <div className="space-y-2">
              {incomeOptions.map((opt, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <span className="w-6 text-center font-mono text-[11px] font-semibold text-slate-400">
                    {idx + 1}.
                  </span>
                  <input
                    type="text"
                    value={opt}
                    onChange={(e) => {
                      const val = e.target.value;
                      setIncomeOptions((prev) =>
                        prev.map((item, i) => (i === idx ? val : item)),
                      );
                    }}
                    className="flex-1 rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                  />
                  {incomeOptions.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setIncomeOptions((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="rounded-lg p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50"
                      aria-label={`Hapus pilihan ${opt}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <input
                type="text"
                value={newIncomeOption}
                onChange={(e) => setNewIncomeOption(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddIncomeOption();
                  }
                }}
                placeholder="Tambah rentang penghasilan baru (misal: Rp10.000.001 – Rp15.000.000)"
                className="flex-1 min-w-[220px] rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              <button
                type="button"
                onClick={handleAddIncomeOption}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2 text-xs font-semibold text-[#102A56] hover:bg-[#DBEAFE] dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-200"
              >
                <Plus className="h-3.5 w-3.5 text-[#2563EB]" />
                <span>Tambah Pilihan</span>
              </button>
            </div>
          </div>

          {/* Kebijakan Tarif Uang Komputer, Dana Siswa & Harga Satuan Seragam */}
          <div className="rounded-xl border border-[#DBEAFE] bg-[#F8FAFC] p-4 space-y-4 dark:border-blue-900/50 dark:bg-slate-800/40">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-[#102A56] dark:text-[#93C5FD]">
                  Kebijakan Tarif Uang Komputer (Bagian A), Dana Siswa (Bagian B) &amp; Harga Satuan Seragam
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Menjadi tarif bawaan bagi seluruh calon murid baru (nominal SPP &amp; UPP tetap diinput manual per siswa; Uang Komputer masuk ke Bagian A Rincian Biaya Pendidikan).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFeeConfig(DEFAULT_FEE_CONFIG)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#102A56] hover:bg-[#DBEAFE]/40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <RotateCcw className="h-3.5 w-3.5 text-[#2563EB]" />
                <span>Reset Tarif Standar</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-[11px] font-semibold mb-1">
                  Uang Komputer / Praktik Komputer — Bagian A (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  value={feeConfig.praktikKomputer}
                  onChange={(e) =>
                    setFeeConfig((p) => ({
                      ...p,
                      praktikKomputer: sanitizeNonNegInt(e.target.value, 0),
                    }))
                  }
                  className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">
                  Tes Psikologi (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  value={feeConfig.tesPsikologi}
                  onChange={(e) =>
                    setFeeConfig((p) => ({
                      ...p,
                      tesPsikologi: sanitizeNonNegInt(e.target.value, 0),
                    }))
                  }
                  className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">
                  Buku HK3P Kelas 7 (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  value={feeConfig.bukuHk3p}
                  onChange={(e) =>
                    setFeeConfig((p) => ({
                      ...p,
                      bukuHk3p: sanitizeNonNegInt(e.target.value, 0),
                    }))
                  }
                  className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">
                  Foto + Kartu Identitas + Asuransi (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  value={feeConfig.fotoKartuAsuransi}
                  onChange={(e) =>
                    setFeeConfig((p) => ({
                      ...p,
                      fotoKartuAsuransi: sanitizeNonNegInt(e.target.value, 0),
                    }))
                  }
                  className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">
                  Sampul Rapor (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  value={feeConfig.sampulRapor}
                  onChange={(e) =>
                    setFeeConfig((p) => ({
                      ...p,
                      sampulRapor: sanitizeNonNegInt(e.target.value, 0),
                    }))
                  }
                  className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">
                  Total Uang Kegiatan / Tahun
                </label>
                <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] px-3 py-2 text-xs font-mono font-bold text-[#102A56] dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
                  {formatRupiah(
                    feeConfig.uangKegiatan +
                      feeConfig.uangOsis +
                      feeConfig.uangPramuka +
                      feeConfig.uangPerpustakaan,
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4 border-t border-slate-200/70 pt-3 dark:border-slate-700">
              <div>
                <label className="block text-[11px] font-medium mb-1">Uang Kegiatan (Rp)</label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  value={feeConfig.uangKegiatan}
                  onChange={(e) =>
                    setFeeConfig((p) => ({
                      ...p,
                      uangKegiatan: sanitizeNonNegInt(e.target.value, 0),
                    }))
                  }
                  className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium mb-1">Uang OSIS (Rp)</label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  value={feeConfig.uangOsis}
                  onChange={(e) =>
                    setFeeConfig((p) => ({
                      ...p,
                      uangOsis: sanitizeNonNegInt(e.target.value, 0),
                    }))
                  }
                  className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium mb-1">Uang Pramuka (Rp)</label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  value={feeConfig.uangPramuka}
                  onChange={(e) =>
                    setFeeConfig((p) => ({
                      ...p,
                      uangPramuka: sanitizeNonNegInt(e.target.value, 0),
                    }))
                  }
                  className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium mb-1">Uang Perpustakaan (Rp)</label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  value={feeConfig.uangPerpustakaan}
                  onChange={(e) =>
                    setFeeConfig((p) => ({
                      ...p,
                      uangPerpustakaan: sanitizeNonNegInt(e.target.value, 0),
                    }))
                  }
                  className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
            </div>

            <div className="border-t border-slate-200/70 pt-3 dark:border-slate-700">
              <p className="text-[11px] font-bold text-[#102A56] dark:text-slate-200 mb-2">
                Harga Satuan Pembelian Seragam Sekolah
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {UNIFORM_CATALOG.map((u) => (
                  <div key={u.key}>
                    <label className="block text-[11px] font-medium mb-1">
                      {u.fullName} (per {u.unit})
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={5000}
                      value={feeConfig.uniformPrices[u.key]}
                      onChange={(e) =>
                        setFeeConfig((p) => ({
                          ...p,
                          uniformPrices: {
                            ...p.uniformPrices,
                            [u.key]: sanitizeNonNegInt(e.target.value, 0),
                          },
                        }))
                      }
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                ))}
              </div>
            </div>

            {selectedYearId && (
              <label className="flex items-center gap-2.5 text-xs pt-1 text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={applyToYear}
                  onChange={(e) => setApplyToYear(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-[#2563EB]"
                />
                <span>
                  Terapkan perubahan tarif Uang Komputer, Dana Siswa &amp; harga satuan seragam ini ke data tagihan siswa yang sudah tercatat pada tahun ajaran terpilih (tidak mengubah SPP, UPP, atau jumlah beli seragam)
                </span>
              </label>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingSettings}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
            >
              {savingSettings ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4 text-[#DBEAFE]" />
              )}
              <span>Simpan Pengaturan Sekolah</span>
            </button>
          </div>
        </form>
      )}

      {/* PENGATURAN TANDA TANGAN DAN STEMPEL */}
      {subTab === 'SIGNATURES' && (canManageSettings || canManageStamp) && (
        <form
          onSubmit={handleSaveSettings}
          className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 space-y-6 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#102A56] text-white dark:bg-blue-600">
                <Stamp className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold tracking-wide text-[#102A56] dark:text-[#93C5FD]">
                  PENGATURAN TANDA TANGAN DAN STEMPEL
                </h3>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                  Atur nama, NIY, serta tanda tangan dan stempel resmi untuk Kepala Sekolah, Sekretaris, dan Bendahara Sekolah. Gunakan tombol Aktif/Nonaktif untuk menampilkan atau menyembunyikan tanda tangan/stempel pada dokumen cetak &amp; PDF tanpa menghapus file gambar yang tersimpan.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canManageStamp && (
                <button
                  type="button"
                  onClick={() => setStampModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 text-xs font-semibold text-[#102A56] hover:bg-[#DBEAFE]/50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 text-[#2563EB]" />
                  <span>Atur Posisi &amp; Ukuran Stempel</span>
                </button>
              )}
              {canManageSettings && (
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2.5 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-60"
                >
                  {savingSettings ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4 text-[#DBEAFE]" />
                  )}
                  <span>Simpan Pengaturan</span>
                </button>
              )}
            </div>
          </div>

          {(
            [
              {
                roleKey: 'KEPALA_SEKOLAH',
                roleTitle: '1. Kepala Sekolah',
                roleSubtitle:
                  'Digunakan pada Pengumuman Hasil TPA, Berita Acara, Laporan SPMB, Rekapitulasi SPMB, serta Rekapitulasi Pembayaran & Seragam.',
                nameLabel: 'Nama Kepala Sekolah',
                nameValue: principalName,
                onNameChange: setPrincipalName,
                namePlaceholder: 'Nama lengkap Kepala Sekolah',
                niyLabel: 'NIY Kepala Sekolah',
                niyValue: principalNip,
                onNiyChange: setPrincipalNip,
                niyPlaceholder: 'NIY Kepala Sekolah',
                slots: [
                  {
                    field: 'principalSignatureData' as const,
                    activeField: 'principalSignatureActive' as const,
                    title: 'Tanda Tangan Kepala Sekolah',
                    hint: 'PNG transparan / JPG / JPEG (maks. 2 MB)',
                    isStamp: false,
                  },
                  {
                    field: 'officialStampData' as const,
                    activeField: 'officialStampActive' as const,
                    title: 'Stempel Sekolah (SMP Xaverius Metro)',
                    hint: 'PNG transparan disarankan (maks. 2 MB)',
                    isStamp: true,
                  },
                ],
              },
              {
                roleKey: 'SEKRETARIS',
                roleTitle: '2. Sekretaris Sekolah / Sekretaris SPMB',
                roleSubtitle:
                  'Digunakan pada Laporan SPMB, Rekapitulasi SPMB non-keuangan, dan Berita Acara SPMB.',
                nameLabel: 'Nama Sekretaris',
                nameValue: committeeHeadName,
                onNameChange: setCommitteeHeadName,
                namePlaceholder: 'Nama lengkap Sekretaris Sekolah',
                niyLabel: 'NIY Sekretaris',
                niyValue: secretaryNiy,
                onNiyChange: setSecretaryNiy,
                niyPlaceholder: 'NIY Sekretaris',
                slots: [
                  {
                    field: 'secretarySignatureData' as const,
                    activeField: 'secretarySignatureActive' as const,
                    title: 'Tanda Tangan Sekretaris',
                    hint: 'PNG transparan / JPG / JPEG (maks. 2 MB)',
                    isStamp: false,
                  },
                  {
                    field: 'secretaryStampData' as const,
                    activeField: 'secretaryStampActive' as const,
                    title: 'Stempel Sekretaris (Opsional)',
                    hint: 'PNG transparan disarankan (maks. 2 MB)',
                    isStamp: true,
                  },
                ],
              },
              {
                roleKey: 'BENDAHARA',
                roleTitle: '3. Bendahara Sekolah / Bendahara SPMB',
                roleSubtitle:
                  'Digunakan pada Kuitansi Pembayaran, Rincian Biaya Pendidikan, Pembelian Seragam, Daftar Pembayaran SPP/UPP/Seragam, dan Rekapitulasi Pembayaran SPMB.',
                nameLabel: 'Nama Bendahara',
                nameValue: treasurerName,
                onNameChange: setTreasurerName,
                namePlaceholder: 'Nama lengkap Bendahara Sekolah',
                niyLabel: 'NIY Bendahara',
                niyValue: treasurerNiy,
                onNiyChange: setTreasurerNiy,
                niyPlaceholder: 'NIY Bendahara Sekolah',
                slots: [
                  {
                    field: 'treasurerSignatureData' as const,
                    activeField: 'treasurerSignatureActive' as const,
                    title: 'Tanda Tangan Bendahara',
                    hint: 'PNG transparan / JPG / JPEG (maks. 2 MB)',
                    isStamp: false,
                  },
                  {
                    field: 'treasurerStampData' as const,
                    activeField: 'treasurerStampActive' as const,
                    title: 'Stempel Bendahara',
                    hint: 'PNG transparan disarankan (maks. 2 MB)',
                    isStamp: true,
                  },
                ],
              },
            ] as const
          )
            .filter((role) => canManageSettings || role.roleKey === 'BENDAHARA')
            .map((role) => (
            <div
              key={role.roleKey}
              className="rounded-2xl border border-[#CBD5E1] bg-[#F8FAFC] p-4 sm:p-5 space-y-4 dark:border-slate-700 dark:bg-slate-800/40"
            >
              <div className="border-b border-slate-200 pb-3 dark:border-slate-700">
                <h4 className="text-sm font-bold text-[#102A56] dark:text-[#93C5FD]">
                  {role.roleTitle}
                </h4>
                <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                  {role.roleSubtitle}
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#102A56] dark:text-slate-200">
                    {role.nameLabel}
                  </label>
                  <input
                    type="text"
                    value={role.nameValue}
                    readOnly={!canManageSettings}
                    onChange={(e) => canManageSettings && role.onNameChange(e.target.value)}
                    placeholder={role.namePlaceholder}
                    className="w-full rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-2 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none read-only:bg-slate-100 read-only:text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:read-only:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#102A56] dark:text-slate-200">
                    {role.niyLabel}
                  </label>
                  <input
                    type="text"
                    value={role.niyValue}
                    readOnly={!canManageSettings}
                    onChange={(e) => canManageSettings && role.onNiyChange(e.target.value)}
                    placeholder={role.niyPlaceholder}
                    className="w-full rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-2 text-sm font-mono text-[#0F172A] focus:border-[#2563EB] focus:outline-none read-only:bg-slate-100 read-only:text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:read-only:bg-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {role.slots.map((slot) => {
                  const ownData = signatureAssets[slot.field];
                  const usingSharedStamp =
                    slot.isStamp &&
                    !ownData &&
                    slot.field !== 'officialStampData' &&
                    Boolean(signatureAssets.officialStampData);
                  const displayData = ownData || (usingSharedStamp ? signatureAssets.officialStampData : null);
                  const isActive = signatureAssets[slot.activeField] !== false;
                  const canToggleThisSlot =
                    canManageSettings ||
                    (canManageStamp && slot.field === 'treasurerStampData');
                  const isToggling = togglingActiveField === slot.activeField;
                  return (
                    <div
                      key={slot.field}
                      className="rounded-xl border border-[#E2E8F0] bg-white p-4 space-y-3 dark:border-slate-700 dark:bg-slate-900/70"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-xs font-bold text-[#102A56] dark:text-slate-100">
                            {slot.title}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {slot.hint}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                              !displayData
                                ? 'bg-slate-100 text-slate-500 border border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                                : isActive
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                                  : 'bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
                            }`}
                          >
                            {!displayData ? 'Belum Diunggah' : isActive ? 'Aktif' : 'Nonaktif'}
                          </span>
                        </div>
                      </div>

                      <div
                        className="relative flex h-28 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-[#F8FAFC] p-3 dark:border-slate-700 dark:bg-slate-950/70"
                        style={
                          slot.isStamp
                            ? {
                                backgroundImage:
                                  'linear-gradient(45deg, rgba(148,163,184,0.14) 25%, transparent 25%), linear-gradient(-45deg, rgba(148,163,184,0.14) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(148,163,184,0.14) 75%), linear-gradient(-45deg, transparent 75%, rgba(148,163,184,0.14) 75%)',
                                backgroundSize: '14px 14px',
                                backgroundPosition: '0 0, 0 7px, 7px -7px, -7px 0px',
                              }
                            : undefined
                        }
                      >
                        {displayData ? (
                          <>
                            <img
                              src={displayData}
                              alt={slot.title}
                              className={`max-h-22 max-w-full object-contain transition-opacity ${
                                slot.isStamp ? 'aspect-square mix-blend-multiply dark:mix-blend-normal' : ''
                              } ${isActive ? 'opacity-100' : 'opacity-35 grayscale'}`}
                            />
                            {!isActive ? (
                              <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-900/80 px-2 py-0.5 text-[10px] font-semibold text-white">
                                Nonaktif — Gambar tetap tersimpan
                              </span>
                            ) : usingSharedStamp ? (
                              <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-[#102A56]/80 px-2 py-0.5 text-[10px] font-medium text-white">
                                Menggunakan stempel sekolah tersimpan
                              </span>
                            ) : slot.field === 'officialStampData' &&
                              signatureAssets.officialStampDriveFileId ? (
                              <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-emerald-700/85 px-2 py-0.5 text-[10px] font-medium text-white">
                                Arsip Drive: {signatureAssets.officialStampDriveFolderName || 'ADMINISTRASI'}
                              </span>
                            ) : null}
                          </>
                        ) : (
                          <div className="flex flex-col items-center gap-1.5 text-slate-400">
                            {slot.isStamp ? (
                              <Stamp className="h-6 w-6 opacity-60" />
                            ) : (
                              <PenTool className="h-6 w-6 opacity-60" />
                            )}
                            <span className="text-[11px]">
                              Belum ada gambar ({slot.isStamp ? 'Stempel' : 'Tanda Tangan'})
                            </span>
                          </div>
                        )}
                      </div>

                      {(canManageSettings || canToggleThisSlot) && (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            {canManageSettings && (
                              <>
                                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#102A56] hover:bg-[#DBEAFE]/50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                                  {ownData ? (
                                    <ImageIcon className="h-3.5 w-3.5 text-[#2563EB]" />
                                  ) : (
                                    <Upload className="h-3.5 w-3.5 text-[#2563EB]" />
                                  )}
                                  <span>{ownData ? 'Ganti Gambar' : 'Unggah Gambar'}</span>
                                  <input
                                    type="file"
                                    accept=".png,.jpg,.jpeg,image/png,image/jpeg"
                                    className="hidden"
                                    onChange={(e) => {
                                      const file = e.target.files?.[0];
                                      handleSignatureAssetUpload(
                                        slot.field,
                                        slot.activeField,
                                        slot.title,
                                        file,
                                      );
                                      e.currentTarget.value = '';
                                    }}
                                  />
                                </label>
                                {ownData && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setSignatureAssets((prev) => ({
                                        ...prev,
                                        [slot.field]: null,
                                      }))
                                    }
                                    className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    <span>Hapus</span>
                                  </button>
                                )}
                              </>
                            )}
                          </div>

                          {canToggleThisSlot && (
                            <button
                              type="button"
                              role="switch"
                              aria-checked={isActive}
                              disabled={isToggling}
                              onClick={() =>
                                handleToggleSignatureAssetActive(slot.activeField, slot.title)
                              }
                              className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-60 ${
                                isActive
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                                  : 'border-slate-300 bg-slate-100 text-slate-600 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {isToggling ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <span
                                  className={`inline-block h-2.5 w-2.5 rounded-full ${
                                    isActive ? 'bg-emerald-500' : 'bg-slate-400'
                                  }`}
                                />
                              )}
                              <span>{isActive ? 'Aktif di Cetakan' : 'Nonaktif'}</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

            </div>
          ))}

          {canManageSettings && (
            <div className="flex justify-end border-t border-slate-100 pt-4 dark:border-slate-800">
              <button
                type="submit"
                disabled={savingSettings}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
              >
                {savingSettings ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4 text-[#DBEAFE]" />
                )}
                <span>Simpan Tanda Tangan &amp; Stempel</span>
              </button>
            </div>
          )}
        </form>
      )}

      {/* GOOGLE WORKSPACE INTEGRATION */}
      {subTab === 'GOOGLE_WORKSPACE' && user.permissions.canManageSettings && (
        <GoogleWorkspacePanel
          user={user}
          settings={settings}
          selectedYearId={selectedYearId}
          onToast={onToast}
        />
      )}

      {/* PERSONAL PROFILE */}
      {subTab === 'ACCOUNT' && (
        <form
          onSubmit={handleSaveProfile}
          className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 space-y-5 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="border-b border-slate-100 pb-4 dark:border-slate-800">
            <h3 className="text-base font-bold text-[#102A56] dark:text-slate-100">
              Profil Akun Anda
            </h3>
            <p className="text-xs text-slate-500">
              Username: <span className="font-mono font-semibold">{user.username}</span> · Peran:{' '}
              {user.role}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Nama Lengkap</label>
              <input
                type="text"
                required
                value={myFullName}
                onChange={(e) => setMyFullName(e.target.value)}
                className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Jabatan</label>
              <input
                type="text"
                value={myPosition}
                onChange={(e) => setMyPosition(e.target.value)}
                className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Nomor Telepon</label>
              <input
                type="tel"
                value={myPhone}
                onChange={(e) => setMyPhone(e.target.value)}
                className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm font-mono dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 border-t border-slate-100 pt-4 dark:border-slate-800">
            <div>
              <label className="block text-xs font-semibold mb-1">
                Password Saat Ini (Jika Mengubah Password)
              </label>
              <input
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Masukkan password saat ini"
                className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">
                Password Baru (Min. 6 Karakter)
              </label>
              <input
                type="password"
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Kosongkan jika tidak mengubah password"
                className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingProfile}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
            >
              {savingProfile && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Simpan Profil Saya</span>
            </button>
          </div>
        </form>
      )}

      {/* BACKUP & RESTORE */}
      {subTab === 'BACKUP' && user.permissions.canBackupRestore && (
        <section className="space-y-5">
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-3">
                <Database className="h-5 w-5 text-[#2563EB] dark:text-[#60A5FA]" />
                <h3 className="text-base font-bold text-[#102A56] dark:text-slate-100">
                  Ekspor Cadangan Database (v1.4 — 14 Tabel)
                </h3>
              </div>
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Unduh seluruh 14 kelompok data permanen (pengaturan sekolah, tahun ajaran, pendaftar, orang tua, berkas dokumen, riwayat status, pembayaran, transaksi, seluruh arsip TPA, riwayat aktivitas lengkap, dan akun pengguna). Kredensial hash dilindungi enkripsi AES-256-GCM.
              </p>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Kata Sandi Enkripsi Penuh File Backup (Opsional, Disarankan)
                </label>
                <input
                  type="password"
                  value={backupPassphrase}
                  onChange={(e) => setBackupPassphrase(e.target.value)}
                  placeholder="Kosongkan untuk enkripsi hash otomatis"
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <button
                type="button"
                onClick={handleDownloadBackup}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2.5 text-sm font-semibold text-white hover:opacity-95"
              >
                <Download className="h-4 w-4 text-[#DBEAFE]" />
                <span>Unduh File Backup (.json)</span>
              </button>
            </div>

            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-3">
                <History className="h-5 w-5 text-[#102A56] dark:text-[#60A5FA]" />
                <h3 className="text-base font-bold text-[#102A56] dark:text-slate-100">
                  Pemulihan Database (Restore Transaksional)
                </h3>
              </div>
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Pulihkan data SPMB dari file backup JSON (mendukung v1.3, v1.4, dan file terenkripsi AES-256-GCM). Sistem otomatis membuat cadangan pengaman sebelum restore dan melindungi akun Administrator aktif.
              </p>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[#E2E8F0] bg-slate-50 px-4 py-2.5 text-sm font-semibold text-[#102A56] hover:bg-[#DBEAFE]/40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <Upload className="h-4 w-4 text-[#2563EB]" />
                <span>Pilih File Backup (.json)</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => {
                    handleSelectBackupFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          </div>

          {restoreReport && (
            <div
              className={`rounded-2xl border p-5 space-y-3 text-xs ${
                restoreReport.success
                  ? 'border-emerald-200 bg-emerald-50/60 text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-100'
                  : 'border-rose-200 bg-rose-50/70 text-rose-950 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-100'
              }`}
            >
              <div className="font-bold text-sm">
                {restoreReport.success
                  ? `Laporan Validasi Restore Berhasil (Schema v${restoreReport.schemaVersion})`
                  : 'Laporan Kegagalan Validasi Restore'}
              </div>
              {restoreReport.errorMessage && (
                <p className="font-medium">{restoreReport.errorMessage}</p>
              )}
              {restoreReport.firebaseAuthStatus && (
                <p className="text-[11px] opacity-90">
                  <strong>Status Firebase Auth:</strong> {restoreReport.firebaseAuthStatus.message}
                </p>
              )}
              {restoreReport.restoredCounts && restoreReport.afterCounts && (
                <div className="overflow-x-auto pt-1">
                  <table className="w-full text-left text-[11px]">
                    <thead>
                      <tr className="border-b border-current/15">
                        <th className="py-1 pr-3">Kelompok Data</th>
                        <th className="py-1 px-2">Sebelum</th>
                        <th className="py-1 px-2">Dari Backup</th>
                        <th className="py-1 pl-2">Sesudah</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.keys(restoreReport.restoredCounts).map((k) => (
                        <tr key={k} className="border-b border-current/10">
                          <td className="py-1 pr-3 font-mono">{k}</td>
                          <td className="py-1 px-2">{restoreReport.beforeCounts?.[k] ?? 0}</td>
                          <td className="py-1 px-2">{restoreReport.restoredCounts?.[k] ?? 0}</td>
                          <td className="py-1 pl-2 font-semibold">
                            {restoreReport.afterCounts?.[k] ?? 0}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* IMMUTABLE ACTIVITY LOGS */}
      {subTab === 'LOGS' && (
        <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2.5">
              <Activity className="h-5 w-5 text-[#2563EB] dark:text-[#60A5FA]" />
              <div>
                <h3 className="text-base font-bold text-[#102A56] dark:text-slate-100">
                  Riwayat Aktivitas & Perubahan Status
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Catatan audit bersifat permanen (hanya-baca) dan tidak dapat diubah atau dihapus oleh operator.
                </p>
              </div>
            </div>
          </div>
          {loadingLogs ? (
            <div className="py-8 text-center text-xs text-slate-500">Memuat catatan aktivitas...</div>
          ) : logs.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">Belum ada catatan aktivitas.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-slate-500 dark:border-slate-800">
                    <th className="py-2.5 pr-3">Waktu</th>
                    <th className="py-2.5 px-3">Petugas / Pengguna</th>
                    <th className="py-2.5 px-3">Jenis Aktivitas</th>
                    <th className="py-2.5 pl-3">Keterangan Perubahan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {logs.map((l) => (
                    <tr key={l.id} className="hover:bg-[#DBEAFE]/15 dark:hover:bg-slate-800/30">
                      <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {new Date(l.createdAt).toLocaleString('id-ID')}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-[#102A56] dark:text-slate-200 whitespace-nowrap">
                        {l.userName}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="rounded-md bg-[#DBEAFE]/70 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#102A56] dark:bg-blue-950 dark:text-[#93C5FD]">
                          {l.action}
                        </span>
                      </td>
                      <td className="py-2.5 pl-3 text-slate-700 dark:text-slate-300">
                        {l.description}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <ConfirmDialog
        open={Boolean(pendingSubTab)}
        title="Keluar Tanpa Menyimpan Perubahan?"
        message="Terdapat perubahan pengaturan yang belum disimpan. Jika berpindah tab sekarang, perubahan yang belum disimpan tidak akan diterapkan."
        confirmLabel="Pindah & Abaikan Perubahan"
        cancelLabel="Tetap di Halaman"
        danger
        onConfirm={() => {
          if (pendingSubTab) {
            setSubTab(pendingSubTab);
            setPendingSubTab(null);
          }
        }}
        onCancel={() => setPendingSubTab(null)}
      />

      <ConfirmDialog
        open={Boolean(pendingRestoreData)}
        title="Konfirmasi Pemulihan Database?"
        message={
          pendingRestoreData?.requiresPassphrase === true
            ? 'File backup ini terenkripsi penuh dengan kata sandi. Sistem akan membuat cadangan pengaman otomatis sebelum memulihkan database dalam satu transaksi.'
            : 'Data saat ini pada 14 kelompok tabel akan dipulihkan sesuai isi file backup. Sistem otomatis membuat cadangan pengaman terlebih dahulu dan menjaga akun Administrator aktif.'
        }
        confirmLabel="Ya, Pulihkan Database"
        loading={restoring}
        onConfirm={handleConfirmRestore}
        onCancel={() => {
          setPendingRestoreData(null);
          setRestorePassphrase('');
        }}
      >
        {pendingRestoreData?.requiresPassphrase === true && (
          <div className="mt-3">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Kata Sandi Dekripsi File Backup
            </label>
            <input
              type="password"
              value={restorePassphrase}
              onChange={(e) => setRestorePassphrase(e.target.value)}
              placeholder="Masukkan kata sandi enkripsi backup"
              className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>
        )}
      </ConfirmDialog>

      <TreasurerStampModal
        open={stampModalOpen}
        settings={settings}
        onClose={() => setStampModalOpen(false)}
        onUpdated={onSettingsUpdated}
        onToast={onToast}
      />
    </div>
  );
};
