import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CloudUpload,
  Download,
  Eye,
  FileText,
  FolderCheck,
  Loader2,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Shirt,
  X,
} from 'lucide-react';
import {
  apiFetch,
  formatRupiah,
  type ApplicantDetail,
  type AuthUser,
  type PaymentTransactionLike,
  type SchoolSettingsData,
} from '../lib/api.ts';
import {
  computeApplicantFinance,
  resolveFeeConfig,
  sanitizeNonNegInt,
  UNIFORM_CATALOG,
  type UniformKey,
} from '../lib/finance.ts';
import {
  PAYMENT_DRIVE_DOC_KIND_LABELS,
  type ApplicantDriveStatusResponse,
  type PaymentDriveDocKind,
} from '../lib/googleWorkspaceTypes.ts';
import {
  downloadApplicantPaymentPdf,
  downloadApplicantUniformPdf,
  downloadPaymentReceiptPdf,
  generatePaymentPdfAssetForDrive,
} from '../lib/paymentPdf.ts';
import {
  buildApplicantPaymentPrintHtml,
  buildApplicantUniformPrintHtml,
  buildPaymentReceiptPrintHtml,
} from '../lib/printDocument.ts';
import {
  downloadPrivateDriveFile,
  fetchApplicantDriveStatus,
  uploadPaymentPdfToDrive,
} from '../lib/workspaceClient.ts';
import { PrintPreviewModal } from './PrintPreviewModal.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { SchoolLogo } from './SchoolLogo.tsx';
import {
  PAYMENT_METHODS,
  TransactionAllocationForm,
  type SubmitTransactionPayload,
} from './TransactionAllocationForm.tsx';
import { INITIAL_PAYMENT_STATUS_OPTIONS } from '../lib/constants.ts';
import { useMobileBackGuard } from '../hooks/useMobileBackGuard.ts';

interface ApplicantPaymentModalProps {
  applicant: ApplicantDetail | null;
  user: AuthUser;
  settings: SchoolSettingsData | null;
  onClose: () => void;
  onUpdated: (updated: ApplicantDetail) => Promise<void>;
  onToast: (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    description?: string,
  ) => void;
}


