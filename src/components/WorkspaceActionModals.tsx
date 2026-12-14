import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Eye,
  FileText,
  FolderOpen,
  Loader2,
  Mail,
  Paperclip,
  Send,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { useMobileBackGuard } from '../hooks/useMobileBackGuard.ts';
import type { ApplicantDetail, ApplicantListItem } from '../lib/api.ts';
import {
  connectGoogleWorkspacePopup,
  subscribeWorkspaceAuth,
  type WorkspaceSessionState,
} from '../lib/googleWorkspaceAuth.ts';
import {
  DEFAULT_DOCS_TEMPLATES,
  DEFAULT_GMAIL_TEMPLATES,
  WORKSPACE_SUBFOLDERS,
  type GmailTemplateCategory,
  type GoogleDocsTemplateType,
  type WorkspaceFolderKey,
} from '../lib/googleWorkspaceTypes.ts';
import {
  connectWorkspaceAccountOnServer,
  generateWorkspaceGoogleDoc,
  previewWorkspaceGmail,
  sendWorkspaceGmail,
} from '../lib/workspaceClient.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

type ToastFn = (
  type: 'success' | 'error' | 'warning' | 'info',
  title: string,
  description?: string,
) => void;

const GoogleSignInOfficialButton: React.FC<{
  label: string;
  loading?: boolean;
  onClick: () => void;
}> = ({ label, loading, onClick }) => (
  <button
    type="button"
    disabled={loading}
    onClick={onClick}
    className="gsi-material-button"
  >
    <div className="gsi-material-button-state" />
    <div className="gsi-material-button-content-wrapper">
      <div className="gsi-material-button-icon">
        <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">
          <path
            fill="#EA4335"
            d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
          />
          <path
            fill="#4285F4"
            d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
          />
          <path
            fill="#FBBC05"
            d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
          />
          <path
            fill="#34A853"
            d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
          />
          <path fill="none" d="M0 0h48v48H0z" />
        </svg>
      </div>
      <span className="gsi-material-button-contents">
        {loading ? 'Menghubungkan Google...' : label}
      </span>
    </div>
  </button>
);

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
  const [wsAuth, setWsAuth] = useState<WorkspaceSessionState>({
    hasToken: false,
    email: null,
    displayName: null,
  });
  const [templateType, setTemplateType] =
    useState<GoogleDocsTemplateType>(defaultTemplateType);
  const [customTitle, setCustomTitle] = useState('');
  const [docNumber, setDocNumber] = useState('');
  const [customBody, setCustomBody] = useState(defaultBody);
  const [targetFolder, setTargetFolder] = useState<WorkspaceFolderKey>('laporan');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [authorizing, setAuthorizing] = useState(false);
  const [createdDoc, setCreatedDoc] = useState<{
    documentId: string;
    documentUrl: string;
    title: string;
    folderName: string;
  } | null>(null);

  useEffect(() => subscribeWorkspaceAuth(setWsAuth), []);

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

  const handleAuthorizeGoogle = async () => {
    setAuthorizing(true);
    try {
      await connectGoogleWorkspacePopup();
      await connectWorkspaceAccountOnServer();
      onToast(
        'success',
        'Google Workspace Terhubung',
        'Sesi Google Docs & Drive siap digunakan.',
      );
    } catch (err) {
      onToast(
        'error',
        'Otorisasi Google Gagal',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setAuthorizing(false);
    }
  };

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
          {!wsAuth.hasToken && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-3 dark:border-amber-900 dark:bg-amber-950/40">
              <div className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
                <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
                <div>
                  <p className="font-bold">Perlu Otorisasi Google Workspace di Sesi Ini</p>
                  <p className="mt-0.5">
                    Klik tombol Google di bawah ini untuk memberikan izin pembuatan Google Docs dan penyimpanan ke folder Google Drive sekolah.
                  </p>
                </div>
              </div>
              <GoogleSignInOfficialButton
                label="Hubungkan Akun Google Sekolah"
                loading={authorizing}
                onClick={handleAuthorizeGoogle}
              />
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
              disabled={!wsAuth.hasToken || submitting}
              onClick={() => setConfirmOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2 text-xs font-bold text-white hover:opacity-95 disabled:opacity-50"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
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

// ---------------------------------------------------------------------------
// 2. GMAIL COMPOSE & PREVIEW MODAL
// ---------------------------------------------------------------------------

export interface GmailComposeModalProps {
  open: boolean;
  onClose: () => void;
  defaultCategory?: GmailTemplateCategory;
  applicantId?: number | null;
  applicantName?: string | null;
  registrationNumber?: string | null;
  academicYearId?: number | null;
  applicantsList?: ApplicantListItem[];
  defaultNotes?: string;
  onToast: ToastFn;
  onSent?: () => void;
}

export const GmailComposeModal: React.FC<GmailComposeModalProps> = ({
  open,
  onClose,
  defaultCategory = 'PENDAFTARAN_BERHASIL',
  applicantId: initialApplicantId = null,
  applicantName: initialApplicantName = null,
  registrationNumber: initialRegNumber = null,
  academicYearId = null,
  applicantsList,
  defaultNotes = '',
  onToast,
  onSent,
}) => {
  const [wsAuth, setWsAuth] = useState<WorkspaceSessionState>({
    hasToken: false,
    email: null,
    displayName: null,
  });
  const [category, setCategory] = useState<GmailTemplateCategory>(defaultCategory);
  const [selectedApplicantId, setSelectedApplicantId] = useState<number | null>(
    initialApplicantId,
  );
  const [toEmail, setToEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [bodyText, setBodyText] = useState('');
  const [extraNotes, setExtraNotes] = useState(defaultNotes);
  const [previewMode, setPreviewMode] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [attachment, setAttachment] = useState<{
    fileName: string;
    mimeType: string;
    base64Content: string;
  } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [authorizing, setAuthorizing] = useState(false);
  const [activeRegNo, setActiveRegNo] = useState<string | null>(initialRegNumber);
  const [activeApplicantName, setActiveApplicantName] = useState<string | null>(
    initialApplicantName,
  );

  useEffect(() => subscribeWorkspaceAuth(setWsAuth), []);

  useEffect(() => {
    if (!open) return;
    setCategory(defaultCategory);
    setSelectedApplicantId(initialApplicantId);
    setExtraNotes(defaultNotes || '');
    setAttachment(null);
    setPreviewMode(false);
    setActiveRegNo(initialRegNumber);
    setActiveApplicantName(initialApplicantName);
  }, [
    open,
    defaultCategory,
    initialApplicantId,
    initialRegNumber,
    initialApplicantName,
    defaultNotes,
  ]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoadingPreview(true);
    previewWorkspaceGmail({
      category,
      applicantId: selectedApplicantId,
      academicYearId,
      extraNotes: extraNotes.trim() || undefined,
    })
      .then((res) => {
        if (!active) return;
        setSubject(res.subject);
        setBodyText(res.body);
        if (res.savedEmail && !toEmail) {
          setToEmail(res.savedEmail);
        } else if (res.savedEmail) {
          setToEmail(res.savedEmail);
        }
        if (res.registrationNumber) setActiveRegNo(res.registrationNumber);
        if (res.applicantName) setActiveApplicantName(res.applicantName);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingPreview(false);
      });
    return () => {
      active = false;
    };
  }, [open, category, selectedApplicantId, academicYearId]);

  useMobileBackGuard(open, () => {
    if (!sending) onClose();
  }, 470);

  if (!open) return null;

  const handleAuthorizeGoogle = async () => {
    setAuthorizing(true);
    try {
      await connectGoogleWorkspacePopup();
      await connectWorkspaceAccountOnServer();
      onToast('success', 'Gmail Terhubung', 'Sesi Gmail siap mengirim email resmi.');
    } catch (err) {
      onToast(
        'error',
        'Otorisasi Gmail Gagal',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setAuthorizing(false);
    }
  };

  const handleFileAttachment = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      onToast('warning', 'Lampiran Terlalu Besar', 'Maksimal ukuran lampiran Gmail adalah 5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAttachment({
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          base64Content: reader.result,
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleApplyNotes = async () => {
    setLoadingPreview(true);
    try {
      const res = await previewWorkspaceGmail({
        category,
        applicantId: selectedApplicantId,
        academicYearId,
        extraNotes: extraNotes.trim() || undefined,
      });
      setSubject(res.subject);
      setBodyText(res.body);
    } catch {
      // ignore
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleRequestSend = () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail.trim())) {
      onToast(
        'warning',
        'Email Penerima Tidak Valid',
        'Masukkan alamat email tujuan yang valid (contoh: orangtua@gmail.com).',
      );
      return;
    }
    if (!subject.trim() || !bodyText.trim()) {
      onToast('warning', 'Isi Email Kosong', 'Subjek dan isi email wajib diisi.');
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmSend = async () => {
    setSending(true);
    try {
      const res = await sendWorkspaceGmail({
        toEmail: toEmail.trim(),
        subject: subject.trim(),
        bodyText: bodyText.trim(),
        category,
        applicantId: selectedApplicantId,
        registrationNumber: activeRegNo,
        attachment,
      });
      setConfirmOpen(false);
      onToast(
        'success',
        'Email Terkirim via Gmail',
        `Email berhasil dikirim ke ${res.toEmail}.`,
      );
      onSent?.();
      onClose();
    } catch (err) {
      onToast(
        'error',
        'Gagal Mengirim Email',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#102A56]/55 p-3 sm:p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-3 bg-gradient-to-r from-[#102A56] to-[#2563EB] px-5 py-4 text-white">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15">
              <Mail className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h3 className="truncate text-base font-bold">
                Kirim Email Resmi via Gmail Sekolah
              </h3>
              <p className="truncate text-xs text-[#DBEAFE]">
                {activeApplicantName
                  ? `${activeRegNo || ''} · ${activeApplicantName}`
                  : wsAuth.email
                    ? `Pengirim: ${wsAuth.email}`
                    : 'Notifikasi Orang Tua, Hasil Seleksi, & Laporan Panitia'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/25"
            aria-label="Tutup jendela kirim Gmail"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {!wsAuth.hasToken && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-3 dark:border-amber-900 dark:bg-amber-950/40">
              <div className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
                <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
                <div>
                  <p className="font-bold">Perlu Otorisasi Akun Gmail Sekolah</p>
                  <p className="mt-0.5">
                    Masuk menggunakan akun Google sekolah untuk mengirim email resmi langsung melalui Gmail API.
                  </p>
                </div>
              </div>
              <GoogleSignInOfficialButton
                label="Hubungkan Akun Gmail Sekolah"
                loading={authorizing}
                onClick={handleAuthorizeGoogle}
              />
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Kategori Template Email
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as GmailTemplateCategory)}
                className="w-full rounded-xl border border-[#CBD5E1] bg-slate-50 px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800"
              >
                {DEFAULT_GMAIL_TEMPLATES.map((t) => (
                  <option key={t.category} value={t.category}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            {applicantsList && applicantsList.length > 0 ? (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Data Calon Murid (Opsional untuk Isi Otomatis)
                </label>
                <select
                  value={selectedApplicantId ?? ''}
                  onChange={(e) =>
                    setSelectedApplicantId(e.target.value ? Number(e.target.value) : null)
                  }
                  className="w-full rounded-xl border border-[#CBD5E1] bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="">-- Tanpa Calon Murid / Umum --</option>
                  {applicantsList.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.registrationNumber} — {a.fullName}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Email Tujuan (Orang Tua / Wali / Penerima)
                </label>
                <input
                  type="email"
                  value={toEmail}
                  onChange={(e) => setToEmail(e.target.value)}
                  placeholder="nama.orangtua@gmail.com"
                  className="w-full rounded-xl border border-[#CBD5E1] bg-slate-50 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
            )}
          </div>

          {applicantsList && applicantsList.length > 0 && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Email Tujuan (Orang Tua / Wali / Panitia / Penerima)
              </label>
              <input
                type="email"
                value={toEmail}
                onChange={(e) => setToEmail(e.target.value)}
                placeholder="nama.orangtua@gmail.com"
                className="w-full rounded-xl border border-[#CBD5E1] bg-slate-50 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
          )}

          {(category === 'INFORMASI_ADMIN' || category === 'KIRIM_LAPORAN') && (
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={extraNotes}
                onChange={(e) => setExtraNotes(e.target.value)}
                placeholder="Isi catatan tambahan yang disisipkan ke template..."
                className="flex-1 rounded-xl border border-[#CBD5E1] bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
              <button
                type="button"
                onClick={handleApplyNotes}
                className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-xs font-semibold text-[#102A56] hover:bg-[#DBEAFE]"
              >
                Terapkan Catatan
              </button>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2 dark:border-slate-800">
            <span className="text-xs font-bold text-[#102A56] dark:text-slate-200">
              {loadingPreview ? 'Menyusun template email...' : 'Konten Email'}
            </span>
            <button
              type="button"
              onClick={() => setPreviewMode((p) => !p)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-slate-50 px-3 py-1 text-xs font-semibold text-[#102A56] hover:bg-[#DBEAFE]/40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Eye className="h-3.5 w-3.5 text-[#2563EB]" />
              <span>{previewMode ? 'Kembali ke Editor' : 'Lihat Pratinjau Tampilan Email'}</span>
            </button>
          </div>

          {previewMode ? (
            <div className="rounded-xl border border-[#E2E8F0] overflow-hidden bg-white dark:border-slate-700 dark:bg-slate-950">
              <div className="bg-[#102A56] px-5 py-3.5 text-white">
                <p className="text-[11px] uppercase tracking-wider text-[#DBEAFE]">
                  Pratinjau Email Terkirim ke: {toEmail || '(belum diisi)'}
                </p>
                <p className="mt-1 text-sm font-bold">{subject || '(Tanpa Subjek)'}</p>
              </div>
              <div className="p-5 text-xs leading-relaxed whitespace-pre-wrap text-slate-800 dark:text-slate-200">
                {bodyText}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Subjek Email
                </label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full rounded-xl border border-[#CBD5E1] bg-slate-50 px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Isi Pesan Email
                </label>
                <textarea
                  rows={8}
                  value={bodyText}
                  onChange={(e) => setBodyText(e.target.value)}
                  className="w-full rounded-xl border border-[#CBD5E1] bg-slate-50 px-3 py-2.5 text-xs leading-relaxed dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
            </div>
          )}

          {/* Optional Attachment */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-[#CBD5E1] bg-slate-50 px-3.5 py-2.5 dark:border-slate-700 dark:bg-slate-800/50">
            <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <Paperclip className="h-4 w-4 text-[#2563EB]" />
              <span>
                {attachment
                  ? `Lampiran: ${attachment.fileName}`
                  : 'Lampiran file opsional (PDF/JPG/DOCX, maks. 5 MB)'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {attachment && (
                <button
                  type="button"
                  onClick={() => setAttachment(null)}
                  className="inline-flex items-center gap-1 rounded-lg bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>Hapus</span>
                </button>
              )}
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#DBEAFE] px-3 py-1 text-[11px] font-semibold text-[#102A56] hover:bg-[#BFDBFE]">
                <span>{attachment ? 'Ganti Lampiran' : 'Lampirkan File'}</span>
                <input
                  type="file"
                  className="hidden"
                  onChange={(e) => handleFileAttachment(e.target.files?.[0])}
                />
              </label>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-[#E2E8F0] bg-slate-50 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[#E2E8F0] bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={!wsAuth.hasToken || sending}
            onClick={handleRequestSend}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2 text-xs font-bold text-white hover:opacity-95 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            <span>Pratinjau & Kirim Email</span>
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Konfirmasi Pengiriman Email Gmail"
        message={`Email dengan subjek "${subject}" akan dikirim melalui akun Gmail (${wsAuth.email || 'sekolah'}) kepada "${toEmail}"${attachment ? ` beserta lampiran ${attachment.fileName}` : ''}. Lanjutkan?`}
        confirmLabel="Ya, Kirim Sekarang"
        danger={false}
        loading={sending}
        onConfirm={handleConfirmSend}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
};
