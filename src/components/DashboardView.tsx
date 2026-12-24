import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CreditCard,
  Download,
  FileCheck2,
  FileClock,
  FileSpreadsheet,
  FileText,
  FileWarning,
  Globe,
  MessageSquare,
  MessageSquareOff,
  Plus,
  Printer,
  Search,
  Shirt,
  Store,
  Users,
  Wallet,
  XCircle,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  formatRupiah,
  type AcademicYear,
  type AuthUser,
  type DashboardStats,
  type PublicBranding,
  type SchoolSettingsData,
} from '../lib/api.ts';
import {
  REGISTRATION_WAVE_UNASSIGNED_KEY,
  REGISTRATION_WAVE_UNASSIGNED_LABEL,
  REGISTRATION_WAVES,
} from '../lib/constants.ts';
import { DEFAULT_FEE_CONFIG, UNIFORM_CATALOG } from '../lib/finance.ts';
import { downloadUniformRecapPdf } from '../lib/paymentPdf.ts';
import { buildUniformRecapPrintHtml } from '../lib/printDocument.ts';
import { PrintPreviewModal } from './PrintPreviewModal.tsx';
import { SchoolLogo } from './SchoolLogo.tsx';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

interface DashboardViewProps {
  user: AuthUser;
  branding: PublicBranding;
  settings?: SchoolSettingsData | null;
  stats: DashboardStats | null;
  loading: boolean;
  years: AcademicYear[];
  selectedYearId: number | null;
  selectedWave: string;
  onSelectYear: (yearId: number) => void;
  onSelectWave: (wave: string) => void;
  onAddApplicant: () => void;
  onOpenApplicants: () => void;
  onOpenPayments?: () => void;
  onViewApplicant: (id: number) => void;
  onOpenInstallPage?: () => void;
}

const BLUE_PIE_COLORS = ['#102A56', '#2563EB'];
const MODE_PIE_COLORS = ['#2563EB', '#64748B'];

