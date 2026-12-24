import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  FileText,
  FolderOpen,
  Loader2,
  ShieldAlert,
  X,
} from 'lucide-react';

import { useMobileBackGuard } from '../hooks/useMobileBackGuard.ts';
import type { ApplicantDetail } from '../lib/api.ts';

import {
  DEFAULT_DOCS_TEMPLATES,
  WORKSPACE_SUBFOLDERS,
  type GoogleDocsTemplateType,
  type WorkspaceFolderKey,
} from '../lib/googleWorkspaceTypes.ts';

import {
  fetchWorkspaceStatus,
  generateWorkspaceGoogleDoc,
} from '../lib/workspaceClient.ts';

import { ConfirmDialog } from './ConfirmDialog.tsx';

type ToastFn = (
  type: 'success' | 'error' | 'warning' | 'info',
  title: string,
  description?: string,
) => void;

// ---------------------------------------------------------------------------
// 1. GOOGLE DOCS GENERATOR MODAL
// ---------------------------------------------------------------------------

export interface GoogleDocsGeneratorModalProps {
  open: boolean;
  onClose: () => void;
  defaultTemplateType?: GoogleDocsTemplateType;
  applicant?: Pick<ApplicantDetail, 'id' | 'registrationNumber' | 'fullName'> | null;
  academicYearId?: number | null;
  defaultBody?: string;
  onToast: ToastFn;
  onCreated?: (res: { documentId: string; documentUrl: string; title: string }) => void;
}

