import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  Download,
  Eye,
  FileText,
  Loader2,
  Printer,
  RotateCcw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  apiFetch,
  type PublicBranding,
  type SchoolSettingsData,
} from '../lib/api.ts';
import {
  buildPublicTpaPdfFilename,
  type PublicAdmissionStatusResponse,
  type PublicLetterSettings,
  type PublicTpaAnnouncementLetterResponse,
} from '../lib/publicAdmission.ts';
import { formatTpaResultLabel } from '../lib/tpa.ts';
import {
  buildTpaAnnouncementPrintHtml,
  downloadTpaAnnouncementPdf,
  formatIndonesianDate,
} from '../lib/tpaPrintPdf.ts';
import { triggerIframePrint } from '../lib/printDocument.ts';
import { useMobileBackGuard } from '../hooks/useMobileBackGuard.ts';
import { SchoolLogo } from './SchoolLogo.tsx';
import { PrintPreviewModal } from './PrintPreviewModal.tsx';

interface PublicAdmissionStatusModalProps {
  open: boolean;
  branding: PublicBranding;
  onClose: () => void;
  onToast: (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    description?: string,
  ) => void;
}

function toPrintableSchoolSettings(letterSettings: PublicLetterSettings): SchoolSettingsData {
  return {
    id: 0,
    schoolName: letterSettings.schoolName,
    appName: letterSettings.appName,
    tagline: letterSettings.tagline,
    logoData: letterSettings.logoData,
    address: letterSettings.address,
    phone: letterSettings.phone,
    email: letterSettings.email,
    website: null,
    principalName: letterSettings.principalName,
    principalNip: letterSettings.principalNip,
    committeeHeadName: '',
    secretaryNiy: null,
    treasurerName: '',
    treasurerNiy: null,
    regNumberFormat: '',
    defaultInitialPaymentAmount: 0,
    notifyOnNewApplicant: false,
    notifyOnIncompleteDocs: false,
    notifyOnDuplicateNisn: false,
    signatureAssets: letterSettings.signatureAssets,
  };
}

function resultToneClasses(status: string): string {
  if (status === 'DITERIMA') {
    return 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-100';
  }
  if (status === 'BELUM DITERIMA') {
    return 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-100';
  }
  return 'border-blue-200 bg-blue-50 text-[#102A56] dark:border-blue-800/70 dark:bg-blue-950/40 dark:text-blue-100';
}

