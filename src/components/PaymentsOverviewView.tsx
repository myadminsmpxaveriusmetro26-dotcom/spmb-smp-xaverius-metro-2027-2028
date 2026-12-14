import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  CreditCard,
  Download,
  FileSpreadsheet,
  FileText,
  FlaskConical,
  Mail,
  Printer,
  Search,
  Shirt,
  Wallet,
} from 'lucide-react';
import {
  apiFetch,
  formatRupiah,
  type AcademicYear,
  type ApplicantDetail,
  type AuthUser,
  type PaymentsOverviewItem,
  type PaymentsOverviewResponse,
  type SchoolSettingsData,
} from '../lib/api.ts';
import {
  downloadApplicantPaymentPdf,
  downloadApplicantUniformPdf,
  downloadPaymentReceiptPdf,
  downloadPaymentsOverviewPdf,
} from '../lib/paymentPdf.ts';
import {
  buildApplicantPaymentPrintHtml,
  buildApplicantUniformPrintHtml,
  buildPaymentsRecapPrintHtml,
} from '../lib/printDocument.ts';
import { PaymentSimulationView } from './PaymentSimulationView.tsx';
import { PrintPreviewModal } from './PrintPreviewModal.tsx';
import { SchoolLogo } from './SchoolLogo.tsx';
import { GmailComposeModal, GoogleDocsGeneratorModal } from './WorkspaceActionModals.tsx';

interface PaymentsOverviewViewProps {
  user: AuthUser;
  years: AcademicYear[];
  selectedYearId: number | null;
  onSelectYear: (yearId: number) => void;
  settings: SchoolSettingsData | null;
  refreshTrigger: number;
  onOpenPaymentModal: (applicantId: number) => void;
  onToast: (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    description?: string,
  ) => void;
}