export const GoogleDocsGeneratorModal: React.FC<GoogleDocsGeneratorModalProps> = ({
  open,
  onClose,
  defaultTemplateType = 'SURAT_PEMBERITAHUAN',
  applicant = null,
  academicYearId = null,
  defaultBody = '',
  onToast,
  onCreated,
}) => {
  const [serverConnected, setServerConnected] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [statusErrorMsg, setStatusErrorMsg] = useState<string | null>(null);
  const [templateType, setTemplateType] =
    useState<GoogleDocsTemplateType>(defaultTemplateType);
  const [customTitle, setCustomTitle] = useState('');
  const [docNumber, setDocNumber] = useState('');
  const [customBody, setCustomBody] = useState(defaultBody);
  const [targetFolder, setTargetFolder] = useState<WorkspaceFolderKey>('laporan');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [createdDoc, setCreatedDoc] = useState<{
    documentId: string;
    documentUrl: string;
    title: string;
    folderName: string;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setCheckingStatus(true);
    fetchWorkspaceStatus()
      .then((res) => {
        if (!active) return;
        const connected = Boolean(
          res.settings.isConnected && res.settings.hasRefreshToken,
        );
        setServerConnected(connected);
        setStatusErrorMsg(res.settings.tokenErrorMessage || null);
      })
      .catch(() => {
        if (!active) return;
        setServerConnected(false);
      })
      .finally(() => {
        if (active) setCheckingStatus(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setTemplateType(defaultTemplateType);
    setCustomBody(defaultBody || '');
    setCustomTitle('');
    setDocNumber('');
    setCreatedDoc(null);
    const tpl = DEFAULT_DOCS_TEMPLATES.find((t) => t.type === defaultTemplateType);
    if (tpl) setTargetFolder(tpl.targetFolder);
  }, [open, defaultTemplateType, defaultBody]);

  useMobileBackGuard(open, () => {
    if (!submitting) onClose();
  }, 460);

  if (!open) return null;

  const selectedTpl =
    DEFAULT_DOCS_TEMPLATES.find((t) => t.type === templateType) ||
    DEFAULT_DOCS_TEMPLATES[0];

  const handleCreateDoc = async () => {
    setSubmitting(true);
    try {
      const res = await generateWorkspaceGoogleDoc({
        templateType,
        academicYearId,
        applicantId: applicant?.id ?? null,
        customTitle: customTitle.trim() || undefined,
        docNumber: docNumber.trim() || undefined,
        customBody: customBody.trim() || undefined,
        targetFolder,
      });
      setConfirmOpen(false);
      setCreatedDoc(res);
      onToast(
        'success',
        'Google Docs Berhasil Dibuat',
        `"${res.title}" disimpan ke folder ${res.folderName}.`,
      );
      onCreated?.(res);
    } catch (err) {
      onToast(
        'error',
        'Gagal Membuat Google Docs',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#102A56]/55 p-3 sm:p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-3 bg-gradient-to-r from-[#102A56] to-[#2563EB] px-5 py-4 text-white">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15">
              <FileText className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h3 className="truncate text-base font-bold">
                Buat Dokumen Resmi di Google Docs
              </h3>
              <p className="truncate text-xs text-[#DBEAFE]">
                {applicant
                  ? `${applicant.registrationNumber} · ${applicant.fullName}`
                  : 'Dokumen Kolektif / Berita Acara / Laporan SPMB'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/25"
            aria-label="Tutup jendela Google Docs"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {!checkingStatus && !serverConnected && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950/40">
              <div className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
                <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
                <div>
                  <p className="font-bold">Koneksi Google Workspace Sekolah Belum Aktif</p>
                  <p className="mt-0.5">
                    {statusErrorMsg ||
                      'Administrator perlu menghubungkan akun Google sekolah satu kali melalui menu Pengaturan → Integrasi Google Workspace agar seluruh petugas dapat membuat dokumen Google Docs.'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {createdDoc ? (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 space-y-3 dark:border-emerald-900 dark:bg-emerald-950/40">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="h-6 w-6 text-emerald-600 shrink-0" />
                <div className="space-y-1">
                  <h4 className="text-sm font-bold text-emerald-900 dark:text-emerald-200">
                    Dokumen Google Docs Siap Diedit & Dicetak
                  </h4>
                  <p className="text-xs text-emerald-800 dark:text-emerald-300">
                    Judul: <strong>{createdDoc.title}</strong>
                  </p>
                  <p className="text-xs text-emerald-700 dark:text-emerald-400">
                    Lokasi Drive: Folder privat <strong>{createdDoc.folderName}</strong>
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <a
                  href={createdDoc.documentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Buka di Google Docs</span>
                </a>
                <button
                  type="button"
                  onClick={() => setCreatedDoc(null)}
                  className="rounded-xl border border-emerald-300 bg-white px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                >
                  Buat Dokumen Lain
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Jenis Dokumen Resmi
                  </label>
                  <select
                    value={templateType}
                    onChange={(e) => {
                      const next = e.target.value as GoogleDocsTemplateType;
                      setTemplateType(next);
                      const matched = DEFAULT_DOCS_TEMPLATES.find((t) => t.type === next);
                      if (matched) setTargetFolder(matched.targetFolder);
                    }}
                    className="w-full rounded-xl border border-[#CBD5E1] bg-slate-50 px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800"
                  >
                    {DEFAULT_DOCS_TEMPLATES.map((t) => (
                      <option key={t.type} value={t.type}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Folder Tujuan Google Drive
                  </label>
                  <select
                    value={targetFolder}
                    onChange={(e) => setTargetFolder(e.target.value as WorkspaceFolderKey)}
                    className="w-full rounded-xl border border-[#CBD5E1] bg-slate-50 px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800"
                  >
                    {WORKSPACE_SUBFOLDERS.map((f) => (
                      <option key={f.key} value={f.key}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Nomor Surat / Dokumen (Opsional)
                  </label>
                  <input
                    type="text"
                    value={docNumber}
                    onChange={(e) => setDocNumber(e.target.value)}
                    placeholder="Contoh: 421.2/SPMB-XAV/2027"
                    className="w-full rounded-xl border border-[#CBD5E1] bg-slate-50 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Judul File di Google Docs (Opsional)
                  </label>
                  <input
                    type="text"
                    value={customTitle}
                    onChange={(e) => setCustomTitle(e.target.value)}
                    placeholder="Otomatis dari template jika dikosongkan"
                    className="w-full rounded-xl border border-[#CBD5E1] bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Catatan / Isi Tambahan Dokumen (Opsional)
                </label>
                <textarea
                  rows={3}
                  value={customBody}
                  onChange={(e) => setCustomBody(e.target.value)}
                  placeholder="Tambahkan paragraf khusus, jadwal daftar ulang, atau poin keputusan rapat..."
                  className="w-full rounded-xl border border-[#CBD5E1] bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-xs space-y-1.5 dark:border-slate-700 dark:bg-slate-800/50">
                <div className="flex items-center gap-2 font-bold text-[#102A56] dark:text-blue-300">
                  <FolderOpen className="h-4 w-4 text-[#2563EB]" />
                  <span>Ringkasan Struktur Dokumen ({selectedTpl.label})</span>
                </div>
                <p className="text-slate-600 dark:text-slate-300">
                  • Kop surat resmi sekolah + judul + tabel/rincian otomatis dari database SPMB.
                </p>
                <p className="text-slate-600 dark:text-slate-300">
                  • Blok tanda tangan Kepala Sekolah & Sekretaris/Bendahara lengkap dengan NIY aktif.
                </p>
                <p className="text-[11px] text-slate-500">
                  Catatan: Gambar tanda tangan & stempel digital tetap tersemat penuh pada ekspor PDF aplikasi, sedangkan Google Docs ditujukan untuk penyuntingan & kolaborasi dokumen resmi.
                </p>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-[#E2E8F0] bg-slate-50 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[#E2E8F0] bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            Tutup
          </button>
          {!createdDoc && (
            <button
              type="button"
              disabled={!serverConnected || checkingStatus || submitting}
              onClick={() => setConfirmOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2 text-xs font-bold text-white hover:opacity-95 disabled:opacity-50"
            >
              {(submitting || checkingStatus) && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <FileText className="h-3.5 w-3.5" />
              <span>Buat Dokumen Google Docs</span>
            </button>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Buat Dokumen di Google Docs?"
        message={`Dokumen "${selectedTpl.label}" akan dibuat di akun Google Sekolah dan disimpan privat di folder Drive "${WORKSPACE_SUBFOLDERS.find((f) => f.key === targetFolder)?.name || targetFolder}".`}
        confirmLabel="Ya, Buat Google Docs"
        danger={false}
        loading={submitting}
        onConfirm={handleCreateDoc}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
};