export const DashboardView: React.FC<DashboardViewProps> = ({
  user,
  branding,
  settings,
  stats,
  loading,
  years,
  selectedYearId,
  selectedWave,
  onSelectYear,
  onSelectWave,
  onAddApplicant,
  onOpenApplicants,
  onOpenPayments,
  onViewApplicant,
  onOpenInstallPage,
}) => {
  const { isInstallable, isInstalled, install } = usePWAInstall();
  const [uniformSearch, setUniformSearch] = useState('');
  const [showUniformPrintPreview, setShowUniformPrintPreview] = useState(false);
  const kpi = stats?.kpi;
  const waveCounts = stats?.waveCounts;
  const activeWaveLabel =
    selectedWave === 'all'
      ? 'Semua Gelombang'
      : selectedWave === REGISTRATION_WAVE_UNASSIGNED_KEY
        ? REGISTRATION_WAVE_UNASSIGNED_LABEL
        : selectedWave;
  const selectedYear =
    years.find((y) => y.id === selectedYearId) || stats?.selectedYear || null;

  const quotaPct =
    kpi && kpi.quota > 0
      ? Math.min(100, Math.round((kpi.totalApplicants / kpi.quota) * 100))
      : 0;

  const financeSummary = stats?.financeSummary;
  const feeConfig = stats?.feeConfig || settings?.feeConfig || DEFAULT_FEE_CONFIG;

  // Dynamic Uniform Recap filtered by student search (or full year when empty)
  const uniformFilterResult = useMemo(() => {
    const list = stats?.applicantFinances || [];
    const q = uniformSearch.trim().toLowerCase();
    const matched = q
      ? list.filter(
          (a) =>
            a.fullName.toLowerCase().includes(q) ||
            a.registrationNumber.toLowerCase().includes(q),
        )
      : list;

    const rows = UNIFORM_CATALOG.map((u) => {
      let totalQty = 0;
      let totalAmount = 0;
      for (const a of matched) {
        const item = a.finance.uniforms.find((x) => x.key === u.key);
        if (item) {
          totalQty += item.qty;
          totalAmount += item.total;
        }
      }
      const unitPrice = feeConfig.uniformPrices[u.key];
      return {
        key: u.key,
        shortName: u.shortName,
        fullName: u.fullName,
        unit: u.unit,
        totalQty,
        unitPrice,
        totalAmount,
      };
    });

    const grandQty = rows.reduce((s, r) => s + r.totalQty, 0);
    const grandAmount = rows.reduce((s, r) => s + r.totalAmount, 0);
    return { matched, rows, grandQty, grandAmount };
  }, [stats?.applicantFinances, uniformSearch, feeConfig]);

  const handleExportUniformExcel = () => {
    const yearCode = selectedYear?.code || '-';
    const waveSuffix =
      selectedWave !== 'all' ? `_${activeWaveLabel.replace(/\s+/g, '_')}` : '';
    const aoa: Array<Array<string | number>> = [
      [(settings?.schoolName || branding.schoolName).toUpperCase()],
      [
        `REKAPITULASI PEMBELIAN SERAGAM SPMB — TAHUN AJARAN ${yearCode}${
          selectedWave !== 'all' ? ` (${activeWaveLabel.toUpperCase()})` : ''
        }`,
      ],
      ...(uniformSearch.trim() ? [[`Filter Siswa: "${uniformSearch.trim()}"`]] : []),
      [],
      ['Jenis Seragam', 'Jumlah Dibeli', 'Harga Satuan', 'Total Nominal'],
      ...uniformFilterResult.rows.map((r) => [
        r.fullName,
        `${r.totalQty} ${r.unit}`,
        r.unitPrice,
        r.totalAmount,
      ]),
      ['TOTAL', `${uniformFilterResult.grandQty} item`, '', uniformFilterResult.grandAmount],
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [{ wch: 32 }, { wch: 16 }, { wch: 16 }, { wch: 20 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Rekap Seragam');
    XLSX.writeFile(wb, `Rekap_Pembelian_Seragam_TA_${yearCode.replace('/', '-')}${waveSuffix}.xlsx`);
  };

  const handleExportUniformPdf = async () => {
    await downloadUniformRecapPdf(
      uniformFilterResult.rows,
      uniformFilterResult.grandQty,
      uniformFilterResult.grandAmount,
      `${selectedYear?.code || '-'}${selectedWave !== 'all' ? ` (${activeWaveLabel})` : ''}`,
      uniformSearch.trim(),
      settings || null,
    );
  };

  if (loading && !stats) {
    return (
      <div className="space-y-6">
        <div className="h-28 animate-pulse rounded-2xl border border-[#E2E8F0] bg-white dark:border-slate-800 dark:bg-slate-900" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 12 }).map((_, idx) => (
            <div
              key={idx}
              className="h-28 animate-pulse rounded-2xl border border-[#E2E8F0] bg-white dark:border-slate-800 dark:bg-slate-900"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="h-80 animate-pulse rounded-2xl border border-[#E2E8F0] bg-white dark:border-slate-800 dark:bg-slate-900" />
          <div className="h-80 animate-pulse rounded-2xl border border-[#E2E8F0] bg-white dark:border-slate-800 dark:bg-slate-900" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Welcome Banner - Blue Premium Gradient Accent */}
      <section className="rounded-2xl border border-[#E2E8F0] bg-gradient-to-r from-[#102A56] via-[#163B7A] to-[#2563EB] p-5 sm:p-6 text-white shadow-sm dark:border-slate-800">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start sm:items-center gap-4">
            <SchoolLogo
              logoData={branding.logoData}
              schoolName={branding.schoolName}
              sizeClass="h-14 w-14"
            />
            <div>
              <p className="text-xs font-semibold text-[#DBEAFE]">
                {branding.schoolName} · {branding.tagline}
              </p>
              <h2 className="mt-0.5 text-xl sm:text-2xl font-bold tracking-tight text-white">
                Selamat Datang, {user.fullName}
              </h2>
              <p className="mt-1 text-xs text-[#DBEAFE]/85">
                Peran: {user.role.replace('_', ' ')}
                {user.position ? ` · ${user.position}` : ''}
                {selectedYear ? ` · Periode: ${selectedYear.code}` : ''}
                {` · ${activeWaveLabel}`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <label
                htmlFor="dash-year-select"
                className="text-xs font-semibold text-[#DBEAFE] whitespace-nowrap"
              >
                Tahun Ajaran:
              </label>
              <select
                id="dash-year-select"
                value={selectedYear?.id ?? ''}
                onChange={(e) => onSelectYear(Number(e.target.value))}
                className="rounded-xl border border-white/25 bg-white/15 px-3 py-2 text-sm font-semibold text-white backdrop-blur-xs focus:border-white focus:outline-none [&>option]:text-slate-900"
              >
                {years.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.code} {y.isActive ? '(Aktif)' : `(${y.status})`}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <label
                htmlFor="dash-wave-select"
                className="text-xs font-semibold text-[#DBEAFE] whitespace-nowrap"
              >
                Gelombang:
              </label>
              <select
                id="dash-wave-select"
                value={selectedWave}
                onChange={(e) => onSelectWave(e.target.value)}
                className="rounded-xl border border-white/25 bg-white/15 px-3 py-2 text-sm font-semibold text-white backdrop-blur-xs focus:border-white focus:outline-none [&>option]:text-slate-900"
              >
                <option value="all">Semua Gelombang</option>
                {REGISTRATION_WAVES.map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
                {(waveCounts?.unassigned ?? 0) > 0 && (
                  <option value={REGISTRATION_WAVE_UNASSIGNED_KEY}>
                    {REGISTRATION_WAVE_UNASSIGNED_LABEL}
                  </option>
                )}
              </select>
            </div>

            {user.permissions.canCreateApplicant && (
              <button
                type="button"
                onClick={onAddApplicant}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-white px-4 py-2 text-sm font-semibold text-[#102A56] shadow-xs hover:bg-[#DBEAFE] transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4 text-[#2563EB]" />
                <span>Pendaftar Baru</span>
              </button>
            )}

            {isInstalled ? (
              <button
                type="button"
                onClick={onOpenInstallPage}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-emerald-300/60 bg-emerald-500/20 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500/30 transition-colors whitespace-nowrap shrink-0"
              >
                <CheckCircle2 className="h-4 w-4 text-emerald-300" />
                <span>Aplikasi Sudah Terpasang</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={async () => {
                  if (isInstallable) {
                    const outcome = await install();
                    if (outcome !== 'accepted' && onOpenInstallPage) {
                      onOpenInstallPage();
                    }
                  } else if (onOpenInstallPage) {
                    onOpenInstallPage();
                  }
                }}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-white/30 bg-white/15 px-3.5 py-2 text-xs font-bold tracking-wide text-white hover:bg-white/25 transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="h-4 w-4 text-[#DBEAFE]" />
                <span>INSTALL APLIKASI</span>
              </button>
            )}
          </div>
        </div>

        {/* Clickable Wave Recap Bar */}
        {waveCounts && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/15 pt-4">
            <span className="mr-1 text-[11px] font-semibold text-[#DBEAFE]">
              Filter Gelombang:
            </span>
            {[
              { key: 'all', label: 'Semua Gelombang', count: waveCounts.total },
              { key: 'Gelombang 1', label: 'Gelombang 1', count: waveCounts.wave1 },
              { key: 'Gelombang 2', label: 'Gelombang 2', count: waveCounts.wave2 },
              { key: 'Gelombang 3', label: 'Gelombang 3', count: waveCounts.wave3 },
              ...(waveCounts.unassigned > 0
                ? [
                    {
                      key: REGISTRATION_WAVE_UNASSIGNED_KEY,
                      label: REGISTRATION_WAVE_UNASSIGNED_LABEL,
                      count: waveCounts.unassigned,
                    },
                  ]
                : []),
            ].map((item) => {
              const active = selectedWave === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onSelectWave(item.key)}
                  className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? 'border-white bg-white text-[#102A56] shadow-xs'
                      : 'border-white/25 bg-white/10 text-white hover:bg-white/20'
                  }`}
                >
                  <span>{item.label}</span>
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums ${
                      active
                        ? 'bg-[#DBEAFE] text-[#102A56]'
                        : 'bg-white/20 text-white'
                    }`}
                  >
                    {item.count}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Duplicate NISN alert if any */}
        {kpi && kpi.duplicateNisnCount > 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/40 bg-amber-500/20 px-4 py-3 text-xs text-white">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
              <span>
                Terdeteksi <strong>{kpi.duplicateNisnCount} NISN ganda</strong> pada tahun ajaran{' '}
                {selectedYear?.code}. Periksa tabel pendaftar untuk verifikasi data.
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenApplicants}
              className="font-semibold text-[#DBEAFE] hover:underline"
            >
              Periksa Sekarang
            </button>
          </div>
        )}
      </section>

      {/* 12 Required KPI Statistic Cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {/* 1. Total Pendaftar */}
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              1. Total Pendaftar
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#DBEAFE] text-[#102A56] dark:bg-blue-950 dark:text-[#60A5FA]">
              <Users className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#102A56] dark:text-slate-100">
            {kpi?.totalApplicants ?? 0}
          </p>
          <div className="mt-2.5">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>
                L: {kpi?.totalMale ?? 0} · P: {kpi?.totalFemale ?? 0} · Kuota {kpi?.quota ?? 250}
              </span>
              <span className="tabular-nums font-semibold text-[#2563EB] dark:text-[#60A5FA]">
                {quotaPct}%
              </span>
            </div>
            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#102A56] to-[#2563EB]"
                style={{ width: `${quotaPct}%` }}
              />
            </div>
          </div>
        </div>

        {/* 2. Pendaftaran Online */}
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              2. Pendaftaran Online
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#DBEAFE] text-[#2563EB] dark:bg-blue-950 dark:text-[#60A5FA]">
              <Globe className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#2563EB] dark:text-[#60A5FA]">
            {kpi?.onlineCount ?? 0}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <span className="font-semibold text-[#102A56] dark:text-slate-200">
              {kpi?.onlinePct ?? 0}%
            </span>{' '}
            dari total pendaftar
          </p>
        </div>

        {/* 3. Pendaftaran Offline */}
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              3. Pendaftaran Offline
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-[#102A56] dark:bg-slate-800 dark:text-slate-300">
              <Store className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#102A56] dark:text-slate-100">
            {kpi?.offlineCount ?? 0}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <span className="font-semibold text-[#102A56] dark:text-slate-200">
              {kpi?.offlinePct ?? 0}%
            </span>{' '}
            datang langsung ke sekolah
          </p>
        </div>

        {/* 4. Berkas Sudah Kembali */}
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              4. Berkas Sudah Kembali
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400">
              <FileCheck2 className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            {kpi?.filesReturnedCount ?? 0}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Formulir & syarat diterima panitia
          </p>
        </div>

        {/* 5. Berkas Belum Kembali */}
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              5. Berkas Belum Kembali
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-400">
              <FileClock className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-red-700 dark:text-red-400">
            {kpi?.filesNotReturnedCount ?? 0}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Menunggu pengembalian berkas
          </p>
        </div>

        {/* 6. Berkas Belum Lengkap */}
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              6. Berkas Belum Lengkap
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400">
              <FileWarning className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-amber-700 dark:text-amber-400">
            {kpi?.filesIncompleteCount ?? 0}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Perlu susulan lampiran syarat
          </p>
        </div>

        {/* 7. Sudah Wawancara */}
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              7. Sudah Wawancara
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400">
              <MessageSquare className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            {kpi?.interviewDoneCount ?? 0}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Terjadwal: {kpi?.interviewScheduledCount ?? 0} peserta
          </p>
        </div>

        {/* 8. Belum Wawancara */}
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              8. Belum Wawancara
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-400">
              <MessageSquareOff className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-red-700 dark:text-red-400">
            {kpi?.interviewPendingCount ?? 0}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Belum menjalani sesi wawancara
          </p>
        </div>

        {/* 9. Sudah Pembayaran Awal */}
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              9. Sudah Pembayaran Awal
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400">
              <CreditCard className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            {kpi?.paymentDoneCount ?? 0}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Menunggu konfirmasi: {kpi?.paymentUnconfirmedCount ?? 0}
          </p>
        </div>

        {/* 10. Belum Pembayaran Awal */}
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              10. Belum Pembayaran Awal
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-400">
              <CreditCard className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-red-700 dark:text-red-400">
            {kpi?.paymentNotDoneCount ?? 0}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Belum melakukan pembayaran awal
            {(kpi?.paymentUndeterminedCount ?? 0) > 0
              ? ` · Belum ditentukan (-): ${kpi?.paymentUndeterminedCount}`
              : ''}
          </p>
        </div>

        {/* 11. Total Siswa Diterima */}
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              11. Total Siswa Diterima
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            {kpi?.totalAccepted ?? 0}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Status resmi dinyatakan diterima
          </p>
        </div>

        {/* 12. Total Siswa Belum Diterima */}
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              12. Siswa Belum Diterima
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#DBEAFE] text-[#102A56] dark:bg-slate-800 dark:text-slate-300">
              <XCircle className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#102A56] dark:text-slate-100">
            {kpi?.totalNotAccepted ?? 0}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Dalam proses / belum diterima
          </p>
        </div>
      </section>

      {/* Empty state CTA when selected academic year has zero applicants */}
      {kpi && kpi.totalApplicants === 0 ? (
        <section className="rounded-2xl border border-dashed border-[#CBD5E1] bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#DBEAFE] text-[#102A56] dark:bg-blue-950 dark:text-[#60A5FA]">
            <Users className="h-6 w-6" />
          </div>
          <h3 className="mt-4 text-base font-bold text-[#102A56] dark:text-slate-100">
            Belum Ada Pendaftar pada Tahun Ajaran {selectedYear?.code}
          </h3>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-500 dark:text-slate-400">
            Seluruh statistik dan grafik akan terhitung otomatis secara real-time setelah calon murid baru didaftarkan.
          </p>
          {user.permissions.canCreateApplicant && (
            <button
              type="button"
              onClick={onAddApplicant}
              className="mt-5 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white hover:opacity-95 transition-opacity"
            >
              <Plus className="h-4 w-4 text-[#DBEAFE]" />
              <span>Input Pendaftar Pertama</span>
            </button>
          )}
        </section>
      ) : null}

      {/* Primary Charts Row: Monthly & Registration Mode + Gender */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-4">
        <div className="lg:col-span-2 rounded-2xl border border-[#E2E8F0] bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-[#102A56] dark:text-slate-100">
                Pendaftar Setiap Bulan
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Tren pendaftaran masuk pada Tahun Ajaran {selectedYear?.code}
              </p>
            </div>
          </div>
          <div className="h-64 w-full">
            {stats?.monthlyChart && stats.monthlyChart.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={stats.monthlyChart}>
                  <defs>
                    <linearGradient id="bluePremiumArea" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2563EB" stopOpacity={0.38} />
                      <stop offset="95%" stopColor="#2563EB" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.6} />
                  <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Area
                    type="monotone"
                    dataKey="total"
                    name="Jumlah Pendaftar"
                    stroke="#102A56"
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#bluePremiumArea)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                Menunggu data pendaftaran bulanan
              </div>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-[#102A56] dark:text-slate-100">
              Online vs Offline
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Persentase jalur registrasi
            </p>
          </div>
          <div className="h-64 w-full">
            {kpi && kpi.totalApplicants > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={stats?.registrationModeChart || []}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="48%"
                    innerRadius={48}
                    outerRadius={76}
                    paddingAngle={4}
                  >
                    {(stats?.registrationModeChart || []).map((entry, idx) => (
                      <Cell
                        key={entry.name}
                        fill={MODE_PIE_COLORS[idx % MODE_PIE_COLORS.length]}
                      />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                Belum ada data
              </div>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-[#102A56] dark:text-slate-100">
              Komposisi Jenis Kelamin
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Siswa laki-laki & perempuan
            </p>
          </div>
          <div className="h-64 w-full">
            {kpi && kpi.totalApplicants > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={stats?.genderChart || []}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="48%"
                    innerRadius={48}
                    outerRadius={76}
                    paddingAngle={4}
                  >
                    {(stats?.genderChart || []).map((entry, idx) => (
                      <Cell
                        key={entry.name}
                        fill={BLUE_PIE_COLORS[idx % BLUE_PIE_COLORS.length]}
                      />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                Belum ada data
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Secondary Charts Row: Origin School & District */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-[#102A56] dark:text-slate-100">
              Berdasarkan Asal Sekolah (SD/MI)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Sekolah asal pendaftar terbanyak pada periode ini
            </p>
          </div>
          <div className="h-64 w-full overflow-y-auto pr-1">
            {stats?.originSchoolChart && stats.originSchoolChart.length > 0 ? (
              <div
                style={{
                  height: Math.max(250, stats.originSchoolChart.length * 38),
                }}
                className="w-full"
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={stats.originSchoolChart}
                    layout="vertical"
                    margin={{ left: 10, right: 16 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.6} />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={130}
                      tick={{ fontSize: 11 }}
                    />
                    <Tooltip />
                    <Bar
                      dataKey="total"
                      name="Pendaftar"
                      fill="#102A56"
                      radius={[0, 6, 6, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                Belum ada data asal sekolah
              </div>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#102A56] dark:text-slate-100">
                Berdasarkan Kecamatan
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Sebaran wilayah domisili calon murid
              </p>
            </div>
            {stats?.districtChart && stats.districtChart.length > 6 && (
              <span className="text-[11px] font-medium text-[#2563EB] dark:text-[#60A5FA]">
                Scroll untuk semua ({stats.districtChart.length})
              </span>
            )}
          </div>
          <div className="h-64 w-full overflow-y-auto pr-1">
            {stats?.districtChart && stats.districtChart.length > 0 ? (
              <div
                style={{
                  height: Math.max(250, stats.districtChart.length * 38),
                }}
                className="w-full"
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={stats.districtChart}
                    layout="vertical"
                    margin={{ left: 10, right: 16 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.6} />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={130}
                      tick={{ fontSize: 11 }}
                    />
                    <Tooltip />
                    <Bar
                      dataKey="total"
                      name="Pendaftar"
                      fill="#2563EB"
                      radius={[0, 6, 6, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                Belum ada data kecamatan
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Cross-Year Growth Chart + Recent Applicants */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="lg:col-span-2 rounded-2xl border border-[#E2E8F0] bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-[#102A56] dark:text-slate-100">
              Perkembangan Pendaftar Antar-Tahun Ajaran
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Perbandingan historis seluruh tahun ajaran yang tersimpan di database
            </p>
          </div>
          <div className="h-64 w-full">
            {stats?.crossYearChart && stats.crossYearChart.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={stats.crossYearChart}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.6} />
                  <XAxis dataKey="yearCode" tick={{ fontSize: 12 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar
                    dataKey="total"
                    name="Total Pendaftar"
                    fill="#102A56"
                    radius={[6, 6, 0, 0]}
                  />
                  <Bar
                    dataKey="accepted"
                    name="Siswa Diterima"
                    fill="#2563EB"
                    radius={[6, 6, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                Belum ada data perbandingan tahun ajaran
              </div>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-[#102A56] dark:text-slate-100">
                Pendaftar Terbaru
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Pendaftaran terakhir
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenApplicants}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB] hover:underline dark:text-[#60A5FA]"
            >
              <span>Semua</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {stats?.recentApplicants && stats.recentApplicants.length > 0 ? (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {stats.recentApplicants.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onViewApplicant(item.id)}
                  className="flex w-full items-center justify-between gap-3 py-3 text-left hover:bg-[#DBEAFE]/25 dark:hover:bg-slate-800/40 rounded-lg px-1.5 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[#102A56] dark:text-slate-100">
                      {item.fullName}
                    </p>
                    <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono">{item.registrationNumber}</span> ·{' '}
                      {item.originSchoolName}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-lg bg-[#DBEAFE] px-2 py-0.5 text-[11px] font-semibold text-[#102A56] dark:bg-blue-950 dark:text-[#93C5FD]">
                    {item.registrationMode === 'Pendaftaran Online' ? 'Online' : 'Offline'}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="py-12 text-center text-xs text-slate-400">
              Belum ada pendaftaran masuk
            </div>
          )}
        </div>
      </section>

      {/* TOTAL KESELURUHAN BIAYA SPMB SMP XAVERIUS METRO */}
      {financeSummary && (
        <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 space-y-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#102A56] to-[#2563EB] text-white">
                <Wallet className="h-5 w-5" />
              </span>
              <div>
                <h3 className="text-sm sm:text-base font-bold text-[#102A56] dark:text-white">
                  TOTAL KESELURUHAN BIAYA SPMB SMP XAVERIUS METRO
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Ringkasan keuangan terintegrasi Tahun Ajaran {selectedYear?.code} (tanpa duplikasi perhitungan)
                </p>
              </div>
            </div>
            {onOpenPayments && (
              <button
                type="button"
                onClick={onOpenPayments}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#EFF6FF] px-3.5 py-2 text-xs font-semibold text-[#102A56] hover:bg-[#DBEAFE] dark:bg-blue-950 dark:text-blue-200 whitespace-nowrap"
              >
                <span>Kelola Pembayaran & Seragam</span>
                <ArrowRight className="h-3.5 w-3.5 text-[#2563EB]" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-slate-800 dark:bg-slate-800/40">
              <p className="text-[11px] font-semibold text-slate-500">1. Total Seluruh Tagihan</p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums text-[#102A56] dark:text-white">
                {formatRupiah(financeSummary.totalBillingAll)}
              </p>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] bg-emerald-50/50 p-4 dark:border-emerald-900/50 dark:bg-emerald-950/25">
              <p className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                2. Total Uang Sudah Diterima
              </p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatRupiah(financeSummary.totalPaidConfirmed)}
              </p>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] bg-red-50/50 p-4 dark:border-red-900/50 dark:bg-red-950/25">
              <p className="text-[11px] font-semibold text-red-800 dark:text-red-300">
                3. Total Tunggakan
              </p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums text-red-700 dark:text-red-400">
                {formatRupiah(financeSummary.totalArrears)}
              </p>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] p-4 dark:border-slate-800">
              <p className="text-[11px] font-semibold text-slate-500">4. Total SPP</p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums text-[#102A56] dark:text-white">
                {formatRupiah(financeSummary.sppRecap.totalSpp)}
              </p>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] p-4 dark:border-slate-800">
              <p className="text-[11px] font-semibold text-slate-500">
                5. Rata-rata SPP ({financeSummary.sppRecap.sppPayersCount} siswa)
              </p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums text-[#2563EB] dark:text-[#60A5FA]">
                {formatRupiah(financeSummary.sppRecap.avgSpp)}
              </p>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] p-4 dark:border-slate-800">
              <p className="text-[11px] font-semibold text-slate-500">6. Total UPP</p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums text-[#102A56] dark:text-white">
                {formatRupiah(financeSummary.uppRecap.totalUpp)}
              </p>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] p-4 dark:border-slate-800">
              <p className="text-[11px] font-semibold text-slate-500">
                7. Rata-rata UPP ({financeSummary.uppRecap.uppPayersCount} siswa)
              </p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums text-[#2563EB] dark:text-[#60A5FA]">
                {formatRupiah(financeSummary.uppRecap.avgUpp)}
              </p>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] bg-[#EFF6FF] p-4 dark:border-blue-900/50 dark:bg-blue-950/25">
              <p className="text-[11px] font-semibold text-[#102A56] dark:text-blue-200">
                8. Total Nominal Seragam
              </p>
              <p className="mt-1 font-mono text-lg font-bold tabular-nums text-[#2563EB] dark:text-[#60A5FA]">
                {formatRupiah(financeSummary.uniformGrandTotalAmount)}
              </p>
            </div>
          </div>
        </section>
      )}

      {/* REKAPITULASI KEUANGAN & REKAPITULASI KHUSUS SPP DAN UPP */}
      {financeSummary && (
        <section className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          {/* REKAPITULASI KEUANGAN (14 Komponen) */}
          <div className="lg:col-span-2 rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-100 pb-3 dark:border-slate-800">
              <h3 className="text-sm font-bold text-[#102A56] dark:text-white">
                REKAPITULASI KEUANGAN (A. Tagihan & B. Rincian 14 Komponen)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Terbayar terkonfirmasi: {formatRupiah(financeSummary.totalPaidConfirmed)} · Menunggu konfirmasi:{' '}
                {formatRupiah(financeSummary.totalPendingConfirmation)} · Sisa tunggakan:{' '}
                {formatRupiah(financeSummary.totalArrears)}
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F4F7FC] text-[#102A56] dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-200">
                    <th className="py-2 px-3 font-semibold">No</th>
                    <th className="py-2 px-3 font-semibold">Komponen Biaya</th>
                    <th className="py-2 px-3 text-right font-semibold">Total Nominal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {[
                    ['1', 'Total Uang Sekolah (SPP)', financeSummary.components.totalSpp],
                    ['2', 'Total Uang Penyelenggara Pendidikan (UPP)', financeSummary.components.totalUpp],
                    ['3', 'Total Uang Praktik Komputer', financeSummary.components.totalPraktikKomputer],
                    [
                      '4',
                      `Total Uang Kegiatan (Kegiatan ${formatRupiah(financeSummary.components.totalUangKegiatanPokok)} + OSIS + Pramuka + Perpustakaan)`,
                      financeSummary.components.totalUangKegiatan,
                    ],
                    ['5', 'Total Tes Psikologi', financeSummary.components.totalTesPsikologi],
                    ['6', 'Total Buku HK3P Kelas 7', financeSummary.components.totalBukuHk3p],
                    ['7', 'Total Foto + Kartu Identitas + Asuransi', financeSummary.components.totalFotoKartuAsuransi],
                    ['8', 'Total Sampul Rapor', financeSummary.components.totalSampulRapor],
                    ...financeSummary.uniformRecap.map((u, i) => [
                      String(9 + i),
                      `Total ${u.fullName} (${u.totalQty} ${u.unit})`,
                      u.totalAmount,
                    ]),
                  ].map(([no, label, amt]) => (
                    <tr key={String(no)} className="hover:bg-[#DBEAFE]/15 dark:hover:bg-slate-800/30">
                      <td className="py-2 px-3 font-mono text-slate-500">{no}</td>
                      <td className="py-2 px-3 font-medium text-slate-800 dark:text-slate-200">
                        {label}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums text-[#102A56] dark:text-white whitespace-nowrap">
                        {formatRupiah(Number(amt))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* REKAPITULASI KHUSUS SPP DAN UPP */}
          <div className="space-y-5">
            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
              <div className="border-b border-slate-100 pb-2.5 dark:border-slate-800">
                <h3 className="text-sm font-bold text-[#102A56] dark:text-white">
                  REKAPITULASI KHUSUS SPP
                </h3>
                <p className="text-[11px] text-slate-500">
                  Dihitung dari nominal tagihan SPP (mengabaikan nilai 0)
                </p>
              </div>
              <dl className="space-y-2.5 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">Total Nominal SPP</dt>
                  <dd className="font-mono font-bold tabular-nums text-[#102A56] dark:text-white">
                    {formatRupiah(financeSummary.sppRecap.totalSpp)}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">Pendaftar Mengisi SPP (&gt; 0)</dt>
                  <dd className="font-mono font-bold tabular-nums text-[#2563EB]">
                    {financeSummary.sppRecap.sppPayersCount} siswa
                  </dd>
                </div>
                <div className="flex justify-between gap-2 border-t border-slate-100 pt-2 dark:border-slate-800">
                  <dt className="font-semibold text-[#102A56] dark:text-slate-200">
                    Rata-rata SPP per Siswa
                  </dt>
                  <dd className="font-mono text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatRupiah(financeSummary.sppRecap.avgSpp)}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
              <div className="border-b border-slate-100 pb-2.5 dark:border-slate-800">
                <h3 className="text-sm font-bold text-[#102A56] dark:text-white">
                  REKAPITULASI KHUSUS UPP
                </h3>
                <p className="text-[11px] text-slate-500">
                  Dihitung dari nominal tagihan UPP (mengabaikan nilai 0)
                </p>
              </div>
              <dl className="space-y-2.5 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">Total Nominal UPP</dt>
                  <dd className="font-mono font-bold tabular-nums text-[#102A56] dark:text-white">
                    {formatRupiah(financeSummary.uppRecap.totalUpp)}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">Pendaftar Mengisi UPP (&gt; 0)</dt>
                  <dd className="font-mono font-bold tabular-nums text-[#2563EB]">
                    {financeSummary.uppRecap.uppPayersCount} siswa
                  </dd>
                </div>
                <div className="flex justify-between gap-2 border-t border-slate-100 pt-2 dark:border-slate-800">
                  <dt className="font-semibold text-[#102A56] dark:text-slate-200">
                    Rata-rata UPP per Siswa
                  </dt>
                  <dd className="font-mono text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatRupiah(financeSummary.uppRecap.avgUpp)}
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </section>
      )}

      {/* REKAPITULASI PEMBELIAN SERAGAM */}
      {financeSummary && (
        <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between border-b border-slate-100 pb-4 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#DBEAFE] text-[#102A56] dark:bg-blue-950 dark:text-blue-200">
                <Shirt className="h-5 w-5" />
              </span>
              <div>
                <h3 className="text-sm sm:text-base font-bold text-[#102A56] dark:text-white">
                  REKAPITULASI PEMBELIAN SERAGAM
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Akumulasi seluruh pembelian seragam Tahun Ajaran {selectedYear?.code} · Diperbarui otomatis saat data diubah
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={uniformSearch}
                  onChange={(e) => setUniformSearch(e.target.value)}
                  placeholder="Cari nama siswa / no. daftar..."
                  className="w-52 rounded-xl border border-[#E2E8F0] bg-slate-50 py-1.5 pl-8 pr-3 text-xs focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <button
                type="button"
                onClick={handleExportUniformExcel}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>Excel</span>
              </button>
              <button
                type="button"
                onClick={handleExportUniformPdf}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-1.5 text-xs font-semibold text-[#102A56] hover:bg-[#DBEAFE]"
              >
                <FileText className="h-3.5 w-3.5 text-[#2563EB]" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={() => setShowUniformPrintPreview(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-95"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>Cetak</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F4F7FC] text-[#102A56] dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-200">
                  <th className="py-2.5 px-3 font-semibold">Jenis Seragam</th>
                  <th className="py-2.5 px-3 text-center font-semibold">Jumlah Dibeli</th>
                  <th className="py-2.5 px-3 text-right font-semibold">Harga Satuan</th>
                  <th className="py-2.5 px-3 text-right font-semibold">Total Nominal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {uniformFilterResult.rows.map((r) => (
                  <tr key={r.key} className="hover:bg-[#DBEAFE]/15 dark:hover:bg-slate-800/30">
                    <td className="py-2.5 px-3 font-semibold text-[#102A56] dark:text-white">
                      {r.fullName}
                    </td>
                    <td className="py-2.5 px-3 text-center font-mono tabular-nums">
                      {r.totalQty} {r.unit}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {formatRupiah(r.unitPrice)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-[#102A56] dark:text-white">
                      {formatRupiah(r.totalAmount)}
                    </td>
                  </tr>
                ))}
                <tr className="bg-[#EFF6FF] font-bold text-[#102A56] dark:bg-blue-950/40 dark:text-blue-200">
                  <td className="py-2.5 px-3">TOTAL</td>
                  <td className="py-2.5 px-3 text-center font-mono tabular-nums">
                    {uniformFilterResult.grandQty} item
                  </td>
                  <td className="py-2.5 px-3 text-right">-</td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                    {formatRupiah(uniformFilterResult.grandAmount)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {uniformSearch.trim() && (
            <p className="text-[11px] text-slate-500">
              Menampilkan akumulasi seragam untuk{' '}
              <strong>{uniformFilterResult.matched.length}</strong> calon murid yang cocok dengan "{uniformSearch.trim()}".
            </p>
          )}
        </section>
      )}

      <PrintPreviewModal
        open={showUniformPrintPreview}
        title="Cetak Rekapitulasi Pembelian Seragam SPMB"
        subtitle={`Tahun Ajaran ${selectedYear?.code || '-'}${selectedWave !== 'all' ? ` · ${activeWaveLabel}` : ''}${uniformSearch.trim() ? ` · Filter: ${uniformSearch.trim()}` : ''}`}
        html={buildUniformRecapPrintHtml(
          uniformFilterResult.rows,
          uniformFilterResult.grandQty,
          uniformFilterResult.grandAmount,
          `${selectedYear?.code || '-'}${selectedWave !== 'all' ? ` (${activeWaveLabel})` : ''}`,
          uniformSearch.trim(),
          settings || null,
        )}
        onClose={() => setShowUniformPrintPreview(false)}
        onDownloadPdf={handleExportUniformPdf}
      />
    </div>
  );
};