export const ApplicantPaymentModal: React.FC<ApplicantPaymentModalProps> = ({
  applicant,
  user,
  settings,
  onClose,
  onUpdated,
  onToast,
}) => {
  const feeConfig = useMemo(() => resolveFeeConfig(settings?.feeConfig), [settings?.feeConfig]);
  const canEdit = user.permissions.canVerifyApplicant;

  // Section A: Biaya Pendidikan
  const [sppMonthly, setSppMonthly] = useState('0');
  const [sppMonths, setSppMonths] = useState('1');
  const [uppAmount, setUppAmount] = useState('0');

  // Section B: Biaya Lainnya
  const [praktikKomputer, setPraktikKomputer] = useState(String(feeConfig.praktikKomputer));
  const [uangKegiatan, setUangKegiatan] = useState(String(feeConfig.uangKegiatan));
  const [uangOsis, setUangOsis] = useState(String(feeConfig.uangOsis));
  const [uangPramuka, setUangPramuka] = useState(String(feeConfig.uangPramuka));
  const [uangPerpustakaan, setUangPerpustakaan] = useState(String(feeConfig.uangPerpustakaan));
  const [tesPsikologi, setTesPsikologi] = useState(String(feeConfig.tesPsikologi));
  const [bukuHk3p, setBukuHk3p] = useState(String(feeConfig.bukuHk3p));
  const [fotoKartuAsuransi, setFotoKartuAsuransi] = useState(String(feeConfig.fotoKartuAsuransi));
  const [sampulRapor, setSampulRapor] = useState(String(feeConfig.sampulRapor));

  // Section C: Pembelian Seragam
  const [uniformQtys, setUniformQtys] = useState<Record<UniformKey, string>>({
    kaosOlahraga: '0',
    seragamNasional: '0',
    seragamPramuka: '0',
    seragamYayasan: '0',
    seragamBatik: '0',
    seragamKhusus: '0',
  });
  const [uniformPrices, setUniformPrices] = useState<Record<UniformKey, string>>({
    kaosOlahraga: String(feeConfig.uniformPrices.kaosOlahraga),
    seragamNasional: String(feeConfig.uniformPrices.seragamNasional),
    seragamPramuka: String(feeConfig.uniformPrices.seragamPramuka),
    seragamYayasan: String(feeConfig.uniformPrices.seragamYayasan),
    seragamBatik: String(feeConfig.uniformPrices.seragamBatik),
    seragamKhusus: String(feeConfig.uniformPrices.seragamKhusus),
  });

  // Legacy Initial Payment + Notes
  const [initialPaymentStatus, setInitialPaymentStatus] = useState('-');
  const [initialPaymentAmount, setInitialPaymentAmount] = useState('0');
  const [initialPaymentDate, setInitialPaymentDate] = useState('');
  const [initialPaymentMethod, setInitialPaymentMethod] = useState('Tunai di Sekolah');
  const [initialPaymentReceiptNumber, setInitialPaymentReceiptNumber] = useState('');
  const [initialPaymentVerifierName, setInitialPaymentVerifierName] = useState('');
  const [billingNotes, setBillingNotes] = useState('');

  const [printPreviewMode, setPrintPreviewMode] = useState<
    | { type: 'PAYMENT' }
    | { type: 'UNIFORM' }
    | { type: 'RECEIPT'; tx?: PaymentTransactionLike | null }
    | null
  >(null);
  const [savingBilling, setSavingBilling] = useState(false);
  const [savingTx, setSavingTx] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  // Google Drive PEMBAYARAN archival states
  const [driveStatus, setDriveStatus] = useState<ApplicantDriveStatusResponse | null>(null);
  const [loadingDriveStatus, setLoadingDriveStatus] = useState(false);
  const [archiveConfirmKind, setArchiveConfirmKind] = useState<Exclude<
    PaymentDriveDocKind,
    'BUKTI_BAYAR_AWAL'
  > | null>(null);
  const [archivingDrive, setArchivingDrive] = useState(false);
  const [downloadingArchiveId, setDownloadingArchiveId] = useState<string | null>(null);
  const [drivePdfPreview, setDrivePdfPreview] = useState<{
    blobUrl: string;
    fileName: string;
    mimeType: string;
  } | null>(null);

  const canArchivePaymentPdf = Boolean(
    user.role === 'ADMINISTRATOR' ||
      user.permissions.canVerifyApplicant ||
      user.permissions.canExportReports ||
      user.permissions.canManageStamp ||
      user.permissions.canManageSettings,
  );
  const canDownloadDriveArchive = Boolean(
    canArchivePaymentPdf ||
      user.permissions.canEditApplicant ||
      user.permissions.canViewReports,
  );

  const loadDriveStatus = useCallback(async (targetApplicantId: number) => {
    setLoadingDriveStatus(true);
    try {
      const status = await fetchApplicantDriveStatus(targetApplicantId);
      setDriveStatus(status);
    } catch {
      // Non-blocking fallback when Drive is not connected yet
    } finally {
      setLoadingDriveStatus(false);
    }
  }, []);

  useEffect(() => {
    if (!applicant) {
      setDriveStatus(null);
      return;
    }
    const rec = applicant.paymentRecord;
    setSppMonthly(String(rec?.sppMonthly ?? 0));
    setSppMonths(String(rec?.sppMonths ?? 1));
    setUppAmount(String(rec?.uppAmount ?? 0));

    setPraktikKomputer(String(rec?.praktikKomputer ?? feeConfig.praktikKomputer));
    setUangKegiatan(String(rec?.uangKegiatan ?? feeConfig.uangKegiatan));
    setUangOsis(String(rec?.uangOsis ?? feeConfig.uangOsis));
    setUangPramuka(String(rec?.uangPramuka ?? feeConfig.uangPramuka));
    setUangPerpustakaan(String(rec?.uangPerpustakaan ?? feeConfig.uangPerpustakaan));
    setTesPsikologi(String(rec?.tesPsikologi ?? feeConfig.tesPsikologi));
    setBukuHk3p(String(rec?.bukuHk3p ?? feeConfig.bukuHk3p));
    setFotoKartuAsuransi(String(rec?.fotoKartuAsuransi ?? feeConfig.fotoKartuAsuransi));
    setSampulRapor(String(rec?.sampulRapor ?? feeConfig.sampulRapor));

    setUniformQtys({
      kaosOlahraga: String(rec?.qtyKaosOlahraga ?? 0),
      seragamNasional: String(rec?.qtySeragamNasional ?? 0),
      seragamPramuka: String(rec?.qtySeragamPramuka ?? 0),
      seragamYayasan: String(rec?.qtySeragamYayasan ?? 0),
      seragamBatik: String(rec?.qtySeragamBatik ?? 0),
      seragamKhusus: String(rec?.qtySeragamKhusus ?? 0),
    });
    setUniformPrices({
      kaosOlahraga: String(rec?.priceKaosOlahraga ?? feeConfig.uniformPrices.kaosOlahraga),
      seragamNasional: String(rec?.priceSeragamNasional ?? feeConfig.uniformPrices.seragamNasional),
      seragamPramuka: String(rec?.priceSeragamPramuka ?? feeConfig.uniformPrices.seragamPramuka),
      seragamYayasan: String(rec?.priceSeragamYayasan ?? feeConfig.uniformPrices.seragamYayasan),
      seragamBatik: String(rec?.priceSeragamBatik ?? feeConfig.uniformPrices.seragamBatik),
      seragamKhusus: String(rec?.priceSeragamKhusus ?? feeConfig.uniformPrices.seragamKhusus),
    });

    setInitialPaymentStatus(applicant.initialPaymentStatus || '-');
    setInitialPaymentAmount(String(applicant.initialPaymentAmount ?? 0));
    setInitialPaymentDate(applicant.initialPaymentDate || '');
    setInitialPaymentMethod(applicant.initialPaymentMethod || 'Tunai di Sekolah');
    setInitialPaymentReceiptNumber(applicant.initialPaymentReceiptNumber || '');
    const rawInitVerifier = applicant.initialPaymentVerifierName?.trim();
    setInitialPaymentVerifierName(
      rawInitVerifier && !/thomas\s*anggian/i.test(rawInitVerifier)
        ? rawInitVerifier
        : settings?.treasurerName?.trim() || 'Bendahara Sekolah',
    );
    setBillingNotes(rec?.notes || '');

    void loadDriveStatus(applicant.id);
  }, [applicant, feeConfig, settings?.treasurerName, loadDriveStatus]);

  const liveFinance = useMemo(() => {
    if (!applicant) return null;
    return computeApplicantFinance(
      {
        initialPaymentStatus,
        initialPaymentAmount: sanitizeNonNegInt(initialPaymentAmount, 0),
      },
      {
        sppMonthly: sanitizeNonNegInt(sppMonthly, 0),
        sppMonths: sanitizeNonNegInt(sppMonths, 1),
        uppAmount: sanitizeNonNegInt(uppAmount, 0),
        praktikKomputer: sanitizeNonNegInt(praktikKomputer, 0),
        uangKegiatan: sanitizeNonNegInt(uangKegiatan, 0),
        uangOsis: sanitizeNonNegInt(uangOsis, 0),
        uangPramuka: sanitizeNonNegInt(uangPramuka, 0),
        uangPerpustakaan: sanitizeNonNegInt(uangPerpustakaan, 0),
        tesPsikologi: sanitizeNonNegInt(tesPsikologi, 0),
        bukuHk3p: sanitizeNonNegInt(bukuHk3p, 0),
        fotoKartuAsuransi: sanitizeNonNegInt(fotoKartuAsuransi, 0),
        sampulRapor: sanitizeNonNegInt(sampulRapor, 0),
        qtyKaosOlahraga: sanitizeNonNegInt(uniformQtys.kaosOlahraga, 0),
        priceKaosOlahraga: sanitizeNonNegInt(uniformPrices.kaosOlahraga, 0),
        qtySeragamNasional: sanitizeNonNegInt(uniformQtys.seragamNasional, 0),
        priceSeragamNasional: sanitizeNonNegInt(uniformPrices.seragamNasional, 0),
        qtySeragamPramuka: sanitizeNonNegInt(uniformQtys.seragamPramuka, 0),
        priceSeragamPramuka: sanitizeNonNegInt(uniformPrices.seragamPramuka, 0),
        qtySeragamYayasan: sanitizeNonNegInt(uniformQtys.seragamYayasan, 0),
        priceSeragamYayasan: sanitizeNonNegInt(uniformPrices.seragamYayasan, 0),
        qtySeragamBatik: sanitizeNonNegInt(uniformQtys.seragamBatik, 0),
        priceSeragamBatik: sanitizeNonNegInt(uniformPrices.seragamBatik, 0),
        qtySeragamKhusus: sanitizeNonNegInt(uniformQtys.seragamKhusus, 0),
        priceSeragamKhusus: sanitizeNonNegInt(uniformPrices.seragamKhusus, 0),
        notes: billingNotes,
      },
      applicant.paymentTransactions || [],
      feeConfig,
    );
  }, [
    applicant,
    initialPaymentStatus,
    initialPaymentAmount,
    sppMonthly,
    sppMonths,
    uppAmount,
    praktikKomputer,
    uangKegiatan,
    uangOsis,
    uangPramuka,
    uangPerpustakaan,
    tesPsikologi,
    bukuHk3p,
    fotoKartuAsuransi,
    sampulRapor,
    uniformQtys,
    uniformPrices,
    billingNotes,
    feeConfig,
  ]);

  const hasUnsavedBillingChanges = useMemo(() => {
    if (!applicant) return false;
    const rec = applicant.paymentRecord;
    return (
      sanitizeNonNegInt(sppMonthly, 0) !== (rec?.sppMonthly ?? 0) ||
      sanitizeNonNegInt(sppMonths, 1) !== (rec?.sppMonths ?? 1) ||
      sanitizeNonNegInt(uppAmount, 0) !== (rec?.uppAmount ?? 0) ||
      sanitizeNonNegInt(praktikKomputer, 0) !== (rec?.praktikKomputer ?? feeConfig.praktikKomputer) ||
      sanitizeNonNegInt(uangKegiatan, 0) !== (rec?.uangKegiatan ?? feeConfig.uangKegiatan) ||
      sanitizeNonNegInt(uangOsis, 0) !== (rec?.uangOsis ?? feeConfig.uangOsis) ||
      sanitizeNonNegInt(uangPramuka, 0) !== (rec?.uangPramuka ?? feeConfig.uangPramuka) ||
      sanitizeNonNegInt(uangPerpustakaan, 0) !== (rec?.uangPerpustakaan ?? feeConfig.uangPerpustakaan) ||
      sanitizeNonNegInt(tesPsikologi, 0) !== (rec?.tesPsikologi ?? feeConfig.tesPsikologi) ||
      sanitizeNonNegInt(bukuHk3p, 0) !== (rec?.bukuHk3p ?? feeConfig.bukuHk3p) ||
      sanitizeNonNegInt(fotoKartuAsuransi, 0) !== (rec?.fotoKartuAsuransi ?? feeConfig.fotoKartuAsuransi) ||
      sanitizeNonNegInt(sampulRapor, 0) !== (rec?.sampulRapor ?? feeConfig.sampulRapor) ||
      sanitizeNonNegInt(uniformQtys.kaosOlahraga, 0) !== (rec?.qtyKaosOlahraga ?? 0) ||
      sanitizeNonNegInt(uniformPrices.kaosOlahraga, 0) !== (rec?.priceKaosOlahraga ?? feeConfig.uniformPrices.kaosOlahraga) ||
      sanitizeNonNegInt(uniformQtys.seragamNasional, 0) !== (rec?.qtySeragamNasional ?? 0) ||
      sanitizeNonNegInt(uniformPrices.seragamNasional, 0) !== (rec?.priceSeragamNasional ?? feeConfig.uniformPrices.seragamNasional) ||
      sanitizeNonNegInt(uniformQtys.seragamPramuka, 0) !== (rec?.qtySeragamPramuka ?? 0) ||
      sanitizeNonNegInt(uniformPrices.seragamPramuka, 0) !== (rec?.priceSeragamPramuka ?? feeConfig.uniformPrices.seragamPramuka) ||
      sanitizeNonNegInt(uniformQtys.seragamYayasan, 0) !== (rec?.qtySeragamYayasan ?? 0) ||
      sanitizeNonNegInt(uniformPrices.seragamYayasan, 0) !== (rec?.priceSeragamYayasan ?? feeConfig.uniformPrices.seragamYayasan) ||
      sanitizeNonNegInt(uniformQtys.seragamBatik, 0) !== (rec?.qtySeragamBatik ?? 0) ||
      sanitizeNonNegInt(uniformPrices.seragamBatik, 0) !== (rec?.priceSeragamBatik ?? feeConfig.uniformPrices.seragamBatik) ||
      sanitizeNonNegInt(uniformQtys.seragamKhusus, 0) !== (rec?.qtySeragamKhusus ?? 0) ||
      sanitizeNonNegInt(uniformPrices.seragamKhusus, 0) !== (rec?.priceSeragamKhusus ?? feeConfig.uniformPrices.seragamKhusus) ||
      sanitizeNonNegInt(initialPaymentAmount, 0) !== (applicant.initialPaymentAmount ?? 0) ||
      initialPaymentStatus !== (applicant.initialPaymentStatus || '-')
    );
  }, [
    applicant,
    feeConfig,
    sppMonthly,
    sppMonths,
    uppAmount,
    praktikKomputer,
    uangKegiatan,
    uangOsis,
    uangPramuka,
    uangPerpustakaan,
    tesPsikologi,
    bukuHk3p,
    fotoKartuAsuransi,
    sampulRapor,
    uniformQtys,
    uniformPrices,
    initialPaymentAmount,
    initialPaymentStatus,
  ]);

  const requestClose = () => {
    if (hasUnsavedBillingChanges) {
      setConfirmDiscardOpen(true);
    } else {
      onClose();
    }
  };

  useMobileBackGuard(
    Boolean(applicant),
    requestClose,
    300,
  );

  if (!applicant || !liveFinance) return null;

  const handleResetToPolicyRates = () => {
    setPraktikKomputer(String(feeConfig.praktikKomputer));
    setUangKegiatan(String(feeConfig.uangKegiatan));
    setUangOsis(String(feeConfig.uangOsis));
    setUangPramuka(String(feeConfig.uangPramuka));
    setUangPerpustakaan(String(feeConfig.uangPerpustakaan));
    setTesPsikologi(String(feeConfig.tesPsikologi));
    setBukuHk3p(String(feeConfig.bukuHk3p));
    setFotoKartuAsuransi(String(feeConfig.fotoKartuAsuransi));
    setSampulRapor(String(feeConfig.sampulRapor));
    setUniformPrices({
      kaosOlahraga: String(feeConfig.uniformPrices.kaosOlahraga),
      seragamNasional: String(feeConfig.uniformPrices.seragamNasional),
      seragamPramuka: String(feeConfig.uniformPrices.seragamPramuka),
      seragamYayasan: String(feeConfig.uniformPrices.seragamYayasan),
      seragamBatik: String(feeConfig.uniformPrices.seragamBatik),
      seragamKhusus: String(feeConfig.uniformPrices.seragamKhusus),
    });
    onToast(
      'info',
      'Tarif Standar Diterapkan',
      'Nilai Dana Siswa, Uang Komputer & harga satuan seragam disesuaikan ke kebijakan sekolah terbaru. Klik Simpan untuk menyimpan.',
    );
  };

  const handleSaveBilling = async () => {
    setSavingBilling(true);
    try {
      const res = await apiFetch<{ applicant: ApplicantDetail }>(
        `/api/applicants/${applicant.id}/payment-details`,
        {
          method: 'PUT',
          body: JSON.stringify({
            sppMonthly: sanitizeNonNegInt(sppMonthly, 0),
            sppMonths: sanitizeNonNegInt(sppMonths, 1),
            uppAmount: sanitizeNonNegInt(uppAmount, 0),
            praktikKomputer: sanitizeNonNegInt(praktikKomputer, 0),
            uangKegiatan: sanitizeNonNegInt(uangKegiatan, 0),
            uangOsis: sanitizeNonNegInt(uangOsis, 0),
            uangPramuka: sanitizeNonNegInt(uangPramuka, 0),
            uangPerpustakaan: sanitizeNonNegInt(uangPerpustakaan, 0),
            tesPsikologi: sanitizeNonNegInt(tesPsikologi, 0),
            bukuHk3p: sanitizeNonNegInt(bukuHk3p, 0),
            fotoKartuAsuransi: sanitizeNonNegInt(fotoKartuAsuransi, 0),
            sampulRapor: sanitizeNonNegInt(sampulRapor, 0),
            qtyKaosOlahraga: sanitizeNonNegInt(uniformQtys.kaosOlahraga, 0),
            priceKaosOlahraga: sanitizeNonNegInt(uniformPrices.kaosOlahraga, 0),
            qtySeragamNasional: sanitizeNonNegInt(uniformQtys.seragamNasional, 0),
            priceSeragamNasional: sanitizeNonNegInt(uniformPrices.seragamNasional, 0),
            qtySeragamPramuka: sanitizeNonNegInt(uniformQtys.seragamPramuka, 0),
            priceSeragamPramuka: sanitizeNonNegInt(uniformPrices.seragamPramuka, 0),
            qtySeragamYayasan: sanitizeNonNegInt(uniformQtys.seragamYayasan, 0),
            priceSeragamYayasan: sanitizeNonNegInt(uniformPrices.seragamYayasan, 0),
            qtySeragamBatik: sanitizeNonNegInt(uniformQtys.seragamBatik, 0),
            priceSeragamBatik: sanitizeNonNegInt(uniformPrices.seragamBatik, 0),
            qtySeragamKhusus: sanitizeNonNegInt(uniformQtys.seragamKhusus, 0),
            priceSeragamKhusus: sanitizeNonNegInt(uniformPrices.seragamKhusus, 0),
            notes: billingNotes || null,
            initialPaymentStatus,
            initialPaymentAmount: sanitizeNonNegInt(initialPaymentAmount, 0),
            initialPaymentDate: initialPaymentDate || null,
            initialPaymentMethod: initialPaymentMethod || null,
            initialPaymentReceiptNumber: initialPaymentReceiptNumber || null,
            initialPaymentVerifierName: initialPaymentVerifierName || null,
          }),
        },
      );
      await onUpdated(res.applicant);
      onToast(
        'success',
        'Rincian Biaya & Seragam Tersimpan',
        `Total tagihan ${applicant.fullName}: ${formatRupiah(res.applicant.finance?.totalBill ?? liveFinance.totalBill)}`,
      );
    } catch (err) {
      onToast(
        'error',
        'Gagal Menyimpan Pembayaran',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSavingBilling(false);
    }
  };

  const handleSubmitTransaction = async (payload: SubmitTransactionPayload) => {
    setSavingTx(true);
    try {
      const res = await apiFetch<{
        applicant: ApplicantDetail;
        transaction?: PaymentTransactionLike;
      }>(`/api/applicants/${applicant.id}/payment-transactions`, {
        method: 'POST',
        body: JSON.stringify({
          amount: payload.amount,
          paymentDate: payload.paymentDate,
          paymentMethod: payload.paymentMethod,
          receiptNumber: payload.receiptNumber,
          verifierName: settings?.treasurerName?.trim() || 'Bendahara Sekolah',
          verifierNiy:
            settings?.treasurerNiy?.trim() && settings.treasurerNiy.trim() !== '-'
              ? settings.treasurerNiy.trim()
              : null,
          allocationMode: payload.allocationMode,
          allocationCategory: payload.allocationCategory,
          allocations: payload.allocations,
          status: payload.status,
          notes: payload.notes,
          proofData: payload.proofData,
          proofName: payload.proofName,
        }),
      });
      await onUpdated(res.applicant);
      const trxLabel = res.transaction?.transactionNumber
        ? ` (${res.transaction.transactionNumber})`
        : '';
      onToast(
        'success',
        `Pembayaran Dicatat${trxLabel}`,
        `Pembayaran ${formatRupiah(payload.amount)} berhasil dicatat untuk ${applicant.fullName}.`,
      );
    } catch (err) {
      onToast(
        'error',
        'Gagal Mencatat Pembayaran',
        err instanceof Error ? err.message : undefined,
      );
      throw err;
    } finally {
      setSavingTx(false);
    }
  };

  const handleToggleTxStatus = async (tx: PaymentTransactionLike) => {
    if (!tx.id) return;
    const nextStatus =
      tx.status === 'TERKONFIRMASI' ? 'MENUNGGU_KONFIRMASI' : 'TERKONFIRMASI';
    try {
      const res = await apiFetch<{ applicant: ApplicantDetail }>(
        `/api/applicants/${applicant.id}/payment-transactions/${tx.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ status: nextStatus }),
        },
      );
      await onUpdated(res.applicant);
      onToast('success', 'Status Transaksi Diperbarui', `Status diubah menjadi ${nextStatus}.`);
    } catch (err) {
      onToast('error', 'Gagal Memperbarui Status', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDeleteTx = async (tx: PaymentTransactionLike) => {
    if (!tx.id) return;
    try {
      const res = await apiFetch<{ applicant: ApplicantDetail }>(
        `/api/applicants/${applicant.id}/payment-transactions/${tx.id}`,
        { method: 'DELETE' },
      );
      await onUpdated(res.applicant);
      onToast('success', 'Transaksi Dihapus', 'Catatan pembayaran telah dihapus.');
    } catch (err) {
      onToast('error', 'Gagal Menghapus', err instanceof Error ? err.message : undefined);
    }
  };

  const requestArchivePaymentPdf = (
    docKind: Exclude<PaymentDriveDocKind, 'BUKTI_BAYAR_AWAL'>,
  ) => {
    if (hasUnsavedBillingChanges) {
      onToast(
        'warning',
        'Simpan Perubahan Terlebih Dahulu',
        'Klik "Simpan Rincian Biaya & Seragam" sebelum mengarsipkan PDF resmi ke Google Drive agar nominal akurat.',
      );
      return;
    }
    setArchiveConfirmKind(docKind);
  };

  const handleConfirmArchivePaymentPdf = async () => {
    if (!archiveConfirmKind) return;
    setArchivingDrive(true);
    try {
      const generated = await generatePaymentPdfAssetForDrive(
        { ...applicant, finance: liveFinance },
        settings,
        archiveConfirmKind,
      );
      const res = await uploadPaymentPdfToDrive({
        applicantId: applicant.id,
        docKind: archiveConfirmKind,
        base64Data: generated.base64Data,
        documentDate: generated.documentDate,
        billingSnapshotSummary: generated.billingSnapshotSummary,
      });
      setArchiveConfirmKind(null);
      await loadDriveStatus(applicant.id);
      onToast(
        res.skippedDuplicate ? 'info' : 'success',
        res.skippedDuplicate
          ? 'PDF Identik Sudah Tersimpan'
          : 'PDF Pembayaran Tersimpan di Drive',
        res.message,
      );
    } catch (err) {
      onToast(
        'error',
        'Gagal Mengarsipkan PDF ke Google Drive',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setArchivingDrive(false);
    }
  };

  const handleDownloadPaymentArchive = async (
    driveFileId: string,
    fileName: string,
    mode: 'download' | 'preview',
  ) => {
    setDownloadingArchiveId(driveFileId);
    try {
      const result = await downloadPrivateDriveFile(driveFileId, fileName, { mode });
      if (mode === 'preview' && result) {
        setDrivePdfPreview(result);
      }
    } catch (err) {
      onToast(
        'error',
        'Gagal Mengakses File di Google Drive',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setDownloadingArchiveId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#102A56]/60 p-2 sm:p-4 backdrop-blur-xs">
      <div className="flex max-h-[95vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="no-print flex flex-col gap-3 border-b border-[#E2E8F0] bg-gradient-to-r from-[#102A56] to-[#1D4ED8] px-4 py-3.5 sm:px-5 sm:py-4 text-white dark:border-slate-800">
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <SchoolLogo
                logoData={settings?.logoData}
                schoolName={settings?.schoolName}
                sizeClass="h-10 w-10"
              />
              <div className="min-w-0 flex-1">
                <p className="font-mono text-xs font-semibold text-[#DBEAFE] truncate">
                  {applicant.registrationNumber} · TA {applicant.academicYear?.code || '-'}
                </p>
                <h3 className="truncate text-sm sm:text-lg font-bold text-white">
                  Pembayaran & Pembelian Seragam — {applicant.fullName}
                </h3>
              </div>
            </div>
            <button
              type="button"
              onClick={requestClose}
              className="flex min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] shrink-0 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/25"
              aria-label="Tutup modal pembayaran"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                downloadApplicantPaymentPdf({ ...applicant, finance: liveFinance }, settings, {
                  scope: 'EDUCATION_ONLY',
                })
              }
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/25 bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>PDF Biaya Didik</span>
            </button>
            <button
              type="button"
              onClick={() => downloadApplicantPaymentPdf({ ...applicant, finance: liveFinance }, settings)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/25 bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>PDF Gabungan</span>
            </button>
            <button
              type="button"
              onClick={() => downloadPaymentReceiptPdf({ ...applicant, finance: liveFinance }, settings)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/25 bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25 whitespace-nowrap shrink-0"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Kuitansi PDF</span>
            </button>
            <button
              type="button"
              onClick={() => setPrintPreviewMode({ type: 'PAYMENT' })}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-xs font-bold text-[#102A56] hover:bg-[#DBEAFE] whitespace-nowrap shrink-0 shadow-xs"
            >
              <Printer className="h-3.5 w-3.5 text-[#2563EB]" />
              <span>Print Pembayaran</span>
            </button>
            <button
              type="button"
              onClick={() => setPrintPreviewMode({ type: 'UNIFORM' })}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/25 bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25 whitespace-nowrap shrink-0"
            >
              <Shirt className="h-3.5 w-3.5" />
              <span>Print Seragam</span>
            </button>
          </div>
        </div>

        {/* Printable + Editable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6 print-container">
          {/* Live Summary Strip */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F4F7FC] p-3.5 dark:border-slate-800 dark:bg-slate-800/50">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Total Keseluruhan Tagihan
              </p>
              <p className="mt-1 font-mono text-base sm:text-lg font-bold tabular-nums text-[#102A56] dark:text-white">
                {formatRupiah(liveFinance.totalBill)}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Didik + Dana Siswa + Seragam
              </p>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-emerald-50/60 p-3.5 dark:border-emerald-900/60 dark:bg-emerald-950/30">
              <p className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                Sudah Dibayar (Terkonfirmasi)
              </p>
              <p className="mt-1 font-mono text-base sm:text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatRupiah(liveFinance.totalPaid)}
              </p>
              <p className="mt-0.5 text-[11px] text-emerald-700/80 dark:text-emerald-400/80">
                Status: {liveFinance.billingStatus}
              </p>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-red-50/60 p-3.5 dark:border-red-900/60 dark:bg-red-950/30">
              <p className="text-[11px] font-semibold text-red-800 dark:text-red-300">
                Sisa Pembayaran / Tunggakan
              </p>
              <p className="mt-1 font-mono text-base sm:text-lg font-bold tabular-nums text-red-700 dark:text-red-400">
                {formatRupiah(liveFinance.remainingDue)}
              </p>
              <p className="mt-0.5 text-[11px] text-red-700/80 dark:text-red-400/80">
                Menunggu konf: {formatRupiah(liveFinance.totalPendingConfirmation)}
              </p>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-[#EFF6FF] p-3.5 dark:border-blue-900/60 dark:bg-blue-950/30">
              <p className="text-[11px] font-semibold text-[#102A56] dark:text-blue-200">
                Total Pembelian Seragam
              </p>
              <p className="mt-1 font-mono text-base sm:text-lg font-bold tabular-nums text-[#2563EB] dark:text-[#60A5FA]">
                {formatRupiah(liveFinance.uniformTotal)}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                {liveFinance.uniformTotalQty} item seragam dipilih
              </p>
            </div>
          </div>

          {/* A. Rincian Biaya Pendidikan (SPP, Komputer & UPP) */}
          <section className="rounded-2xl border border-[#E2E8F0] p-4 sm:p-5 space-y-4 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
              <div>
                <h4 className="text-sm font-bold text-[#102A56] dark:text-white">
                  A. Rincian Biaya Pendidikan (SPP, Komputer &amp; UPP)
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Mencakup 1. SPP, 2. Uang Komputer / Praktik Komputer, dan 3. UPP. Nominal dapat dikelola Bendahara sesuai hak akses.
                </p>
              </div>
              <span className="font-mono text-xs font-bold text-[#2563EB] dark:text-[#60A5FA]">
                Subtotal: {formatRupiah(liveFinance.educationTotal)}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className="block text-xs font-semibold mb-1">
                  1. Uang Sekolah (SPP) / Bulan (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  disabled={!canEdit}
                  value={sppMonthly}
                  onChange={(e) => setSppMonthly(e.target.value)}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm font-mono font-semibold text-[#102A56] focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">
                  Jumlah Bulan Pembayaran SPP
                </label>
                <input
                  type="number"
                  min={0}
                  max={36}
                  disabled={!canEdit}
                  value={sppMonths}
                  onChange={(e) => setSppMonths(e.target.value)}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm font-mono font-semibold text-[#102A56] focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">
                  Total SPP (Otomatis)
                </label>
                <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] px-3 py-2 text-sm font-mono font-bold tabular-nums text-[#102A56] dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
                  {formatRupiah(liveFinance.sppTotal)}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">
                  2. Uang Komputer / Praktik Komputer (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  disabled={!canEdit}
                  value={praktikKomputer}
                  onChange={(e) => setPraktikKomputer(e.target.value)}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm font-mono font-semibold text-[#102A56] focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">
                  3. Uang Penyelenggara Pendidikan (UPP) (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  step={50000}
                  disabled={!canEdit}
                  value={uppAmount}
                  onChange={(e) => setUppAmount(e.target.value)}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm font-mono font-semibold text-[#102A56] focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
            </div>
          </section>

          {/* B. Dana Siswa */}
          <section className="rounded-2xl border border-[#E2E8F0] p-4 sm:p-5 space-y-4 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
              <div>
                <h4 className="text-sm font-bold text-[#102A56] dark:text-white">
                  B. Dana Siswa
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Komponen Dana Siswa menggunakan tarif standar sekolah (dapat disesuaikan oleh Bendahara).
                </p>
              </div>
              <div className="flex items-center gap-3">
                {canEdit && (
                  <button
                    type="button"
                    onClick={handleResetToPolicyRates}
                    className="no-print inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-[#EFF6FF] dark:border-slate-700 dark:text-slate-300"
                  >
                    <RotateCcw className="h-3 w-3 text-[#2563EB]" />
                    <span>Gunakan Tarif Kebijakan</span>
                  </button>
                )}
                <span className="font-mono text-xs font-bold text-[#2563EB] dark:text-[#60A5FA]">
                  Subtotal: {formatRupiah(liveFinance.otherFeesTotal)}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className="block text-xs font-semibold mb-1">
                  1. Total Uang Kegiatan / Tahun
                </label>
                <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] px-3 py-2 text-xs font-mono font-bold text-[#102A56] dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
                  {formatRupiah(liveFinance.uangKegiatanTotal)}
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">2. Tes Psikologi</label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  disabled={!canEdit}
                  value={tesPsikologi}
                  onChange={(e) => setTesPsikologi(e.target.value)}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">3. Buku HK3P Kelas 7</label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  disabled={!canEdit}
                  value={bukuHk3p}
                  onChange={(e) => setBukuHk3p(e.target.value)}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  4. Foto + Kartu Identitas + Asuransi
                </label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  disabled={!canEdit}
                  value={fotoKartuAsuransi}
                  onChange={(e) => setFotoKartuAsuransi(e.target.value)}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">5. Sampul Rapor</label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  disabled={!canEdit}
                  value={sampulRapor}
                  onChange={(e) => setSampulRapor(e.target.value)}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
            </div>

            {/* Uang Kegiatan 4 Sub-komponen */}
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
              <p className="text-[11px] font-bold text-[#102A56] dark:text-blue-200 mb-2.5">
                Rincian Komponen Uang Kegiatan (Default Rp950.000/tahun):
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="block text-[11px] font-medium mb-1">a. Uang Kegiatan</label>
                  <input
                    type="number"
                    min={0}
                    step={5000}
                    disabled={!canEdit}
                    value={uangKegiatan}
                    onChange={(e) => setUangKegiatan(e.target.value)}
                    className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium mb-1">b. Uang OSIS</label>
                  <input
                    type="number"
                    min={0}
                    step={5000}
                    disabled={!canEdit}
                    value={uangOsis}
                    onChange={(e) => setUangOsis(e.target.value)}
                    className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium mb-1">c. Uang Pramuka</label>
                  <input
                    type="number"
                    min={0}
                    step={5000}
                    disabled={!canEdit}
                    value={uangPramuka}
                    onChange={(e) => setUangPramuka(e.target.value)}
                    className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium mb-1">d. Uang Perpustakaan</label>
                  <input
                    type="number"
                    min={0}
                    step={5000}
                    disabled={!canEdit}
                    value={uangPerpustakaan}
                    onChange={(e) => setUangPerpustakaan(e.target.value)}
                    className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
              </div>
            </div>
          </section>

          {/* C. Sistem Input & Pembelian Seragam Sekolah */}
          <section className="rounded-2xl border border-[#E2E8F0] p-4 sm:p-5 space-y-4 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Shirt className="h-4 w-4 text-[#2563EB]" />
                <div>
                  <h4 className="text-sm font-bold text-[#102A56] dark:text-white">
                    C. Input & Pembelian Seragam Sekolah
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Masukkan jumlah beli secara manual (boleh 0 jika belum membeli). Total otomatis dihitung ke tagihan siswa dan rekap dashboard.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    downloadApplicantUniformPdf({ ...applicant, finance: liveFinance }, settings)
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1 text-[11px] font-semibold text-[#102A56] hover:bg-[#DBEAFE] dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-200"
                >
                  <Download className="h-3 w-3 text-[#2563EB]" />
                  <span>PDF Seragam</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPrintPreviewMode({ type: 'UNIFORM' })}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#102A56] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#173B7A]"
                >
                  <Printer className="h-3 w-3 text-[#DBEAFE]" />
                  <span>Print Seragam</span>
                </button>
                <span className="font-mono text-xs font-bold text-[#2563EB] dark:text-[#60A5FA]">
                  Subtotal: {formatRupiah(liveFinance.uniformTotal)}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F4F7FC] text-[#102A56] dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-200">
                    <th className="py-2.5 px-3 font-semibold">No</th>
                    <th className="py-2.5 px-3 font-semibold">Jenis Seragam</th>
                    <th className="py-2.5 px-3 font-semibold">Harga Satuan (Rp)</th>
                    <th className="py-2.5 px-3 font-semibold">Jumlah Beli</th>
                    <th className="py-2.5 px-3 font-semibold">Satuan</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Total Harga</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Sudah Dibayar</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Belum Dibayar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {UNIFORM_CATALOG.map((u, idx) => {
                    const summary = liveFinance.uniforms.find((x) => x.key === u.key);
                    return (
                      <tr key={u.key} className="hover:bg-[#DBEAFE]/15 dark:hover:bg-slate-800/30">
                        <td className="py-2.5 px-3 font-mono text-slate-500">{idx + 1}</td>
                        <td className="py-2.5 px-3 font-semibold text-[#102A56] dark:text-slate-100">
                          {u.fullName}
                        </td>
                        <td className="py-2.5 px-3">
                          <input
                            type="number"
                            min={0}
                            step={5000}
                            disabled={!canEdit}
                            value={uniformPrices[u.key]}
                            onChange={(e) =>
                              setUniformPrices((prev) => ({ ...prev, [u.key]: e.target.value }))
                            }
                            className="w-32 rounded-lg border border-[#E2E8F0] bg-slate-50 px-2.5 py-1.5 font-mono text-xs font-semibold dark:border-slate-700 dark:bg-slate-800"
                          />
                        </td>
                        <td className="py-2.5 px-3">
                          <input
                            type="number"
                            min={0}
                            max={20}
                            disabled={!canEdit}
                            value={uniformQtys[u.key]}
                            onChange={(e) =>
                              setUniformQtys((prev) => ({ ...prev, [u.key]: e.target.value }))
                            }
                            className="w-20 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-xs font-bold text-[#102A56] focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                          />
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">{u.unit}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-[#102A56] dark:text-white">
                          {formatRupiah(summary?.total ?? 0)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                          {formatRupiah(summary?.paidAmount ?? 0)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-red-700 dark:text-red-400">
                          {formatRupiah(summary?.unpaidAmount ?? 0)}
                        </td>
                      </tr>
                    );
                  })}
                  <tr className="bg-[#EFF6FF] font-bold text-[#102A56] dark:bg-blue-950/40 dark:text-blue-200">
                    <td colSpan={3} className="py-2.5 px-3">
                      TOTAL PEMBELIAN SERAGAM
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums">
                      {liveFinance.uniformTotalQty}
                    </td>
                    <td className="py-2.5 px-3">item</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatRupiah(liveFinance.uniformTotal)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatRupiah(liveFinance.uniformPaid)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-red-700 dark:text-red-400">
                      {formatRupiah(liveFinance.uniformRemainingDue)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Pembayaran Awal & Catatan Billing */}
            <div className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-4 sm:grid-cols-4 dark:border-slate-800">
              <div>
                <label className="block text-[11px] font-semibold mb-1">Status Pembayaran Awal</label>
                <select
                  disabled={!canEdit}
                  value={initialPaymentStatus}
                  onChange={(e) => setInitialPaymentStatus(e.target.value)}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-2.5 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800"
                >
                  {INITIAL_PAYMENT_STATUS_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Nominal Pembayaran Awal</label>
                <input
                  type="number"
                  min={0}
                  step={5000}
                  disabled={!canEdit}
                  value={initialPaymentAmount}
                  onChange={(e) => setInitialPaymentAmount(e.target.value)}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Tanggal Bayar Awal</label>
                <input
                  type="date"
                  disabled={!canEdit}
                  value={initialPaymentDate}
                  onChange={(e) => setInitialPaymentDate(e.target.value)}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Metode Pembayaran Awal</label>
                <select
                  disabled={!canEdit}
                  value={initialPaymentMethod}
                  onChange={(e) => setInitialPaymentMethod(e.target.value)}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">No. Bukti Awal</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={initialPaymentReceiptNumber}
                  onChange={(e) => setInitialPaymentReceiptNumber(e.target.value)}
                  placeholder="KWT-..."
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Petugas Verifikator</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={initialPaymentVerifierName}
                  onChange={(e) => setInitialPaymentVerifierName(e.target.value)}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold mb-1">Catatan Rincian Tagihan</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={billingNotes}
                  onChange={(e) => setBillingNotes(e.target.value)}
                  placeholder="Keterangan dispensasi, ukuran seragam, atau catatan administrasi..."
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
            </div>

            {canEdit && (
              <div className="no-print flex justify-end pt-2">
                <button
                  type="button"
                  disabled={savingBilling}
                  onClick={handleSaveBilling}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60 shadow-xs"
                >
                  <Save className="h-4 w-4 text-[#DBEAFE]" />
                  <span>
                    {savingBilling ? 'Menyimpan...' : 'Simpan Rincian Biaya & Seragam'}
                  </span>
                </button>
              </div>
            )}
          </section>

          {/* Live 6-Column Payment Status Breakdown */}
          <section className="rounded-2xl border border-[#E2E8F0] p-4 sm:p-5 space-y-4 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
              <div>
                <h4 className="text-sm font-bold text-[#102A56] dark:text-white">
                  Rincian Tagihan, Sudah Dibayar & Sisa Pembayaran per Komponen
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Format resmi dokumen cetak 6 kolom lengkap beserta status pelunasan ({liveFinance.printPaymentStatus})
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPrintPreviewMode({ type: 'PAYMENT' })}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#102A56] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#173B7A]"
                >
                  <Printer className="h-3.5 w-3.5 text-[#DBEAFE]" />
                  <span>Pratinjau & Cetak A4</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#102A56] text-white">
                    <th className="py-2 px-2.5 text-center font-semibold">No.</th>
                    <th className="py-2 px-2.5 font-semibold">Komponen Biaya / Jenis Pembayaran</th>
                    <th className="py-2 px-2.5 font-semibold">Rincian / Keterangan</th>
                    <th className="py-2 px-2.5 text-right font-semibold">Total Tagihan</th>
                    <th className="py-2 px-2.5 text-right font-semibold">Sudah Dibayar</th>
                    <th className="py-2 px-2.5 text-right font-semibold">Belum Dibayar (Sisa)</th>
                    <th className="py-2 px-2.5 text-center font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {liveFinance.lineItems.map((li) => (
                    <tr key={li.no} className="hover:bg-[#DBEAFE]/15 dark:hover:bg-slate-800/30">
                      <td className="py-2 px-2.5 text-center font-mono text-slate-500">{li.no}</td>
                      <td className="py-2 px-2.5 font-semibold text-[#102A56] dark:text-slate-100">
                        {li.name}
                      </td>
                      <td className="py-2 px-2.5 text-slate-600 dark:text-slate-300">{li.detail}</td>
                      <td className="py-2 px-2.5 text-right font-mono font-bold tabular-nums text-[#102A56] dark:text-white">
                        {formatRupiah(li.totalBill)}
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                        {formatRupiah(li.paidAmount)}
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono font-bold tabular-nums text-red-700 dark:text-red-400">
                        {formatRupiah(li.unpaidAmount)}
                      </td>
                      <td className="py-2 px-2.5 text-center whitespace-nowrap">
                        <span
                          className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-bold ${
                            li.status === 'LUNAS'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : li.status === 'BELUM LUNAS'
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                : li.status === 'TIDAK ADA TAGIHAN'
                                  ? 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                                  : 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                          }`}
                        >
                          {li.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 gap-2 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-3.5 text-xs sm:grid-cols-4 dark:border-slate-700 dark:bg-slate-800/50">
              <div>
                <p className="text-[11px] font-semibold text-slate-500">TOTAL KESELURUHAN TAGIHAN</p>
                <p className="mt-0.5 font-mono font-bold text-[#102A56] dark:text-white">
                  {formatRupiah(liveFinance.totalBill)}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-semibold text-slate-500">TOTAL SUDAH DIBAYAR</p>
                <p className="mt-0.5 font-mono font-bold text-emerald-700 dark:text-emerald-400">
                  {formatRupiah(liveFinance.totalPaid)}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-semibold text-slate-500">
                  TOTAL SISA PEMBAYARAN / TUNGGAKAN
                </p>
                <p className="mt-0.5 font-mono font-bold text-red-700 dark:text-red-400">
                  {formatRupiah(liveFinance.remainingDue)}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-semibold text-slate-500">STATUS PEMBAYARAN</p>
                <p className="mt-0.5 font-bold text-[#102A56] dark:text-[#93C5FD]">
                  {liveFinance.printPaymentStatus}
                </p>
              </div>
            </div>
          </section>

          {/* Google Drive PEMBAYARAN PDF Archive & Versioning */}
          <section className="no-print rounded-2xl border border-[#BFDBFE] bg-[#F8FAFC] p-4 sm:p-5 space-y-4 dark:border-blue-900/60 dark:bg-slate-900/70">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
              <div className="flex items-start gap-2.5">
                <FolderCheck className="mt-0.5 h-4 w-4 text-[#2563EB] shrink-0" />
                <div>
                  <h4 className="text-sm font-bold text-[#102A56] dark:text-white">
                    Arsip Dokumen PDF Resmi di Google Drive (Folder PEMBAYARAN)
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Simpan PDF resmi rincian biaya & seragam secara privat (tanpa tautan publik). Pembaruan biaya menyimpan versi baru tanpa menghapus arsip lama.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={loadingDriveStatus}
                onClick={() => loadDriveStatus(applicant.id)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                <RefreshCw className={`h-3 w-3 ${loadingDriveStatus ? 'animate-spin' : ''}`} />
                <span>Segarkan Arsip</span>
              </button>
            </div>

            {hasUnsavedBillingChanges && (
              <div className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                <ShieldCheck className="h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  Terdapat perubahan rincian biaya/seragam yang belum disimpan. Simpan perubahan terlebih dahulu sebelum mengarsipkan PDF ke Google Drive.
                </span>
              </div>
            )}

            {canArchivePaymentPdf && (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <button
                  type="button"
                  disabled={archivingDrive}
                  onClick={() => requestArchivePaymentPdf('RINCIAN_BIAYA_PENDIDIKAN')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#BFDBFE] bg-white px-3 py-2.5 text-xs font-bold text-[#102A56] hover:bg-[#EFF6FF] disabled:opacity-60 dark:border-blue-900 dark:bg-slate-800 dark:text-blue-200"
                >
                  <CloudUpload className="h-4 w-4 text-[#2563EB] shrink-0" />
                  <span>Arsip PDF Biaya Pendidikan (A+B)</span>
                </button>
                <button
                  type="button"
                  disabled={archivingDrive}
                  onClick={() => requestArchivePaymentPdf('RINCIAN_BIAYA_SERAGAM')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#BFDBFE] bg-white px-3 py-2.5 text-xs font-bold text-[#102A56] hover:bg-[#EFF6FF] disabled:opacity-60 dark:border-blue-900 dark:bg-slate-800 dark:text-blue-200"
                >
                  <CloudUpload className="h-4 w-4 text-[#2563EB] shrink-0" />
                  <span>Arsip PDF Biaya Seragam (C)</span>
                </button>
                <button
                  type="button"
                  disabled={archivingDrive}
                  onClick={() => requestArchivePaymentPdf('GABUNGAN_BIAYA_DAN_SERAGAM')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-3 py-2.5 text-xs font-bold text-white hover:opacity-95 disabled:opacity-60"
                >
                  <CloudUpload className="h-4 w-4 text-[#DBEAFE] shrink-0" />
                  <span>Arsip PDF Gabungan (A+B+C)</span>
                </button>
              </div>
            )}

            {driveStatus?.paymentArchives && driveStatus.paymentArchives.length > 0 ? (
              <div className="space-y-2">
                <p className="text-[11px] font-bold text-[#102A56] dark:text-blue-200">
                  Riwayat Arsip Tersimpan di Folder PEMBAYARAN ({driveStatus.paymentArchives.length})
                </p>
                <div className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-[#E2E8F0] bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900">
                  {driveStatus.paymentArchives.map((arch) => (
                    <div
                      key={arch.id}
                      className="flex flex-col gap-2 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-bold text-[#102A56] dark:text-slate-100">
                            {PAYMENT_DRIVE_DOC_KIND_LABELS[arch.docKind] || arch.docKind}
                          </span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            v{arch.versionNumber}
                          </span>
                          {arch.isLatest && (
                            <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                              Versi Terbaru
                            </span>
                          )}
                        </div>
                        <p className="truncate font-mono text-[11px] text-slate-600 dark:text-slate-300">
                          {arch.fileName}
                        </p>
                        <p className="text-[10px] text-slate-400">
                          Tgl dokumen: {arch.documentDate} · {Math.max(1, Math.round(arch.fileSize / 1024))} KB · Disimpan oleh{' '}
                          {arch.uploadedByName || 'Petugas'} ({new Date(arch.createdAt).toLocaleString('id-ID')})
                        </p>
                      </div>

                      {canDownloadDriveArchive && (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={downloadingArchiveId === arch.driveFileId}
                            onClick={() =>
                              handleDownloadPaymentArchive(arch.driveFileId, arch.fileName, 'preview')
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-[#102A56] hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          >
                            {downloadingArchiveId === arch.driveFileId ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Eye className="h-3 w-3 text-[#2563EB]" />
                            )}
                            <span>Buka</span>
                          </button>
                          <button
                            type="button"
                            disabled={downloadingArchiveId === arch.driveFileId}
                            onClick={() =>
                              handleDownloadPaymentArchive(arch.driveFileId, arch.fileName, 'download')
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1.5 text-[11px] font-semibold text-[#102A56] hover:bg-[#DBEAFE] disabled:opacity-50 dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-200"
                          >
                            <Download className="h-3 w-3 text-[#2563EB]" />
                            <span>Unduh Drive</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Belum ada PDF pembayaran yang diarsipkan ke folder Google Drive PEMBAYARAN untuk pendaftar ini.
              </p>
            )}
          </section>

          {/* D. Catatan Transaksi Pembayaran / Cicilan (17 Komponen & Multi Alokasi) */}
          <TransactionAllocationForm
            lineItems={liveFinance.lineItems}
            transactions={applicant.paymentTransactions || []}
            initialPaidConfirmed={liveFinance.initialPaidConfirmed}
            transactionsPaidConfirmed={liveFinance.transactionsPaidConfirmed}
            canEdit={canEdit}
            saving={savingTx}
            hasUnsavedBillingChanges={hasUnsavedBillingChanges}
            treasurerName={settings?.treasurerName}
            onSubmitTransaction={handleSubmitTransaction}
            onPrintReceipt={(tx) => setPrintPreviewMode({ type: 'RECEIPT', tx })}
            onDownloadReceiptPdf={(tx) =>
              downloadPaymentReceiptPdf({ ...applicant, finance: liveFinance }, settings, tx)
            }
            onToggleTxStatus={handleToggleTxStatus}
            onDeleteTx={handleDeleteTx}
            onWarningToast={(title, desc) => onToast('warning', title, desc)}
          />
        </div>
      </div>

      <PrintPreviewModal
        open={printPreviewMode !== null}
        title={
          printPreviewMode?.type === 'UNIFORM'
            ? `Cetak Rincian Pembelian Seragam — ${applicant.fullName}`
            : printPreviewMode?.type === 'RECEIPT'
              ? `Cetak Kuitansi Pembayaran — ${applicant.fullName}`
              : `Cetak Rincian Biaya Pendidikan & Seragam — ${applicant.fullName}`
        }
        subtitle={`${applicant.registrationNumber} · Tahun Ajaran ${applicant.academicYear?.code || '-'}`}
        html={
          printPreviewMode?.type === 'UNIFORM'
            ? buildApplicantUniformPrintHtml({ ...applicant, finance: liveFinance }, settings)
            : printPreviewMode?.type === 'RECEIPT'
              ? buildPaymentReceiptPrintHtml(
                  { ...applicant, finance: liveFinance },
                  settings,
                  printPreviewMode.tx,
                )
              : buildApplicantPaymentPrintHtml({ ...applicant, finance: liveFinance }, settings)
        }
        onClose={() => setPrintPreviewMode(null)}
        onDownloadPdf={() =>
          printPreviewMode?.type === 'UNIFORM'
            ? downloadApplicantUniformPdf({ ...applicant, finance: liveFinance }, settings)
            : printPreviewMode?.type === 'RECEIPT'
              ? downloadPaymentReceiptPdf(
                  { ...applicant, finance: liveFinance },
                  settings,
                  printPreviewMode.tx,
                )
              : downloadApplicantPaymentPdf({ ...applicant, finance: liveFinance }, settings)
        }
        onPrintError={(msg) => onToast('error', 'Gagal Mencetak Dokumen', msg)}
      />

      <ConfirmDialog
        open={confirmDiscardOpen}
        title="Keluar Tanpa Menyimpan?"
        message="Terdapat perubahan rincian tagihan biaya atau seragam yang belum disimpan. Jika keluar sekarang, perubahan tersebut tidak akan tersimpan."
        confirmLabel="Keluar & Abaikan Perubahan"
        cancelLabel="Tetap di Halaman"
        danger
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
      />

      <ConfirmDialog
        open={archiveConfirmKind !== null}
        title="Simpan PDF Resmi ke Google Drive (Folder PEMBAYARAN)?"
        message={
          archiveConfirmKind
            ? `Dokumen "${PAYMENT_DRIVE_DOC_KIND_LABELS[archiveConfirmKind]}" milik ${applicant.fullName} (${applicant.registrationNumber}) akan dibuat sebagai PDF resmi dan diunggah secara privat ke folder PEMBAYARAN di Google Drive sekolah. Jika rincian berubah dari arsip sebelumnya, sistem akan menyimpan versi baru tanpa menghapus arsip versi lama.`
            : ''
        }
        confirmLabel="Ya, Simpan PDF ke Drive"
        danger={false}
        loading={archivingDrive}
        onConfirm={handleConfirmArchivePaymentPdf}
        onCancel={() => {
          if (!archivingDrive) setArchiveConfirmKind(null);
        }}
      />

      {drivePdfPreview && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#102A56]/75 p-4 backdrop-blur-xs">
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] bg-[#F4F7FC] px-5 py-3.5 dark:border-slate-800 dark:bg-slate-950">
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#102A56] dark:text-white">
                  Pratinjau Arsip PDF Google Drive (Privat)
                </p>
                <p className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {drivePdfPreview.fileName}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={drivePdfPreview.blobUrl}
                  download={drivePdfPreview.fileName}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-95"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Unduh PDF</span>
                </a>
                <button
                  type="button"
                  onClick={() => {
                    URL.revokeObjectURL(drivePdfPreview.blobUrl);
                    setDrivePdfPreview(null);
                  }}
                  className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800"
                  aria-label="Tutup pratinjau PDF Drive"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <div className="flex-1 bg-slate-100 p-4 dark:bg-slate-950/60">
              <iframe
                src={drivePdfPreview.blobUrl}
                title={drivePdfPreview.fileName}
                className="h-[74vh] w-full rounded-lg border border-[#E2E8F0] bg-white"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
