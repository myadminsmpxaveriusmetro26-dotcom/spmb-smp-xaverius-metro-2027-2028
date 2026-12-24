import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  ExternalLink,
  ImagePlus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Stamp,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, type SchoolSettingsData } from '../lib/api.ts';
import {
  computeStampHtmlStyle,
  DEFAULT_STAMP_PLACEMENT,
  resolveEffectiveTreasurerStamp,
  sanitizeStampPlacementConfig,
  STAMP_MAX_OPACITY,
  STAMP_MAX_SIZE_MM,
  STAMP_MIN_OPACITY,
  STAMP_MIN_SIZE_MM,
  type SchoolSignatureAssets,
  type StampPlacementConfig,
  type StampPositionPreset,
} from '../lib/signatureAssets.ts';

interface TreasurerStampModalProps {
  open: boolean;
  settings: SchoolSettingsData | null;
  onClose: () => void;
  onUpdated?: () => Promise<void> | void;
  onToast: (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    description?: string,
  ) => void;
}

interface StampMutationResponse {
  settings: SchoolSettingsData;
  driveSynced?: boolean;
  driveWarning?: string | null;
  driveFile?: {
    fileId: string;
    fileName: string;
    folderId: string;
    folderName: string;
    webViewLink: string | null;
    uploadedAt: string;
  } | null;
}

const MAX_STAMP_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg']);

