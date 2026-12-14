import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Eye,
  Plus,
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
} from '../lib/api.ts';
import { INITIAL_PAYMENT_STATUS_OPTIONS } from '../lib/constants.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { SchoolLogo } from './SchoolLogo.tsx';

interface ApplicantsTableViewProps {
  user: AuthUser;
  years: AcademicYear[];
  selectedYearId: number | null;
  logoData?: string | null;
  schoolName?: string;
  onSelectYear: (yearId: number | 'all') => void;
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
  logoData,
  schoolName = 'SMP Xaverius Metro',
  onSelectYear,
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

  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<ApplicantListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [duplicateCount, setDuplicateCount] = useState(0);
  const [originSchools, setOriginSchools] = useState<string[]>([]);

  const [deleteTarget, setDeleteTarget] = useState<ApplicantListItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (selectedYearId) {
      setYearFilter(String(selectedYearId));
    }
  }, [selectedYearId]);

  const loadApplicants = useCallback(async () => {
    setLoading(true);
    try {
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
        page: String(page),
        pageSize: '15',
      });
      const res = await apiFetch<{
        items: ApplicantListItem[];
        total: number;
        totalPages: number;
        duplicateCount: number;
        filterOptions: { originSchools: string[]; districts: string[] };
      }>(`/api/applicants?${params.toString()}`);

      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
      setDuplicateCount(res.duplicateCount);
      setOriginSchools(res.filterOptions.originSchools);
    } catch (err) {
      onToast(
        'error',
        'Gagal Memuat Data Pendaftar',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setLoading(false);
    }
  }, [
    yearFilter,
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
    page,
    onToast,
  ]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadApplicants();
    }, 180);
    return () => clearTimeout(timer);
  }, [loadApplicants, refreshTrigger]);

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
    setFileReturnStatus('all');
    setInterviewStatus('all');
    setInitialPaymentStatus('all');
    setStatus('all');
    setOriginSchool('all');
    setGender('all');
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
                Menampilkan <span className="font-mono font-semibold text-[#2563EB] dark:text-[#60A5FA]">{total}</span> pendaftar terdaftar · Pemantauan berkas, wawancara & pembayaran awal
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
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

        {duplicateCount > 0 && (
          <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>
              Peringatan: Ditemukan <strong>{duplicateCount} kelompok NISN ganda</strong> pada tahun ajaran yang sama. Baris dengan NISN ganda ditandai label peringatan.
            </span>
          </div>
        )}

        {/* Filter Grid (8 Requested Filters + Gender) */}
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
              {items.map((item) => (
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

                  <div className="flex flex-wrap gap-1.5 pt-0.5">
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
                  {items.map((item) => (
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
    </div>
  );
};
