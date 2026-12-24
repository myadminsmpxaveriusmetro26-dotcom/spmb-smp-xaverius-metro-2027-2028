import React, { useCallback, useEffect, useState } from 'react';
import { jsPDF } from 'jspdf';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudUpload,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  FolderCheck,
  Loader2,
  Printer,
  RefreshCw,
  Save,
  ShieldCheck,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import {
  apiFetch,
  formatRupiah,
  type ApplicantDetail,
  type ApplicantDocument,
  type AuthUser,
  type SchoolSettingsData,
} from '../lib/api.ts';
import {
  formatInitialPaymentStatusLabel,
  formatRegistrationWaveLabel,
  getDocumentTypeLabel,
  INITIAL_PAYMENT_STATUS_OPTIONS,
  normalizeRegistrationWave,
  normalizeReligion,
  REGISTRATION_WAVES,
} from '../lib/constants.ts';
import type {
  ApplicantDocumentDriveItemStatus,
  ApplicantDriveStatusResponse,
} from '../lib/googleWorkspaceTypes.ts';
import { loadLogoDataUrlForPdf } from '../lib/logoAsset.ts';
import {
  downloadApplicantPaymentPdf,
  downloadPaymentReceiptPdf,
} from '../lib/paymentPdf.ts';
import {
  getJsPdfImageFormat,
  loadImageDimensions,
  prepareImageForSharpRender,
  resolveActiveSignatureAssets,
} from '../lib/signatureAssets.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { SchoolLogo } from './SchoolLogo.tsx';
import { GoogleDocsGeneratorModal } from './WorkspaceActionModals.tsx';
import { useMobileBackGuard } from '../hooks/useMobileBackGuard.ts';
import {
  downloadPrivateDriveFile,
  fetchApplicantDriveStatus,
  uploadApplicantBundleToDrive,
} from '../lib/workspaceClient.ts';

interface ApplicantDetailModalProps {
  applicant: ApplicantDetail | null;
  user: AuthUser;
  settings: SchoolSettingsData | null;
  onClose: () => void;
  onEdit: (applicant: ApplicantDetail) => void;
  onOpenPaymentModal?: (applicant: ApplicantDetail) => void;
  onStatusUpdated: () => Promise<void>;
  onToast: (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    description?: string,
  ) => void;
}

const STATUS_OPTIONS = [
  'Menunggu Verifikasi',
  'Berkas Belum Lengkap',
  'Terverifikasi',
  'Diterima',
  'Tidak Diterima',
];
const FILE_RETURN_OPTIONS = ['Belum kembali', 'Sudah kembali', 'Berkas belum lengkap'];
const INTERVIEW_OPTIONS = [
  'Belum wawancara',
  'Sudah wawancara',
  'Dijadwalkan wawancara',
  'Wawancara dijadwalkan ulang',
];
const PAYMENT_METHODS = ['Tunai di Sekolah', 'Transfer Bank', 'QRIS', 'Virtual Account', 'Lainnya'];