function formatDriveTimestamp(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const TreasurerStampModal: React.FC<TreasurerStampModalProps> = ({
  open,
  settings,
  onClose,
  onUpdated,
  onToast,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const savedAssets: Partial<SchoolSignatureAssets> = settings?.signatureAssets || {};
  const savedStampData = savedAssets.officialStampData || null;
  const savedTreasurerSig =
    savedAssets.treasurerSignatureActive !== false
      ? savedAssets.treasurerSignatureData || null
      : null;

  const [stagedDataUrl, setStagedDataUrl] = useState<string | null>(null);
  const [stagedFileName, setStagedFileName] = useState<string | null>(null);
  const [stampActive, setStampActive] = useState<boolean>(true);
  const [stampConfig, setStampConfig] = useState<StampPlacementConfig>({
    ...DEFAULT_STAMP_PLACEMENT,
  });

  const [savingImage, setSavingImage] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [syncingDrive, setSyncingDrive] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    const assets = settings?.signatureAssets;
    setStagedDataUrl(null);
    setStagedFileName(null);
    setConfirmDelete(false);
    setStampActive(assets?.treasurerStampActive !== false);
    setStampConfig(sanitizeStampPlacementConfig(assets?.officialStampConfig));
  }, [open, settings]);

  if (!open) return null;

  const previewStampSrc =
    stagedDataUrl ||
    savedAssets.treasurerStampData ||
    savedStampData ||
    resolveEffectiveTreasurerStamp(savedAssets);
  const previewStyle = computeStampHtmlStyle(stampConfig);

  const savedConfig = sanitizeStampPlacementConfig(savedAssets.officialStampConfig);
  const configOrActiveChanged =
    stampActive !== (savedAssets.treasurerStampActive !== false) ||
    stampConfig.positionPreset !== savedConfig.positionPreset ||
    stampConfig.offsetXMm !== savedConfig.offsetXMm ||
    stampConfig.offsetYMm !== savedConfig.offsetYMm ||
    stampConfig.sizeMm !== savedConfig.sizeMm ||
    stampConfig.opacity !== savedConfig.opacity;

  const handleSelectFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const extOk = /\.(png|jpe?g)$/i.test(file.name);
    const mimeOk = file.type ? ALLOWED_MIME_TYPES.has(file.type.toLowerCase()) : extOk;
    if (!extOk || !mimeOk) {
      onToast(
        'error',
        'Format File Tidak Didukung',
        'Unggah gambar Stempel Sekolah dalam format PNG, JPG, atau JPEG.',
      );
      return;
    }
    if (file.size > MAX_STAMP_BYTES) {
      onToast(
        'error',
        'Ukuran File Terlalu Besar',
        'Maksimal ukuran gambar Stempel Sekolah adalah 2 MB.',
      );
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!/^data:image\/(png|jpe?g);base64,/i.test(result)) {
        onToast(
          'error',
          'File Gambar Tidak Valid',
          'Isi file tidak dapat dibaca sebagai PNG, JPG, atau JPEG.',
        );
        return;
      }
      setStagedDataUrl(result);
      setStagedFileName(file.name);
      setStampActive(true);
      setConfirmDelete(false);
    };
    reader.onerror = () => {
      onToast('error', 'Gagal Membaca File', 'Silakan pilih ulang file stempel sekolah.');
    };
    reader.readAsDataURL(file);
  };

  const handleSaveUploadedStamp = async () => {
    if (!stagedDataUrl) return;
    setSavingImage(true);
    try {
      const res = await apiFetch<StampMutationResponse>('/api/treasurer/stamp', {
        method: 'POST',
        body: JSON.stringify({
          imageData: stagedDataUrl,
          treasurerStampActive: stampActive,
          officialStampConfig: stampConfig,
        }),
      });
      await onUpdated?.();
      setStagedDataUrl(null);
      setStagedFileName(null);
      if (res.driveSynced) {
        onToast(
          'success',
          'Stempel Resmi Disimpan Permanen',
          `Tersimpan di database aplikasi dan Google Drive folder "${res.driveFile?.folderName || 'ADMINISTRASI'}".`,
        );
      } else {
        onToast(
          'warning',
          'Stempel Disimpan di Database Lokal',
          res.driveWarning ||
            'Google Workspace belum terhubung. Hubungkan Google Drive untuk menyinkronkan arsip ke folder ADMINISTRASI.',
        );
      }
    } catch (err) {
      onToast(
        'error',
        'Gagal Menyimpan Stempel',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSavingImage(false);
    }
  };

  const handleSavePlacementSettings = async () => {
    setSavingConfig(true);
    try {
      await apiFetch<StampMutationResponse>('/api/treasurer/stamp/settings', {
        method: 'PUT',
        body: JSON.stringify({
          treasurerStampActive: stampActive,
          officialStampConfig: stampConfig,
        }),
      });
      await onUpdated?.();
      onToast(
        'success',
        'Pengaturan Posisi & Ukuran Stempel Disimpan',
        'Seluruh dokumen cetak resmi dan PDF akan menggunakan tata letak stempel terbaru.',
      );
    } catch (err) {
      onToast(
        'error',
        'Gagal Menyimpan Pengaturan Stempel',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSyncToDrive = async () => {
    setSyncingDrive(true);
    try {
      const res = await apiFetch<StampMutationResponse>('/api/treasurer/stamp/sync-drive', {
        method: 'POST',
      });
      await onUpdated?.();
      onToast(
        'success',
        'Sinkronisasi Google Drive Berhasil',
        `Stempel berhasil diarsipkan ke folder "${res.driveFile?.folderName || 'ADMINISTRASI'}".`,
      );
    } catch (err) {
      onToast(
        'error',
        'Gagal Menyinkronkan ke Google Drive',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSyncingDrive(false);
    }
  };

  const handleDeleteStamp = async () => {
    setDeleting(true);
    try {
      await apiFetch<StampMutationResponse>('/api/treasurer/stamp', {
        method: 'DELETE',
      });
      await onUpdated?.();
      setStagedDataUrl(null);
      setStagedFileName(null);
      setConfirmDelete(false);
      onToast(
        'info',
        'Stempel Sekolah Dihapus',
        'Dokumen cetak kini tidak menampilkan gambar stempel sekolah.',
      );
    } catch (err) {
      onToast(
        'error',
        'Gagal Menghapus Stempel',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setDeleting(false);
    }
  };

  const todayFormatted = new Date().toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-5 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-[#E2E8F0] bg-[#102A56] px-5 py-4 text-white dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10">
              <Stamp className="h-5 w-5 text-[#93C5FD]" />
            </div>
            <div>
              <h3 className="text-base font-bold">Pengaturan Stempel Resmi Sekolah</h3>
              <p className="text-[11px] text-blue-100">
                Menu Khusus Bendahara · Simpan permanen ke Google Drive (ADMINISTRASI) &amp; atur tata letak cetak/PDF
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-blue-100 hover:bg-white/10 hover:text-white"
            aria-label="Tutup modal stempel"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6">
          <input
            ref={fileInputRef}
            type="file"
            accept=".png,.jpg,.jpeg,image/png,image/jpeg"
            onChange={handleSelectFile}
            className="hidden"
          />

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Left Column: Upload & Storage Status */}
            <div className="space-y-4">
              <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wide text-[#102A56] dark:text-slate-100">
                      1. Unggah &amp; Ganti Gambar Stempel
                    </h4>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Format PNG transparan (disarankan), JPG, atau JPEG · Maks. 2 MB
                    </p>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={stampActive}
                      onChange={(e) => setStampActive(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-[#2563EB]"
                    />
                    <span>{stampActive ? 'Aktif di Dokumen' : 'Nonaktif'}</span>
                  </label>
                </div>

                {/* Staged or Saved Image Card */}
                <div className="mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed border-[#BFDBFE] bg-white p-5 text-center dark:border-slate-700 dark:bg-slate-900">
                  {previewStampSrc ? (
                    <>
                      <div className="relative flex h-32 w-44 items-center justify-center rounded-lg bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] [background-size:10px_10px] p-2 dark:bg-slate-950">
                        <img
                          src={previewStampSrc}
                          alt="Pratinjau Stempel Resmi Sekolah"
                          className="max-h-28 max-w-40 aspect-square object-contain mix-blend-multiply dark:mix-blend-normal"
                        />
                        {stagedDataUrl && (
                          <span className="absolute right-1.5 top-1.5 rounded-md bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white shadow-xs">
                            Belum Disimpan
                          </span>
                        )}
                      </div>
                      <p className="mt-2.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                        {stagedFileName
                          ? `File baru dipilih: ${stagedFileName}`
                          : savedAssets.officialStampDriveFileName || 'Stempel Resmi Sekolah Aktif'}
                      </p>
                    </>
                  ) : (
                    <div className="py-4 text-slate-400">
                      <ImagePlus className="mx-auto h-10 w-10 text-slate-300 dark:text-slate-600" />
                      <p className="mt-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Belum ada stempel resmi sekolah tersimpan
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        Klik tombol di bawah untuk mengunggah gambar stempel PNG/JPG/JPEG.
                      </p>
                    </div>
                  )}

                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={savingImage || deleting}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2 text-xs font-semibold text-[#102A56] hover:bg-[#DBEAFE] disabled:opacity-50"
                    >
                      <Upload className="h-3.5 w-3.5 text-[#2563EB]" />
                      <span>
                        {previewStampSrc ? 'Ganti Gambar Stempel' : 'Pilih Gambar Stempel'}
                      </span>
                    </button>

                    {stagedDataUrl && (
                      <>
                        <button
                          type="button"
                          onClick={handleSaveUploadedStamp}
                          disabled={savingImage}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-50"
                        >
                          <Save className="h-3.5 w-3.5" />
                          <span>
                            {savingImage ? 'Menyimpan...' : 'Simpan Stempel Permanen'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setStagedDataUrl(null);
                            setStagedFileName(null);
                          }}
                          disabled={savingImage}
                          className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
                        >
                          Batal Pilih
                        </button>
                      </>
                    )}

                    {!stagedDataUrl && savedStampData && !confirmDelete && (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(true)}
                        disabled={deleting}
                        className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Hapus</span>
                      </button>
                    )}

                    {confirmDelete && (
                      <div className="flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-2.5 py-1.5">
                        <span className="text-[11px] font-semibold text-red-700">
                          Hapus stempel?
                        </span>
                        <button
                          type="button"
                          onClick={handleDeleteStamp}
                          disabled={deleting}
                          className="rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                        >
                          {deleting ? '...' : 'Ya, Hapus'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(false)}
                          className="rounded-lg bg-white px-2 py-1 text-[11px] font-semibold text-slate-600"
                        >
                          Batal
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Google Drive Permanent Archival Status */}
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <Cloud
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        savedAssets.officialStampDriveFileId
                          ? 'text-emerald-600'
                          : 'text-amber-500'
                      }`}
                    />
                    <div>
                      <p className="text-xs font-bold text-[#102A56] dark:text-slate-100">
                        Penyimpanan Permanen Google Drive (Folder ADMINISTRASI)
                      </p>
                      {savedAssets.officialStampDriveFileId ? (
                        <div className="mt-1 space-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                          <p className="flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>
                              Terarsip di folder{' '}
                              {savedAssets.officialStampDriveFolderName || 'ADMINISTRASI'}
                            </span>
                          </p>
                          <p className="font-mono text-[10px] text-slate-500 break-all">
                            {savedAssets.officialStampDriveFileName}
                          </p>
                          <p className="text-[10px] text-slate-400">
                            Diunggah: {formatDriveTimestamp(savedAssets.officialStampUploadedAt)}
                            {savedAssets.officialStampUploadedBy
                              ? ` · oleh ${savedAssets.officialStampUploadedBy}`
                              : ''}
                          </p>
                        </div>
                      ) : savedStampData ? (
                        <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                          Stempel sudah tersimpan aman di database aplikasi, namun belum tersinkron ke folder Google Drive ADMINISTRASI.
                        </p>
                      ) : (
                        <p className="mt-1 text-[11px] text-slate-500">
                          Saat stempel disimpan, salinan file otomatis diarsipkan permanen ke folder ADMINISTRASI di Google Drive sekolah.
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {savedStampData && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {savedAssets.officialStampDriveUrl && (
                      <a
                        href={savedAssets.officialStampDriveUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-1.5 text-[11px] font-semibold text-[#102A56] hover:bg-[#DBEAFE]"
                      >
                        <ExternalLink className="h-3.5 w-3.5 text-[#2563EB]" />
                        <span>Buka di Google Drive</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={handleSyncToDrive}
                      disabled={syncingDrive}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${syncingDrive ? 'animate-spin' : ''}`}
                      />
                      <span>
                        {syncingDrive
                          ? 'Menyinkronkan...'
                          : savedAssets.officialStampDriveFileId
                            ? 'Perbarui Arsip Drive'
                            : 'Sinkronkan ke Google Drive'}
                      </span>
                    </button>
                  </div>
                )}
              </div>

              {/* Document Usage Rules */}
              <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF]/60 p-3.5 text-[11px] text-[#102A56] dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-100">
                <div className="flex items-start gap-2">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#2563EB]" />
                  <div>
                    <p className="font-bold">Aturan Penerapan Stempel pada Dokumen</p>
                    <p className="mt-1 text-slate-600 dark:text-slate-300">
                      Otomatis tampil pada dokumen resmi: Rincian Biaya Pendidikan &amp; Seragam, Pembelian Seragam, Kuitansi Pembayaran, Rekap Pembayaran, Laporan Resmi, dan Dokumen TPA.
                    </p>
                    <p className="mt-1 font-medium text-slate-700 dark:text-slate-200">
                      Tidak ditampilkan pada dokumen non-resmi: Cetak/PDF Uji Coba Simulasi Pembayaran dan Formulir Biodata Pendaftaran.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Right Column: Interactive Print/PDF Position & Size Preview */}
            <div className="space-y-4">
              <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <SlidersHorizontal className="h-4 w-4 text-[#2563EB]" />
                    <h4 className="text-xs font-bold uppercase tracking-wide text-[#102A56] dark:text-slate-100">
                      2. Pratinjau Posisi &amp; Ukuran Cetak
                    </h4>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStampConfig({ ...DEFAULT_STAMP_PLACEMENT })}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Reset Standar</span>
                  </button>
                </div>

                {/* Simulated Paper Signature Block */}
                <div className="mt-3 rounded-xl border border-slate-300 bg-white p-4 shadow-2xs">
                  <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Pratinjau Skala Dokumen Cetak / PDF (Blok Tanda Tangan Bendahara)
                  </p>
                  <div className="grid grid-cols-2 gap-4 rounded-lg border border-slate-200 p-3 text-center text-[11px] text-slate-800">
                    {/* Left Col: Parent */}
                    <div className="flex flex-col items-center justify-between pt-4">
                      <p className="text-slate-600">Orang Tua / Wali Calon Murid,</p>
                      <div className="h-[58px]" />
                      <div>
                        <p className="font-bold underline">( Orang Tua / Wali )</p>
                        <p className="text-[10px] text-slate-400">&nbsp;</p>
                      </div>
                    </div>

                    {/* Right Col: Treasurer + Stamp */}
                    <div className="flex flex-col items-center justify-between">
                      <div>
                        <p className="text-slate-600">Metro, {todayFormatted}</p>
                        <p className="font-bold text-[#102A56]">Bendahara SPMB,</p>
                      </div>

                      <div
                        className="relative mx-auto my-1 flex w-[180px] items-center justify-center border border-dashed border-slate-200 bg-slate-50/40"
                        style={{ height: `${previewStyle.spaceHeightPx}px` }}
                      >
                        {previewStampSrc && stampActive ? (
                          <img
                            src={previewStampSrc}
                            alt="Stempel Sekolah"
                            style={{
                              position: 'absolute',
                              left: `${previewStyle.leftPx}px`,
                              top: `${previewStyle.topPx}px`,
                              width: `${previewStyle.sizePx}px`,
                              height: `${previewStyle.sizePx}px`,
                              opacity: previewStyle.opacity,
                            }}
                            className="pointer-events-none aspect-square object-contain mix-blend-multiply"
                          />
                        ) : (
                          <span className="text-[9px] text-slate-400">
                            {previewStampSrc ? 'Stempel dinonaktifkan' : 'Area Stempel'}
                          </span>
                        )}

                        {savedTreasurerSig ? (
                          <img
                            src={savedTreasurerSig}
                            alt="TTD Bendahara"
                            style={
                              previewStampSrc && stampActive && previewStyle.sigOffsetLeftPx > 0
                                ? { marginLeft: `${previewStyle.sigOffsetLeftPx}px` }
                                : undefined
                            }
                            className="relative z-10 max-h-16 max-w-[165px] object-contain mix-blend-multiply"
                          />
                        ) : (
                          <span className="relative z-10 text-[9px] italic text-slate-400">
                            (Area TTD Bendahara)
                          </span>
                        )}
                      </div>

                      <div>
                        <p className="font-bold underline">
                          {settings?.treasurerName || 'Bendahara Sekolah'}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          NIY: {settings?.treasurerNiy || '-'}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Preset Buttons */}
                <div className="mt-4">
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    Posisi Awal Stempel
                  </label>
                  <div className="mt-1.5 grid grid-cols-3 gap-2">
                    {(
                      [
                        ['LEFT_OVERLAP', 'Kiri (Standar)'],
                        ['CENTER_OVERLAP', 'Tengah TTD'],
                        ['RIGHT_OVERLAP', 'Kanan TTD'],
                      ] as Array<[StampPositionPreset, string]>
                    ).map(([presetKey, label]) => (
                      <button
                        key={presetKey}
                        type="button"
                        onClick={() =>
                          setStampConfig((prev) => ({
                            ...prev,
                            positionPreset: presetKey,
                            offsetXMm: 0,
                          }))
                        }
                        className={`rounded-xl border px-2.5 py-2 text-[11px] font-semibold transition-colors ${
                          stampConfig.positionPreset === presetKey
                            ? 'border-[#2563EB] bg-[#EFF6FF] text-[#102A56] dark:bg-blue-950 dark:text-blue-100'
                            : 'border-[#E2E8F0] bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Sliders */}
                <div className="mt-4 space-y-3">
                  <div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        Ukuran Stempel
                      </span>
                      <span className="font-mono font-bold tabular-nums text-[#102A56] dark:text-blue-300">
                        {stampConfig.sizeMm} mm
                      </span>
                    </div>
                    <input
                      type="range"
                      min={STAMP_MIN_SIZE_MM}
                      max={STAMP_MAX_SIZE_MM}
                      step={1}
                      value={stampConfig.sizeMm}
                      onChange={(e) =>
                        setStampConfig((prev) => ({
                          ...prev,
                          sizeMm: Number(e.target.value),
                        }))
                      }
                      className="mt-1 w-full accent-[#2563EB]"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        Geser Horizontal (Kiri / Kanan)
                      </span>
                      <span className="font-mono font-bold tabular-nums text-[#102A56] dark:text-blue-300">
                        {stampConfig.offsetXMm > 0
                          ? `+${stampConfig.offsetXMm}`
                          : stampConfig.offsetXMm}{' '}
                        mm
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-15}
                      max={25}
                      step={1}
                      value={stampConfig.offsetXMm}
                      onChange={(e) =>
                        setStampConfig((prev) => ({
                          ...prev,
                          offsetXMm: Number(e.target.value),
                        }))
                      }
                      className="mt-1 w-full accent-[#2563EB]"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        Geser Vertikal (Atas / Bawah)
                      </span>
                      <span className="font-mono font-bold tabular-nums text-[#102A56] dark:text-blue-300">
                        {stampConfig.offsetYMm > 0
                          ? `+${stampConfig.offsetYMm}`
                          : stampConfig.offsetYMm}{' '}
                        mm
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-10}
                      max={10}
                      step={1}
                      value={stampConfig.offsetYMm}
                      onChange={(e) =>
                        setStampConfig((prev) => ({
                          ...prev,
                          offsetYMm: Number(e.target.value),
                        }))
                      }
                      className="mt-1 w-full accent-[#2563EB]"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        Transparansi (Opasitas Tinta Stempel)
                      </span>
                      <span className="font-mono font-bold tabular-nums text-[#102A56] dark:text-blue-300">
                        {Math.round(stampConfig.opacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={Math.round(STAMP_MIN_OPACITY * 100)}
                      max={Math.round(STAMP_MAX_OPACITY * 100)}
                      step={5}
                      value={Math.round(stampConfig.opacity * 100)}
                      onChange={(e) =>
                        setStampConfig((prev) => ({
                          ...prev,
                          opacity: Number(e.target.value) / 100,
                        }))
                      }
                      className="mt-1 w-full accent-[#2563EB]"
                    />
                  </div>
                </div>

                {/* Save Placement Settings Button */}
                {!stagedDataUrl && (
                  <div className="mt-4 flex justify-end">
                    <button
                      type="button"
                      onClick={handleSavePlacementSettings}
                      disabled={savingConfig || !configOrActiveChanged}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-40"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>
                        {savingConfig
                          ? 'Menyimpan...'
                          : 'Simpan Pengaturan Posisi & Ukuran'}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[#E2E8F0] bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-slate-950/70">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {stagedDataUrl
              ? 'Klik "Simpan Stempel Permanen" untuk menyimpan gambar stempel baru beserta posisi di atas.'
              : 'Perubahan yang sudah disimpan tetap aktif walaupun halaman dimuat ulang.'}
          </p>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[#E2E8F0] bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
