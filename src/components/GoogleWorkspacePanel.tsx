import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity, CheckCircle2, ChevronDown, ChevronUp, Cloud, Database, ExternalLink, FileSpreadsheet,
  FileText, FolderCheck, FolderPlus, KeyRound, Loader2, LogOut, RefreshCw, Save,
  ShieldCheck, Table2, Upload, XCircle,
} from 'lucide-react';

import { type AuthUser, type SchoolSettingsData } from '../lib/api.ts';

import {
  DEFAULT_DOCS_TEMPLATES,
  SHEETS_MANAGED_TABS,
  WORKSPACE_REQUIRED_APIS,
  WORKSPACE_ROOT_FOLDER_NAME,
  WORKSPACE_SCOPES,
  WORKSPACE_SUBFOLDERS,
  type GlobalDriveBackupAuditSummary,
  type GoogleDocsTemplateConfig,
  type GoogleDocsTemplateType,
  type GoogleWorkspaceLogItem,
  type GoogleWorkspaceSettingsDto,
  type WorkspaceFolderKey,
} from '../lib/googleWorkspaceTypes.ts';

import {
  backupDatabaseToDrive,
  connectGoogleWorkspaceOAuthPopup,
  createWorkspaceSpreadsheet,
  disconnectWorkspaceAccountOnServer,
  fetchGlobalDriveBackupAudit,
  fetchWorkspaceLogs,
  fetchWorkspaceStatus,
  initDriveFolderHierarchy,
  listDriveFoldersClient,
  listDriveSpreadsheetsClient,
  saveWorkspaceConfig,
  syncWorkspaceSheetsNow,
  testWorkspaceConnections,
  uploadSingleFileToDrive,
  type DriveFolderItem,
  type WorkspaceConnectionTestResponse,
} from '../lib/workspaceClient.ts';

import { ConfirmDialog } from './ConfirmDialog.tsx';
import { GoogleDocsGeneratorModal } from './WorkspaceActionModals.tsx';

interface GoogleWorkspacePanelProps {
  user: AuthUser;
  settings: SchoolSettingsData | null;
  selectedYearId?: number | null;
  onToast: (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    description?: string,
  ) => void;
}

type WorkspaceSection = 'DRIVE' | 'SHEETS' | 'DOCS' | 'LOGS';

export const GoogleWorkspacePanel: React.FC<GoogleWorkspacePanelProps> = ({
  user,
  selectedYearId,
  onToast,
}) => {
  const [section, setSection] = useState<WorkspaceSection>('DRIVE');
  const [wsSettings, setWsSettings] = useState<GoogleWorkspaceSettingsDto | null>(null);
  const [logs, setLogs] = useState<GoogleWorkspaceLogItem[]>([]);
  const [logFilter, setLogFilter] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<WorkspaceConnectionTestResponse | null>(null);
  const [showOAuthDetails, setShowOAuthDetails] = useState(false);

  // Drive states
  const [driveRootName, setDriveRootName] = useState(WORKSPACE_ROOT_FOLDER_NAME);
  const [driveAutoUploadDocs, setDriveAutoUploadDocs] = useState(false);
  const [driveAutoBackupEnabled, setDriveAutoBackupEnabled] = useState(false);
  const [driveFoldersList, setDriveFoldersList] = useState<DriveFolderItem[]>([]);
  const [loadingDriveFolders, setLoadingDriveFolders] = useState(false);
  const [manualUploadFolder, setManualUploadFolder] = useState<WorkspaceFolderKey>('laporan');
  const [manualUploadFile, setManualUploadFile] = useState<{
    fileName: string;
    mimeType: string;
    base64Data: string;
  } | null>(null);
  const [driveBackupAudit, setDriveBackupAudit] =
    useState<GlobalDriveBackupAuditSummary | null>(null);
  const [loadingAudit, setLoadingAudit] = useState(false);

  // Sheets states
  const [sheetUrlInput, setSheetUrlInput] = useState('');
  const [newSheetTitle, setNewSheetTitle] = useState(
    'SPMB SMP Xaverius Metro TA 2027-2028 - Master Data',
  );
  const [sheetsAutoSyncEnabled, setSheetsAutoSyncEnabled] = useState(false);
  const [spreadsheetsList, setSpreadsheetsList] = useState<DriveFolderItem[]>([]);
  const [loadingSheetsList, setLoadingSheetsList] = useState(false);

 // Google Docs templates
  const [docsTemplates, setDocsTemplates] =
    useState<GoogleDocsTemplateConfig[]>(DEFAULT_DOCS_TEMPLATES);
  const [selectedDocsType, setSelectedDocsType] =
    useState<GoogleDocsTemplateType>('SURAT_PEMBERITAHUAN');
  
  // Action modals & confirmations
  const [docsModalOpen, setDocsModalOpen] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    action: () => Promise<void>;
  } | null>(null);