export const ApplicantDetailModal: React.FC<ApplicantDetailModalProps> = ({
  applicant,
  user,
  settings,
  onClose,
  onEdit,
  onOpenPaymentModal,
  onStatusUpdated,
  onToast,
}) => {
  const [processTab, setProcessTab] = useState<'PENERIMAAN' | 'BERKAS' | 'WAWANCARA' | 'PEMBAYARAN'>('BERKAS');
  const [savingProcess, setSavingProcess] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<ApplicantDocument | null>(null);
  const [driveConfirmTarget, setDriveConfirmTarget] = useState<
    | { mode: 'ALL' }
    | { mode: 'SINGLE'; documentType: string; fileName: string; isReplacement: boolean }
    | null
  >(null);
  const [uploadingDrive, setUploadingDrive] = useState(false);
  const [driveStatus, setDriveStatus] = useState<ApplicantDriveStatusResponse | null>(null);
  const [loadingDriveStatus, setLoadingDriveStatus] = useState(false);
  const [downloadingDriveId, setDownloadingDriveId] = useState<string | null>(null);
  const [showSupersededDocs, setShowSupersededDocs] = useState(false);
  const [docsModalOpen, setDocsModalOpen] = useState(false);

  // Local editable process states synchronized when applicant opens
  const [currentStatus, setCurrentStatus] = useState('');
  const [registrationWave, setRegistrationWave] = useState('');
  const [statusNote, setStatusNote] = useState('');

  const [fileReturnStatus, setFileReturnStatus] = useState('Belum kembali');
  const [fileSubmittedDate, setFileSubmittedDate] = useState('');
  const [fileReturnedDate, setFileReturnedDate] = useState('');
  const [fileReceiverName, setFileReceiverName] = useState('');
  const [fileNotes, setFileNotes] = useState('');

  const [interviewStatus, setInterviewStatus] = useState('Belum wawancara');
  const [interviewDate, setInterviewDate] = useState('');
  const [interviewTime, setInterviewTime] = useState('');
  const [interviewerName, setInterviewerName] = useState('');
  const [interviewNotes, setInterviewNotes] = useState('');

  const [initialPaymentStatus, setInitialPaymentStatus] = useState('-');
  const [initialPaymentAmount, setInitialPaymentAmount] = useState('0');
  const [initialPaymentDate, setInitialPaymentDate] = useState('');
  const [initialPaymentMethod, setInitialPaymentMethod] = useState('Tunai di Sekolah');
  const [initialPaymentReceiptNumber, setInitialPaymentReceiptNumber] = useState('');
  const [initialPaymentVerifierName, setInitialPaymentVerifierName] = useState('');
  const [initialPaymentProofData, setInitialPaymentProofData] = useState<string | null>(null);
  const [initialPaymentProofName, setInitialPaymentProofName] = useState<string | null>(null);

  const applicantId = applicant?.id ?? null;

  const loadDriveStatus = useCallback(async (targetId: number) => {
    setLoadingDriveStatus(true);
    try {
      const status = await fetchApplicantDriveStatus(targetId);
      setDriveStatus(status);
    } catch {
      // Non-blocking: user can still view PostgreSQL docs even if Workspace status fails
    } finally {
      setLoadingDriveStatus(false);
    }
  }, []);

  useEffect(() => {
    if (!applicant) {
      setDriveStatus(null);
      return;
    }
    setCurrentStatus(applicant.currentStatus);
    setRegistrationWave(normalizeRegistrationWave(applicant.registrationWave) || '');
    setStatusNote('');

    setFileReturnStatus(applicant.fileReturnStatus || 'Belum kembali');
    setFileSubmittedDate(applicant.fileSubmittedDate || '');
    setFileReturnedDate(applicant.fileReturnedDate || '');
    setFileReceiverName(applicant.fileReceiverName || user.fullName);
    setFileNotes(applicant.fileNotes || '');

    setInterviewStatus(applicant.interviewStatus || 'Belum wawancara');
    setInterviewDate(applicant.interviewDate || '');
    setInterviewTime(applicant.interviewTime || '');
    setInterviewerName(applicant.interviewerName || '');
    setInterviewNotes(applicant.interviewNotes || '');

    setInitialPaymentStatus(applicant.initialPaymentStatus || '-');
    setInitialPaymentAmount(String(applicant.initialPaymentAmount ?? 0));
    setInitialPaymentDate(applicant.initialPaymentDate || '');
    setInitialPaymentMethod(applicant.initialPaymentMethod || 'Tunai di Sekolah');
    setInitialPaymentReceiptNumber(applicant.initialPaymentReceiptNumber || '');
    setInitialPaymentVerifierName(applicant.initialPaymentVerifierName || user.fullName);
    setInitialPaymentProofData(applicant.initialPaymentProofData || null);
    setInitialPaymentProofName(applicant.initialPaymentProofName || null);

    void loadDriveStatus(applicant.id);
  }, [applicant, user.fullName, loadDriveStatus]);

  useMobileBackGuard(
    Boolean(previewDoc),
    () => setPreviewDoc(null),
    400,
  );
  useMobileBackGuard(
    Boolean(applicant),
    onClose,
    300,
  );

  if (!applicant) return null;

  const canBackupDocsToDrive = Boolean(
    user.role === 'ADMINISTRATOR' ||
      user.permissions.canVerifyApplicant ||
      user.permissions.canEditApplicant ||
      user.permissions.canCreateApplicant ||
      user.permissions.canManageSettings,
  );
  const canDownloadDriveFiles = Boolean(
    canBackupDocsToDrive ||
      user.permissions.canViewReports ||
      user.permissions.canExportReports,
  );

  const handleSaveProcess = async () => {
    setSavingProcess(true);
    try {
      await apiFetch(`/api/applicants/${applicant.id}/process`, {
        method: 'PATCH',
        body: JSON.stringify({
          currentStatus,
          registrationWave: registrationWave || null,
          statusNote: statusNote || undefined,
          fileReturnStatus,
          fileSubmittedDate: fileSubmittedDate || null,
          fileReturnedDate: fileReturnedDate || null,
          fileReceiverName: fileReceiverName || null,
          fileNotes: fileNotes || null,
          interviewStatus,
          interviewDate: interviewDate || null,
          interviewTime: interviewTime || null,
          interviewerName: interviewerName || null,
          interviewNotes: interviewNotes || null,
          initialPaymentStatus,
          initialPaymentAmount: Math.max(0, Number(initialPaymentAmount) || 0),
          initialPaymentDate: initialPaymentDate || null,
          initialPaymentMethod: initialPaymentMethod || null,
          initialPaymentReceiptNumber: initialPaymentReceiptNumber || null,
          initialPaymentVerifierName: initialPaymentVerifierName || null,
          initialPaymentProofData,
          initialPaymentProofName,
        }),
      });
      onToast(
        'success',
        'Pembaruan Proses Disimpan',
        `Status berkas, wawancara, pembayaran & penerimaan ${applicant.fullName} telah tercatat.`,
      );
      setStatusNote('');
      await onStatusUpdated();
    } catch (err) {
      onToast(
        'error',
        'Gagal Memperbarui Proses',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSavingProcess(false);
    }
  };

  const handleProofUpload = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      onToast('warning', 'File Terlalu Besar', 'Maksimal ukuran bukti pembayaran adalah 4 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setInitialPaymentProofData(reader.result);
        setInitialPaymentProofName(file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleConfirmUploadDrive = async () => {
    if (!driveConfirmTarget) return;
    setUploadingDrive(true);
    try {
      const res =
        driveConfirmTarget.mode === 'SINGLE'
          ? await uploadApplicantBundleToDrive(applicant.id, {
              documentTypes: [driveConfirmTarget.documentType],
              includeBiodataSummary: false,
            })
          : await uploadApplicantBundleToDrive(applicant.id);

      setDriveConfirmTarget(null);
      if (applicantId) {
        await loadDriveStatus(applicantId);
      }

      const parts: string[] = [];
      if (res.newCount > 0) parts.push(`${res.newCount} file baru diunggah`);
      if (res.replacedCount > 0) parts.push(`${res.replacedCount} file diperbarui (arsip lama tetap aman)`);
      if (res.skippedCount > 0) parts.push(`${res.skippedCount} file identik dilewati (anti-duplikasi)`);

      onToast(
        'success',
        'Sinkronisasi Google Drive Selesai',
        parts.length > 0
          ? `${parts.join(', ')} untuk ${applicant.fullName}.`
          : `Berkas ${applicant.fullName} sudah sinkron di folder privat Google Drive.`,
      );
    } catch (err) {
      onToast(
        'error',
        'Gagal Unggah ke Google Drive',
        err instanceof Error
          ? `${err.message} Dokumen asli di database PostgreSQL tetap aman.`
          : 'Dokumen asli di database PostgreSQL tetap aman.',
      );
    } finally {
      setUploadingDrive(false);
    }
  };

  const handleDownloadFromDrive = async (driveFileId: string, fileName: string) => {
    setDownloadingDriveId(driveFileId);
    try {
      await downloadPrivateDriveFile(driveFileId, fileName, { mode: 'download' });
    } catch (err) {
      onToast(
        'error',
        'Gagal Mengunduh dari Google Drive',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setDownloadingDriveId(null);
    }
  };

  const handleDownloadFormPdf = async () => {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const schoolName = settings?.schoolName || 'SMP Xaverius Metro';
    const address = settings?.address || 'Kota Metro, Lampung';
    const logoPng = await loadLogoDataUrlForPdf(settings?.logoData);

    // Blue Premium Navy Header
    doc.setFillColor(16, 42, 86);
    doc.rect(0, 0, 210, 24, 'F');

    let textStartX = 14;
    if (logoPng) {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(14, 4, 16, 16, 2, 2, 'F');
      doc.addImage(logoPng, 'PNG', 15, 5, 14, 14);
      textStartX = 34;
    }

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text(schoolName.toUpperCase(), textStartX, 11);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text(`FORMULIR PENDAFTARAN MURID BARU · ${address}`, textStartX, 18);

    doc.setTextColor(16, 42, 86);
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.text(`Nomor Pendaftaran: ${applicant.registrationNumber}`, 14, 34);
    doc.setTextColor(30, 41, 59);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text(
      `Tahun Ajaran: ${applicant.academicYear?.code || '-'}   |   Jenis: ${applicant.registrationMode}   |   Tanggal: ${applicant.registrationDate}`,
      14,
      40,
    );

    const rows: Array<[string, string]> = [
      ['Nama Lengkap', applicant.fullName],
      ['Jenis Kelamin', applicant.gender],
      ['NISN / NIK', `${applicant.nisn} / ${applicant.nik || '-'}`],
      ['Tempat, Tanggal Lahir', `${applicant.birthPlace}, ${applicant.birthDate}`],
      ['Agama', normalizeReligion(applicant.religion)],
      [
        'Alamat',
        `${applicant.address}, Kel. ${applicant.village}, Kec. ${applicant.district}, ${applicant.city}, ${applicant.province}`,
      ],
      ['Nomor WhatsApp', applicant.whatsappNumber],
      ['Asal Sekolah (SD/MI)', `${applicant.originSchoolName} (NPSN: ${applicant.originSchoolNpsn || '-'})`],
      ['Tahun Lulus', applicant.graduationYear],
      ['Jalur Pendaftaran', applicant.registrationPath],
      ['Status Penerimaan', applicant.currentStatus],
      ['Status Berkas', `${applicant.fileReturnStatus} (Penerima: ${applicant.fileReceiverName || '-'})`],
      [
        'Status Wawancara',
        `${applicant.interviewStatus}${applicant.interviewDate ? ` · ${applicant.interviewDate}` : ''}${applicant.interviewTime ? ` · Jam ${applicant.interviewTime}` : ''}${applicant.interviewNotes ? ` (${applicant.interviewNotes})` : ''}`,
      ],
      [
        'Pembayaran Awal',
        `${formatInitialPaymentStatusLabel(applicant.initialPaymentStatus)} (${formatRupiah(applicant.initialPaymentAmount)})`,
      ],
      [
        'Ayah (Pekerjaan / Penghasilan)',
        `${applicant.parent?.fatherName || '-'} · ${applicant.parent?.fatherJob || '-'} · ${applicant.parent?.fatherIncome || '-'}`,
      ],
      [
        'Ibu (Pekerjaan / Penghasilan)',
        `${applicant.parent?.motherName || '-'} · ${applicant.parent?.motherJob || '-'} · ${applicant.parent?.motherIncome || '-'}`,
      ],
      ['Nama Wali / HP', `${applicant.parent?.guardianName || '-'} (${applicant.parent?.guardianPhone || '-'})`],
    ];

    let y = 48;
    doc.setFontSize(9);
    for (const [label, val] of rows) {
      doc.setFont('helvetica', 'bold');
      doc.text(label, 14, y);
      doc.setFont('helvetica', 'normal');
      const lines = doc.splitTextToSize(`: ${val}`, 132);
      doc.text(lines, 62, y);
      y += Math.max(5.8, lines.length * 4.8);
    }

    y += 8;
    const treasurerName = settings?.treasurerName?.trim() || 'Bendahara Sekolah';
    const treasurerNiy = settings?.treasurerNiy?.trim();
    const activeSig = resolveActiveSignatureAssets(settings?.signatureAssets);
    doc.text(`Dicetak pada: ${new Date().toLocaleDateString('id-ID')}`, 14, y);
    doc.text('Orang Tua / Wali Murid,', 24, y + 10);
    doc.text('Bendahara Sekolah,', 130, y + 10);

    const drawAsset = async (dataUrl: string | null, cx: number, topY: number, maxW: number, maxH: number) => {
      if (!dataUrl) return;
      const renderUrl = (await prepareImageForSharpRender(dataUrl, 'signature')) || dataUrl;
      const dims = await loadImageDimensions(renderUrl);
      let w = maxW;
      let h = maxH;
      if (dims && dims.width > 0 && dims.height > 0) {
        const ratio = Math.min(maxW / dims.width, maxH / dims.height);
        w = dims.width * ratio;
        h = dims.height * ratio;
      }
      try {
        doc.addImage(
          renderUrl,
          getJsPdfImageFormat(renderUrl),
          cx - w / 2,
          topY + (maxH - h) / 2,
          w,
          h,
          undefined,
          'NONE',
        );
      } catch {
        // skip
      }
    };

    if (activeSig.treasurerSignatureData) {
      await drawAsset(activeSig.treasurerSignatureData, 148, y + 11, 44, 18);
    }

    doc.text('( ........................................ )', 22, y + 30);
    doc.text(`( ${treasurerName} )`, 130, y + 30);
    if (treasurerNiy && treasurerNiy !== '-') {
      doc.text(`NIY. ${treasurerNiy}`, 130, y + 35);
    }

    doc.save(`Formulir-${applicant.registrationNumber}-${applicant.fullName}.pdf`);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#102A56]/55 p-2 sm:p-4 backdrop-blur-xs">
      <div className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Top Modal Bar */}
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
                  {applicant.registrationNumber} · Tahun Ajaran {applicant.academicYear?.code} ·{' '}
                  {applicant.registrationMode}
                </p>
                <h3 className="truncate text-base sm:text-lg font-bold text-white">{applicant.fullName}</h3>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="flex min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] shrink-0 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/25"
              aria-label="Tutup detail"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenPaymentModal && (
              <button
                type="button"
                onClick={() => onOpenPaymentModal(applicant)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-emerald-300/60 bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500/30"
              >
                <Wallet className="h-3.5 w-3.5" />
                <span>Biaya & Seragam</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => downloadApplicantPaymentPdf(applicant, settings)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/25 bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25"
            >
              <Download className="h-3.5 w-3.5" />
              <span>PDF Biaya</span>
            </button>
            <button
              type="button"
              onClick={() => downloadPaymentReceiptPdf(applicant, settings)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/25 bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Kuitansi</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadFormPdf}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/25 bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25"
            >
              <Download className="h-3.5 w-3.5" />
              <span>PDF Formulir</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/25 bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Cetak</span>
            </button>
            {user.permissions.canEditApplicant && (
              <button
                type="button"
                onClick={() => onEdit(applicant)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-xs font-semibold text-[#102A56] hover:bg-[#DBEAFE]"
              >
                <Edit3 className="h-3.5 w-3.5 text-[#2563EB]" />
                <span>Edit Lengkap</span>
              </button>
            )}
            {canBackupDocsToDrive && (
              <>
                <button
                  type="button"
                  onClick={() => setDriveConfirmTarget({ mode: 'ALL' })}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/25 bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25"
                >
                  <CloudUpload className="h-3.5 w-3.5" />
                  <span>Simpan ke Drive</span>
                </button>
                {(user.permissions.canVerifyApplicant || user.role === 'ADMINISTRATOR') && (
                  <button
                    type="button"
                    onClick={() => setDocsModalOpen(true)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/25 bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>Google Docs</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Detail Content */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6 print-container">
          {applicant.duplicateMatches.length > 0 && (
            <div className="no-print flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <div>
                <p className="font-bold">Peringatan NISN Ganda pada Tahun Ajaran Ini</p>
                <p className="mt-0.5">
                  NISN {applicant.nisn} juga tercatat pada:{' '}
                  {applicant.duplicateMatches
                    .map((m) => `${m.fullName} (${m.registrationNumber})`)
                    .join(', ')}
                  .
                </p>
              </div>
            </div>
          )}

          {/* Interactive Process Update Console */}
          {user.permissions.canVerifyApplicant && (
            <div className="no-print rounded-2xl border border-[#DBEAFE] bg-[#F4F7FC] p-4 space-y-4 dark:border-slate-800 dark:bg-slate-800/40">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-[#102A56] dark:text-[#93C5FD]">
                  Panel Pemantauan & Pembaruan Status Proses SPMB
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'BERKAS', label: 'Pengembalian Berkas' },
                      { id: 'WAWANCARA', label: 'Wawancara' },
                      { id: 'PEMBAYARAN', label: 'Pembayaran Awal' },
                      { id: 'PENERIMAAN', label: 'Status Penerimaan' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setProcessTab(t.id)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        processTab === t.id
                          ? 'bg-[#102A56] text-white'
                          : 'bg-white text-slate-600 hover:bg-[#DBEAFE]/50 dark:bg-slate-900 dark:text-slate-300'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              {processTab === 'BERKAS' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">Status Berkas</label>
                    <select
                      value={fileReturnStatus}
                      onChange={(e) => setFileReturnStatus(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
                    >
                      {FILE_RETURN_OPTIONS.map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">Tgl Diserahkan</label>
                    <input
                      type="date"
                      value={fileSubmittedDate}
                      onChange={(e) => setFileSubmittedDate(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">Tgl Dikembalikan</label>
                    <input
                      type="date"
                      value={fileReturnedDate}
                      onChange={(e) => setFileReturnedDate(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">Petugas Penerima</label>
                    <input
                      type="text"
                      value={fileReceiverName}
                      onChange={(e) => setFileReceiverName(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold mb-1">Keterangan Berkas</label>
                    <input
                      type="text"
                      value={fileNotes}
                      onChange={(e) => setFileNotes(e.target.value)}
                      placeholder="Catatan kelengkapan dokumen..."
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                </div>
              )}

              {processTab === 'WAWANCARA' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">Status Wawancara</label>
                    <select
                      value={interviewStatus}
                      onChange={(e) => setInterviewStatus(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
                    >
                      {INTERVIEW_OPTIONS.map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">Tanggal Wawancara</label>
                    <input
                      type="date"
                      value={interviewDate}
                      onChange={(e) => setInterviewDate(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">Jam Wawancara</label>
                    <input
                      type="text"
                      value={interviewTime}
                      onChange={(e) => setInterviewTime(e.target.value)}
                      placeholder="Contoh: 08.00 s.d. 13.00"
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">Pewawancara</label>
                    <input
                      type="text"
                      value={interviewerName}
                      onChange={(e) => setInterviewerName(e.target.value)}
                      placeholder="Nama petugas pewawancara"
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold mb-1">Hasil / Catatan Wawancara</label>
                    <input
                      type="text"
                      value={interviewNotes}
                      onChange={(e) => setInterviewNotes(e.target.value)}
                      placeholder="Ringkasan hasil wawancara..."
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                </div>
              )}

              {processTab === 'PEMBAYARAN' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="block text-[11px] font-semibold mb-1">Status Pembayaran</label>
                      <select
                        value={initialPaymentStatus}
                        onChange={(e) => setInitialPaymentStatus(e.target.value)}
                        className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
                      >
                        {INITIAL_PAYMENT_STATUS_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold mb-1">Nominal (Rp)</label>
                      <input
                        type="number"
                        min={0}
                        step={1000}
                        value={initialPaymentAmount}
                        onChange={(e) => setInitialPaymentAmount(e.target.value)}
                        className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold mb-1">Tanggal Bayar</label>
                      <input
                        type="date"
                        value={initialPaymentDate}
                        onChange={(e) => setInitialPaymentDate(e.target.value)}
                        className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold mb-1">Metode Pembayaran</label>
                      <select
                        value={initialPaymentMethod}
                        onChange={(e) => setInitialPaymentMethod(e.target.value)}
                        className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                      >
                        {PAYMENT_METHODS.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold mb-1">Nomor Bukti</label>
                      <input
                        type="text"
                        value={initialPaymentReceiptNumber}
                        onChange={(e) => setInitialPaymentReceiptNumber(e.target.value)}
                        className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold mb-1">Petugas Verifikasi</label>
                      <input
                        type="text"
                        value={initialPaymentVerifierName}
                        onChange={(e) => setInitialPaymentVerifierName(e.target.value)}
                        className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-[#CBD5E1] bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900">
                    <span className="text-[11px] text-slate-600 dark:text-slate-300">
                      {initialPaymentProofName
                        ? `Bukti terlampir: ${initialPaymentProofName}`
                        : 'Belum ada file bukti pembayaran'}
                    </span>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#DBEAFE] px-2.5 py-1 text-[11px] font-semibold text-[#102A56]">
                      <Upload className="h-3 w-3" />
                      <span>{initialPaymentProofData ? 'Ganti Bukti' : 'Unggah Bukti'}</span>
                      <input
                        type="file"
                        accept="image/*,.pdf"
                        className="hidden"
                        onChange={(e) => handleProofUpload(e.target.files?.[0])}
                      />
                    </label>
                  </div>
                </div>
              )}

              {processTab === 'PENERIMAAN' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">Status Penerimaan</label>
                    <select
                      value={currentStatus}
                      onChange={(e) => setCurrentStatus(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
                    >
                      {STATUS_OPTIONS.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">Gelombang Pendaftaran</label>
                    <select
                      value={registrationWave}
                      onChange={(e) => setRegistrationWave(e.target.value)}
                      className="w-full rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-xs font-semibold text-[#102A56] dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-100"
                    >
                      <option value="">Belum Ditetapkan</option>
                      {REGISTRATION_WAVES.map((w) => (
                        <option key={w} value={w}>
                          {w}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">Catatan Verifikasi</label>
                    <input
                      type="text"
                      value={statusNote}
                      onChange={(e) => setStatusNote(e.target.value)}
                      placeholder="Catatan keputusan penerimaan (opsional)..."
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                </div>
              )}

              <div className="flex justify-end border-t border-[#E2E8F0] pt-3 dark:border-slate-700">
                <button
                  type="button"
                  disabled={savingProcess}
                  onClick={handleSaveProcess}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-60"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{savingProcess ? 'Menyimpan...' : 'Simpan Pembaruan Proses'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Process Summary Cards */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-[#E2E8F0] p-4 dark:border-slate-800 space-y-1.5 text-xs">
              <p className="font-bold text-[#102A56] dark:text-[#93C5FD]">Pengembalian Berkas</p>
              <p className="font-semibold text-slate-900 dark:text-slate-100">
                {applicant.fileReturnStatus}
              </p>
              <p className="text-slate-500">Diserahkan: {applicant.fileSubmittedDate || '-'}</p>
              <p className="text-slate-500">Dikembalikan: {applicant.fileReturnedDate || '-'}</p>
              <p className="text-slate-500">Penerima: {applicant.fileReceiverName || '-'}</p>
              {applicant.fileNotes && <p className="text-slate-600">{applicant.fileNotes}</p>}
            </div>

            <div className="rounded-xl border border-[#E2E8F0] p-4 dark:border-slate-800 space-y-1.5 text-xs">
              <p className="font-bold text-[#102A56] dark:text-[#93C5FD]">Status Wawancara</p>
              <p className="font-semibold text-slate-900 dark:text-slate-100">
                {applicant.interviewStatus}
              </p>
              <p className="text-slate-500">
                Jadwal: {applicant.interviewDate || '-'} {applicant.interviewTime || ''}
              </p>
              <p className="text-slate-500">Pewawancara: {applicant.interviewerName || '-'}</p>
              {applicant.interviewNotes && <p className="text-slate-600">{applicant.interviewNotes}</p>}
            </div>

            <div className="rounded-xl border border-[#E2E8F0] p-4 dark:border-slate-800 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <p className="font-bold text-[#102A56] dark:text-[#93C5FD]">
                  Pembayaran & Tagihan SPMB
                </p>
                {onOpenPaymentModal && (
                  <button
                    type="button"
                    onClick={() => onOpenPaymentModal(applicant)}
                    className="no-print text-[11px] font-semibold text-[#2563EB] hover:underline"
                  >
                    Kelola Rincian →
                  </button>
                )}
              </div>
              <p className="font-semibold text-slate-900 dark:text-slate-100">
                {formatInitialPaymentStatusLabel(applicant.initialPaymentStatus)}
              </p>
              <p className="font-mono font-bold text-[#2563EB] dark:text-[#60A5FA]">
                Awal: {formatRupiah(applicant.initialPaymentAmount)}
              </p>
              {applicant.finance && (
                <div className="mt-1 space-y-0.5 border-t border-slate-100 pt-1.5 dark:border-slate-800">
                  <p className="text-slate-600 dark:text-slate-300">
                    Total Tagihan:{' '}
                    <span className="font-mono font-bold text-[#102A56] dark:text-white">
                      {formatRupiah(applicant.finance.totalBill)}
                    </span>
                  </p>
                  <p className="text-slate-600 dark:text-slate-300">
                    SPP ({applicant.finance.sppMonths} bln):{' '}
                    <span className="font-mono font-semibold">
                      {formatRupiah(applicant.finance.sppTotal)}
                    </span>{' '}
                    · UPP:{' '}
                    <span className="font-mono font-semibold">
                      {formatRupiah(applicant.finance.uppAmount)}
                    </span>
                  </p>
                  <p className="text-slate-600 dark:text-slate-300">
                    Seragam ({applicant.finance.uniformTotalQty} item):{' '}
                    <span className="font-mono font-semibold">
                      {formatRupiah(applicant.finance.uniformTotal)}
                    </span>
                  </p>
                  <p className="text-emerald-700 dark:text-emerald-400">
                    Dibayar: <span className="font-mono font-bold">{formatRupiah(applicant.finance.totalPaid)}</span> · Sisa:{' '}
                    <span className="font-mono font-bold text-red-700 dark:text-red-400">
                      {formatRupiah(applicant.finance.remainingDue)}
                    </span>
                  </p>
                </div>
              )}
              <p className="text-slate-500">
                No. Bukti: {applicant.initialPaymentReceiptNumber || '-'} · Verifikator:{' '}
                {applicant.initialPaymentVerifierName || '-'}
              </p>
              {applicant.initialPaymentProofData && (
                <a
                  href={applicant.initialPaymentProofData}
                  download={applicant.initialPaymentProofName || 'bukti-pembayaran'}
                  className="inline-flex items-center gap-1 font-semibold text-[#2563EB] hover:underline"
                >
                  <Download className="h-3 w-3" />
                  <span>Unduh Bukti Pembayaran</span>
                </a>
              )}
            </div>
          </div>

          {/* Structured Sections */}
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <div className="space-y-3 rounded-xl border border-[#E2E8F0] p-4 dark:border-slate-800">
              <h4 className="text-xs font-bold text-[#2563EB] dark:text-[#60A5FA] border-b border-slate-100 pb-2 dark:border-slate-800">
                A. Data Calon Murid
              </h4>
              <dl className="space-y-2 text-xs">
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-500">Nama Lengkap</dt>
                  <dd className="font-semibold text-right">{applicant.fullName}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-500">Jenis Pendaftaran</dt>
                  <dd className="font-semibold text-right">{applicant.registrationMode}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-500">Gelombang Pendaftaran</dt>
                  <dd className="text-right">
                    <span className="inline-block rounded-md bg-[#EFF6FF] border border-[#BFDBFE] px-2 py-0.5 text-[11px] font-semibold text-[#102A56] dark:bg-blue-950/60 dark:border-blue-900 dark:text-blue-200">
                      {formatRegistrationWaveLabel(applicant.registrationWave)}
                    </span>
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-500">Jenis Kelamin</dt>
                  <dd className="text-right">{applicant.gender}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-500">NISN / NIK</dt>
                  <dd className="font-mono text-right">
                    {applicant.nisn} / {applicant.nik || '-'}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-500">Tempat, Tgl Lahir</dt>
                  <dd className="text-right">
                    {applicant.birthPlace}, {applicant.birthDate}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-500">Agama</dt>
                  <dd className="text-right">{normalizeReligion(applicant.religion)}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-500">WhatsApp</dt>
                  <dd className="font-mono text-right">{applicant.whatsappNumber}</dd>
                </div>
                <div className="pt-1 border-t border-slate-100 dark:border-slate-800">
                  <dt className="text-slate-500 mb-1">Alamat Domisili</dt>
                  <dd className="leading-relaxed">
                    {applicant.address}, Kel. {applicant.village}, Kec. {applicant.district},{' '}
                    {applicant.city}, {applicant.province}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="space-y-4">
              <div className="space-y-2.5 rounded-xl border border-[#E2E8F0] p-4 dark:border-slate-800">
                <h4 className="text-xs font-bold text-[#2563EB] dark:text-[#60A5FA] border-b border-slate-100 pb-2 dark:border-slate-800">
                  B. Asal Sekolah & Data Tambahan
                </h4>
                <dl className="space-y-2 text-xs">
                  <div className="flex justify-between gap-4">
                    <dt className="text-slate-500">SD/MI Asal</dt>
                    <dd className="font-semibold text-right">{applicant.originSchoolName}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-slate-500">NPSN / Lulus</dt>
                    <dd className="font-mono text-right">
                      {applicant.originSchoolNpsn || '-'} / {applicant.graduationYear}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-slate-500">Jalur Pendaftaran</dt>
                    <dd className="font-semibold text-right">{applicant.registrationPath}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-slate-500">Tempat Tinggal</dt>
                    <dd className="text-right">{applicant.residenceChoice}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-slate-500">Prestasi Akademik</dt>
                    <dd className="text-right">{applicant.academicAchievement || '-'}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-slate-500">Prestasi Nonakademik</dt>
                    <dd className="text-right">{applicant.nonAcademicAchievement || '-'}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-slate-500">Beasiswa</dt>
                    <dd className="text-right">{applicant.scholarshipInfo || '-'}</dd>
                  </div>
                </dl>
              </div>

              <div className="space-y-2.5 rounded-xl border border-[#E2E8F0] p-4 dark:border-slate-800">
                <h4 className="text-xs font-bold text-[#2563EB] dark:text-[#60A5FA] border-b border-slate-100 pb-2 dark:border-slate-800">
                  C. Data Orang Tua / Wali
                </h4>
                <dl className="space-y-2 text-xs">
                  <div className="flex justify-between gap-4">
                    <dt className="text-slate-500">Ayah</dt>
                    <dd className="text-right">
                      {applicant.parent?.fatherName || '-'} ·{' '}
                      {applicant.parent?.fatherJob || '-'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-slate-500">Penghasilan Ayah / Bln</dt>
                    <dd className="font-medium text-right">
                      {applicant.parent?.fatherIncome || '-'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-slate-500">Ibu</dt>
                    <dd className="text-right">
                      {applicant.parent?.motherName || '-'} ·{' '}
                      {applicant.parent?.motherJob || '-'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-slate-500">Penghasilan Ibu / Bln</dt>
                    <dd className="font-medium text-right">
                      {applicant.parent?.motherIncome || '-'}
                    </dd>
                  </div>
                  {applicant.parent?.guardianName && (
                    <div className="flex justify-between gap-4">
                      <dt className="text-slate-500">Wali</dt>
                      <dd className="text-right">
                        {applicant.parent.guardianName} ({applicant.parent.guardianPhone || '-'})
                      </dd>
                    </div>
                  )}
                </dl>
              </div>
            </div>
          </div>

          {/* Documents Gallery + Google Drive Sync Status */}
          <div className="space-y-3 rounded-xl border border-[#E2E8F0] p-4 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-bold text-[#2563EB] dark:text-[#60A5FA]">
                  Dokumen Persyaratan & Piagam Terlampir ({applicant.documents.length})
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  File asli tersimpan di database PostgreSQL; salinan privat dicadangkan ke folder Google Drive{' '}
                  <span className="font-mono font-semibold text-[#102A56] dark:text-slate-200">
                    DOKUMEN PERSYARATAN / {driveStatus?.applicantFolderName || `${applicant.registrationNumber} - ${applicant.fullName}`}
                  </span>
                  .
                </p>
              </div>
              <div className="no-print flex flex-wrap items-center gap-2">
                {driveStatus && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold ${
                      driveStatus.storageAudit.backedUpActiveCount === applicant.documents.length &&
                      applicant.documents.length > 0 &&
                      driveStatus.storageAudit.changedSinceBackupCount === 0
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                    }`}
                  >
                    <FolderCheck className="h-3.5 w-3.5" />
                    <span>
                      {driveStatus.storageAudit.backedUpActiveCount}/{applicant.documents.length} di Drive
                    </span>
                  </span>
                )}
                {driveStatus?.applicantFolderUrl && (
                  <a
                    href={driveStatus.applicantFolderUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1 text-[11px] font-semibold text-[#102A56] hover:bg-[#DBEAFE] dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-200"
                  >
                    <span>Folder Drive</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
                <button
                  type="button"
                  disabled={loadingDriveStatus}
                  onClick={() => loadDriveStatus(applicant.id)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingDriveStatus ? 'animate-spin' : ''}`} />
                  <span>Cek Status</span>
                </button>
                {canBackupDocsToDrive && applicant.documents.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDriveConfirmTarget({ mode: 'ALL' })}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#102A56] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#173B7A]"
                  >
                    <CloudUpload className="h-3 w-3 text-[#DBEAFE]" />
                    <span>Sinkronkan Semua ke Drive</span>
                  </button>
                )}
              </div>
            </div>

            {driveStatus?.driveAutoUploadDocs &&
              (driveStatus.storageAudit.unbackedCount > 0 ||
                driveStatus.storageAudit.changedSinceBackupCount > 0 ||
                driveStatus.storageAudit.needsReuploadCount > 0) && (
                <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-[11px] text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-amber-600" />
                    <span>
                      Pengingat Backup Drive: Terdapat{' '}
                      <strong>
                        {driveStatus.storageAudit.unbackedCount +
                          driveStatus.storageAudit.changedSinceBackupCount +
                          driveStatus.storageAudit.needsReuploadCount}
                      </strong>{' '}
                      dokumen yang belum disalin atau mengalami perubahan. Pengunggahan tetap memerlukan konfirmasi petugas.
                    </span>
                  </div>
                </div>
              )}

            {applicant.documents.length === 0 ? (
              <p className="text-xs text-slate-500">Belum ada dokumen yang diunggah.</p>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {applicant.documents.map((doc, idx) => {
                  const driveDoc: ApplicantDocumentDriveItemStatus | undefined =
                    driveStatus?.documents.find((d) => d.documentType === doc.documentType);
                  const statusCode = driveDoc?.driveStatus || 'BELUM_DIUNGGAH';
                  const statusBadge =
                    statusCode === 'TERSIMPAN_DI_DRIVE'
                      ? {
                          label: 'Tersimpan di Drive',
                          cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
                        }
                      : statusCode === 'PERUBAHAN_BELUM_DIUNGGAH'
                        ? {
                            label: 'Diubah (Belum di Drive)',
                            cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
                          }
                        : statusCode === 'PERLU_UNGGAH_ULANG'
                          ? {
                              label: 'Perlu Unggah Ulang',
                              cls: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300',
                            }
                          : {
                              label: 'Hanya di PostgreSQL',
                              cls: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
                            };
                  const canSyncSingle =
                    canBackupDocsToDrive && statusCode !== 'TERSIMPAN_DI_DRIVE';

                  return (
                    <div
                      key={`${doc.documentType}-${idx}`}
                      className="flex flex-col justify-between gap-2 rounded-xl border border-[#E2E8F0] p-3 dark:border-slate-800"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span className="text-xs font-bold text-[#102A56] dark:text-slate-200 truncate">
                            {getDocumentTypeLabel(doc.documentType)}
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => setPreviewDoc(doc)}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#102A56] hover:underline dark:text-slate-200"
                            >
                              <Eye className="h-3 w-3 text-[#2563EB]" />
                              <span>Lihat</span>
                            </button>
                            <a
                              href={doc.fileData}
                              download={doc.fileName}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] hover:underline dark:text-[#60A5FA]"
                            >
                              <Download className="h-3 w-3" />
                              <span>Unduh</span>
                            </a>
                          </div>
                        </div>

                        <div className="mb-2 flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-bold ${statusBadge.cls}`}
                          >
                            {statusCode === 'TERSIMPAN_DI_DRIVE' && (
                              <CheckCircle2 className="h-3 w-3 shrink-0" />
                            )}
                            <span>{statusBadge.label}</span>
                          </span>
                          <span className="text-[10px] text-slate-400">
                            {Math.max(1, Math.round((doc.fileSize || 0) / 1024))} KB
                          </span>
                        </div>

                        {doc.mimeType.startsWith('image/') ? (
                          <img
                            src={doc.fileData}
                            alt={doc.fileName}
                            className="h-28 w-full rounded-lg object-cover border border-slate-100 dark:border-slate-800"
                          />
                        ) : (
                          <div className="flex h-28 flex-col items-center justify-center rounded-lg bg-slate-50 text-xs text-slate-500 dark:bg-slate-800/50">
                            <FileText className="h-6 w-6 text-[#2563EB] mb-1" />
                            <span className="truncate max-w-[160px] px-2">{doc.fileName}</span>
                          </div>
                        )}
                      </div>

                      <div className="no-print flex flex-wrap items-center justify-between gap-1.5 border-t border-slate-100 pt-2 dark:border-slate-800">
                        {driveDoc?.driveFileId && canDownloadDriveFiles ? (
                          <button
                            type="button"
                            disabled={downloadingDriveId === driveDoc.driveFileId}
                            onClick={() =>
                              handleDownloadFromDrive(
                                driveDoc.driveFileId!,
                                driveDoc.driveFileName || doc.fileName,
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-1 text-[10px] font-semibold text-[#102A56] hover:bg-[#DBEAFE] disabled:opacity-50 dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-200"
                          >
                            {downloadingDriveId === driveDoc.driveFileId ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Download className="h-3 w-3 text-[#2563EB]" />
                            )}
                            <span>Unduh dari Drive</span>
                          </button>
                        ) : (
                          <span className="text-[10px] text-slate-400 truncate">
                            Format asli: {doc.mimeType}
                          </span>
                        )}

                        {canSyncSingle ? (
                          <button
                            type="button"
                            onClick={() =>
                              setDriveConfirmTarget({
                                mode: 'SINGLE',
                                documentType: doc.documentType,
                                fileName: doc.fileName,
                                isReplacement:
                                  statusCode === 'PERUBAHAN_BELUM_DIUNGGAH' ||
                                  statusCode === 'PERLU_UNGGAH_ULANG',
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg bg-[#102A56] px-2 py-1 text-[10px] font-semibold text-white hover:bg-[#173B7A]"
                          >
                            <CloudUpload className="h-3 w-3" />
                            <span>
                              {statusCode === 'PERUBAHAN_BELUM_DIUNGGAH'
                                ? 'Perbarui di Drive'
                                : statusCode === 'PERLU_UNGGAH_ULANG'
                                  ? 'Unggah Ulang'
                                  : 'Backup ke Drive'}
                            </span>
                          </button>
                        ) : statusCode === 'TERSIMPAN_DI_DRIVE' ? (
                          <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                            Sinkron (Anti-duplikasi)
                          </span>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {driveStatus && driveStatus.supersededDocuments.length > 0 && (
              <div className="no-print border-t border-slate-100 pt-2.5 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowSupersededDocs((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 hover:text-[#102A56] dark:text-slate-300"
                >
                  {showSupersededDocs ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                  <span>
                    Arsip Versi Dokumen Sebelumnya di Google Drive ({driveStatus.supersededDocuments.length})
                  </span>
                </button>
                {showSupersededDocs && (
                  <div className="mt-2 space-y-1.5">
                    {driveStatus.supersededDocuments.map((oldDoc) => (
                      <div
                        key={oldDoc.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-800/40"
                      >
                        <div className="min-w-0">
                          <span className="font-bold text-[#102A56] dark:text-slate-200">
                            {getDocumentTypeLabel(oldDoc.documentType)}
                          </span>{' '}
                          <span className="text-slate-500">— {oldDoc.driveFileName}</span>
                          <p className="text-[10px] text-slate-400">
                            Diunggah {new Date(oldDoc.uploadedAt).toLocaleString('id-ID')} oleh{' '}
                            {oldDoc.uploadedByName || 'Petugas'} (dipertahankan sebagai arsip lama)
                          </p>
                        </div>
                        {canDownloadDriveFiles && (
                          <button
                            type="button"
                            disabled={downloadingDriveId === oldDoc.driveFileId}
                            onClick={() =>
                              handleDownloadFromDrive(oldDoc.driveFileId, oldDoc.driveFileName)
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                          >
                            <Download className="h-3 w-3" />
                            <span>Unduh Arsip Lama</span>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Status History & Audit Info */}
          <div className="no-print grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-[#E2E8F0] p-4 dark:border-slate-800">
              <h4 className="text-xs font-bold text-[#102A56] dark:text-slate-300 mb-3">
                Riwayat Perubahan Status (Permanen)
              </h4>
              <div className="space-y-2.5">
                {applicant.statusHistory.map((h) => (
                  <div
                    key={h.id}
                    className="text-xs border-b border-slate-100 pb-2 last:border-0 dark:border-slate-800"
                  >
                    <div className="flex justify-between font-semibold">
                      <span className="text-[#102A56] dark:text-slate-200">{h.status}</span>
                      <span className="text-slate-400">
                        {new Date(h.changedAt).toLocaleString('id-ID')}
                      </span>
                    </div>
                    {h.notes && <p className="mt-0.5 text-slate-500">{h.notes}</p>}
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      Oleh: {h.changedByName || 'Sistem'}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] p-4 dark:border-slate-800 text-xs space-y-2">
              <h4 className="font-bold text-[#102A56] dark:text-slate-300 mb-2">
                Jejak Audit Data
              </h4>
              <div className="flex justify-between">
                <span className="text-slate-500">Diinput oleh</span>
                <span className="font-medium">{applicant.createdByName || '-'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Waktu Input</span>
                <span>{new Date(applicant.createdAt).toLocaleString('id-ID')}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Terakhir Diedit oleh</span>
                <span className="font-medium">{applicant.updatedByName || '-'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Waktu Pembaruan</span>
                <span>{new Date(applicant.updatedAt).toLocaleString('id-ID')}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {previewDoc && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#102A56]/70 p-4 backdrop-blur-xs">
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] bg-[#F4F7FC] px-5 py-3.5 dark:border-slate-800 dark:bg-slate-950">
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#102A56] dark:text-white">
                  {getDocumentTypeLabel(previewDoc.documentType)}
                </p>
                <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {previewDoc.fileName}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={previewDoc.fileData}
                  download={previewDoc.fileName}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-95"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Unduh</span>
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  className="flex min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800"
                  aria-label="Tutup pratinjau"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-slate-100 p-4 flex items-center justify-center dark:bg-slate-950/60">
              {previewDoc.mimeType.startsWith('image/') ? (
                <img
                  src={previewDoc.fileData}
                  alt={previewDoc.fileName}
                  className="max-h-[72vh] w-auto rounded-lg object-contain shadow-md"
                />
              ) : (
                <iframe
                  src={previewDoc.fileData}
                  title={previewDoc.fileName}
                  className="h-[72vh] w-full rounded-lg border border-[#E2E8F0] bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={driveConfirmTarget !== null}
        title={
          driveConfirmTarget?.mode === 'SINGLE'
            ? driveConfirmTarget.isReplacement
              ? `Perbarui ${getDocumentTypeLabel(driveConfirmTarget.documentType)} di Google Drive?`
              : `Backup ${getDocumentTypeLabel(driveConfirmTarget.documentType)} ke Google Drive?`
            : 'Simpan Dokumen Pendaftar ke Google Drive?'
        }
        message={
          driveConfirmTarget?.mode === 'SINGLE'
            ? `File "${driveConfirmTarget.fileName}" milik ${applicant.fullName} (${applicant.registrationNumber}) akan diunggah dengan format dan kualitas asli ke folder privat DOKUMEN PERSYARATAN / ${driveStatus?.applicantFolderName || `${applicant.registrationNumber} - ${applicant.fullName}`}.${
                driveConfirmTarget.isReplacement
                  ? ' Versi file lama di Drive tetap dipertahankan dan referensi aktif diperbarui ke versi terbaru.'
                  : ''
              } File bersifat privat (tanpa tautan publik).`
            : `Seluruh dokumen persyaratan (${applicant.documents.length} lampiran)${
                driveStatus
                  ? ` — ${driveStatus.storageAudit.unbackedCount + driveStatus.storageAudit.changedSinceBackupCount + driveStatus.storageAudit.needsReuploadCount} belum sinkron, ${driveStatus.storageAudit.backedUpActiveCount} sudah identik (otomatis dilewati agar tidak duplikat)`
                  : ''
              }, ringkasan biodata, dan bukti pembayaran awal milik ${applicant.fullName} (${applicant.registrationNumber}) akan dicadangkan secara privat ke folder DOKUMEN PERSYARATAN (${driveStatus?.applicantFolderName || `${applicant.registrationNumber} - ${applicant.fullName}`}) dan PEMBAYARAN. Tidak ada tautan publik yang dibuat.`
        }
        confirmLabel="Ya, Unggah ke Drive"
        danger={false}
        loading={uploadingDrive}
        onConfirm={handleConfirmUploadDrive}
        onCancel={() => {
          if (!uploadingDrive) setDriveConfirmTarget(null);
        }}
      />

      <GoogleDocsGeneratorModal
        open={docsModalOpen}
        onClose={() => setDocsModalOpen(false)}
        defaultTemplateType="SURAT_PEMBERITAHUAN"
        applicant={{
          id: applicant.id,
          registrationNumber: applicant.registrationNumber,
          fullName: applicant.fullName,
        }}
        academicYearId={applicant.academicYearId}
        onToast={onToast}
      />
    </div>
  );
};
