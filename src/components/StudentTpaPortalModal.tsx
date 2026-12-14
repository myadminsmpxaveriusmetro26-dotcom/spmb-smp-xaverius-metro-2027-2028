import React, { useState } from 'react';
import {
  Award,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  ExternalLink,
  Loader2,
  School,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import { apiFetch, type PublicBranding, type PublicTpaLookupResponse } from '../lib/api.ts';
import { SchoolLogo } from './SchoolLogo.tsx';
import { useMobileBackGuard } from '../hooks/useMobileBackGuard.ts';

interface StudentTpaPortalModalProps {
  open: boolean;
  branding: PublicBranding;
  onClose: () => void;
  onToast: (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    description?: string,
  ) => void;
}

export const StudentTpaPortalModal: React.FC<StudentTpaPortalModalProps> = ({
  open,
  branding,
  onClose,
  onToast,
}) => {
  const [regNumber, setRegNumber] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<PublicTpaLookupResponse | null>(null);

  useMobileBackGuard(open, onClose, 300);

  if (!open) return null;

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = regNumber.trim();
    if (!trimmed) {
      onToast(
        'warning',
        'Nomor Pendaftaran Kosong',
        'Masukkan Nomor Pendaftaran SPMB Anda terlebih dahulu.',
      );
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await apiFetch<PublicTpaLookupResponse>('/api/public/tpa/lookup', {
        method: 'POST',
        body: JSON.stringify({ registrationNumber: trimmed }),
      });
      setResult(data);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Nomor pendaftaran tidak ditemukan dalam data SPMB.';
      setResult(null);
      setErrorMsg(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleResetLookup = () => {
    setResult(null);
    setErrorMsg(null);
    setRegNumber('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#102A56]/60 p-3 sm:p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] bg-gradient-to-r from-[#102A56] via-[#173B7A] to-[#2563EB] px-5 py-4 text-white dark:border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <SchoolLogo
              logoData={branding.logoData}
              schoolName={branding.schoolName}
              sizeClass="h-10 w-10"
            />
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-[#FDE68A]">
                {branding.schoolName}
              </p>
              <h3 className="text-base sm:text-lg font-bold text-white leading-tight">
                Portal Tes Potensi Akademik (TPA)
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] shrink-0 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/25"
            aria-label="Tutup portal TPA"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-100">
            <div className="flex items-start gap-2.5">
              <Award className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="space-y-1 leading-relaxed">
                <p className="font-bold">Petunjuk Akses Ujian TPA Online</p>
                <p>
                  Masukkan <strong>Nomor Pendaftaran SPMB</strong> Anda untuk memverifikasi identitas peserta sebelum membuka lembar soal Google Form TPA.
                </p>
              </div>
            </div>
          </div>

          <form onSubmit={handleLookup} className="space-y-3">
            <label
              htmlFor="student-tpa-reg"
              className="block text-xs font-bold text-[#102A56] dark:text-slate-200"
            >
              Nomor Pendaftaran SPMB *
            </label>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="student-tpa-reg"
                  type="text"
                  value={regNumber}
                  onChange={(e) => setRegNumber(e.target.value)}
                  placeholder="Contoh: SPMB-2627-001"
                  className="w-full rounded-xl border border-[#CBD5E1] bg-slate-50 py-2.5 pl-10 pr-4 font-mono text-sm font-semibold uppercase text-[#102A56] placeholder:normal-case placeholder:font-sans focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60 shrink-0"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <UserCheck className="h-4 w-4 text-[#DBEAFE]" />
                )}
                <span>Verifikasi Data</span>
              </button>
            </div>
          </form>

          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
              <p className="font-bold">Data Tidak Ditemukan</p>
              <p className="mt-1">{errorMsg}</p>
            </div>
          )}

          {result && (
            <div className="space-y-4 rounded-2xl border border-[#BFDBFE] bg-[#F8FAFC] p-4 sm:p-5 dark:border-blue-900/60 dark:bg-slate-800/60">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-700">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                  <span className="text-sm font-bold text-[#102A56] dark:text-white">
                    Identitas Peserta Terverifikasi
                  </span>
                </div>
                <span
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                    result.tpaStatus.hasAttended
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                      : 'bg-blue-100 text-[#102A56] dark:bg-blue-950 dark:text-blue-200'
                  }`}
                >
                  {result.tpaStatus.hasAttended ? (
                    <>
                      <ClipboardCheck className="h-3.5 w-3.5" />
                      <span>Sudah Mengikuti TPA</span>
                    </>
                  ) : (
                    <>
                      <Clock className="h-3.5 w-3.5" />
                      <span>Belum Mengikuti TPA</span>
                    </>
                  )}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                <div>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                    Nomor Pendaftaran
                  </span>
                  <strong className="font-mono text-sm text-[#102A56] dark:text-blue-300">
                    {result.applicant.registrationNumber}
                  </strong>
                </div>
                <div>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                    Tahun Ajaran & Jalur
                  </span>
                  <strong className="text-slate-800 dark:text-slate-200">
                    {result.applicant.academicYearCode} · {result.applicant.registrationPath}
                  </strong>
                </div>
                <div className="sm:col-span-2">
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                    Nama Lengkap Calon Murid
                  </span>
                  <strong className="text-sm text-slate-900 dark:text-white">
                    {result.applicant.fullName}
                  </strong>
                </div>
                <div className="sm:col-span-2">
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                    Asal Sekolah
                  </span>
                  <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                    <School className="h-3.5 w-3.5 text-[#2563EB]" />
                    <span>{result.applicant.originSchoolName || '-'}</span>
                  </div>
                </div>
                {result.tpaStatus.testDate && (
                  <div className="sm:col-span-2">
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      Tanggal Pelaksanaan Tercatat
                    </span>
                    <strong className="font-mono text-slate-800 dark:text-slate-200">
                      {result.tpaStatus.testDate}
                    </strong>
                  </div>
                )}
              </div>

              {result.tpaStatus.scheduleInfo && (
                <div className="rounded-xl border border-[#DBEAFE] bg-white p-3 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                  <p className="font-bold text-[#102A56] dark:text-blue-300 mb-1">
                    Informasi & Jadwal TPA Panitia
                  </p>
                  <p className="leading-relaxed whitespace-pre-line">
                    {result.tpaStatus.scheduleInfo}
                  </p>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-white p-3 text-[11px] leading-relaxed text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
                Nama Lengkap dan Asal Sekolah Anda akan terisi otomatis pada lembar Google Form TPA. Pastikan token ujian berasal dari pengawas/panitia resmi saat pelaksanaan tes berlangsung.
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
                <a
                  href={result.examLaunchUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex flex-1 min-h-[44px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:opacity-95"
                >
                  <span>MULAI UJIAN</span>
                  <ExternalLink className="h-4 w-4 text-[#FDE68A]" />
                </a>
                <button
                  type="button"
                  onClick={handleResetLookup}
                  className="min-h-[44px] rounded-xl border border-[#E2E8F0] bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                >
                  Ganti Nomor
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
