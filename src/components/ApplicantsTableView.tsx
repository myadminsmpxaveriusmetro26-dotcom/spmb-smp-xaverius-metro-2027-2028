import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Eye,
  FileSpreadsheet,
  Layers,
  Loader2,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Trash2,
  Wallet,
} from 'lucide-react';
import {
  apiFetch,
  formatRupiah,
  type AcademicYear,
  type ApplicantListItem,
  type AuthUser,
  type SchoolSettingsData,
  type WaveCounts,
} from '../lib/api.ts';
import {
  formatRegistrationWaveLabel,
  INITIAL_PAYMENT_STATUS_OPTIONS,
  normalizeRegistrationWave,
  REGISTRATION_WAVE_UNASSIGNED_KEY,
  REGISTRATION_WAVE_UNASSIGNED_LABEL,
  REGISTRATION_WAVES,
} from '../lib/constants.ts';
import { buildApplicantsWaveListPrintHtml } from '../lib/printDocument.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { PrintPreviewModal } from './PrintPreviewModal.tsx';
import { SchoolLogo } from './SchoolLogo.tsx';

interface ApplicantsTableViewProps {
  user: AuthUser;
  years: AcademicYear[];
  selectedYearId: number | null;
  selectedWave: string;
  settings?: SchoolSettingsData | null;
  logoData?: string | null;
  schoolName?: string;
  onSelectYear: (yearId: number | 'all') => void;
  onSelectWave: (wave: string) => void;
  onAddApplicant: () => void;
  onViewApplicant: (id: number) => void;
  onEditApplicant: (id: number) => void;
  onOpenPaymentModal?: (id: number) => void;
  refreshTrigger: number;
  onToast: (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    description?: string,
  ) => void;
  onDataChanged: () => void;
}

const ACCEPTANCE_STATUSES = [
  'Menunggu Verifikasi',
  'Berkas Belum Lengkap',
  'Terverifikasi',
  'Diterima',
  'Tidak Diterima',
];

const FILE_RETURN_STATUSES = [
  'Belum kembali',
  'Sudah kembali',
  'Berkas belum lengkap',
];

const INTERVIEW_STATUSES = [
  'Belum wawancara',
  'Sudah wawancara',
  'Dijadwalkan wawancara',
  'Wawancara dijadwalkan ulang',
];