export const PaymentsOverviewView: React.FC<PaymentsOverviewViewProps> = ({
  user,
  years,
  selectedYearId,
  onSelectYear,
  settings,
  refreshTrigger,
  onOpenPaymentModal,
  onToast,
}) => {
  const [viewMode, setViewMode] = useState<'OFFICIAL' | 'SIMULATION'>('OFFICIAL');
  const [docsModalOpen, setDocsModalOpen] = useState(false);
  const [gmailModalOpen, setGmailModalOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'ALL' | 'LUNAS' | 'TUNGGAKAN' | 'SERAGAM'
  >('ALL');
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<PaymentsOverviewResponse | null>(null);
  const [previewModal, setPreviewModal] = useState<{
    title: string;
    subtitle: string;
    html: string;
    onPdf: () => Promise<void>;
  } | null>(null);

  const activeYearId =
    selectedYearId || years.find((y) => y.isActive)?.id || years[0]?.id || null;

  const loadOverview = useCallback(async () => {
    if (!activeYearId) return;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('academicYearId', String(activeYearId));
      const res = await apiFetch<PaymentsOverviewResponse>(
        `/api/payments/overview?${params.toString()}`,
      );
      setData(res);
    } catch (err) {
      onToast(
        'error',
        'Gagal Memuat Data Pembayaran',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setLoading(false);
    }
  }, [activeYearId, onToast]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshTrigger]);

  const filteredItems = useMemo(() => {
    const items = data?.items || [];
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (q) {
        const match =
          item.fullName.toLowerCase().includes(q) ||
          item.registrationNumber.toLowerCase().includes(q) ||
          item.originSchoolName.toLowerCase().includes(q);
        if (!match) return false;
      }
      if (statusFilter === 'LUNAS' && item.finance.billingStatus !== 'Lunas') return false;
      if (statusFilter === 'TUNGGAKAN' && item.finance.remainingDue <= 0) return false;
      if (statusFilter === 'SERAGAM' && item.finance.uniformTotalQty <= 0) return false;
      return true;
    });
  }, [data, search, statusFilter]);

  const handleQuickPdf = async (
    item: PaymentsOverviewItem,
    type: 'BREAKDOWN' | 'RECEIPT' | 'UNIFORM',
  ) => {
    try {
      const res = await apiFetch<{ applicant: ApplicantDetail }>(`/api/applicants/${item.id}`);
      if (type === 'BREAKDOWN') {
        await downloadApplicantPaymentPdf(res.applicant, settings);
      } else if (type === 'UNIFORM') {
        await downloadApplicantUniformPdf(res.applicant, settings);
      } else {
        await downloadPaymentReceiptPdf(res.applicant, settings);
      }
    } catch (err) {
      onToast(
        'error',
        'Gagal Mengunduh Dokumen',
        err instanceof Error ? err.message : undefined,
      );
    }
  };

  const handleQuickPrint = async (
    item: PaymentsOverviewItem,
    type: 'PAYMENT' | 'UNIFORM',
  ) => {
    try {
      const res = await apiFetch<{ applicant: ApplicantDetail }>(`/api/applicants/${item.id}`);
      if (type === 'UNIFORM') {
        setPreviewModal({
          title: `Cetak Pembelian Seragam — ${res.applicant.fullName}`,
          subtitle: `${res.applicant.registrationNumber} · Tahun Ajaran ${res.applicant.academicYear?.code || '-'}`,
          html: buildApplicantUniformPrintHtml(res.applicant, settings),
          onPdf: () => downloadApplicantUniformPdf(res.applicant, settings),
        });
      } else {
        setPreviewModal({
          title: `Cetak Rincian Biaya Pendidikan & Seragam — ${res.applicant.fullName}`,
          subtitle: `${res.applicant.registrationNumber} · Tahun Ajaran ${res.applicant.academicYear?.code || '-'}`,
          html: buildApplicantPaymentPrintHtml(res.applicant, settings),
          onPdf: () => downloadApplicantPaymentPdf(res.applicant, settings),
        });
      }
    } catch (err) {
      onToast(
        'error',
        'Gagal Menyiapkan Cetak',
        err instanceof Error ? err.message : undefined,
      );
    }
  };

  const handleOpenRecapPrint = () => {
    const yearCode = data?.selectedYear?.code || '-';
    setPreviewModal({
      title: `Cetak Rekapitulasi Pembayaran & Seragam SPMB`,
      subtitle: `Tahun Ajaran ${yearCode} · ${filteredItems.length} Calon Murid`,
      html: buildPaymentsRecapPrintHtml(
        filteredItems,
        data?.financeSummary,
        yearCode,
        settings,
      ),
      onPdf: () =>
        downloadPaymentsOverviewPdf(
          filteredItems,
          data?.financeSummary,
          yearCode,
          settings,
        ),
    });
  };

  const handleExportExcel = () => {
    const headers = [
      'No',
      'No. Pendaftaran',
      'Nama Calon Murid',
      'Asal Sekolah',
      'SPP/Bln',
      'Bln',
      'Total SPP',
      'UPP',
      'Biaya Lainnya',
      'Qty Seragam',
      'Total Seragam',
      'Total Tagihan',
      'Sudah Dibayar',
      'Sisa Tunggakan',
      'Status Tagihan',
    ];
    const rows = filteredItems.map((item, idx) => [
      idx + 1,
      item.registrationNumber,
      item.fullName,
      item.originSchoolName,
      item.finance.sppMonthly,
      item.finance.sppMonths,
      item.finance.sppTotal,
      item.finance.uppAmount,
      item.finance.otherFeesTotal,
      item.finance.uniformTotalQty,
      item.finance.uniformTotal,
      item.finance.totalBill,
      item.finance.totalPaid,
      item.finance.remainingDue,
      item.finance.billingStatus,
    ]);
    const ws = XLSX.utils.aoa_to_sheet([
      [(settings?.schoolName || 'SMP Xaverius Metro').toUpperCase()],
      [`REKAP PEMBAYARAN & SERAGAM SPMB — TAHUN AJARAN ${data?.selectedYear?.code || '-'}`],
      [],
      headers,
      ...rows,
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Pembayaran SPMB');
    XLSX.writeFile(
      wb,
      `Pembayaran_Seragam_SPMB_${(data?.selectedYear?.code || 'TA').replace('/', '-')}.xlsx`,
    );
    onToast('success', 'Excel Diunduh', 'Daftar pembayaran & seragam berhasil diekspor.');
  };

  const summary = data?.financeSummary;

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <section className="no-print rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-3.5">
            <SchoolLogo
              logoData={settings?.logoData}
              schoolName={settings?.schoolName}
              sizeClass="h-11 w-11"
            />
            <div>
              <h2 className="text-xl font-bold text-[#102A56] dark:text-white">
                Manajemen Pembayaran, SPP, UPP & Seragam
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Kelola rincian biaya pendidikan, biaya lainnya, pembelian seragam, angsuran, dan kuitansi per nomor pendaftaran
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Mode Switcher */}
            <div className="inline-flex rounded-xl border border-[#BFDBFE] bg-[#F4F7FC] p-1 dark:border-slate-700 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setViewMode('OFFICIAL')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  viewMode === 'OFFICIAL'
                    ? 'bg-[#102A56] text-white shadow-xs'
                    : 'text-slate-600 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-700'
                }`}
              >
                <Wallet className="h-3.5 w-3.5" />
                <span>Pembayaran Resmi</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('SIMULATION')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  viewMode === 'SIMULATION'
                    ? 'bg-amber-500 text-white shadow-xs'
                    : 'text-amber-800 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-slate-700'
                }`}
              >
                <FlaskConical className="h-3.5 w-3.5" />
                <span>Mode Uji Coba Pembayaran</span>
              </button>
            </div>

            {viewMode === 'OFFICIAL' && (
              <>
                <button
                  type="button"
                  onClick={handleExportExcel}
                  disabled={!data || filteredItems.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-40"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  <span>Export Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadPaymentsOverviewPdf(
                      filteredItems,
                      data?.financeSummary,
                      data?.selectedYear?.code || '-',
                      settings,
                    )
                  }
                  disabled={!data || filteredItems.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2 text-xs font-semibold text-[#102A56] hover:bg-[#DBEAFE] disabled:opacity-40"
                >
                  <Download className="h-4 w-4 text-[#2563EB]" />
                  <span>PDF Rekap</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenRecapPrint}
                  disabled={!data || filteredItems.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-40"
                >
                  <Printer className="h-4 w-4 text-[#DBEAFE]" />
                  <span>Cetak Daftar</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDocsModalOpen(true)}
                  disabled={!data}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2 text-xs font-semibold text-[#102A56] hover:bg-[#DBEAFE] disabled:opacity-40"
                >
                  <FileText className="h-4 w-4 text-[#2563EB]" />
                  <span>Google Docs</span>
                </button>
                <button
                  type="button"
                  onClick={() => setGmailModalOpen(true)}
                  disabled={!data}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs font-semibold text-sky-800 hover:bg-sky-100 disabled:opacity-40"
                >
                  <Mail className="h-4 w-4" />
                  <span>Kirim Gmail</span>
                </button>
              </>
            )}
          </div>
        </div>

        {viewMode === 'OFFICIAL' && (
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama calon murid, no. pendaftaran, atau sekolah asal..."
              className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 py-2 pl-10 pr-3 text-sm focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800"
            />
          </div>

          <select
            value={activeYearId ?? ''}
            onChange={(e) => onSelectYear(Number(e.target.value))}
            className="rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800"
          >
            {years.map((y) => (
              <option key={y.id} value={y.id}>
                Tahun Ajaran {y.code} {y.isActive ? '(Aktif)' : ''}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as 'ALL' | 'LUNAS' | 'TUNGGAKAN' | 'SERAGAM')
            }
            className="rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="ALL">Semua Status Tagihan ({data?.items.length ?? 0})</option>
            <option value="TUNGGAKAN">Memiliki Tunggakan</option>
            <option value="LUNAS">Sudah Lunas</option>
            <option value="SERAGAM">Sudah Membeli Seragam</option>
          </select>
        </div>
        )}
      </section>

      {viewMode === 'SIMULATION' ? (
        <PaymentSimulationView user={user} settings={settings} onToast={onToast} />
      ) : (
        <>
      {/* Summary KPI Cards */}
      {summary && (
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">Total Tagihan SPMB</span>
              <Wallet className="h-4 w-4 text-[#2563EB]" />
            </div>
            <p className="mt-2 font-mono text-xl font-bold tabular-nums text-[#102A56] dark:text-white">
              {formatRupiah(summary.totalBillingAll)}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              {summary.totalApplicants} calon murid terdaftar
            </p>
          </div>

          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">Uang Sudah Diterima</span>
              <CreditCard className="h-4 w-4 text-emerald-600" />
            </div>
            <p className="mt-2 font-mono text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
              {formatRupiah(summary.totalPaidConfirmed)}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              {summary.applicantsPaidFullCount} siswa lunas · Menunggu:{' '}
              {formatRupiah(summary.totalPendingConfirmation)}
            </p>
          </div>

          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">Total Sisa Tunggakan</span>
              <Wallet className="h-4 w-4 text-red-600" />
            </div>
            <p className="mt-2 font-mono text-xl font-bold tabular-nums text-red-700 dark:text-red-400">
              {formatRupiah(summary.totalArrears)}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              {summary.applicantsWithArrearsCount} calon murid belum lunas
            </p>
          </div>

          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">Total Nominal Seragam</span>
              <Shirt className="h-4 w-4 text-[#2563EB]" />
            </div>
            <p className="mt-2 font-mono text-xl font-bold tabular-nums text-[#2563EB] dark:text-[#60A5FA]">
              {formatRupiah(summary.uniformGrandTotalAmount)}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              {summary.uniformGrandTotalQty} pcs/set dibeli · SPP:{' '}
              {formatRupiah(summary.sppRecap.totalSpp)}
            </p>
          </div>
        </section>
      )}

      {/* Main Applicants Billing Table */}
      <section className="print-container rounded-2xl border border-[#E2E8F0] bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
        {loading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-11 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500">
            Tidak ada data pendaftar yang cocok dengan filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F4F7FC] text-[#102A56] dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-200">
                  <th className="py-3 pl-4 pr-2 font-semibold whitespace-nowrap">No. Pendaftaran</th>
                  <th className="py-3 px-2 font-semibold whitespace-nowrap">Nama Calon Murid</th>
                  <th className="py-3 px-2 text-right font-semibold whitespace-nowrap">Total SPP</th>
                  <th className="py-3 px-2 text-right font-semibold whitespace-nowrap">UPP</th>
                  <th className="py-3 px-2 text-right font-semibold whitespace-nowrap">Seragam</th>
                  <th className="py-3 px-2 text-right font-semibold whitespace-nowrap">Total Tagihan</th>
                  <th className="py-3 px-2 text-right font-semibold whitespace-nowrap">Sudah Bayar</th>
                  <th className="py-3 px-2 text-right font-semibold whitespace-nowrap">Tunggakan</th>
                  <th className="py-3 px-2 font-semibold whitespace-nowrap">Status</th>
                  <th className="no-print py-3 pl-2 pr-4 text-right font-semibold whitespace-nowrap">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredItems.map((item) => (
                  <tr
                    key={item.id}
                    className="hover:bg-[#DBEAFE]/20 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 pl-4 pr-2 font-mono font-semibold text-[#2563EB] whitespace-nowrap">
                      {item.registrationNumber}
                    </td>
                    <td className="py-3 px-2">
                      <p className="font-semibold text-[#102A56] dark:text-white">
                        {item.fullName}
                      </p>
                      <p className="text-[11px] text-slate-500">{item.originSchoolName}</p>
                    </td>
                    <td className="py-3 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                      {item.finance.sppTotal > 0 ? (
                        <div>
                          <span className="font-semibold">{formatRupiah(item.finance.sppTotal)}</span>
                          <span className="block text-[10px] text-slate-400">
                            {formatRupiah(item.finance.sppMonthly)} × {item.finance.sppMonths} bln
                          </span>
                        </div>
                      ) : (
                        <span className="text-slate-400">Rp0</span>
                      )}
                    </td>
                    <td className="py-3 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatRupiah(item.finance.uppAmount)}
                    </td>
                    <td className="py-3 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                      {item.finance.uniformTotal > 0 ? (
                        <div>
                          <span className="font-semibold">{formatRupiah(item.finance.uniformTotal)}</span>
                          <span className="block text-[10px] text-slate-400">
                            {item.finance.uniformTotalQty} item
                          </span>
                        </div>
                      ) : (
                        <span className="text-slate-400">0 item</span>
                      )}
                    </td>
                    <td className="py-3 px-2 text-right font-mono font-bold tabular-nums text-[#102A56] dark:text-white whitespace-nowrap">
                      {formatRupiah(item.finance.totalBill)}
                    </td>
                    <td className="py-3 px-2 text-right font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                      {formatRupiah(item.finance.totalPaid)}
                    </td>
                    <td className="py-3 px-2 text-right font-mono font-semibold tabular-nums text-red-700 dark:text-red-400 whitespace-nowrap">
                      {formatRupiah(item.finance.remainingDue)}
                    </td>
                    <td className="py-3 px-2 whitespace-nowrap">
                      <span
                        className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                          item.finance.billingStatus === 'Lunas'
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : item.finance.billingStatus === 'Sebagian / Cicilan'
                              ? 'bg-[#DBEAFE] text-[#102A56] dark:bg-blue-950 dark:text-blue-200'
                              : item.finance.billingStatus === 'Menunggu Konfirmasi'
                                ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                : 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                        }`}
                      >
                        {item.finance.billingStatus}
                      </span>
                    </td>
                    <td className="no-print py-3 pl-2 pr-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onOpenPaymentModal(item.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#EFF6FF] px-2.5 py-1.5 text-[11px] font-semibold text-[#102A56] hover:bg-[#DBEAFE] dark:bg-blue-950 dark:text-blue-200"
                        >
                          <Wallet className="h-3.5 w-3.5 text-[#2563EB]" />
                          <span>Input Biaya & Seragam</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickPrint(item, 'PAYMENT')}
                          title="Print Rincian Biaya Pendidikan & Seragam (A4)"
                          className="rounded-lg p-1.5 text-slate-600 hover:bg-[#DBEAFE]/50 hover:text-[#102A56]"
                        >
                          <Printer className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickPrint(item, 'UNIFORM')}
                          title="Print Pembelian Seragam (A4)"
                          className="rounded-lg p-1.5 text-slate-600 hover:bg-[#DBEAFE]/50 hover:text-[#2563EB]"
                        >
                          <Shirt className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickPdf(item, 'BREAKDOWN')}
                          title="Unduh PDF Rincian Tagihan"
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-[#DBEAFE]/50 hover:text-[#102A56]"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickPdf(item, 'RECEIPT')}
                          title="Unduh Kuitansi Pembayaran PDF"
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-[#DBEAFE]/50 hover:text-[#2563EB]"
                        >
                          <FileText className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <PrintPreviewModal
        open={previewModal !== null}
        title={previewModal?.title || ''}
        subtitle={previewModal?.subtitle}
        html={previewModal?.html || ''}
        onClose={() => setPreviewModal(null)}
        onDownloadPdf={previewModal?.onPdf}
        onPrintError={(msg) => onToast('error', 'Gagal Mencetak Dokumen', msg)}
      />
        </>
      )}

      <GoogleDocsGeneratorModal
        open={docsModalOpen}
        onClose={() => setDocsModalOpen(false)}
        defaultTemplateType="LAPORAN_PEMBAYARAN"
        academicYearId={data?.selectedYear?.id ?? selectedYearId}
        onToast={onToast}
      />

      <GmailComposeModal
        open={gmailModalOpen}
        onClose={() => setGmailModalOpen(false)}
        defaultCategory="PEMBAYARAN"
        academicYearId={data?.selectedYear?.id ?? selectedYearId}
        applicantsList={data?.items.map((item) => ({
          id: item.id,
          academicYearId: item.academicYearId,
          academicYearCode: item.academicYearCode,
          registrationNumber: item.registrationNumber,
          registrationDate: item.registrationDate,
          registrationMode: item.registrationMode,
          fullName: item.fullName,
          gender: item.gender,
          nisn: item.nisn,
          originSchoolName: item.originSchoolName,
          district: '-',
          whatsappNumber: '-',
          registrationPath: '-',
          currentStatus: item.currentStatus,
          fileReturnStatus: '-',
          interviewStatus: '-',
          initialPaymentStatus: item.initialPaymentStatus,
          initialPaymentAmount: item.initialPaymentAmount,
          isDuplicateNisn: false,
          documentCount: 0,
        }))}
        onToast={onToast}
      />
    </div>
  );
};