export const PublicAdmissionStatusModal: React.FC<PublicAdmissionStatusModalProps> = ({
  open,
  branding,
  onClose,
  onToast,
}) => {
  const [regInput, setRegInput] = useState('');
  const [verifiedRegNumber, setVerifiedRegNumber] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusResult, setStatusResult] =
    useState<PublicAdmissionStatusResponse | null>(null);

  const [letterAction, setLetterAction] = useState<'preview' | 'pdf' | 'print' | null>(null);
  const [previewPayload, setPreviewPayload] =
    useState<PublicTpaAnnouncementLetterResponse | null>(null);
  const [previewHtml, setPreviewHtml] = useState<string>('');
  const [previewOpen, setPreviewOpen] = useState(false);

  useMobileBackGuard(open && !previewOpen, onClose, 300);

  useEffect(() => {
    if (!open) {
      setRegInput('');
      setVerifiedRegNumber(null);
      setLoading(false);
      setErrorMsg(null);
      setStatusResult(null);
      setLetterAction(null);
      setPreviewPayload(null);
      setPreviewHtml('');
      setPreviewOpen(false);
    }
  }, [open]);

  if (!open) return null;

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanReg = regInput.trim();

    if (!cleanReg) {
      setErrorMsg('Silakan masukkan Nomor Pendaftaran SPMB Anda terlebih dahulu.');
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await apiFetch<PublicAdmissionStatusResponse>(
        '/api/public/admission-status',
        {
          method: 'POST',
          body: JSON.stringify({
            registrationNumber: cleanReg,
          }),
        },
      );
      setStatusResult(data);
      setVerifiedRegNumber(cleanReg);
    } catch (err) {
      setStatusResult(null);
      setVerifiedRegNumber(null);
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gagal memeriksa status pendaftaran SPMB. Silakan coba kembali.',
      );
    } finally {
      setLoading(false);
    }
  };

  const handleReset = () => {
    setStatusResult(null);
    setVerifiedRegNumber(null);
    setErrorMsg(null);
    setPreviewOpen(false);
    setPreviewPayload(null);
    setPreviewHtml('');
  };

  const fetchVerifiedAnnouncementLetter =
    async (): Promise<PublicTpaAnnouncementLetterResponse> => {
      if (!verifiedRegNumber) {
        throw new Error('Silakan periksa Nomor Pendaftaran terlebih dahulu.');
      }
      return apiFetch<PublicTpaAnnouncementLetterResponse>(
        '/api/public/admission-status/announcement',
        {
          method: 'POST',
          body: JSON.stringify({
            registrationNumber: verifiedRegNumber,
          }),
        },
      );
    };

  const handleOpenLetterPreview = async () => {
    setLetterAction('preview');
    try {
      const letter = await fetchVerifiedAnnouncementLetter();
      const printableSettings = toPrintableSchoolSettings(letter.letterSettings);
      const html = buildTpaAnnouncementPrintHtml(letter.announcement, printableSettings);
      setPreviewPayload(letter);
      setPreviewHtml(html);
      setPreviewOpen(true);
    } catch (err) {
      onToast(
        'error',
        'Gagal Membuka Surat Pengumuman',
        err instanceof Error ? err.message : 'Pengumuman hasil TPA belum tersedia.',
      );
    } finally {
      setLetterAction(null);
    }
  };

  const handleDownloadLetterPdf = async (existingLetter?: PublicTpaAnnouncementLetterResponse) => {
    if (!existingLetter) setLetterAction('pdf');
    try {
      const letter = existingLetter ?? (await fetchVerifiedAnnouncementLetter());
      const printableSettings = toPrintableSchoolSettings(letter.letterSettings);
      const fileName = buildPublicTpaPdfFilename(
        letter.registrationNumber,
        letter.fullName,
      );
      await downloadTpaAnnouncementPdf(letter.announcement, printableSettings, {
        fileName,
      });
      onToast(
        'success',
        'PDF Surat Pengumuman Berhasil Diunduh',
        `File disimpan sebagai ${fileName}.`,
      );
    } catch (err) {
      onToast(
        'error',
        'Gagal Mengunduh PDF',
        err instanceof Error ? err.message : 'Silakan coba beberapa saat lagi.',
      );
    } finally {
      if (!existingLetter) setLetterAction(null);
    }
  };

  const handlePrintLetter = async () => {
    setLetterAction('print');
    try {
      const letter = await fetchVerifiedAnnouncementLetter();
      const printableSettings = toPrintableSchoolSettings(letter.letterSettings);
      const html = buildTpaAnnouncementPrintHtml(letter.announcement, printableSettings);
      await triggerIframePrint(html);
    } catch (err) {
      onToast(
        'error',
        'Gagal Mencetak Surat Pengumuman',
        err instanceof Error ? err.message : 'Silakan coba gunakan tombol Lihat Surat Pengumuman.',
      );
    } finally {
      setLetterAction(null);
    }
  };

  const published = statusResult?.publishedTpaResult ?? null;

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-[#102A56]/60 p-3 sm:p-4 backdrop-blur-xs"
        role="dialog"
        aria-modal="true"
        aria-labelledby="public-status-modal-title"
      >
        <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
          {/* Header */}
          <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] bg-gradient-to-r from-[#102A56] to-[#1D4ED8] px-5 py-4 text-white dark:border-slate-800">
            <div className="flex items-center gap-3">
              <SchoolLogo
                logoData={branding.logoData}
                schoolName={branding.schoolName}
                sizeClass="h-10 w-10"
              />
              <div>
                <p className="text-[11px] font-semibold text-[#DBEAFE]">
                  {branding.schoolName}
                </p>
                <h3
                  id="public-status-modal-title"
                  className="text-base font-bold text-white"
                >
                  Lihat Informasi Hasil / Status SPMB
                </h3>
                <p className="text-[11px] text-blue-100/90">
                  Cek status berkas, wawancara, dan pengumuman resmi TPA.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="flex min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/25"
              aria-label="Tutup cek status"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {!statusResult ? (
              <form onSubmit={handleLookup} className="space-y-4">
                <div className="rounded-xl border border-[#DBEAFE] bg-[#F8FAFC] p-3.5 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#2563EB] dark:text-blue-400" />
                    <p>
                      Demi keamanan data calon murid, masukkan Nomor Pendaftaran SPMB yang telah diberikan untuk melihat status berkas dan mengunduh surat pengumuman resmi.
                    </p>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="public-status-reg"
                    className="block text-xs font-bold text-[#102A56] dark:text-slate-200"
                  >
                    Nomor Pendaftaran SPMB
                  </label>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="public-status-reg"
                      type="text"
                      autoComplete="off"
                      value={regInput}
                      onChange={(e) => setRegInput(e.target.value)}
                      placeholder="Contoh: SPMB-2728-001"
                      className="w-full rounded-xl border border-[#CBD5E1] bg-slate-50 py-2.5 pl-10 pr-3 font-mono text-sm font-semibold uppercase text-[#102A56] placeholder:normal-case placeholder:font-sans focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                </div>

                {errorMsg && (
                  <div
                    className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
                    role="alert"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:opacity-95 disabled:opacity-60"
                >
                  {loading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Search className="h-4 w-4" />
                  )}
                  <span>{loading ? 'Memeriksa Data...' : 'Periksa Status'}</span>
                </button>
              </form>
            ) : (
              <div className="space-y-4">
                {/* Identity Summary Card */}
                <div className="rounded-2xl border border-[#DBEAFE] bg-[#F8FAFC] p-4 dark:border-slate-700 dark:bg-slate-800/60">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1">
                      <p className="font-mono text-[11px] font-bold text-[#2563EB] dark:text-blue-300">
                        {statusResult.registrationNumber} · TA {statusResult.academicYearCode}
                      </p>
                      <h4 className="text-lg font-bold text-[#102A56] dark:text-white">
                        {statusResult.fullName}
                      </h4>
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        Asal Sekolah: <strong>{statusResult.originSchoolName}</strong>
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        Jalur: <strong>{statusResult.registrationPath}</strong> ·{' '}
                        <span>
                          {statusResult.registrationWaveLabel}
                        </span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleReset}
                      className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#102A56] hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Cek Data Lain</span>
                    </button>
                  </div>
                </div>

                {/* Status Grid */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-900">
                    <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      <ClipboardCheck className="h-4 w-4 text-[#2563EB]" />
                      <span>Kelengkapan Berkas</span>
                    </div>
                    <p className="mt-1.5 text-sm font-bold text-[#102A56] dark:text-white">
                      {statusResult.fileReturnStatus}
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-900">
                    <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      <span>Verifikasi Administrasi &amp; Penerimaan</span>
                    </div>
                    <p className="mt-1.5 text-sm font-bold text-[#102A56] dark:text-white">
                      {statusResult.currentStatus}
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-900">
                    <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      <CalendarDays className="h-4 w-4 text-indigo-600" />
                      <span>Jadwal &amp; Status Wawancara</span>
                    </div>
                    <p className="mt-1.5 text-sm font-bold text-[#102A56] dark:text-white">
                      {statusResult.interviewStatus}
                    </p>
                    {statusResult.interviewDate || statusResult.interviewTime ? (
                      <div className="mt-1.5 space-y-0.5 text-xs text-slate-600 dark:text-slate-300">
                        {statusResult.interviewDate && (
                          <p>
                            Tanggal:{' '}
                            <strong className="text-[#102A56] dark:text-blue-300">
                              {formatIndonesianDate(statusResult.interviewDate)}
                            </strong>
                          </p>
                        )}
                        {statusResult.interviewTime && (
                          <p>
                            Jam:{' '}
                            <strong className="font-mono text-[#102A56] dark:text-blue-300">
                              {statusResult.interviewTime}
                            </strong>
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        Jadwal wawancara belum ditentukan.
                      </p>
                    )}
                    {statusResult.interviewNotes && (
                      <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        Catatan: {statusResult.interviewNotes}
                      </p>
                    )}
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-900">
                    <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      <Clock3 className="h-4 w-4 text-amber-600" />
                      <span>Keikutsertaan Tes TPA</span>
                    </div>
                    <p className="mt-1.5 text-sm font-bold text-[#102A56] dark:text-white">
                      {statusResult.tpaAttendanceStatus}
                    </p>
                    {statusResult.tpaTestDate && (
                      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        Tanggal tes: {formatIndonesianDate(statusResult.tpaTestDate)}
                      </p>
                    )}
                  </div>
                </div>

                {/* Official TPA Announcement Section */}
                <div className="rounded-2xl border border-[#CBD5E1] bg-white p-4 space-y-3 dark:border-slate-700 dark:bg-slate-900">
                  <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5 dark:border-slate-800">
                    <FileText className="h-4 w-4 text-[#102A56] dark:text-blue-300" />
                    <h5 className="text-xs font-extrabold uppercase tracking-wide text-[#102A56] dark:text-white">
                      Pengumuman Hasil Tes Potensi Akademik (TPA)
                    </h5>
                  </div>

                  {!published ? (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center dark:border-slate-700 dark:bg-slate-800/60">
                      <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                        Pengumuman hasil TPA belum diterbitkan.
                      </p>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        Silakan periksa kembali secara berkala setelah panitia menerbitkan pengumuman resmi.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className={`rounded-xl border p-4 ${resultToneClasses(published.resultStatus)}`}>
                        <p className="text-xs font-semibold">
                          Pengumuman hasil TPA sudah tersedia. Silakan lihat atau unduh surat pengumuman.
                        </p>
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-current/15 pt-3">
                          <div className="space-y-0.5 text-xs">
                            <p className="font-mono text-[11px] opacity-85">
                              Nomor: {published.announcementNumber}
                            </p>
                            <p className="text-base font-extrabold">
                              {formatTpaResultLabel(published.resultStatus)}
                            </p>
                            <p className="text-[11px] opacity-85">
                              Tanggal terbit: {formatIndonesianDate(published.announcementDate)}
                            </p>
                          </div>
                          {published.showScores && published.score !== null && (
                            <div className="rounded-xl bg-white/90 px-4 py-2 text-center shadow-2xs dark:bg-slate-900/90">
                              <span className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                                Nilai TPA
                              </span>
                              <strong className="font-mono text-lg font-extrabold text-[#102A56] dark:text-blue-300">
                                {published.score}
                              </strong>
                              {published.rank !== null && (
                                <span className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                                  Peringkat {published.rank}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <button
                          type="button"
                          disabled={letterAction !== null}
                          onClick={handleOpenLetterPreview}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#102A56] px-3 py-2 text-xs font-bold text-white hover:bg-[#1D4ED8] disabled:opacity-60"
                        >
                          {letterAction === 'preview' ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Eye className="h-4 w-4" />
                          )}
                          <span>Lihat Surat Pengumuman</span>
                        </button>

                        <button
                          type="button"
                          disabled={letterAction !== null}
                          onClick={() => handleDownloadLetterPdf()}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#2563EB] px-3 py-2 text-xs font-bold text-white hover:bg-[#1D4ED8] disabled:opacity-60"
                        >
                          {letterAction === 'pdf' ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Download className="h-4 w-4" />
                          )}
                          <span>Download PDF</span>
                        </button>

                        <button
                          type="button"
                          disabled={letterAction !== null}
                          onClick={handlePrintLetter}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#102A56] bg-white px-3 py-2 text-xs font-bold text-[#102A56] hover:bg-slate-50 disabled:opacity-60 dark:border-blue-400 dark:bg-slate-800 dark:text-blue-200 dark:hover:bg-slate-700"
                        >
                          {letterAction === 'print' ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Printer className="h-4 w-4" />
                          )}
                          <span>Cetak Surat Pengumuman</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Official Letter Print Preview Modal */}
      <PrintPreviewModal
        open={previewOpen}
        title="Surat Pengumuman Resmi Hasil TPA"
        subtitle={
          previewPayload
            ? `${previewPayload.announcement.announcementNumber} · ${previewPayload.fullName}`
            : undefined
        }
        html={previewHtml}
        onClose={() => setPreviewOpen(false)}
        onDownloadPdf={
          previewPayload ? () => handleDownloadLetterPdf(previewPayload) : undefined
        }
        onPrintError={(message) =>
          onToast('error', 'Gagal Membuka Cetak', message)
        }
      />
    </>
  );
};
