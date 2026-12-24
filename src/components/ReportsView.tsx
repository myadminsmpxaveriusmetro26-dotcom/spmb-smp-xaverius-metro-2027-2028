import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Calendar, FileSpreadsheet, FileText, Printer, RotateCcw } from 'lucide-react';
import {
  apiFetch,
  formatRupiah,
  type AcademicYear,
  type AuthUser,
  type ReportSummary,
  type SchoolSettingsData,
} from '../lib/api.ts';
import { formatInitialPaymentStatusLabel } from '../lib/constants.ts';
import { loadLogoDataUrlForPdf } from '../lib/logoAsset.ts';
import {
  computeStampHtmlStyle,
  computeStampPdfPlacement,
  getJsPdfImageFormat,
  loadImageDimensions,
  prepareImageForSharpRender,
  resolveActiveSignatureAssets,
  resolveEffectivePrincipalStamp,
  resolveEffectiveSecretaryStamp,
  resolveEffectiveTreasurerStamp,
} from '../lib/signatureAssets.ts';
import { SchoolLogo } from './SchoolLogo.tsx';
import { GoogleDocsGeneratorModal } from './WorkspaceActionModals.tsx';

interface ReportsViewProps {
  user: AuthUser;
  years: AcademicYear[];
  selectedYearId: number | null;
  onSelectYear: (yearId: number) => void;
  settings: SchoolSettingsData | null;
  onToast: (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    description?: string,
  ) => void;
}

type ReportType =
  | 'ALL'
  | 'ONLINE_OFFLINE'
  | 'FILES_RETURNED'
  | 'FILES_NOT_RETURNED'
  | 'FILES_INCOMPLETE'
  | 'INTERVIEW_DONE'
  | 'INTERVIEW_PENDING'
  | 'PAYMENT_DONE'
  | 'PAYMENT_NOT_DONE'
  | 'PAYMENT_UNCONFIRMED'
  | 'PAYMENT_UNDETERMINED'
  | 'INITIAL_PAYMENT_STATUS'
  | 'PAYMENT_ALL'
  | 'SPP_RECAP'
  | 'UPP_RECAP'
  | 'UNIFORM_RECAP'
  | 'GENDER'
  | 'ORIGIN_SCHOOL'
  | 'DISTRICT'
  | 'RELIGION'
  | 'PATH'
  | 'STATUS'
  | 'ACCEPTED'
  | 'NOT_ACCEPTED'
  | 'MONTHLY'
  | 'PER_YEAR'
  | 'CROSS_YEAR';

const REPORT_TYPES: Array<{ id: ReportType; label: string }> = [
  { id: 'ALL', label: 'Rekap Seluruh Pendaftar' },
  { id: 'PAYMENT_ALL', label: 'Rekap Seluruh Pembayaran & Tagihan Siswa' },
  { id: 'SPP_RECAP', label: 'Rekapitulasi Khusus SPP' },
  { id: 'UPP_RECAP', label: 'Rekapitulasi Khusus UPP' },
  { id: 'UNIFORM_RECAP', label: 'Rekapitulasi Pembelian Seragam' },
  { id: 'ONLINE_OFFLINE', label: 'Rekap Pendaftaran Online & Offline' },
  { id: 'FILES_RETURNED', label: 'Rekap Berkas Sudah Kembali' },
  { id: 'FILES_NOT_RETURNED', label: 'Rekap Berkas Belum Kembali' },
  { id: 'FILES_INCOMPLETE', label: 'Rekap Berkas Belum Lengkap' },
  { id: 'INTERVIEW_DONE', label: 'Rekap Sudah Wawancara' },
  { id: 'INTERVIEW_PENDING', label: 'Rekap Belum Wawancara' },
  { id: 'PAYMENT_DONE', label: 'Rekap Pembayaran Awal Sudah Dilakukan' },
  { id: 'PAYMENT_NOT_DONE', label: 'Rekap Pembayaran Awal Belum Dilakukan' },
  { id: 'PAYMENT_UNCONFIRMED', label: 'Rekap Pembayaran Belum Terkonfirmasi' },
  { id: 'PAYMENT_UNDETERMINED', label: 'Rekap Pembayaran Awal Belum Ditentukan (-)' },
  { id: 'INITIAL_PAYMENT_STATUS', label: 'Rekap Berdasarkan Status Pembayaran Awal' },
  { id: 'ACCEPTED', label: 'Rekap Siswa Diterima' },
  { id: 'NOT_ACCEPTED', label: 'Rekap Siswa Belum Diterima' },
  { id: 'GENDER', label: 'Rekap Laki-laki dan Perempuan' },
  { id: 'ORIGIN_SCHOOL', label: 'Rekap Berdasarkan Asal Sekolah' },
  { id: 'DISTRICT', label: 'Rekap Berdasarkan Kecamatan' },
  { id: 'RELIGION', label: 'Rekap Berdasarkan Agama' },
  { id: 'PATH', label: 'Rekap Berdasarkan Jalur Pendaftaran' },
  { id: 'STATUS', label: 'Rekap Berdasarkan Status Penerimaan' },
  { id: 'MONTHLY', label: 'Rekap Pendaftar Setiap Bulan' },
  { id: 'PER_YEAR', label: 'Rekap Per Tahun Ajaran' },
  { id: 'CROSS_YEAR', label: 'Perbandingan Antar-Tahun Ajaran' },
];