const syncLocalFromDto = useCallback((dto: GoogleWorkspaceSettingsDto) => {
  setWsSettings(dto);
  setDriveRootName(dto.driveRootFolderName || WORKSPACE_ROOT_FOLDER_NAME);
  setDriveAutoUploadDocs(dto.driveAutoUploadDocs);
  setDriveAutoBackupEnabled(dto.driveAutoBackupEnabled);
  setSheetUrlInput(dto.sheetsSpreadsheetUrl || dto.sheetsSpreadsheetId || '');
  setSheetsAutoSyncEnabled(dto.sheetsAutoSyncEnabled);

  setDocsTemplates(
    dto.docsTemplates?.length
      ? dto.docsTemplates
      : DEFAULT_DOCS_TEMPLATES,
  );
}, []);

  const loadDriveAudit = useCallback(async () => {
    setLoadingAudit(true);
    try {
      const audit = await fetchGlobalDriveBackupAudit();
      setDriveBackupAudit(audit);
    } catch {
      // Non-blocking audit summary
    } finally {
      setLoadingAudit(false);
    }
  }, []);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const [res] = await Promise.all([fetchWorkspaceStatus(), loadDriveAudit()]);
      syncLocalFromDto(res.settings);
      setLogs(res.logs);
    } catch (err) {
      onToast(
        'error',
        'Gagal Memuat Google Workspace',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setLoading(false);
    }
  }, [syncLocalFromDto, loadDriveAudit, onToast]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (section !== 'LOGS') return;
    fetchWorkspaceLogs({ service: logFilter || undefined, limit: 100 })
      .then((res) => setLogs(res.logs))
      .catch(() => {});
  }, [section, logFilter]);

  const isServerConnected = Boolean(
    wsSettings?.isConnected && wsSettings?.hasRefreshToken,
  );

  const handleConnectGoogle = async () => {
    setConnecting(true);
    try {
      const oauthRes = await connectGoogleWorkspaceOAuthPopup();
      await loadStatus();
      const diag = await testWorkspaceConnections();
      setTestResult(diag);
      if (diag.overallConnected) {
        onToast(
          'success',
          'Google Workspace Terhubung',
          `Akun ${oauthRes.email || diag.email || 'Google'} siap untuk Drive, Sheets, dan Docs bagi seluruh petugas.`,
        );
      } else {
        onToast(
          'warning',
          'Akun Terhubung, Sebagian Layanan Memerlukan Perhatian',
          diag.checks.map((c) => `${c.label}: ${c.connected ? 'OK' : 'Perlu Cek'}`).join(' · '),
        );
      }
    } catch (err) {
      onToast(
        'error',
        'Gagal Menghubungkan Google Workspace',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setConnecting(false);
    }
  };

  const handleTestConnection = async () => {
    if (!isServerConnected) {
      onToast(
        'warning',
        'Akun Google Sekolah Belum Terhubung',
        'Klik tombol "Hubungkan Google Workspace" terlebih dahulu untuk menghubungkan akun Google sekolah.',
      );
      return;
    }
    setTesting(true);
    try {
      const diag = await testWorkspaceConnections();
      setTestResult(diag);
      await loadStatus();
      onToast(
        diag.overallConnected ? 'success' : 'warning',
        diag.overallConnected
          ? 'Semua 3 Layanan Google Workspace Siap'
          : 'Sebagian Layanan Memerlukan Perhatian',
        diag.checks.map((c) => `${c.label}: ${c.connected ? 'OK' : 'Perlu Cek'}`).join(' · '),
      );
    } catch (err) {
      await loadStatus();
      onToast(
        'error',
        'Pengujian Koneksi Gagal',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setTesting(false);
    }
  };

const handleSaveConfig = async (customPatch?: Record<string, unknown>) => {
  setSavingConfig(true);

  try {
    const res = await saveWorkspaceConfig({
      driveRootFolderName: driveRootName.trim() || WORKSPACE_ROOT_FOLDER_NAME,
      driveAutoUploadDocs,
      driveAutoBackupEnabled,
      sheetsSpreadsheetUrl: sheetUrlInput.trim() || '',
      sheetsAutoSyncEnabled,
      docsTemplates,
      ...customPatch,
    });

    syncLocalFromDto(res.settings);

    onToast(
      'success',
      'Pengaturan Workspace Disimpan',
      'Konfigurasi berhasil disimpan.',
    );
  } catch (err) {
    onToast(
      'error',
      'Gagal Menyimpan Konfigurasi',
      err instanceof Error ? err.message : undefined,
    );
  } finally {
    setSavingConfig(false);
  }
};

  const openConfirm = (cfg: {
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    action: () => Promise<void>;
  }) => {
    setConfirmState({ open: true, ...cfg });
  };

  const executeConfirm = async () => {
    if (!confirmState) return;
    setActionBusy(true);
    try {
      await confirmState.action();
      setConfirmState(null);
      await loadStatus();
    } catch (err) {
      onToast(
        'error',
        'Operasi Google Workspace Gagal',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleLoadDriveFolders = async () => {
    if (!isServerConnected) {
      onToast('warning', 'Otorisasi Diperlukan', 'Hubungkan akun Google sekolah terlebih dahulu.');
      return;
    }
    setLoadingDriveFolders(true);
    try {
      const res = await listDriveFoldersClient();
      setDriveFoldersList(res.folders);
    } catch (err) {
      onToast(
        'error',
        'Gagal Memuat Folder Drive',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setLoadingDriveFolders(false);
    }
  };

  const handleLoadSpreadsheets = async () => {
    if (!isServerConnected) {
      onToast('warning', 'Otorisasi Diperlukan', 'Hubungkan akun Google sekolah terlebih dahulu.');
      return;
    }
    setLoadingSheetsList(true);
    try {
      const res = await listDriveSpreadsheetsClient();
      setSpreadsheetsList(res.spreadsheets);
    } catch (err) {
      onToast(
        'error',
        'Gagal Memuat Daftar Spreadsheet',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setLoadingSheetsList(false);
    }
  };


  const handleManualFileSelect = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      onToast('warning', 'File Terlalu Besar', 'Maksimal ukuran file unggah manual 10 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setManualUploadFile({
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          base64Data: reader.result,
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const activeDocTpl =
    docsTemplates.find((t) => t.type === selectedDocsType) || docsTemplates[0];
  const connectionStateLabel = isServerConnected
    ? 'TERHUBUNG TERPUSAT'
    : wsSettings?.tokenStatus === 'REVOKED'
      ? 'IZIN DICABUT · HUBUNGKAN ULANG'
      : 'BELUM TERHUBUNG';

  const connectionBadgeStyle = isServerConnected
    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300'
    : wsSettings?.tokenStatus === 'REVOKED' || wsSettings?.tokenStatus === 'ERROR'
      ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300'
      : 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300';

  if (loading && !wsSettings) {
    return (
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-10 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900">
        <Loader2 className="mx-auto mb-2 h-6 w-6 animate-spin text-[#2563EB]" />
        Memuat konfigurasi Integrasi Google Workspace...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Status & Connection Card */}
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 space-y-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#102A56] to-[#2563EB] text-white">
              <Cloud className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-[#102A56] dark:text-white">
                  Integrasi Google Workspace Sekolah
                </h3>
                <span
                  className={`rounded-lg border px-2.5 py-0.5 text-[11px] font-bold ${connectionBadgeStyle}`}
                >
                  {connectionStateLabel}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Menghubungkan aplikasi SPMB dengan <strong>Google Drive</strong>,{' '}
                <strong>Google Sheets</strong>, dan <strong>Google Docs</strong> milik sekolah secara aman (database utama PostgreSQL tetap menjadi sumber data utama).
              </p>
              {wsSettings?.connectedEmail && (
                <p className="mt-1.5 text-xs text-slate-700 dark:text-slate-300">
                  Akun Google terdaftar:{' '}
                  <strong className="font-mono text-[#102A56] dark:text-blue-300">
                    {wsSettings.connectedEmail}
                  </strong>
                  {wsSettings.connectedName ? ` (${wsSettings.connectedName})` : ''}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={connecting}
              onClick={handleConnectGoogle}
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
                  {connecting
                    ? 'Menghubungkan...'
                    : isServerConnected
                      ? 'Ganti / Hubungkan Ulang Akun Google'
                      : 'Hubungkan Google Workspace'}
                </span>
              </div>
            </button>

            <button
              type="button"
              disabled={testing || !isServerConnected}
              onClick={handleTestConnection}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2 text-xs font-bold text-[#102A56] hover:bg-[#DBEAFE] disabled:opacity-50 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-200"
            >
              {testing ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#2563EB]" />
              ) : (
                <ShieldCheck className="h-4 w-4 text-[#2563EB]" />
              )}
              <span>Uji Koneksi</span>
            </button>

            {isServerConnected && (
              <button
                type="button"
                onClick={() =>
                  openConfirm({
                    title: 'Putuskan Koneksi Google Workspace?',
                    message:
                      'Token OAuth Google Workspace sekolah akan dicabut dan dihapus dari server. Seluruh data di database SPMB, file di Google Drive, dan Google Sheets yang sudah tersimpan tetap aman.',
                    confirmLabel: 'Ya, Putuskan Koneksi',
                    danger: true,
                    action: async () => {
                      await disconnectWorkspaceAccountOnServer(false);
                      setTestResult(null);
                      onToast('info', 'Koneksi Diputuskan', 'Google Workspace berhasil diputuskan.');
                    },
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Putuskan</span>
              </button>
            )}
          </div>
        </div>

        {wsSettings && (
          <div
            className={`rounded-xl border p-3.5 text-xs space-y-2.5 ${
              wsSettings.oauthConfigured === false
                ? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200'
                : 'border-slate-200 bg-slate-50/80 text-slate-700 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-300'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound
                  className={`h-4 w-4 shrink-0 ${
                    wsSettings.oauthConfigured === false ? 'text-amber-600' : 'text-[#2563EB]'
                  }`}
                />
                <span className="font-bold">
                  {wsSettings.oauthConfigured === false
                    ? 'Konfigurasi OAuth Server Belum Lengkap'
                    : 'Status & Konfigurasi Server OAuth 2.0 Siap'}
                </span>
              </div>
              {wsSettings.oauthConfigured !== false && (
                <button
                  type="button"
                  onClick={() => setShowOAuthDetails((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#102A56] hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-blue-300"
                >
                  <span>{showOAuthDetails ? 'Sembunyikan Detail' : 'Lihat Detail OAuth'}</span>
                  {showOAuthDetails ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
            </div>

            {(wsSettings.oauthConfigured === false || showOAuthDetails) && (
              <div className="space-y-2 border-t border-black/10 pt-2.5 dark:border-white/10">
                {wsSettings.oauthConfigured === false && (
                  <p>
                    Variabel environment yang perlu disiapkan pada panel Secrets/Environment Server:{' '}
                    <code className="font-mono font-semibold">
                      {(wsSettings.missingEnvVars || []).join(', ') ||
                        'GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, WORKSPACE_TOKEN_ENCRYPTION_KEY'}
                    </code>
                  </p>
                )}

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-[11px]">
                  <div className="rounded-lg bg-white/80 p-2.5 border border-black/5 dark:bg-slate-900/70 dark:border-white/5">
                    <p className="font-semibold text-[#102A56] dark:text-slate-200">
                      OAuth Client ID (Tipe: Web application)
                    </p>
                    <p className="mt-0.5 font-mono break-all">
                      {wsSettings.oauthEnvDetails?.clientIdHint
                        ? `Terkonfigurasi (${wsSettings.oauthEnvDetails.clientIdHint})`
                        : 'Belum diisi pada GOOGLE_CLIENT_ID'}
                    </p>
                  </div>
                  <div className="rounded-lg bg-white/80 p-2.5 border border-black/5 dark:bg-slate-900/70 dark:border-white/5">
                    <p className="font-semibold text-[#102A56] dark:text-slate-200">
                      Authorized Redirect URI Aktual
                    </p>
                    <p className="mt-0.5 font-mono break-all">
                      {wsSettings.expectedRedirectUri || '-'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 text-[11px]">
                  {(
                    [
                      {
                        name: 'GOOGLE_CLIENT_ID',
                        ok: Boolean(wsSettings.oauthEnvDetails?.googleClientIdConfigured),
                      },
                      {
                        name: 'GOOGLE_CLIENT_SECRET',
                        ok: Boolean(wsSettings.oauthEnvDetails?.googleClientSecretConfigured),
                      },
                      {
                        name: 'WORKSPACE_TOKEN_ENCRYPTION_KEY',
                        ok: Boolean(wsSettings.oauthEnvDetails?.encryptionKeyConfigured),
                      },
                      {
                        name: 'GOOGLE_REDIRECT_URI',
                        ok: Boolean(
                          wsSettings.oauthEnvDetails?.googleRedirectUriExplicitConfigured ||
                            wsSettings.expectedRedirectUri,
                        ),
                        autoNote:
                          !wsSettings.oauthEnvDetails?.googleRedirectUriExplicitConfigured &&
                          Boolean(wsSettings.expectedRedirectUri),
                      },
                    ] as Array<{ name: string; ok: boolean; autoNote?: boolean }>
                  ).map((item) => (
                    <span
                      key={item.name}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono border ${
                        item.ok
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300'
                      }`}
                    >
                      {item.ok ? (
                        <CheckCircle2 className="h-3 w-3 shrink-0" />
                      ) : (
                        <XCircle className="h-3 w-3 shrink-0" />
                      )}
                      <span>
                        {item.name}
                        {item.autoNote ? ' (otomatis)' : ''}
                      </span>
                    </span>
                  ))}
                </div>

                <div className="text-[11px] space-y-1">
                  <p>
                    <strong>API Google Wajib:</strong>{' '}
                    {(wsSettings.oauthEnvDetails?.requiredApis || WORKSPACE_REQUIRED_APIS).join(', ')}
                  </p>
                  <p className="break-all">
                    <strong>Scopes Minimum:</strong>{' '}
                    <code className="font-mono">
                      {(wsSettings.oauthEnvDetails?.requiredScopes || WORKSPACE_SCOPES).join(' · ')}
                    </code>
                  </p>
                </div>
              </div>
            )}
          </div>
        )}

        {(wsSettings?.tokenStatus === 'REVOKED' || wsSettings?.tokenStatus === 'ERROR') &&
          wsSettings?.tokenErrorMessage && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <p className="font-bold">Perhatian Status Token Google Workspace</p>
              <p className="mt-0.5">{wsSettings.tokenErrorMessage}</p>
            </div>
          )}

        {/* Service Diagnostics Grid */}
        {testResult && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 border-t border-slate-100 pt-4 dark:border-slate-800">
            {testResult.checks.map((chk) => (
              <div
                key={chk.service}
                className={`rounded-xl border p-3 text-xs ${
                  chk.connected
                    ? 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-900 dark:bg-emerald-950/30'
                    : 'border-rose-200 bg-rose-50/70 dark:border-rose-900 dark:bg-rose-950/30'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#102A56] dark:text-white">
                    {chk.label}
                  </span>
                  {chk.connected ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                  ) : (
                    <XCircle className="h-4 w-4 text-rose-600 shrink-0" />
                  )}
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                  {chk.detail}
                </p>
              </div>
            ))}
          </div>
        )}

        {/* Section Tabs A - D + Logs */}
        <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
          {(
            [
              { id: 'DRIVE', label: 'A. Google Drive', icon: FolderCheck },
              { id: 'SHEETS', label: 'B. Google Sheets', icon: FileSpreadsheet },
              { id: 'DOCS', label: 'C. Google Docs', icon: FileText },
              { id: 'LOGS', label: 'Riwayat Integrasi', icon: Activity },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSection(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
                  section === t.id
                    ? 'bg-gradient-to-r from-[#102A56] to-[#2563EB] text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* ================================================================= */}
      {/* A. GOOGLE DRIVE                                                   */}
      {/* ================================================================= */}
      {section === 'DRIVE' && (
        <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 space-y-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-4 dark:border-slate-800">
            <div>
              <h4 className="text-base font-bold text-[#102A56] dark:text-white">
                A. Integrasi Google Drive (Arsip Dokumen & Backup Privat)
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Seluruh folder & file bersifat privat hanya untuk akun Google sekolah (tanpa tautan publik).
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!isServerConnected}
                onClick={() =>
                  openConfirm({
                    title: 'Siapkan Struktur Folder Google Drive?',
                    message: `Sistem akan membuat atau memastikan folder induk "${driveRootName}" beserta 9 subfolder privat SPMB di Google Drive Anda.`,
                    confirmLabel: 'Ya, Siapkan Folder Drive',
                    danger: false,
                    action: async () => {
                      const res = await initDriveFolderHierarchy();
                      syncLocalFromDto(res.settings);
                      onToast(
                        'success',
                        'Struktur Folder Siap',
                        `Folder "${res.rootFolderName}" dan 9 subfolder berhasil diverifikasi.`,
                      );
                    },
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2 text-xs font-bold text-white hover:opacity-95 disabled:opacity-50"
              >
                <FolderPlus className="h-4 w-4" />
                <span>Siapkan 9 Folder SPMB</span>
              </button>

              <button
                type="button"
                disabled={!isServerConnected}
                onClick={() =>
                  openConfirm({
                    title: 'Cadangkan Database ke Google Drive?',
                    message:
                      'Seluruh data permanen database PostgreSQL (JSON lengkap) akan dicadangkan ke folder privat BACKUP DATABASE di Google Drive.',
                    confirmLabel: 'Ya, Backup ke Drive',
                    danger: false,
                    action: async () => {
                      const res = await backupDatabaseToDrive();
                      syncLocalFromDto(res.settings);
                      onToast(
                        'success',
                        'Backup Database Tersimpan di Drive',
                        res.file.name,
                      );
                    },
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2 text-xs font-bold text-[#102A56] hover:bg-[#DBEAFE] disabled:opacity-50 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-200"
              >
                <Database className="h-4 w-4 text-[#2563EB]" />
                <span>Backup DB ke Drive</span>
              </button>
            </div>
          </div>

          {/* Root folder config & folder selector */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold mb-1">
                Nama Folder Utama Google Drive
              </label>
              <input
                type="text"
                value={driveRootName}
                onChange={(e) => setDriveRootName(e.target.value)}
                className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800"
              />
              {wsSettings?.driveRootFolderId && (
                <p className="mt-1 font-mono text-[11px] text-emerald-700 dark:text-emerald-300">
                  ID Folder Utama: {wsSettings.driveRootFolderId}
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">
                Pilih Folder Induk Existing dari Google Drive (Opsional)
              </label>
              <div className="flex gap-2">
                <select
                  value={wsSettings?.driveRootFolderId || ''}
                  onChange={(e) => {
                    const folder = driveFoldersList.find((f) => f.id === e.target.value);
                    if (folder) {
                      setDriveRootName(folder.name);
                      void handleSaveConfig({
                        driveRootFolderId: folder.id,
                        driveRootFolderName: folder.name,
                      });
                    }
                  }}
                  className="flex-1 rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="">
                    {wsSettings?.driveRootFolderId
                      ? `${wsSettings.driveRootFolderName} (${wsSettings.driveRootFolderId.slice(0, 8)}...)`
                      : '-- Gunakan / Buat Folder Otomatis --'}
                  </option>
                  {driveFoldersList.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={loadingDriveFolders || !isServerConnected}
                  onClick={handleLoadDriveFolders}
                  className="inline-flex items-center gap-1 rounded-xl border border-[#E2E8F0] px-3 py-2 text-xs font-semibold hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700"
                >
                  {loadingDriveFolders ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>Muat</span>
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex items-start gap-2.5 rounded-xl border border-[#E2E8F0] bg-slate-50 p-3 text-xs cursor-pointer dark:border-slate-700 dark:bg-slate-800/60">
              <input
                type="checkbox"
                checked={driveAutoUploadDocs}
                onChange={(e) => setDriveAutoUploadDocs(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#2563EB]"
              />
              <div>
                <p className="font-bold text-[#102A56] dark:text-slate-100">
                  Aktifkan Saran Unggah Salinan Dokumen Pendaftar
                </p>
                <p className="text-[11px] text-slate-500">
                  Menampilkan pengingat unggah berkas ke Drive pada rincian calon murid (tetap lewat konfirmasi petugas).
                </p>
              </div>
            </label>

            <label className="flex items-start gap-2.5 rounded-xl border border-[#E2E8F0] bg-slate-50 p-3 text-xs cursor-pointer dark:border-slate-700 dark:bg-slate-800/60">
              <input
                type="checkbox"
                checked={driveAutoBackupEnabled}
                onChange={(e) => setDriveAutoBackupEnabled(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#2563EB]"
              />
              <div>
                <p className="font-bold text-[#102A56] dark:text-slate-100">
                  Tandai Kebijakan Backup Berkala ke Google Drive
                </p>
                <p className="text-[11px] text-slate-500">
                  Backup terakhir ke Drive:{' '}
                  <strong>
                    {wsSettings?.driveLastBackupAt
                      ? new Date(wsSettings.driveLastBackupAt).toLocaleString('id-ID')
                      : 'Belum pernah'}
                  </strong>
                </p>
              </div>
            </label>
          </div>

          {/* Audit Penyimpanan Dokumen Pendaftar (PostgreSQL vs Google Drive) */}
          {driveBackupAudit && (
            <div className="rounded-xl border border-[#BFDBFE] bg-[#F8FAFC] p-4 space-y-3 dark:border-blue-900/60 dark:bg-slate-800/40">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-[#102A56] dark:text-blue-200">
                    Audit Penyimpanan Dokumen Pendaftar (PostgreSQL vs Google Drive)
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Memverifikasi keberadaan salinan file asli di folder DOKUMEN PERSYARATAN &amp; arsip PDF di folder PEMBAYARAN tanpa mengubah atau menghapus berkas lama.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={loadingAudit}
                  onClick={loadDriveAudit}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingAudit ? 'animate-spin' : ''}`} />
                  <span>Segarkan Audit</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-lg border border-[#E2E8F0] bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900">
                  <p className="text-[10px] font-semibold text-slate-500">Dokumen di PostgreSQL</p>
                  <p className="mt-0.5 font-mono text-base font-bold text-[#102A56] dark:text-white">
                    {driveBackupAudit.totalDocumentsInDb}
                  </p>
                  <p className="text-[10px] text-slate-400">
                    Dari {driveBackupAudit.totalApplicantsWithDocs} pendaftar
                  </p>
                </div>
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5 dark:border-emerald-900/60 dark:bg-emerald-950/30">
                  <p className="text-[10px] font-semibold text-emerald-800 dark:text-emerald-300">
                    Sudah di Drive (Identik)
                  </p>
                  <p className="mt-0.5 font-mono text-base font-bold text-emerald-700 dark:text-emerald-400">
                    {driveBackupAudit.totalDocumentsBackedUpInDrive}
                  </p>
                  <p className="text-[10px] text-emerald-700/80 dark:text-emerald-400/80">
                    Folder DOKUMEN PERSYARATAN
                  </p>
                </div>
                <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 dark:border-amber-900/60 dark:bg-amber-950/30">
                  <p className="text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                    Belum di Drive / Diubah
                  </p>
                  <p className="mt-0.5 font-mono text-base font-bold text-amber-700 dark:text-amber-400">
                    {driveBackupAudit.totalDocumentsNotYetBackedUp +
                      driveBackupAudit.totalChangedDocumentsPendingSync}
                  </p>
                  <p className="text-[10px] text-amber-700/80 dark:text-amber-400/80">
                    {driveBackupAudit.totalDocumentsNotYetBackedUp} baru ·{' '}
                    {driveBackupAudit.totalChangedDocumentsPendingSync} berubah
                  </p>
                </div>
                <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-2.5 dark:border-blue-900/60 dark:bg-blue-950/30">
                  <p className="text-[10px] font-semibold text-[#102A56] dark:text-blue-200">
                    Arsip PDF Pembayaran
                  </p>
                  <p className="mt-0.5 font-mono text-base font-bold text-[#2563EB] dark:text-[#60A5FA]">
                    {driveBackupAudit.totalPaymentArchivesInDrive}
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    Folder PEMBAYARAN
                  </p>
                </div>
              </div>

              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                {driveBackupAudit.legacyDocumentsNote}
              </p>
            </div>
          )}

          {/* 9 Managed Subfolders Grid */}
          <div className="space-y-2.5">
            <p className="text-xs font-bold text-[#102A56] dark:text-blue-300">
              Struktur 9 Subfolder Terkelola SPMB (Privat)
            </p>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {WORKSPACE_SUBFOLDERS.map((sub) => {
                const linked = wsSettings?.driveSubfolders?.[sub.key];
                return (
                  <div
                    key={sub.key}
                    className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs space-y-1 dark:border-slate-700 dark:bg-slate-800/40"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[#102A56] dark:text-white">
                        {sub.name}
                      </span>
                      {linked?.id ? (
                        linked.webViewLink ? (
                          <a
                            href={linked.webViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700 hover:bg-emerald-200"
                          >
                            <span>Buka</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                            Siap
                          </span>
                        )
                      ) : (
                        <span className="rounded-md bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                          Belum Dibuat
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {sub.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Manual File Upload to Drive */}
          <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-slate-50 p-4 space-y-3 dark:border-slate-700 dark:bg-slate-800/40">
            <p className="text-xs font-bold text-[#102A56] dark:text-blue-300">
              Unggah File Administrasi Manual ke Google Drive
            </p>
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <select
                value={manualUploadFolder}
                onChange={(e) => setManualUploadFolder(e.target.value as WorkspaceFolderKey)}
                className="rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
              >
                {WORKSPACE_SUBFOLDERS.map((f) => (
                  <option key={f.key} value={f.key}>
                    Folder: {f.name}
                  </option>
                ))}
              </select>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-white px-3.5 py-2 text-xs font-semibold text-[#102A56] hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                <Upload className="h-3.5 w-3.5 text-[#2563EB]" />
                <span>{manualUploadFile ? manualUploadFile.fileName : 'Pilih File (Maks. 10 MB)'}</span>
                <input
                  type="file"
                  className="hidden"
                  onChange={(e) => handleManualFileSelect(e.target.files?.[0])}
                />
              </label>
              <button
                type="button"
                disabled={!isServerConnected || !manualUploadFile}
                onClick={() => {
                  if (!manualUploadFile) return;
                  openConfirm({
                    title: 'Unggah File ke Google Drive?',
                    message: `File "${manualUploadFile.fileName}" akan diunggah secara privat ke folder "${WORKSPACE_SUBFOLDERS.find((f) => f.key === manualUploadFolder)?.name}".`,
                    confirmLabel: 'Ya, Unggah ke Drive',
                    danger: false,
                    action: async () => {
                      const res = await uploadSingleFileToDrive({
                        categoryKey: manualUploadFolder,
                        ...manualUploadFile,
                        description: `Diunggah manual oleh ${user.fullName}`,
                      });
                      setManualUploadFile(null);
                      onToast(
                        'success',
                        'File Berhasil Diunggah',
                        `"${res.file.name}" tersimpan di folder ${res.folderName}.`,
                      );
                    },
                  });
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#102A56] px-4 py-2 text-xs font-bold text-white hover:opacity-95 disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Unggah Sekarang</span>
              </button>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={savingConfig}
              onClick={() => void handleSaveConfig()}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-5 py-2.5 text-xs font-bold text-white hover:opacity-95 disabled:opacity-60"
            >
              {savingConfig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              <span>Simpan Pengaturan Drive</span>
            </button>
          </div>
        </section>
      )}

      {/* ================================================================= */}
      {/* B. GOOGLE SHEETS                                                  */}
      {/* ================================================================= */}
      {section === 'SHEETS' && (
        <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 space-y-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-4 dark:border-slate-800">
            <div>
              <h4 className="text-base font-bold text-[#102A56] dark:text-white">
                B. Sinkronisasi Database SPMB ke Google Sheets (Multi-Tab)
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Upsert idempoten menggunakan kunci unik <strong>Nomor Pendaftaran</strong> sehingga tidak pernah menimbulkan data ganda.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!isServerConnected || !wsSettings?.sheetsSpreadsheetId}
                onClick={() =>
                  openConfirm({
                    title: 'Sinkronkan Data ke Google Sheets?',
                    message:
                      'Seluruh data pendaftar, orang tua, berkas, wawancara, hasil TPA, pembayaran, seragam, dan rekapitulasi akan disinkronkan ke 10 tab spreadsheet utama tanpa membuat baris duplikat.',
                    confirmLabel: 'Ya, Sinkronkan Sekarang',
                    danger: false,
                    action: async () => {
                      const res = await syncWorkspaceSheetsNow({
                        academicYearId: selectedYearId,
                        autoSync: false,
                      });
                      if (res.settings) {
                        syncLocalFromDto(res.settings);
                      }
                      onToast(
                        'success',
                        'Sinkronisasi Google Sheets Selesai',
                        `${res.syncedApplicants ?? 0} pendaftar disinkronkan (${res.updatedRows ?? 0} diperbarui, ${res.appendedRows ?? 0} ditambahkan).`,
                      );
                    },
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2 text-xs font-bold text-white hover:opacity-95 disabled:opacity-50"
              >
                <RefreshCw className="h-4 w-4" />
                <span>Sinkronkan Sekarang</span>
              </button>
              {wsSettings?.sheetsSpreadsheetUrl && (
                <a
                  href={wsSettings.sheetsSpreadsheetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Buka Spreadsheet</span>
                </a>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Existing spreadsheet input / picker */}
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-3 dark:border-slate-700 dark:bg-slate-800/40">
              <p className="text-xs font-bold text-[#102A56] dark:text-blue-300">
                1. Pilih atau Tempel Spreadsheet Utama
              </p>
              <div>
                <label className="block text-[11px] font-semibold mb-1">
                  URL atau ID Google Sheets Tujuan
                </label>
                <input
                  type="text"
                  value={sheetUrlInput}
                  onChange={(e) => setSheetUrlInput(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div className="flex gap-2">
                <select
                  value={wsSettings?.sheetsSpreadsheetId || ''}
                  onChange={(e) => {
                    const picked = spreadsheetsList.find((s) => s.id === e.target.value);
                    if (picked) {
                      const url =
                        picked.webViewLink ||
                        `https://docs.google.com/spreadsheets/d/${picked.id}/edit`;
                      setSheetUrlInput(url);
                      void handleSaveConfig({
                        sheetsSpreadsheetId: picked.id,
                        sheetsSpreadsheetName: picked.name,
                        sheetsSpreadsheetUrl: url,
                      });
                    }
                  }}
                  className="flex-1 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                >
                  <option value="">-- Pilih Spreadsheet dari Google Drive --</option>
                  {spreadsheetsList.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={loadingSheetsList || !isServerConnected}
                  onClick={handleLoadSpreadsheets}
                  className="inline-flex items-center gap-1 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900"
                >
                  {loadingSheetsList ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>Muat</span>
                </button>
              </div>
            </div>

            {/* Create new spreadsheet */}
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-3 dark:border-slate-700 dark:bg-slate-800/40">
              <p className="text-xs font-bold text-[#102A56] dark:text-blue-300">
                2. Atau Buat Spreadsheet Master SPMB Baru (10 Tab Otomatis)
              </p>
              <div>
                <label className="block text-[11px] font-semibold mb-1">
                  Judul Spreadsheet Baru
                </label>
                <input
                  type="text"
                  value={newSheetTitle}
                  onChange={(e) => setNewSheetTitle(e.target.value)}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <button
                type="button"
                disabled={!isServerConnected}
                onClick={() =>
                  openConfirm({
                    title: 'Buat Spreadsheet Master SPMB Baru?',
                    message: `Sistem akan membuat file Google Sheets "${newSheetTitle}" dengan 10 tab terstruktur dan menautkannya ke folder LAPORAN Google Drive.`,
                    confirmLabel: 'Ya, Buat Spreadsheet',
                    danger: false,
                    action: async () => {
                      const res = await createWorkspaceSpreadsheet(newSheetTitle);
                      syncLocalFromDto(res.settings);
                      onToast(
                        'success',
                        'Spreadsheet Baru Dibuat',
                        `${res.spreadsheetName} siap disinkronkan.`,
                      );
                    },
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#102A56] px-4 py-2 text-xs font-bold text-white hover:opacity-95 disabled:opacity-50"
              >
                <FileSpreadsheet className="h-4 w-4" />
                <span>Buat Spreadsheet Baru</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex items-start gap-2.5 rounded-xl border border-[#E2E8F0] bg-slate-50 p-3 text-xs cursor-pointer dark:border-slate-700 dark:bg-slate-800/60">
              <input
                type="checkbox"
                checked={sheetsAutoSyncEnabled}
                onChange={(e) => setSheetsAutoSyncEnabled(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#2563EB]"
              />
              <div>
                <p className="font-bold text-[#102A56] dark:text-slate-100">
                  Sinkronisasi Otomatis Saat Data SPMB Berubah
                </p>
                <p className="text-[11px] text-slate-500">
                  Menyinkronkan pembaruan ke Google Sheets secara latar belakang menggunakan koneksi terpusat sekolah (tidak mengganggu database utama bila gagal).
                </p>
              </div>
            </label>

            <div className="rounded-xl border border-[#E2E8F0] bg-slate-50 p-3 text-xs space-y-1 dark:border-slate-700 dark:bg-slate-800/60">
              <p className="font-bold text-[#102A56] dark:text-slate-100">
                Status Sinkronisasi Terakhir
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                Waktu:{' '}
                <strong>
                  {wsSettings?.sheetsLastSyncAt
                    ? new Date(wsSettings.sheetsLastSyncAt).toLocaleString('id-ID')
                    : 'Belum pernah disinkronkan'}
                </strong>
              </p>
              {wsSettings?.sheetsLastSyncSummary && (
                <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                  {wsSettings.sheetsLastSyncSummary.syncedApplicants} pendaftar ·{' '}
                  {wsSettings.sheetsLastSyncSummary.updatedRows} diperbarui ·{' '}
                  {wsSettings.sheetsLastSyncSummary.appendedRows} ditambahkan
                </p>
              )}
            </div>
          </div>

          {/* 10 Managed Tabs Grid */}
          <div className="space-y-2">
            <p className="text-xs font-bold text-[#102A56] dark:text-blue-300">
              Struktur 10 Tab Terkelola Google Sheets
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
              {SHEETS_MANAGED_TABS.map((tab) => (
                <div
                  key={tab.title}
                  className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 text-[11px] dark:border-slate-700 dark:bg-slate-800/40"
                >
                  <div className="flex items-center gap-1.5 font-mono font-bold text-[#102A56] dark:text-blue-300">
                    <Table2 className="h-3.5 w-3.5 text-[#2563EB] shrink-0" />
                    <span className="truncate">{tab.title}</span>
                  </div>
                  <p className="mt-1 text-slate-500 dark:text-slate-400">{tab.description}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={savingConfig}
              onClick={() => void handleSaveConfig()}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-5 py-2.5 text-xs font-bold text-white hover:opacity-95 disabled:opacity-60"
            >
              {savingConfig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              <span>Simpan Pengaturan Sheets</span>
            </button>
          </div>
        </section>
      )}

      {/* ================================================================= */}
      {/* C. GOOGLE DOCS                                                    */}
      {/* ================================================================= */}
      {section === 'DOCS' && (
        <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 space-y-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-4 dark:border-slate-800">
            <div>
              <h4 className="text-base font-bold text-[#102A56] dark:text-white">
                C. Integrasi Google Docs (Surat Resmi, Berita Acara & Laporan)
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Sesuaikan teks pembuka/penutup template dokumen dan terbitkan dokumen siap edit langsung ke Google Docs + Google Drive.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDocsModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2 text-xs font-bold text-white hover:opacity-95"
            >
              <FileText className="h-4 w-4" />
              <span>Buat Dokumen Google Docs</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-4 space-y-1.5">
              <p className="text-xs font-bold text-[#102A56] dark:text-blue-300 mb-2">
                Pilih Template Dokumen
              </p>
              {docsTemplates.map((tpl) => (
                <button
                  key={tpl.type}
                  type="button"
                  onClick={() => setSelectedDocsType(tpl.type)}
                  className={`w-full rounded-xl px-3.5 py-2.5 text-left text-xs font-semibold transition-colors ${
                    selectedDocsType === tpl.type
                      ? 'bg-[#102A56] text-white'
                      : 'bg-slate-50 text-slate-700 hover:bg-[#DBEAFE]/50 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {tpl.label}
                </button>
              ))}
            </div>

            {activeDocTpl && (
              <div className="lg:col-span-8 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-3 dark:border-slate-700 dark:bg-slate-800/40">
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Judul Default Dokumen
                  </label>
                  <input
                    type="text"
                    value={activeDocTpl.defaultTitle}
                    onChange={(e) =>
                      setDocsTemplates((prev) =>
                        prev.map((item) =>
                          item.type === activeDocTpl.type
                            ? { ...item, defaultTitle: e.target.value }
                            : item,
                        ),
                      )
                    }
                    className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Paragraf Pembuka
                  </label>
                  <textarea
                    rows={4}
                    value={activeDocTpl.openingText}
                    onChange={(e) =>
                      setDocsTemplates((prev) =>
                        prev.map((item) =>
                          item.type === activeDocTpl.type
                            ? { ...item, openingText: e.target.value }
                            : item,
                        ),
                      )
                    }
                    className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Paragraf Penutup
                  </label>
                  <textarea
                    rows={3}
                    value={activeDocTpl.closingText}
                    onChange={(e) =>
                      setDocsTemplates((prev) =>
                        prev.map((item) =>
                          item.type === activeDocTpl.type
                            ? { ...item, closingText: e.target.value }
                            : item,
                        ),
                      )
                    }
                    className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <p className="text-[11px] text-slate-500">
                  Placeholder tersedia:{' '}
                  <code className="font-mono">
                    {'{nama_sekolah}'}, {'{tahun_ajaran}'}, {'{nama_siswa}'},{' '}
                    {'{no_pendaftaran}'}, {'{kepala_sekolah}'}, {'{sekretaris_spmb}'}
                  </code>
                </p>
              </div>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={savingConfig}
              onClick={() => void handleSaveConfig()}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-5 py-2.5 text-xs font-bold text-white hover:opacity-95 disabled:opacity-60"
            >
              {savingConfig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              <span>Simpan Template Google Docs</span>
            </button>
          </div>
        </section>
      )}

      {/* ================================================================= */}
      {/* D. RIWAYAT INTEGRASI GOOGLE WORKSPACE                             */}
      {/* ================================================================= */}
      {section === 'LOGS' && (
        <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-base font-bold text-[#102A56] dark:text-white">
                Riwayat Aktivitas Google Workspace
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Mencatat aktivitas unggahan Drive, sinkronisasi Sheets, dan pembuatan dokumen Google Docs.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={logFilter}
                onChange={(e) => setLogFilter(e.target.value)}
                className="rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-1.5 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="">Semua Layanan</option>
                <option value="DRIVE">Google Drive</option>
                <option value="SHEETS">Google Sheets</option>
                <option value="DOCS">Google Docs</option>
                <option value="AUTH">Autentikasi</option>
              </select>
              <button
                type="button"
                onClick={() =>
                  fetchWorkspaceLogs({ service: logFilter || undefined, limit: 100 })
                    .then((r) => setLogs(r.logs))
                    .catch(() => {})
                }
                className="inline-flex items-center gap-1 rounded-xl border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold hover:bg-slate-100 dark:border-slate-700"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Muat Ulang</span>
              </button>
            </div>
          </div>

          {logs.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-400">
              Belum ada aktivitas integrasi Google Workspace tercatat.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-slate-500 dark:border-slate-800">
                    <th className="py-2.5 pr-3">Waktu</th>
                    <th className="py-2.5 px-3">Layanan</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Target / Penerima</th>
                    <th className="py-2.5 px-3">Keterangan</th>
                    <th className="py-2.5 pl-3">Petugas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {logs.map((l) => (
                    <tr key={l.id} className="hover:bg-[#DBEAFE]/15 dark:hover:bg-slate-800/30">
                      <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {new Date(l.createdAt).toLocaleString('id-ID')}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap font-mono font-bold text-[#102A56] dark:text-blue-300">
                        {l.service}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                            l.status === 'GAGAL' || l.status === 'FAILED'
                              ? 'bg-rose-100 text-rose-700'
                              : 'bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          {l.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">
                        {l.recipientEmail || l.targetName || l.applicantRegNumber || '-'}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">
                        {l.message}
                      </td>
                      <td className="py-2.5 pl-3 whitespace-nowrap font-semibold text-slate-600 dark:text-slate-300">
                        {l.createdByName || '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <GoogleDocsGeneratorModal
        open={docsModalOpen}
        onClose={() => setDocsModalOpen(false)}
        defaultTemplateType={selectedDocsType}
        academicYearId={selectedYearId}
        onToast={onToast}
        onCreated={() => void loadStatus()}
      />

      {confirmState && (
        <ConfirmDialog
          open={confirmState.open}
          title={confirmState.title}
          message={confirmState.message}
          confirmLabel={confirmState.confirmLabel}
          danger={confirmState.danger}
          loading={actionBusy}
          onConfirm={executeConfirm}
          onCancel={() => {
            if (!actionBusy) setConfirmState(null);
          }}
        />
      )}
    </div>
  );
};