export const ApplicantsTableView: React.FC<ApplicantsTableViewProps> = ({
  user,
  years,
  selectedYearId,
  selectedWave,
  settings,
  logoData,
  schoolName = 'SMP Xaverius Metro',
  onSelectYear,
  onSelectWave,
  onAddApplicant,
  onViewApplicant,
  onEditApplicant,
  onOpenPaymentModal,
  refreshTrigger,
  onToast,
  onDataChanged,
}) => {
  const [yearFilter, setYearFilter] = useState<string>(
    selectedYearId ? String(selectedYearId) : 'all',
  );
  const [search, setSearch] = useState('');
  const [registrationMode, setRegistrationMode] = useState('all');
  const [fileReturnStatus, setFileReturnStatus] = useState('all');
  const [interviewStatus, setInterviewStatus] = useState('all');
  const [initialPaymentStatus, setInitialPaymentStatus] = useState('all');
  const [status, setStatus] = useState('all');
  const [originSchool, setOriginSchool] = useState('all');
  const [gender, setGender] = useState('all');
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [groupByWave, setGroupByWave] = useState(false);

  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<ApplicantListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [duplicateCount, setDuplicateCount] = useState(0);
  const [originSchools, setOriginSchools] = useState<string[]>([]);
  const [waveCounts, setWaveCounts] = useState<WaveCounts>({
    total: 0,
    wave1: 0,
    wave2: 0,
    wave3: 0,
    unassigned: 0,
  });

  const [updatingWaveId, setUpdatingWaveId] = useState<number | null>(null);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [preparingPrint, setPreparingPrint] = useState(false);
  const [printPreviewHtml, setPrintPreviewHtml] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<ApplicantListItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const canEditWave = Boolean(
    user.role === 'ADMINISTRATOR' ||
      user.permissions.canEditApplicant ||
      user.permissions.canVerifyApplicant,
  );

  const activeWaveLabel =
    selectedWave === 'all'
      ? 'Semua Gelombang'
      : selectedWave === REGISTRATION_WAVE_UNASSIGNED_KEY
        ? REGISTRATION_WAVE_UNASSIGNED_LABEL
        : selectedWave;

  const activeYearCode =
    yearFilter === 'all'
      ? 'Semua Tahun Ajaran'
      : years.find((y) => String(y.id) === yearFilter)?.code || '-';

  useEffect(() => {
    if (selectedYearId) {
      setYearFilter(String(selectedYearId));
    }
  }, [selectedYearId]);

  const buildFilterParams = useCallback(
    (overridePage: number, overridePageSize: number) => {
      const params = new URLSearchParams({
        academicYearId: yearFilter,
        search,
        gender,
        originSchool,
        status,
        registrationMode,
        fileReturnStatus,
        interviewStatus,
        initialPaymentStatus,
        sortBy,
        sortDir,
        page: String(overridePage),
        pageSize: String(overridePageSize),
      });
      if (selectedWave && selectedWave !== 'all') {
        params.set('registrationWave', selectedWave);
      }
      return params;
    },
    [
      yearFilter,
      search,
      gender,
      originSchool,
      status,
      registrationMode,
      selectedWave,
      fileReturnStatus,
      interviewStatus,
      initialPaymentStatus,
      sortBy,
      sortDir,
    ],
  );

  const loadApplicants = useCallback(async () => {
    setLoading(true);
    try {
      const params = buildFilterParams(page, groupByWave ? 100 : 15);
      const res = await apiFetch<{
        items: ApplicantListItem[];
        total: number;
        totalPages: number;
        duplicateCount: number;
        waveCounts?: WaveCounts;
        filterOptions: { originSchools: string[]; districts: string[] };
      }>(`/api/applicants?${params.toString()}`);

      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
      setDuplicateCount(res.duplicateCount);
      setOriginSchools(res.filterOptions.originSchools);
      if (res.waveCounts) {
        setWaveCounts(res.waveCounts);
      }
    } catch (err) {
      onToast(
        'error',
        'Gagal Memuat Data Pendaftar',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setLoading(false);
    }
  }, [buildFilterParams, page, groupByWave, onToast]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadApplicants();
    }, 180);
    return () => clearTimeout(timer);
  }, [loadApplicants, refreshTrigger]);

  const fetchAllMatchingApplicants = useCallback(async () => {
    const allRows: ApplicantListItem[] = [];
    let currentPage = 1;
    let pages = 1;
    let latestCounts: WaveCounts = waveCounts;
    while (currentPage <= pages && currentPage <= 50) {
      const params = buildFilterParams(currentPage, 100);
      const res = await apiFetch<{
        items: ApplicantListItem[];
        totalPages: number;
        waveCounts?: WaveCounts;
      }>(`/api/applicants?${params.toString()}`);
      allRows.push(...res.items);
      pages = res.totalPages || 1;
      if (res.waveCounts) latestCounts = res.waveCounts;
      currentPage += 1;
    }
    return { rows: allRows, counts: latestCounts };
  }, [buildFilterParams, waveCounts]);

  const handleQuickWaveChange = async (item: ApplicantListItem, nextValue: string) => {
    const normalized = nextValue ? normalizeRegistrationWave(nextValue) : null;
    if ((normalizeRegistrationWave(item.registrationWave) || null) === normalized) return;
    setUpdatingWaveId(item.id);
    try {
      await apiFetch(`/api/applicants/${item.id}/wave`, {
        method: 'PATCH',
        body: JSON.stringify({ registrationWave: normalized }),
      });
      onToast(
        'success',
        'Gelombang Diperbarui',
        `${item.fullName} dipindahkan ke ${normalized || REGISTRATION_WAVE_UNASSIGNED_LABEL}.`,
      );
      await loadApplicants();
      onDataChanged();
    } catch (err) {
      onToast(
        'error',
        'Gagal Mengubah Gelombang',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setUpdatingWaveId(null);
    }
  };

  const handlePrintList = async () => {
    setPreparingPrint(true);
    try {
      const { rows, counts } = await fetchAllMatchingApplicants();
      const html = buildApplicantsWaveListPrintHtml({
        items: rows,
        yearCode: activeYearCode,
        waveLabel: activeWaveLabel,
        groupByWave,
        search,
        settings: settings || null,
        waveCounts: counts,
      });
      setPrintPreviewHtml(html);
    } catch (err) {
      onToast(
        'error',
        'Gagal Menyiapkan Cetak Daftar',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setPreparingPrint(false);
    }
  };

  const handleExportExcel = async () => {
    setExportingExcel(true);
    try {
      const { rows, counts } = await fetchAllMatchingApplicants();
      const wb = XLSX.utils.book_new();

      const buildRowsSheet = (sheetRows: ApplicantListItem[], sheetTitle: string) => {
        const aoa: Array<Array<string | number>> = [
          [(settings?.schoolName || schoolName).toUpperCase()],
          [`${sheetTitle.toUpperCase()} — ${activeYearCode.toUpperCase()}`],
          ...(search.trim() ? [[`Filter Pencarian: "${search.trim()}"`]] : []),
          [],
          [
            'No',
            'No. Pendaftaran',
            'Nama Calon Murid',
            'L/P',
            'NISN',
            'Asal Sekolah',
            'Kecamatan',
            'No. WhatsApp',
            'Jenis Pendaftaran',
            'Gelombang',
            'Jalur',
            'Status Berkas',
            'Status Wawancara',
            'Pembayaran Awal',
            'Status Penerimaan',
            'Tahun Ajaran',
          ],
          ...sheetRows.map((it, idx) => [
            idx + 1,
            it.registrationNumber,
            it.fullName,
            it.gender === 'Laki-laki' ? 'L' : 'P',
            it.nisn,
            it.originSchoolName,
            it.district,
            it.whatsappNumber,
            it.registrationMode,
            formatRegistrationWaveLabel(it.registrationWave),
            it.registrationPath,
            it.fileReturnStatus,
            it.interviewStatus,
            shortPaymentLabel(it.initialPaymentStatus),
            it.currentStatus,
            it.academicYearCode || '-',
          ]),
        ];
        const ws = XLSX.utils.aoa_to_sheet(aoa);
        ws['!cols'] = [
          { wch: 5 },
          { wch: 16 },
          { wch: 28 },
          { wch: 6 },
          { wch: 14 },
          { wch: 26 },
          { wch: 18 },
          { wch: 16 },
          { wch: 20 },
          { wch: 18 },
          { wch: 18 },
          { wch: 20 },
          { wch: 22 },
          { wch: 20 },
          { wch: 20 },
          { wch: 14 },
        ];
        return ws;
      };

      const recapAoa: Array<Array<string | number>> = [
        [(settings?.schoolName || schoolName).toUpperCase()],
        [`REKAPITULASI PENDAFTAR PER GELOMBANG — ${activeYearCode.toUpperCase()}`],
        [`Filter Gelombang Aktif: ${activeWaveLabel}`],
        [],
        ['Gelombang Pendaftaran', 'Jumlah Pendaftar'],
        ['Gelombang 1', counts.wave1],
        ['Gelombang 2', counts.wave2],
        ['Gelombang 3', counts.wave3],
        ...(counts.unassigned > 0
          ? [[REGISTRATION_WAVE_UNASSIGNED_LABEL, counts.unassigned]]
          : []),
        ['TOTAL KESELURUHAN', counts.total],
      ];
      const recapWs = XLSX.utils.aoa_to_sheet(recapAoa);
      recapWs['!cols'] = [{ wch: 28 }, { wch: 18 }];
      XLSX.utils.book_append_sheet(wb, recapWs, 'Rekap Gelombang');

      if (selectedWave === 'all') {
        XLSX.utils.book_append_sheet(wb, buildRowsSheet(rows, 'Semua Pendaftar'), 'Semua Pendaftar');
        for (const w of REGISTRATION_WAVES) {
          const subset = rows.filter((r) => normalizeRegistrationWave(r.registrationWave) === w);
          XLSX.utils.book_append_sheet(wb, buildRowsSheet(subset, `Daftar ${w}`), w);
        }
        const unassignedSubset = rows.filter(
          (r) => normalizeRegistrationWave(r.registrationWave) === null,
        );
        if (unassignedSubset.length > 0) {
          XLSX.utils.book_append_sheet(
            wb,
            buildRowsSheet(unassignedSubset, `Daftar ${REGISTRATION_WAVE_UNASSIGNED_LABEL}`),
            REGISTRATION_WAVE_UNASSIGNED_LABEL,
          );
        }
      } else {
        const sheetName = activeWaveLabel.slice(0, 31);
        XLSX.utils.book_append_sheet(wb, buildRowsSheet(rows, `Daftar ${activeWaveLabel}`), sheetName);
      }

      const safeYear = activeYearCode.replace(/[^a-zA-Z0-9-]+/g, '_');
      const safeWave = activeWaveLabel.replace(/\s+/g, '_');
      XLSX.writeFile(wb, `Data_Pendaftar_${safeYear}_${safeWave}.xlsx`);
      onToast(
        'success',
        'Export Excel Berhasil',
        `${rows.length} data pendaftar (${activeWaveLabel}) berhasil diunduh.`,
      );
    } catch (err) {
      onToast(
        'error',
        'Gagal Export Excel',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setExportingExcel(false);
    }
  };

  const groupedItems = useMemo(() => {
    if (!groupByWave) return [];
    const groups: Array<{ key: string; label: string; rows: ApplicantListItem[] }> = [
      { key: 'Gelombang 1', label: 'Gelombang 1', rows: [] },
      { key: 'Gelombang 2', label: 'Gelombang 2', rows: [] },
      { key: 'Gelombang 3', label: 'Gelombang 3', rows: [] },
      {
        key: REGISTRATION_WAVE_UNASSIGNED_KEY,
        label: REGISTRATION_WAVE_UNASSIGNED_LABEL,
        rows: [],
      },
    ];
    for (const item of items) {
      const w = normalizeRegistrationWave(item.registrationWave);
      const target =
        w === 'Gelombang 1'
          ? groups[0]
          : w === 'Gelombang 2'
            ? groups[1]
            : w === 'Gelombang 3'
              ? groups[2]
              : groups[3];
      target.rows.push(item);
    }
    return groups.filter((g) => g.rows.length > 0);
  }, [items, groupByWave]);

  const handleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('asc');
    }
    setPage(1);
  };

  const handleResetFilters = () => {
    setSearch('');
    setRegistrationMode('all');
    onSelectWave('all');
    setFileReturnStatus('all');
    setInterviewStatus('all');
    setInitialPaymentStatus('all');
    setStatus('all');
    setOriginSchool('all');
    setGender('all');
    setGroupByWave(false);
    setPage(1);
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiFetch(`/api/applicants/${deleteTarget.id}`, { method: 'DELETE' });
      onToast(
        'success',
        'Data Dihapus',
        `Pendaftar ${deleteTarget.fullName} (${deleteTarget.registrationNumber}) telah dihapus.`,
      );
      setDeleteTarget(null);
      await loadApplicants();
      onDataChanged();
    } catch (err) {
      onToast('error', 'Gagal Menghapus', err instanceof Error ? err.message : undefined);
    } finally {
      setDeleting(false);
    }
  };

  // Color Indicator Badges (accessible color + explicit text label)
  const fileBadgeClass = (st: string) => {
    if (st === 'Sudah kembali') {
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900';
    }
    if (st === 'Berkas belum lengkap') {
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-900';
    }
    return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-900';
  };

  const interviewBadgeClass = (st: string) => {
    if (st === 'Sudah wawancara') {
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900';
    }
    if (st === 'Dijadwalkan wawancara' || st === 'Wawancara dijadwalkan ulang') {
      return 'bg-[#DBEAFE] text-[#102A56] border-blue-200 dark:bg-blue-950/70 dark:text-blue-300 dark:border-blue-900';
    }
    return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-900';
  };

  const paymentBadgeClass = (st: string) => {
    if (st === 'Sudah melakukan pembayaran awal') {
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900';
    }
    if (st === 'Pembayaran belum terkonfirmasi') {
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-900';
    }
    if (st === 'Belum melakukan pembayaran awal') {
      return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-900';
    }
    return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  };

  const acceptanceBadgeClass = (st: string) => {
    switch (st) {
      case 'Diterima':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900';
      case 'Terverifikasi':
        return 'bg-[#DBEAFE] text-[#102A56] border-blue-200 dark:bg-blue-950/70 dark:text-blue-300 dark:border-blue-900';
      case 'Berkas Belum Lengkap':
        return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-900';
      case 'Tidak Diterima':
        return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700';
      default:
        return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-900';
    }
  };

  const shortPaymentLabel = (st: string) => {
    if (st === 'Sudah melakukan pembayaran awal') return 'Sudah Bayar';
    if (st === 'Pembayaran belum terkonfirmasi') return 'Belum Terkonfirmasi';
    if (st === 'Belum melakukan pembayaran awal') return 'Belum Bayar';
    return '- (Belum Ditentukan)';
  };

  return (
    <div className="space-y-5">
      {/* Header & Search/Filter Toolbar */}
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3.5">
            <SchoolLogo
              logoData={logoData}
              schoolName={schoolName}
              sizeClass="h-11 w-11"
            />
            <div>
              <h2 className="text-xl font-bold text-[#102A56] dark:text-slate-100">
                Manajemen Data Pendaftar
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Menampilkan <span className="font-mono font-semibold text-[#2563EB] dark:text-[#60A5FA]">{total}</span> pendaftar ({activeWaveLabel}) · Pemantauan berkas, wawancara & pembayaran awal
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setGroupByWave((prev) => !prev);
                setPage(1);
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                groupByWave
                  ? 'border-[#2563EB] bg-[#EFF6FF] text-[#102A56] dark:border-blue-700 dark:bg-blue-950/60 dark:text-blue-200'
                  : 'border-[#E2E8F0] text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
              title="Beralih antara daftar normal atau dikelompokkan per gelombang"
            >
              <Layers className="h-3.5 w-3.5" />
              <span>{groupByWave ? 'Dikelompokkan per Gelombang' : 'Kelompokkan per Gelombang'}</span>
            </button>
            <button
              type="button"
              disabled={exportingExcel}
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-60 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300"
            >
              {exportingExcel ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="h-3.5 w-3.5" />
              )}
              <span>Export Excel</span>
            </button>
            <button
              type="button"
              disabled={preparingPrint}
              onClick={handlePrintList}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-xs font-semibold text-[#102A56] hover:bg-[#DBEAFE] disabled:opacity-60 dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-200"
            >
              {preparingPrint ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB]" />
              ) : (
                <Printer className="h-3.5 w-3.5 text-[#2563EB]" />
              )}
              <span>Cetak Daftar</span>
            </button>
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset Filter</span>
            </button>
            {user.permissions.canCreateApplicant && (
              <button
                type="button"
                onClick={onAddApplicant}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2.5 text-sm font-semibold text-white hover:opacity-95 transition-opacity whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4 text-[#DBEAFE]" />
                <span>Tambah Pendaftar</span>
              </button>
            )}
          </div>
        </div>

        {/* Wave Count Summary Cards */}
        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-5">
          {[
            { key: 'all', label: 'Semua Gelombang', count: waveCounts.total, accent: 'default' },
            { key: 'Gelombang 1', label: 'Gelombang 1', count: waveCounts.wave1, accent: 'blue' },
            { key: 'Gelombang 2', label: 'Gelombang 2', count: waveCounts.wave2, accent: 'blue' },
            { key: 'Gelombang 3', label: 'Gelombang 3', count: waveCounts.wave3, accent: 'blue' },
            ...(waveCounts.unassigned > 0
              ? [
                  {
                    key: REGISTRATION_WAVE_UNASSIGNED_KEY,
                    label: REGISTRATION_WAVE_UNASSIGNED_LABEL,
                    count: waveCounts.unassigned,
                    accent: 'amber',
                  },
                ]
              : []),
          ].map((card) => {
            const isActive = selectedWave === card.key;
            return (
              <button
                key={card.key}
                type="button"
                onClick={() => {
                  onSelectWave(card.key);
                  setPage(1);
                }}
                className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                  isActive
                    ? 'border-[#2563EB] bg-gradient-to-r from-[#102A56] to-[#2563EB] text-white shadow-xs'
                    : card.accent === 'amber'
                      ? 'border-amber-200 bg-amber-50/70 text-amber-900 hover:bg-amber-100/70 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200'
                      : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#102A56] hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <span className="truncate text-xs font-semibold">{card.label}</span>
                <span
                  className={`ml-2 shrink-0 rounded-lg px-2 py-0.5 font-mono text-xs font-bold tabular-nums ${
                    isActive
                      ? 'bg-white/20 text-white'
                      : card.accent === 'amber'
                        ? 'bg-amber-200/70 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100'
                        : 'bg-[#DBEAFE] text-[#102A56] dark:bg-blue-950 dark:text-blue-200'
                  }`}
                >
                  {card.count}
                </span>
              </button>
            );
          })}
        </div>

        {duplicateCount > 0 && (
          <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>
              Peringatan: Ditemukan <strong>{duplicateCount} kelompok NISN ganda</strong> pada tahun ajaran yang sama. Baris dengan NISN ganda ditandai label peringatan.
            </span>
          </div>
        )}

        {/* Filter Grid */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="sm:col-span-2 relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Cari nama calon murid, nomor pendaftaran, atau NISN..."
              className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 py-2 pl-10 pr-3.5 text-sm focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800"
            />
          </div>

          <select
            value={yearFilter}
            onChange={(e) => {
              const val = e.target.value;
              setYearFilter(val);
              onSelectYear(val === 'all' ? 'all' : Number(val));
              setPage(1);
            }}
            className="rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-800"
            aria-label="Filter Tahun Ajaran"
          >
            <option value="all">Semua Tahun Ajaran</option>
            {years.map((y) => (
              <option key={y.id} value={y.id}>
                {y.code} {y.isActive ? '(Aktif)' : ''}
              </option>
            ))}
          </select>

          <select
            value={selectedWave}
            onChange={(e) => {
              onSelectWave(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-xs font-semibold text-[#102A56] dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-100"
            aria-label="Filter Gelombang Pendaftaran"
          >
            <option value="all">Semua Gelombang</option>
            {REGISTRATION_WAVES.map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
            <option value={REGISTRATION_WAVE_UNASSIGNED_KEY}>
              {REGISTRATION_WAVE_UNASSIGNED_LABEL}
            </option>
          </select>

          <select
            value={registrationMode}
            onChange={(e) => {
              setRegistrationMode(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-800"
            aria-label="Filter Jenis Pendaftaran"
          >
            <option value="all">Semua Jenis Pendaftaran</option>
            <option value="Pendaftaran Online">Pendaftaran Online</option>
            <option value="Pendaftaran Offline">Pendaftaran Offline</option>
          </select>

          <select
            value={originSchool}
            onChange={(e) => {
              setOriginSchool(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-800"
            aria-label="Filter Asal Sekolah"
          >
            <option value="all">Semua Asal Sekolah</option>
            {originSchools.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            value={fileReturnStatus}
            onChange={(e) => {
              setFileReturnStatus(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-800"
            aria-label="Filter Status Pengembalian Berkas"
          >
            <option value="all">Semua Status Berkas</option>
            {FILE_RETURN_STATUSES.map((st) => (
              <option key={st} value={st}>
                Berkas: {st}
              </option>
            ))}
          </select>

          <select
            value={interviewStatus}
            onChange={(e) => {
              setInterviewStatus(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-800"
            aria-label="Filter Status Wawancara"
          >
            <option value="all">Semua Status Wawancara</option>
            {INTERVIEW_STATUSES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          <select
            value={initialPaymentStatus}
            onChange={(e) => {
              setInitialPaymentStatus(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-800"
            aria-label="Filter Status Pembayaran Awal"
          >
            <option value="all">Semua Pembayaran Awal</option>
            {INITIAL_PAYMENT_STATUS_OPTIONS.map((st) => (
              <option key={st.value} value={st.value}>
                {st.label}
              </option>
            ))}
          </select>

          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-800"
            aria-label="Filter Status Penerimaan"
          >
            <option value="all">Semua Status Penerimaan</option>
            {ACCEPTANCE_STATUSES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          <select
            value={gender}
            onChange={(e) => {
              setGender(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-800"
            aria-label="Filter Jenis Kelamin"
          >
            <option value="all">Semua Gender</option>
            <option value="Laki-laki">Laki-laki</option>
            <option value="Perempuan">Perempuan</option>
          </select>
        </div>
      </section>

      {/* Desktop Data Table + Mobile Cards */}
      <section className="rounded-2xl border border-[#E2E8F0] bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
        {loading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="h-11 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800"
              />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="p-12 text-center">
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
              Tidak ada data pendaftar yang sesuai
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Ubah filter pencarian atau tambahkan calon murid baru.
            </p>
            {user.permissions.canCreateApplicant && (
              <button
                type="button"
                onClick={onAddApplicant}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:opacity-95"
              >
                <Plus className="h-4 w-4 text-[#DBEAFE]" />
                <span>Tambah Pendaftar</span>
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Mobile Card List */}
            <div className="divide-y divide-slate-100 lg:hidden dark:divide-slate-800">
              {(groupByWave
                ? groupedItems
                : [{ key: 'flat', label: '', rows: items }]
              ).map((group) => (
                <React.Fragment key={group.key}>
                  {groupByWave && (
                    <div className="flex items-center justify-between bg-[#EFF6FF] px-4 py-2 text-xs font-bold text-[#102A56] dark:bg-blue-950/60 dark:text-blue-100">
                      <span>{group.label}</span>
                      <span className="rounded-md bg-white px-2 py-0.5 font-mono text-[11px] text-[#102A56] dark:bg-slate-900 dark:text-blue-200">
                        {group.rows.length} pendaftar
                      </span>
                    </div>
                  )}
                  {group.rows.map((item) => (
                    <div key={item.id} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-mono text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA]">
                            {item.registrationNumber} · {item.academicYearCode}
                          </p>
                          <h4 className="text-sm font-bold text-[#102A56] dark:text-slate-100">
                            {item.fullName}
                          </h4>
                        </div>
                        <span
                          className={`rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${acceptanceBadgeClass(
                            item.currentStatus,
                          )}`}
                        >
                          {item.currentStatus}
                        </span>
                      </div>

                      {item.isDuplicateNisn && (
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          <span>Peringatan: NISN Ganda ({item.nisn})</span>
                        </div>
                      )}

                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {item.gender} · {item.originSchoolName} ·{' '}
                        <span className="font-medium text-[#102A56] dark:text-slate-200">
                          {item.registrationMode}
                        </span>
                      </p>

                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {canEditWave ? (
                          <select
                            value={normalizeRegistrationWave(item.registrationWave) || ''}
                            disabled={updatingWaveId === item.id}
                            onChange={(e) => handleQuickWaveChange(item, e.target.value)}
                            className="rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-[11px] font-semibold text-[#102A56] dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-200"
                            aria-label={`Ubah gelombang ${item.fullName}`}
                          >
                            <option value="">Belum Ditetapkan</option>
                            {REGISTRATION_WAVES.map((w) => (
                              <option key={w} value={w}>
                                {w}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-[11px] font-semibold text-[#102A56] dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-200">
                            {formatRegistrationWaveLabel(item.registrationWave)}
                          </span>
                        )}
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${fileBadgeClass(
                            item.fileReturnStatus,
                          )}`}
                        >
                          Berkas: {item.fileReturnStatus}
                        </span>
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${interviewBadgeClass(
                            item.interviewStatus,
                          )}`}
                        >
                          {item.interviewStatus}
                        </span>
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${paymentBadgeClass(
                            item.initialPaymentStatus,
                          )}`}
                        >
                          Bayar: {shortPaymentLabel(item.initialPaymentStatus)}
                        </span>
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <span className="font-mono text-xs text-slate-500">
                          WA: {item.whatsappNumber}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {onOpenPaymentModal && (
                            <button
                              type="button"
                              onClick={() => onOpenPaymentModal(item.id)}
                              className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300"
                            >
                              Biaya & Seragam
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onViewApplicant(item.id)}
                            className="rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-xs font-semibold text-[#102A56] hover:bg-[#DBEAFE]/40 dark:border-slate-700 dark:text-slate-200"
                          >
                            Detail
                          </button>
                          {user.permissions.canEditApplicant && (
                            <button
                              type="button"
                              onClick={() => onEditApplicant(item.id)}
                              className="rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-xs font-medium dark:border-slate-700"
                            >
                              Edit
                            </button>
                          )}
                          {user.permissions.canDeleteApplicant && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(item)}
                              className="rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-medium text-red-700 dark:border-red-900 dark:text-red-400"
                            >
                              Hapus
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </React.Fragment>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F4F7FC] text-[#102A56] dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                    <th className="py-3 pl-4 pr-2 font-semibold whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSort('registrationNumber')}
                        className="inline-flex items-center gap-1 hover:text-[#2563EB]"
                      >
                        <span>No. Pendaftaran</span>
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-3 px-2 font-semibold whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSort('fullName')}
                        className="inline-flex items-center gap-1 hover:text-[#2563EB]"
                      >
                        <span>Nama Calon Murid</span>
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-3 px-2 font-semibold whitespace-nowrap">L/P</th>
                    <th className="py-3 px-2 font-semibold whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSort('originSchoolName')}
                        className="inline-flex items-center gap-1 hover:text-[#2563EB]"
                      >
                        <span>Asal Sekolah</span>
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-3 px-2 font-semibold whitespace-nowrap">Gelombang</th>
                    <th className="py-3 px-2 font-semibold whitespace-nowrap">Jenis Daftar</th>
                    <th className="py-3 px-2 font-semibold whitespace-nowrap">Status Berkas</th>
                    <th className="py-3 px-2 font-semibold whitespace-nowrap">Wawancara</th>
                    <th className="py-3 px-2 font-semibold whitespace-nowrap">Pembayaran Awal</th>
                    <th className="py-3 px-2 font-semibold whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSort('currentStatus')}
                        className="inline-flex items-center gap-1 hover:text-[#2563EB]"
                      >
                        <span>Penerimaan</span>
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="py-3 px-2 font-semibold whitespace-nowrap">Tahun</th>
                    <th className="py-3 pl-2 pr-4 text-right font-semibold whitespace-nowrap">
                      Aksi
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(groupByWave
                    ? groupedItems
                    : [{ key: 'flat', label: '', rows: items }]
                  ).map((group) => (
                    <React.Fragment key={group.key}>
                      {groupByWave && (
                        <tr className="bg-[#EFF6FF] dark:bg-blue-950/50">
                          <td
                            colSpan={12}
                            className="py-2 pl-4 pr-4 text-xs font-bold text-[#102A56] dark:text-blue-100"
                          >
                            {group.label}{' '}
                            <span className="ml-2 rounded-md bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-[#2563EB] dark:bg-slate-900 dark:text-blue-300">
                              {group.rows.length} calon murid
                            </span>
                          </td>
                        </tr>
                      )}
                      {group.rows.map((item) => (
                        <tr
                          key={item.id}
                          className="hover:bg-[#DBEAFE]/20 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="py-3 pl-4 pr-2 font-mono font-semibold text-[#2563EB] dark:text-[#60A5FA] whitespace-nowrap">
                            {item.registrationNumber}
                          </td>
                          <td className="py-3 px-2">
                            <div className="font-semibold text-[#102A56] dark:text-slate-100">
                              {item.fullName}
                            </div>
                            {item.isDuplicateNisn && (
                              <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                                <AlertTriangle className="h-3 w-3" />
                                <span>NISN Ganda</span>
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-2 whitespace-nowrap font-medium">
                            {item.gender === 'Laki-laki' ? 'L' : 'P'}
                          </td>
                          <td className="py-3 px-2 max-w-[145px] truncate" title={item.originSchoolName}>
                            {item.originSchoolName}
                          </td>
                          <td className="py-3 px-2 whitespace-nowrap">
                            {canEditWave ? (
                              <select
                                value={normalizeRegistrationWave(item.registrationWave) || ''}
                                disabled={updatingWaveId === item.id}
                                onChange={(e) => handleQuickWaveChange(item, e.target.value)}
                                className={`rounded-md border px-2 py-1 text-[11px] font-semibold focus:border-[#2563EB] focus:outline-none disabled:opacity-60 ${
                                  normalizeRegistrationWave(item.registrationWave)
                                    ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#102A56] dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-200'
                                    : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300'
                                }`}
                                aria-label={`Gelombang ${item.fullName}`}
                              >
                                <option value="">Belum Ditetapkan</option>
                                {REGISTRATION_WAVES.map((w) => (
                                  <option key={w} value={w}>
                                    {w}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span
                                className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                                  normalizeRegistrationWave(item.registrationWave)
                                    ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#102A56] dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-200'
                                    : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300'
                                }`}
                              >
                                {formatRegistrationWaveLabel(item.registrationWave)}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-2 whitespace-nowrap">
                            <span
                              className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                                item.registrationMode === 'Pendaftaran Online'
                                  ? 'bg-[#DBEAFE] text-[#102A56] dark:bg-blue-950 dark:text-[#93C5FD]'
                                  : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {item.registrationMode === 'Pendaftaran Online' ? 'Online' : 'Offline'}
                            </span>
                          </td>
                          <td className="py-3 px-2 whitespace-nowrap">
                            <span
                              className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${fileBadgeClass(
                                item.fileReturnStatus,
                              )}`}
                            >
                              {item.fileReturnStatus}
                            </span>
                          </td>
                          <td className="py-3 px-2 whitespace-nowrap">
                            <span
                              className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${interviewBadgeClass(
                                item.interviewStatus,
                              )}`}
                            >
                              {item.interviewStatus}
                            </span>
                          </td>
                          <td className="py-3 px-2 whitespace-nowrap">
                            <span
                              className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${paymentBadgeClass(
                                item.initialPaymentStatus,
                              )}`}
                            >
                              {shortPaymentLabel(item.initialPaymentStatus)}
                            </span>
                            {typeof item.totalBill === 'number' && (
                              <p className="mt-0.5 font-mono text-[10px] text-slate-500">
                                Tagihan: {formatRupiah(item.totalBill)}
                              </p>
                            )}
                          </td>
                          <td className="py-3 px-2 whitespace-nowrap">
                            <span
                              className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${acceptanceBadgeClass(
                                item.currentStatus,
                              )}`}
                            >
                              {item.currentStatus}
                            </span>
                          </td>
                          <td className="py-3 px-2 font-mono whitespace-nowrap">
                            {item.academicYearCode}
                          </td>
                          <td className="py-3 pl-2 pr-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {onOpenPaymentModal && (
                                <button
                                  type="button"
                                  onClick={() => onOpenPaymentModal(item.id)}
                                  className="rounded-lg p-1.5 text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/50"
                                  title="Kelola Biaya Pendidikan, Seragam & Pembayaran"
                                >
                                  <Wallet className="h-4 w-4" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onViewApplicant(item.id)}
                                className="rounded-lg p-1.5 text-slate-500 hover:bg-[#DBEAFE]/60 hover:text-[#102A56] dark:hover:bg-slate-800 dark:hover:text-slate-100"
                                title="Lihat Detail, Proses & Cetak Formulir"
                              >
                                <Eye className="h-4 w-4" />
                              </button>
                              {user.permissions.canEditApplicant && (
                                <button
                                  type="button"
                                  onClick={() => onEditApplicant(item.id)}
                                  className="rounded-lg p-1.5 text-slate-500 hover:bg-[#DBEAFE]/60 hover:text-[#2563EB] dark:hover:bg-slate-800 dark:hover:text-[#60A5FA]"
                                  title="Edit Data Pendaftar"
                                >
                                  <Edit3 className="h-4 w-4" />
                                </button>
                              )}
                              {user.permissions.canDeleteApplicant && (
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(item)}
                                  className="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/60 dark:hover:text-red-400"
                                  title="Hapus Data Pendaftar"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] px-4 py-3 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400">
              <span>
                Halaman <strong className="font-mono">{page}</strong> dari{' '}
                <strong className="font-mono">{totalPages}</strong> ({total} data)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] px-3 py-1.5 font-medium hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>Sebelumnya</span>
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] px-3 py-1.5 font-medium hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  <span>Berikutnya</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Hapus Data Pendaftar?"
        message={
          deleteTarget
            ? `Anda akan menghapus permanen data "${deleteTarget.fullName}" (${deleteTarget.registrationNumber}) beserta seluruh berkas lampirannya. Tindakan ini tidak dapat dibatalkan.`
            : ''
        }
        confirmLabel="Ya, Hapus Data"
        loading={deleting}
        onConfirm={handleDeleteConfirm}
        onCancel={() => setDeleteTarget(null)}
      />

      <PrintPreviewModal
        open={Boolean(printPreviewHtml)}
        title={`Cetak Daftar Pendaftar — ${activeWaveLabel}`}
        subtitle={`Tahun Ajaran ${activeYearCode}${search.trim() ? ` · Filter: "${search.trim()}"` : ''}`}
        html={printPreviewHtml || ''}
        onClose={() => setPrintPreviewHtml(null)}
        onPrintError={(msg) => onToast('error', 'Gagal Mencetak', msg)}
      />
    </div>
  );
};