const ITEM_BASED_REPORTS: ReportType[] = [
  'ALL',
  'PAYMENT_ALL',
  'SPP_RECAP',
  'UPP_RECAP',
  'ACCEPTED',
  'NOT_ACCEPTED',
  'FILES_RETURNED',
  'FILES_NOT_RETURNED',
  'FILES_INCOMPLETE',
  'INTERVIEW_DONE',
  'INTERVIEW_PENDING',
  'PAYMENT_DONE',
  'PAYMENT_NOT_DONE',
  'PAYMENT_UNCONFIRMED',
  'PAYMENT_UNDETERMINED',
];

const FINANCIAL_REPORT_TYPES = new Set<ReportType>([
  'PAYMENT_ALL',
  'SPP_RECAP',
  'UPP_RECAP',
  'UNIFORM_RECAP',
  'PAYMENT_DONE',
  'PAYMENT_NOT_DONE',
  'PAYMENT_UNCONFIRMED',
  'PAYMENT_UNDETERMINED',
  'INITIAL_PAYMENT_STATUS',
]);

export const ReportsView: React.FC<ReportsViewProps> = ({
  user,
  years,
  selectedYearId,
  onSelectYear,
  settings,
  onToast,
}) => {
  const [reportType, setReportType] = useState<ReportType>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [filterGender, setFilterGender] = useState<string>('all');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<ReportSummary | null>(null);
  const [docsModalOpen, setDocsModalOpen] = useState(false);

  const activeYearId =
    selectedYearId || years.find((y) => y.isActive)?.id || years[0]?.id || null;

  useEffect(() => {
    if (!activeYearId) return;
    let active = true;
    setLoading(true);
    const params = new URLSearchParams();
    params.set('academicYearId', String(activeYearId));
    if (startDate) params.set('startDate', startDate);
    if (endDate) params.set('endDate', endDate);

    apiFetch<ReportSummary>(`/api/reports/summary?${params.toString()}`)
      .then((res) => {
        if (active) setSummary(res);
      })
      .catch((err) => {
        onToast(
          'error',
          'Gagal Memuat Laporan',
          err instanceof Error ? err.message : undefined,
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeYearId, startDate, endDate, onToast]);

  const reportTitle =
    REPORT_TYPES.find((r) => r.id === reportType)?.label || 'Laporan SPMB';
  const schoolName = settings?.schoolName || 'SMP Xaverius Metro';
  const yearLabel = summary?.selectedYear?.code || '-';
  const printDateStr = new Date().toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const dateRangeLabel = useMemo(() => {
    if (!startDate && !endDate) return 'Seluruh Periode Pendaftaran';
    if (startDate && endDate) return `${startDate} s.d. ${endDate}`;
    if (startDate) return `Mulai ${startDate}`;
    return `Sampai ${endDate}`;
  }, [startDate, endDate]);

  const filteredItems = useMemo(() => {
    if (!summary) return [];
    return summary.items.filter((item) => {
      if (reportType === 'ACCEPTED' && item.currentStatus !== 'Diterima') return false;
      if (reportType === 'NOT_ACCEPTED' && item.currentStatus === 'Diterima') return false;
      if (reportType === 'FILES_RETURNED' && item.fileReturnStatus !== 'Sudah kembali')
        return false;
      if (reportType === 'FILES_NOT_RETURNED' && item.fileReturnStatus !== 'Belum kembali')
        return false;
      if (
        reportType === 'FILES_INCOMPLETE' &&
        item.fileReturnStatus !== 'Berkas belum lengkap'
      )
        return false;
      if (reportType === 'INTERVIEW_DONE' && item.interviewStatus !== 'Sudah wawancara')
        return false;
      if (reportType === 'INTERVIEW_PENDING' && item.interviewStatus !== 'Belum wawancara')
        return false;
      if (
        reportType === 'PAYMENT_DONE' &&
        item.initialPaymentStatus !== 'Sudah melakukan pembayaran awal'
      )
        return false;
      if (
        reportType === 'PAYMENT_NOT_DONE' &&
        item.initialPaymentStatus !== 'Belum melakukan pembayaran awal'
      )
        return false;
      if (
        reportType === 'PAYMENT_UNCONFIRMED' &&
        item.initialPaymentStatus !== 'Pembayaran belum terkonfirmasi'
      )
        return false;
      if (
        reportType === 'PAYMENT_UNDETERMINED' &&
        item.initialPaymentStatus !== '-' &&
        Boolean(item.initialPaymentStatus)
      )
        return false;
      if (filterStatus !== 'all' && item.currentStatus !== filterStatus) return false;
      if (filterGender !== 'all' && item.gender !== filterGender) return false;
      return true;
    });
  }, [summary, reportType, filterStatus, filterGender]);

  const tableData = useMemo(() => {
    if (!summary) return { headers: [] as string[], rows: [] as string[][], totalLabel: '' };

    const mapBreakdown = (
      titleCol: string,
      list: Array<{ label: string; total: number; male: number; female: number; accepted: number }>,
    ) => {
      const totalAll = list.reduce((acc, x) => acc + x.total, 0);
      const totalM = list.reduce((acc, x) => acc + x.male, 0);
      const totalF = list.reduce((acc, x) => acc + x.female, 0);
      const totalAcc = list.reduce((acc, x) => acc + x.accepted, 0);
      return {
        headers: ['No', titleCol, 'Laki-laki', 'Perempuan', 'Total Pendaftar', 'Diterima'],
        rows: list.map((item, idx) => [
          String(idx + 1),
          item.label,
          String(item.male),
          String(item.female),
          String(item.total),
          String(item.accepted),
        ]),
        totalLabel: `Total Keseluruhan: ${totalAll} Pendaftar (L: ${totalM}, P: ${totalF}, Diterima: ${totalAcc})`,
      };
    };

    switch (reportType) {
      case 'ONLINE_OFFLINE': {
        const list = summary.breakdowns.byRegistrationMode;
        const totalAll = list.reduce((acc, x) => acc + x.total, 0);
        const totalM = list.reduce((acc, x) => acc + x.male, 0);
        const totalF = list.reduce((acc, x) => acc + x.female, 0);
        const totalAcc = list.reduce((acc, x) => acc + x.accepted, 0);
        return {
          headers: [
            'No',
            'Jenis Pendaftaran',
            'Laki-laki',
            'Perempuan',
            'Total Pendaftar',
            'Persentase',
            'Diterima',
          ],
          rows: list.map((item, idx) => {
            const pct = totalAll > 0 ? ((item.total / totalAll) * 100).toFixed(1) : '0.0';
            return [
              String(idx + 1),
              item.label,
              String(item.male),
              String(item.female),
              String(item.total),
              `${pct}%`,
              String(item.accepted),
            ];
          }),
          totalLabel: `Total Keseluruhan: ${totalAll} Pendaftar (L: ${totalM}, P: ${totalF}, Diterima: ${totalAcc})`,
        };
      }

      case 'FILES_RETURNED':
      case 'FILES_NOT_RETURNED':
      case 'FILES_INCOMPLETE':
        return {
          headers: [
            'No',
            'No. Pendaftaran',
            'Nama Lengkap',
            'L/P',
            'Jenis Daftar',
            'Status Berkas',
            'Tgl Diserahkan',
            'Tgl Dikembalikan',
            'Petugas Penerima',
            'Keterangan',
          ],
          rows: filteredItems.map((a, idx) => [
            String(idx + 1),
            a.registrationNumber,
            a.fullName,
            a.gender === 'Laki-laki' ? 'L' : 'P',
            a.registrationMode === 'Pendaftaran Online' ? 'Online' : 'Offline',
            a.fileReturnStatus,
            a.fileSubmittedDate || '-',
            a.fileReturnedDate || '-',
            a.fileReceiverName || '-',
            a.fileNotes || '-',
          ]),
          totalLabel: `Jumlah Data: ${filteredItems.length} Calon Murid`,
        };

      case 'INTERVIEW_DONE':
      case 'INTERVIEW_PENDING':
        return {
          headers: [
            'No',
            'No. Pendaftaran',
            'Nama Lengkap',
            'L/P',
            'Asal Sekolah',
            'Status Wawancara',
            'Tgl Wawancara',
            'Jam',
            'Pewawancara',
            'Hasil / Catatan',
          ],
          rows: filteredItems.map((a, idx) => [
            String(idx + 1),
            a.registrationNumber,
            a.fullName,
            a.gender === 'Laki-laki' ? 'L' : 'P',
            a.originSchoolName,
            a.interviewStatus,
            a.interviewDate || '-',
            a.interviewTime || '-',
            a.interviewerName || '-',
            a.interviewNotes || '-',
          ]),
          totalLabel: `Jumlah Data: ${filteredItems.length} Calon Murid`,
        };

      case 'PAYMENT_DONE':
      case 'PAYMENT_NOT_DONE':
      case 'PAYMENT_UNCONFIRMED':
      case 'PAYMENT_UNDETERMINED': {
        const totalNominal = filteredItems.reduce(
          (sum, item) => sum + (Number(item.initialPaymentAmount) || 0),
          0,
        );
        return {
          headers: [
            'No',
            'No. Pendaftaran',
            'Nama Lengkap',
            'Jenis Daftar',
            'Status Pembayaran',
            'Nominal',
            'Tgl Bayar',
            'Metode',
            'No. Bukti',
            'Verifikator',
          ],
          rows: filteredItems.map((a, idx) => [
            String(idx + 1),
            a.registrationNumber,
            a.fullName,
            a.registrationMode === 'Pendaftaran Online' ? 'Online' : 'Offline',
            formatInitialPaymentStatusLabel(a.initialPaymentStatus),
            formatRupiah(a.initialPaymentAmount),
            a.initialPaymentDate || '-',
            a.initialPaymentMethod || '-',
            a.initialPaymentReceiptNumber || '-',
            a.initialPaymentVerifierName || '-',
          ]),
          totalLabel: `Jumlah Data: ${filteredItems.length} Calon Murid · Total Nominal Tercatat: ${formatRupiah(totalNominal)}`,
        };
      }

      case 'INITIAL_PAYMENT_STATUS':
        return mapBreakdown(
          'Status Pembayaran Awal',
          summary.breakdowns.byInitialPaymentStatus,
        );

      case 'PAYMENT_ALL': {
        const totBill = filteredItems.reduce((s, a) => s + (a.finance?.totalBill || 0), 0);
        const totPaid = filteredItems.reduce((s, a) => s + (a.finance?.totalPaid || 0), 0);
        const totDue = filteredItems.reduce((s, a) => s + (a.finance?.remainingDue || 0), 0);
        return {
          headers: [
            'No',
            'No. Pendaftaran',
            'Nama Calon Murid',
            'Total SPP',
            'UPP',
            'Dana Siswa',
            'Seragam',
            'Total Tagihan',
            'Sudah Bayar',
            'Tunggakan',
            'Status',
          ],
          rows: filteredItems.map((a, idx) => [
            String(idx + 1),
            a.registrationNumber,
            a.fullName,
            formatRupiah(a.finance?.sppTotal || 0),
            formatRupiah(a.finance?.uppAmount || 0),
            formatRupiah(a.finance?.otherFeesTotal || 0),
            formatRupiah(a.finance?.uniformTotal || 0),
            formatRupiah(a.finance?.totalBill || 0),
            formatRupiah(a.finance?.totalPaid || 0),
            formatRupiah(a.finance?.remainingDue || 0),
            a.finance?.billingStatus || '-',
          ]),
          totalLabel: `Total Tagihan: ${formatRupiah(totBill)} · Sudah Diterima: ${formatRupiah(totPaid)} · Sisa Tunggakan: ${formatRupiah(totDue)}`,
        };
      }

      case 'SPP_RECAP': {
        const sppItems = filteredItems.filter((a) => (a.finance?.sppTotal || 0) > 0);
        const totSpp = sppItems.reduce((s, a) => s + (a.finance?.sppTotal || 0), 0);
        const avgSpp = sppItems.length > 0 ? Math.round(totSpp / sppItems.length) : 0;
        return {
          headers: [
            'No',
            'No. Pendaftaran',
            'Nama Calon Murid',
            'Asal Sekolah',
            'SPP / Bulan',
            'Jumlah Bulan',
            'Total SPP',
          ],
          rows: filteredItems.map((a, idx) => [
            String(idx + 1),
            a.registrationNumber,
            a.fullName,
            a.originSchoolName,
            formatRupiah(a.finance?.sppMonthly || 0),
            String(a.finance?.sppMonths ?? 0),
            formatRupiah(a.finance?.sppTotal || 0),
          ]),
          totalLabel: `Total SPP: ${formatRupiah(totSpp)} · Pengisi SPP (>0): ${sppItems.length} siswa · Rata-rata SPP: ${formatRupiah(avgSpp)}`,
        };
      }

      case 'UPP_RECAP': {
        const uppItems = filteredItems.filter((a) => (a.finance?.uppAmount || 0) > 0);
        const totUpp = uppItems.reduce((s, a) => s + (a.finance?.uppAmount || 0), 0);
        const avgUpp = uppItems.length > 0 ? Math.round(totUpp / uppItems.length) : 0;
        return {
          headers: [
            'No',
            'No. Pendaftaran',
            'Nama Calon Murid',
            'Asal Sekolah',
            'Jalur Pendaftaran',
            'Nominal UPP',
          ],
          rows: filteredItems.map((a, idx) => [
            String(idx + 1),
            a.registrationNumber,
            a.fullName,
            a.originSchoolName,
            a.registrationPath,
            formatRupiah(a.finance?.uppAmount || 0),
          ]),
          totalLabel: `Total UPP: ${formatRupiah(totUpp)} · Pengisi UPP (>0): ${uppItems.length} siswa · Rata-rata UPP: ${formatRupiah(avgUpp)}`,
        };
      }

      case 'UNIFORM_RECAP': {
        const list = summary.financeSummary?.uniformRecap || [];
        const grandQty = summary.financeSummary?.uniformGrandTotalQty || 0;
        const grandAmt = summary.financeSummary?.uniformGrandTotalAmount || 0;
        return {
          headers: ['No', 'Jenis Seragam', 'Jumlah Dibeli', 'Harga Satuan', 'Total Nominal'],
          rows: [
            ...list.map((u, idx) => [
              String(idx + 1),
              u.fullName,
              `${u.totalQty} ${u.unit}`,
              formatRupiah(u.unitPrice),
              formatRupiah(u.totalAmount),
            ]),
            ['-', 'TOTAL', `${grandQty} item`, '-', formatRupiah(grandAmt)],
          ],
          totalLabel: `Total Pembelian Seragam: ${grandQty} item · Total Nominal: ${formatRupiah(grandAmt)}`,
        };
      }

      case 'GENDER':
        return mapBreakdown('Jenis Kelamin', summary.breakdowns.byGender);
      case 'ORIGIN_SCHOOL':
        return mapBreakdown('Nama Sekolah Asal (SD/MI)', summary.breakdowns.byOriginSchool);
      case 'DISTRICT':
        return mapBreakdown('Kecamatan', summary.breakdowns.byDistrict);
      case 'RELIGION':
        return mapBreakdown('Agama', summary.breakdowns.byReligion);
      case 'PATH':
        return mapBreakdown('Jalur Pendaftaran', summary.breakdowns.byPath);
      case 'STATUS':
        return mapBreakdown('Status Penerimaan', summary.breakdowns.byStatus);
      case 'MONTHLY':
        return mapBreakdown('Bulan Pendaftaran', summary.breakdowns.byMonth);
      case 'PER_YEAR': {
        const currentYearRow = summary.crossYearSummary.filter(
          (y) => y.yearId === summary.selectedYear?.id,
        );
        return {
          headers: [
            'No',
            'Tahun Ajaran',
            'Status Periode',
            'Kuota',
            'Laki-laki',
            'Perempuan',
            'Total',
            'Diterima',
            'Belum Diputus',
          ],
          rows: currentYearRow.map((y, idx) => [
            String(idx + 1),
            y.yearCode,
            y.status,
            String(y.quota),
            String(y.male),
            String(y.female),
            String(y.total),
            String(y.accepted),
            String(y.pending),
          ]),
          totalLabel: `Rekap Periode ${yearLabel}: ${currentYearRow[0]?.total ?? 0} Pendaftar`,
        };
      }
      case 'CROSS_YEAR': {
        const list = summary.crossYearSummary;
        const grandTotal = list.reduce((acc, y) => acc + y.total, 0);
        const grandAccepted = list.reduce((acc, y) => acc + y.accepted, 0);
        return {
          headers: [
            'No',
            'Tahun Ajaran',
            'Status',
            'Kuota',
            'Laki-laki',
            'Perempuan',
            'Total Pendaftar',
            'Diterima',
          ],
          rows: list.map((y, idx) => [
            String(idx + 1),
            y.yearCode,
            y.status,
            String(y.quota),
            String(y.male),
            String(y.female),
            String(y.total),
            String(y.accepted),
          ]),
          totalLabel: `Akumulasi Seluruh Tahun: ${grandTotal} Pendaftar · ${grandAccepted} Diterima`,
        };
      }
      default:
        return {
          headers: [
            'No',
            'No. Pendaftaran',
            'Nama Lengkap',
            'L/P',
            'Jenis Daftar',
            'Asal Sekolah',
            'Status Berkas',
            'Wawancara',
            'Pembayaran Awal',
            'Status Akhir',
          ],
          rows: filteredItems.map((a, idx) => [
            String(idx + 1),
            a.registrationNumber,
            a.fullName,
            a.gender === 'Laki-laki' ? 'L' : 'P',
            a.registrationMode === 'Pendaftaran Online' ? 'Online' : 'Offline',
            a.originSchoolName,
            a.fileReturnStatus,
            a.interviewStatus,
            formatInitialPaymentStatusLabel(a.initialPaymentStatus),
            a.currentStatus,
          ]),
          totalLabel: `Jumlah Keseluruhan: ${filteredItems.length} Calon Murid`,
        };
    }
  }, [summary, reportType, filteredItems, yearLabel]);

  const canExport = user.permissions.canExportReports;

  const handleDownloadExcel = () => {
    if (!canExport) {
      onToast('warning', 'Akses Terbatas', 'Akun Anda tidak memiliki izin ekspor Excel.');
      return;
    }

    const aoa: string[][] = [
      [schoolName.toUpperCase()],
      [
        `${settings?.address || 'Kota Metro, Lampung'} | Telp: ${settings?.phone || '-'} | Email: ${settings?.email || '-'}`,
      ],
      [
        `${reportTitle} — Tahun Ajaran ${yearLabel} (${dateRangeLabel}) · Dicetak: ${printDateStr}`,
      ],
      [],
      tableData.headers,
      ...tableData.rows,
      [],
      [tableData.totalLabel],
    ];

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = tableData.headers.map((h, i) => {
      const maxCell = tableData.rows.reduce(
        (max, r) => Math.max(max, String(r[i] ?? '').length),
        h.length,
      );
      return { wch: Math.min(42, Math.max(10, maxCell + 3)) };
    });

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Laporan SPMB');
    XLSX.writeFile(
      wb,
      `${reportTitle.replace(/\s+/g, '_')}_TA_${yearLabel.replace('/', '-')}.xlsx`,
    );
    onToast('success', 'Excel Diunduh', `${reportTitle} berhasil diekspor ke .xlsx.`);
  };

  const handleDownloadPdf = async () => {
    if (!canExport) {
      onToast('warning', 'Akses Terbatas', 'Akun Anda tidak memiliki izin ekspor PDF.');
      return;
    }
    const isWide = tableData.headers.length > 6;
    const doc = new jsPDF({
      orientation: isWide ? 'landscape' : 'portrait',
      unit: 'mm',
      format: 'a4',
    });

    const logoPng = await loadLogoDataUrlForPdf(settings?.logoData);

    doc.setFillColor(16, 42, 86);
    doc.rect(0, 0, isWide ? 297 : 210, 22, 'F');

    let textStartX = 14;
    if (logoPng) {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(14, 3, 16, 16, 2, 2, 'F');
      doc.addImage(logoPng, 'PNG', 15, 4, 14, 14);
      textStartX = 34;
    }

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(13);
    doc.setFont('helvetica', 'bold');
    doc.text(schoolName.toUpperCase(), textStartX, 10);
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    doc.text(
      `${settings?.address || 'Kota Metro, Lampung'} · Telp: ${settings?.phone || '-'}`,
      textStartX,
      16.5,
    );

    doc.setTextColor(15, 23, 42);
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.text(reportTitle, 14, 31);
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    doc.text(
      `Tahun Ajaran: ${yearLabel}   |   Rentang Tanggal: ${dateRangeLabel}   |   Tanggal Cetak: ${printDateStr}`,
      14,
      37,
    );

    autoTable(doc, {
      startY: 42,
      head: [tableData.headers],
      body: tableData.rows,
      styles: { fontSize: 7.5, cellPadding: 2.2 },
      headStyles: { fillColor: [16, 42, 86], textColor: 255 },
      alternateRowStyles: { fillColor: [241, 245, 253] },
    });

    let sigY =
      ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 60) + 8;
    if (sigY > (isWide ? 160 : 240)) {
      doc.addPage();
      sigY = 20;
    }

    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.text(tableData.totalLabel, 14, sigY);

    doc.setFont('helvetica', 'normal');
    const rightX = isWide ? 215 : 130;
    const activeSig = resolveActiveSignatureAssets(settings?.signatureAssets);
    const isFinancial = FINANCIAL_REPORT_TYPES.has(reportType);
    const rightRoleTitle = isFinancial ? 'Bendahara Sekolah' : 'Sekretaris Sekolah';
    const rightName = isFinancial
      ? settings?.treasurerName?.trim() || 'Bendahara Sekolah'
      : settings?.committeeHeadName?.trim() || 'Sekretaris Sekolah';
    const rawRightNiy = isFinancial
      ? settings?.treasurerNiy?.trim()
      : settings?.secretaryNiy?.trim();
    const rightNiy = rawRightNiy && rawRightNiy !== '-' ? rawRightNiy : null;
    const rightSigData = isFinancial
      ? activeSig.treasurerSignatureData
      : activeSig.secretarySignatureData;
    const principalStampData = resolveEffectivePrincipalStamp(settings?.signatureAssets);
    const rightStampData = isFinancial
      ? resolveEffectiveTreasurerStamp(settings?.signatureAssets)
      : resolveEffectiveSecretaryStamp(settings?.signatureAssets);

    doc.text(`Metro, ${printDateStr}`, rightX, sigY + 12);
    doc.text('Mengetahui, Kepala Sekolah', 14, sigY + 18);
    doc.text(rightRoleTitle, rightX, sigY + 18);

    const drawAsset = async (
      dataUrl: string | null,
      centerX: number,
      topY: number,
      maxW: number,
      maxH: number,
      opacity = 1,
      mode: 'signature' | 'stamp' = 'signature',
    ) => {
      if (!dataUrl) return;
      const renderUrl = (await prepareImageForSharpRender(dataUrl, mode)) || dataUrl;
      const dims = await loadImageDimensions(renderUrl);
      let drawW = maxW;
      let drawH = maxH;
      if (dims && dims.width > 0 && dims.height > 0) {
        const ratio = Math.min(maxW / dims.width, maxH / dims.height);
        drawW = dims.width * ratio;
        drawH = dims.height * ratio;
      }
      try {
        const docAny = doc as unknown as {
          GState?: new (opts: { opacity?: number }) => unknown;
          setGState?: (state: unknown) => void;
          saveGraphicsState?: () => void;
          restoreGraphicsState?: () => void;
        };
        const applyOpacity =
          opacity < 0.985 &&
          typeof docAny.GState === 'function' &&
          typeof docAny.setGState === 'function' &&
          typeof docAny.saveGraphicsState === 'function' &&
          typeof docAny.restoreGraphicsState === 'function';
        if (applyOpacity) {
          docAny.saveGraphicsState!();
          docAny.setGState!(new docAny.GState!({ opacity }));
        }
        doc.addImage(
          renderUrl,
          getJsPdfImageFormat(renderUrl),
          centerX - drawW / 2,
          topY + (maxH - drawH) / 2,
          drawW,
          drawH,
          undefined,
          'NONE',
        );
        if (applyOpacity) {
          docAny.restoreGraphicsState!();
        }
      } catch {
        // skip
      }
    };

    const pageWidth = doc.internal.pageSize.getWidth();
    let maxStampBottomY = sigY + 37;

    if (!isFinancial && principalStampData) {
      const stampPlacement = computeStampPdfPlacement(
        activeSig.officialStampConfig,
        14,
        sigY + 19,
      );
      const safeTopY = Math.max(sigY + 19, stampPlacement.topY);
      const safeCenterX = Math.max(
        11 + stampPlacement.sizeMm / 2,
        Math.min(stampPlacement.centerX, pageWidth - 11 - stampPlacement.sizeMm / 2),
      );
      maxStampBottomY = Math.max(maxStampBottomY, safeTopY + stampPlacement.sizeMm);
      await drawAsset(
        principalStampData,
        safeCenterX,
        safeTopY,
        stampPlacement.sizeMm,
        stampPlacement.sizeMm,
        stampPlacement.opacity,
        'stamp',
      );
    }
    if (activeSig.principalSignatureData) {
      await drawAsset(activeSig.principalSignatureData, 32, sigY + 20, 36, 16, 1, 'signature');
    }
    if (rightStampData) {
      if (isFinancial) {
        const stampPlacement = computeStampPdfPlacement(
          activeSig.officialStampConfig,
          rightX,
          sigY + 19,
        );
        const safeTopY = Math.max(sigY + 19, stampPlacement.topY);
        const safeCenterX = Math.max(
          11 + stampPlacement.sizeMm / 2,
          Math.min(stampPlacement.centerX, pageWidth - 11 - stampPlacement.sizeMm / 2),
        );
        maxStampBottomY = Math.max(maxStampBottomY, safeTopY + stampPlacement.sizeMm);
        await drawAsset(
          rightStampData,
          safeCenterX,
          safeTopY,
          stampPlacement.sizeMm,
          stampPlacement.sizeMm,
          stampPlacement.opacity,
          'stamp',
        );
      } else {
        await drawAsset(rightStampData, rightX + 4, sigY + 19, 20, 20, 0.96, 'stamp');
      }
    }
    if (rightSigData) {
      const rightSigCenterX =
        isFinancial && rightStampData && activeSig.officialStampConfig.positionPreset === 'LEFT_OVERLAP'
          ? rightX + 24
          : rightX + 20;
      await drawAsset(
        rightSigData,
        rightSigCenterX,
        sigY + 19.5,
        isFinancial ? 46 : 38,
        isFinancial ? 19 : 16,
        1,
        'signature',
      );
    }

    const nameY = Math.max(sigY + 40, maxStampBottomY + 2.5);
    doc.setFont('helvetica', 'bold');
    doc.text(settings?.principalName || 'Kepala SMP Xaverius Metro', 14, nameY);
    doc.text(rightName, rightX, nameY);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    if (settings?.principalNip && settings.principalNip.trim() && settings.principalNip.trim() !== '-') {
      doc.text(`NIY. ${settings.principalNip.trim()}`, 14, nameY + 5);
    }
    if (rightNiy) {
      doc.text(`NIY. ${rightNiy}`, rightX, nameY + 5);
    }

    doc.save(`${reportTitle.replace(/\s+/g, '_')}_TA_${yearLabel.replace('/', '-')}.pdf`);
    onToast('success', 'PDF Diunduh', `${reportTitle} berhasil diekspor ke .pdf.`);
  };

  return (
    <div className="space-y-6">
      {/* Controls Bar (hidden when printing) */}
      <section className="no-print rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 shadow-xs dark:border-slate-800 dark:bg-[#0F1E3A]">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-3.5">
            <SchoolLogo
              logoData={settings?.logoData}
              schoolName={schoolName}
              sizeClass="h-11 w-11"
            />
            <div>
              <h2 className="text-xl font-bold text-[#102A56] dark:text-white">
                Laporan & Rekapitulasi SPMB
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Laporan lengkap pendaftaran online/offline, berkas, wawancara, pembayaran awal, dan ekspor resmi
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleDownloadExcel}
              disabled={!canExport || loading}
              className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-40 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300"
            >
              <FileSpreadsheet className="h-4 w-4" />
              <span>Download Excel</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={!canExport || loading}
              className="inline-flex items-center gap-2 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2 text-xs font-semibold text-[#102A56] hover:bg-[#DBEAFE] disabled:opacity-40 dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-200"
            >
              <FileText className="h-4 w-4 text-[#2563EB] dark:text-blue-300" />
              <span>Download PDF</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:opacity-95 shadow-xs"
            >
              <Printer className="h-4 w-4 text-[#DBEAFE]" />
              <span>Cetak Laporan</span>
            </button>
            <button
              type="button"
              onClick={() => setDocsModalOpen(true)}
              disabled={!canExport || loading}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2 text-xs font-semibold text-[#102A56] hover:bg-[#DBEAFE] disabled:opacity-40 dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-200"
            >
              <FileText className="h-4 w-4 text-[#2563EB] dark:text-blue-300" />
              <span>Google Docs</span>
            </button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="lg:col-span-2">
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Jenis Laporan
            </label>
            <select
              value={reportType}
              onChange={(e) => setReportType(e.target.value as ReportType)}
              className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm font-semibold text-slate-800 focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-100"
            >
              {REPORT_TYPES.map((rt) => (
                <option key={rt.id} value={rt.id}>
                  {rt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Tahun Ajaran
            </label>
            <select
              value={activeYearId ?? ''}
              onChange={(e) => onSelectYear(Number(e.target.value))}
              className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm font-semibold text-slate-800 focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-100"
            >
              {years.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.code} {y.isActive ? '(Aktif)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Dari Tanggal
            </label>
            <div className="relative">
              <Calendar className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 pl-8 pr-2.5 py-2 text-xs font-medium text-slate-800 focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Sampai Tanggal
            </label>
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <Calendar className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 pl-8 pr-2.5 py-2 text-xs font-medium text-slate-800 focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-100"
                />
              </div>
              {(startDate || endDate) && (
                <button
                  type="button"
                  onClick={() => {
                    setStartDate('');
                    setEndDate('');
                  }}
                  title="Reset rentang tanggal"
                  className="rounded-xl border border-[#E2E8F0] bg-slate-50 p-2 text-slate-500 hover:bg-[#EFF6FF] hover:text-[#2563EB] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {ITEM_BASED_REPORTS.includes(reportType) && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Gender
                </label>
                <select
                  value={filterGender}
                  onChange={(e) => setFilterGender(e.target.value)}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-2.5 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-800/80"
                >
                  <option value="all">Semua</option>
                  <option value="Laki-laki">Laki-laki</option>
                  <option value="Perempuan">Perempuan</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Penerimaan
                </label>
                <select
                  value={filterStatus}
                  onChange={(e) => setFilterStatus(e.target.value)}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-2.5 py-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-800/80"
                >
                  <option value="all">Semua</option>
                  <option value="Menunggu Verifikasi">Menunggu</option>
                  <option value="Berkas Belum Lengkap">Berkas Kurang</option>
                  <option value="Terverifikasi">Terverifikasi</option>
                  <option value="Diterima">Diterima</option>
                  <option value="Tidak Diterima">Tidak Diterima</option>
                </select>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Official Printable Report Sheet */}
      <section className="print-container rounded-2xl border border-[#E2E8F0] bg-white p-6 sm:p-8 shadow-xs dark:border-slate-800 dark:bg-[#0F1E3A]">
        {/* Letterhead */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b-2 border-[#102A56] pb-4 dark:border-blue-400">
          <div className="flex items-center gap-4">
            <SchoolLogo
              logoData={settings?.logoData}
              schoolName={schoolName}
              sizeClass="h-14 w-14"
            />
            <div>
              <h3 className="text-lg font-bold tracking-tight text-[#102A56] dark:text-white">
                {schoolName.toUpperCase()}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {settings?.address}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Telp: {settings?.phone} · Email: {settings?.email}
              </p>
            </div>
          </div>
          <div className="sm:text-right">
            <p className="text-xs font-bold text-[#2563EB] dark:text-blue-300">
              {reportTitle}
            </p>
            <p className="font-mono text-sm font-bold text-[#102A56] dark:text-white">
              Tahun Ajaran {yearLabel}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Periode: {dateRangeLabel} · Cetak: {printDateStr}
            </p>
          </div>
        </div>

        {/* Report Table */}
        <div className="mt-5 overflow-x-auto">
          {loading ? (
            <div className="space-y-2 py-8">
              {Array.from({ length: 5 }).map((_, i) => (
                <div
                  key={i}
                  className="h-9 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800"
                />
              ))}
            </div>
          ) : tableData.rows.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
              Belum ada data untuk kategori laporan ini pada Tahun Ajaran {yearLabel}.
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-y border-[#CBD5E1] bg-[#EFF6FF] text-[#102A56] dark:border-slate-700 dark:bg-slate-800/90 dark:text-blue-100">
                  {tableData.headers.map((h) => (
                    <th key={h} className="px-3 py-2.5 font-bold whitespace-nowrap">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-slate-800">
                {tableData.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40">
                    {row.map((cell, cIdx) => (
                      <td
                        key={cIdx}
                        className={`px-3 py-2 ${
                          cIdx === 0 || /^\d+$/.test(cell) ? 'font-mono tabular-nums' : ''
                        }`}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Totals & Signature Footer */}
        <div className="mt-6 border-t border-[#E2E8F0] pt-4 dark:border-slate-800">
          <p className="text-xs font-bold text-[#102A56] dark:text-blue-100">
            {tableData.totalLabel}
          </p>

          {(() => {
            const activeSig = resolveActiveSignatureAssets(settings?.signatureAssets);
            const isFinancial = FINANCIAL_REPORT_TYPES.has(reportType);
            const rightRoleTitle = isFinancial ? 'Bendahara Sekolah' : 'Sekretaris Sekolah';
            const rightName = isFinancial
              ? settings?.treasurerName?.trim() || 'Bendahara Sekolah'
              : settings?.committeeHeadName?.trim() || 'Sekretaris Sekolah';
            const rawRightNiy = isFinancial
              ? settings?.treasurerNiy?.trim()
              : settings?.secretaryNiy?.trim();
            const rightNiy = rawRightNiy && rawRightNiy !== '-' ? rawRightNiy : null;
            const rightSigData = isFinancial
              ? activeSig.treasurerSignatureData
              : activeSig.secretarySignatureData;
            const principalStampData = resolveEffectivePrincipalStamp(settings?.signatureAssets);
            const rightStampData = isFinancial
              ? resolveEffectiveTreasurerStamp(settings?.signatureAssets)
              : resolveEffectiveSecretaryStamp(settings?.signatureAssets);
            const stampStyle = computeStampHtmlStyle(activeSig.officialStampConfig);
            const sigBoxHeight =
              (!isFinancial && principalStampData) || rightStampData ? stampStyle.spaceHeightPx : 72;

            return (
              <div className="mt-8 grid grid-cols-1 gap-8 sm:grid-cols-2 text-xs text-slate-700 dark:text-slate-300">
                <div>
                  <p>Mengetahui,</p>
                  <p className="font-semibold">Kepala {schoolName}</p>
                  <div
                    className="relative my-1 flex items-center"
                    style={{ height: `${sigBoxHeight}px` }}
                  >
                    {!isFinancial && principalStampData && (
                      <img
                        src={principalStampData}
                        alt={`Stempel ${schoolName}`}
                        style={{
                          position: 'absolute',
                          left: `${stampStyle.leftPx}px`,
                          top: `${stampStyle.topPx}px`,
                          width: `${stampStyle.sizePx}px`,
                          height: `${stampStyle.sizePx}px`,
                          opacity: stampStyle.opacity,
                        }}
                        className="pointer-events-none aspect-square object-contain mix-blend-multiply dark:mix-blend-normal"
                      />
                    )}
                    {activeSig.principalSignatureData && (
                      <img
                        src={activeSig.principalSignatureData}
                        alt="Tanda tangan Kepala Sekolah"
                        className="relative z-10 max-h-14 max-w-[140px] object-contain"
                      />
                    )}
                  </div>
                  <p className="relative z-20 font-bold underline">
                    {settings?.principalName?.trim() || 'Kepala SMP Xaverius Metro'}
                  </p>
                  {settings?.principalNip &&
                    settings.principalNip.trim() !== '' &&
                    settings.principalNip.trim() !== '-' && (
                      <p className="relative z-20 font-mono text-[11px]">
                        NIY. {settings.principalNip.trim()}
                      </p>
                    )}
                </div>
                <div className="sm:text-right">
                  <p>Metro, {printDateStr}</p>
                  <p className="font-semibold">{rightRoleTitle}</p>
                  <div
                    className="relative my-1 flex items-center sm:justify-end"
                    style={{ height: `${sigBoxHeight}px` }}
                  >
                    {rightStampData &&
                      (isFinancial ? (
                        <img
                          src={rightStampData}
                          alt={`Stempel ${schoolName}`}
                          style={{
                            position: 'absolute',
                            right: `${Math.max(4, 175 - stampStyle.leftPx - stampStyle.sizePx)}px`,
                            top: `${stampStyle.topPx}px`,
                            width: `${stampStyle.sizePx}px`,
                            height: `${stampStyle.sizePx}px`,
                            opacity: stampStyle.opacity,
                          }}
                          className="pointer-events-none aspect-square object-contain mix-blend-multiply dark:mix-blend-normal"
                        />
                      ) : (
                        <img
                          src={rightStampData}
                          alt="Stempel Sekretaris"
                          className="pointer-events-none absolute right-20 top-0 h-16 w-16 aspect-square object-contain opacity-95 mix-blend-multiply dark:mix-blend-normal"
                        />
                      ))}
                    {rightSigData && (
                      <img
                        src={rightSigData}
                        alt={`Tanda tangan ${rightRoleTitle}`}
                        className={`relative z-10 object-contain mix-blend-multiply dark:mix-blend-normal ${
                          isFinancial ? 'max-h-16 max-w-[175px]' : 'max-h-14 max-w-[145px]'
                        }`}
                      />
                    )}
                  </div>
                  <p className="relative z-20 font-bold underline">{rightName}</p>
                  {rightNiy && <p className="relative z-20 font-mono text-[11px]">NIY. {rightNiy}</p>}
                </div>
              </div>
            );
          })()}
        </div>
      </section>

      <GoogleDocsGeneratorModal
        open={docsModalOpen}
        onClose={() => setDocsModalOpen(false)}
        defaultTemplateType={
          reportType === 'UNIFORM_RECAP'
            ? 'LAPORAN_SERAGAM'
            : FINANCIAL_REPORT_TYPES.has(reportType)
              ? 'LAPORAN_PEMBAYARAN'
              : 'LAPORAN_KEGIATAN_SPMB'
        }
        academicYearId={activeYearId}
        defaultBody={`${reportTitle} — Tahun Ajaran ${yearLabel} (${tableData.totalLabel})`}
        onToast={onToast}
      />
    </div>
  );
};
