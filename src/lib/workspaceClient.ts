import {
  ApiError,
  apiFetch,
  getAuthToken,
  isWorkspaceTokenErrorCode,
} from './api.ts';
import type {
  ApplicantDriveStatusResponse,
  ApplicantPaymentDriveArchiveDto,
  GlobalDriveBackupAuditSummary,
  GoogleDocsTemplateConfig,
  GoogleDocsTemplateType,
  GoogleWorkspaceLogItem,
  GoogleWorkspaceSettingsDto,
  PaymentDriveDocKind,
  WorkspaceFolderKey,
} from './googleWorkspaceTypes.ts';

export interface WorkspaceStatusResponse {
  settings: GoogleWorkspaceSettingsDto;
  logs: GoogleWorkspaceLogItem[];
}

export interface WorkspaceServiceCheck {
  service: 'DRIVE' | 'SHEETS' | 'DOCS';
  label: string;
  connected: boolean;
  detail: string;
}

export interface WorkspaceConnectionTestResponse {
  overallConnected: boolean;
  email: string | null;
  displayName: string | null;
  grantedScopes: string[];
  checks: WorkspaceServiceCheck[];
}

export interface DriveFolderItem {
  id: string;
  name: string;
  mimeType: string;
  webViewLink?: string;
  modifiedTime?: string;
}

export const WORKSPACE_PRIMARY_TOKEN_HEADER = 'X-Google-Access-Token';
export const WORKSPACE_FALLBACK_TOKEN_HEADER = 'X-Workspace-Access-Token';

export interface WorkspaceHeaderDiagnosticsResponse {
  hasAuthorizationHeader: boolean;
  hasGoogleAccessTokenHeader: boolean;
  hasWorkspaceAccessTokenHeader: boolean;
  hasResolvedWorkspaceToken: boolean;
  tokenSourceHeader: 'x-google-access-token' | 'x-workspace-access-token' | 'none';
}

function normalizeWorkspaceToken(token: string | null | undefined): string | null {
  if (typeof token !== 'string') return null;
  const trimmed = token.trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') return null;
  return trimmed;
}

export function buildWorkspaceHeaders(
  extra?: HeadersInit,
  accessTokenOverride?: string | null,
): Headers {
  const headers = new Headers(extra || {});
  const token = normalizeWorkspaceToken(accessTokenOverride);
  if (token) {
    headers.set(WORKSPACE_PRIMARY_TOKEN_HEADER, token);
    headers.set(WORKSPACE_FALLBACK_TOKEN_HEADER, token);
  } else {
    headers.delete(WORKSPACE_PRIMARY_TOKEN_HEADER);
    headers.delete(WORKSPACE_FALLBACK_TOKEN_HEADER);
  }
  return headers;
}

export interface WorkspaceApiFetchOptions extends RequestInit {
  accessToken?: string | null;
  requireWorkspaceToken?: boolean;
}

export async function workspaceApiFetch<T>(
  path: string,
  options: WorkspaceApiFetchOptions = {},
): Promise<T> {
  const { accessToken, requireWorkspaceToken = false, ...fetchOptions } = options;
  const headers =
    accessToken !== undefined
      ? buildWorkspaceHeaders(fetchOptions.headers, accessToken)
      : new Headers(fetchOptions.headers || {});
  const hadHeaderBeforeSend =
    headers.has(WORKSPACE_PRIMARY_TOKEN_HEADER) ||
    headers.has(WORKSPACE_FALLBACK_TOKEN_HEADER);

  if (requireWorkspaceToken && !hadHeaderBeforeSend) {
    throw new ApiError(
      'Token akses Google Workspace tidak ditemukan di memori sesi browser. Silakan klik "Hubungkan Google Workspace".',
      428,
      'WORKSPACE_TOKEN_MISSING',
    );
  }

  try {
    return await apiFetch<T>(path, {
      ...fetchOptions,
      headers,
    });
  } catch (err) {
    if (err instanceof ApiError && isWorkspaceTokenErrorCode(err.code)) {
      if (err.code === 'WORKSPACE_TOKEN_MISSING' && hadHeaderBeforeSend) {
        throw new ApiError(
          'Token Google Workspace tersedia di browser tetapi tidak diterima oleh server (kemungkinan header terhapus di proxy atau cache aplikasi lama). Muat ulang halaman lalu otorisasi ulang Google.',
          err.status,
          err.code,
        );
      }
    }
    throw err;
  }
}

export async function checkWorkspaceHeaderDiagnostics(
  accessToken?: string,
): Promise<WorkspaceHeaderDiagnosticsResponse> {
  return workspaceApiFetch<WorkspaceHeaderDiagnosticsResponse>(
    '/api/workspace/diagnostics/headers',
    {
      method: 'POST',
      accessToken,
      body: JSON.stringify({}),
    },
  );
}

export async function fetchWorkspaceStatus(): Promise<WorkspaceStatusResponse> {
  return workspaceApiFetch<WorkspaceStatusResponse>('/api/workspace/status');
}

export async function fetchWorkspaceLogs(params?: {
  service?: string;
  limit?: number;
}): Promise<{ logs: GoogleWorkspaceLogItem[] }> {
  const qs = new URLSearchParams();
  if (params?.service) qs.set('service', params.service);
  if (params?.limit) qs.set('limit', String(params.limit));
  return workspaceApiFetch<{ logs: GoogleWorkspaceLogItem[] }>(
    `/api/workspace/logs?${qs.toString()}`,
  );
}

export async function fetchWorkspaceOAuthUrl(): Promise<{
  url: string;
  redirectUri: string;
}> {
  return apiFetch<{ url: string; redirectUri: string }>('/api/workspace/oauth/url');
}

export async function connectGoogleWorkspaceOAuthPopup(): Promise<{
  email: string | null;
  message: string;
}> {
  const width = 540;
  const height = 680;
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
  const popup = window.open(
    'about:blank',
    'spmb_google_workspace_oauth',
    `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`,
  );

  if (!popup) {
    throw new Error(
      'Jendela popup Google diblokir oleh browser. Izinkan popup untuk situs ini lalu klik Hubungkan Google Workspace kembali.',
    );
  }

  try {
    popup.document.title = 'Menghubungkan Google Workspace...';
    if (popup.document.body) {
      popup.document.body.innerHTML =
        '<div style="font-family:system-ui,sans-serif;padding:24px;text-align:center;color:#102A56;font-size:14px;">Menyiapkan halaman otorisasi Google Workspace...</div>';
    }
  } catch {
    // ignore cross-origin or reused window access limitation
  }

  const startedAt = Date.now();
  let oauthUrl: string;
  try {
    const res = await fetchWorkspaceOAuthUrl();
    oauthUrl = res.url;
  } catch (err) {
    try {
      if (!popup.closed) popup.close();
    } catch {
      // ignore
    }
    throw err;
  }

  try {
    popup.location.replace(oauthUrl);
  } catch {
    popup.location.href = oauthUrl;
  }

  return new Promise<{ email: string | null; message: string }>((resolve, reject) => {
    let settled = false;
    let verifyingClosed = false;
    const expectedOrigin = window.location.origin;

    const cleanup = () => {
      window.removeEventListener('message', handleMessage);
      window.clearInterval(closedTimer);
      window.clearTimeout(timeoutTimer);
    };

    const finishSuccess = (payload: { email: string | null; message: string }) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(payload);
    };

    const finishError = (message: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(message));
    };

    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== expectedOrigin) return;
      if (event.source && event.source !== popup) return;
      const data = event.data as
        | { type?: unknown; email?: unknown; message?: unknown }
        | null
        | undefined;
      if (!data || typeof data !== 'object') return;

      if (data.type === 'WORKSPACE_OAUTH_SUCCESS') {
        finishSuccess({
          email: typeof data.email === 'string' ? data.email : null,
          message:
            typeof data.message === 'string'
              ? data.message
              : 'Akun Google Workspace sekolah berhasil terhubung.',
        });
      } else if (data.type === 'WORKSPACE_OAUTH_ERROR') {
        finishError(
          typeof data.message === 'string' && data.message
            ? data.message
            : 'Gagal menghubungkan akun Google Workspace sekolah.',
        );
      }
    };

    window.addEventListener('message', handleMessage);

    const verifyAfterClose = async () => {
      await new Promise((r) => window.setTimeout(r, 450));
      if (settled) return;

      try {
        const status = await fetchWorkspaceStatus();
        if (settled) return;

        const connectedAtMs = status.settings.connectedAt
          ? new Date(status.settings.connectedAt).getTime()
          : 0;
        if (
          status.settings.isConnected &&
          status.settings.hasRefreshToken &&
          connectedAtMs >= startedAt - 15_000
        ) {
          finishSuccess({
            email: status.settings.connectedEmail ?? null,
            message: `Akun Google sekolah (${status.settings.connectedEmail || '-'}) berhasil terhubung.`,
          });
          return;
        }

        const recentFailure = status.logs.find((log) => {
          if (log.service !== 'AUTH' || log.action !== 'CONNECT' || log.status !== 'FAILED') {
            return false;
          }
          const logTs = new Date(log.createdAt).getTime();
          return Number.isFinite(logTs) && logTs >= startedAt - 15_000;
        });

        if (recentFailure?.message) {
          finishError(recentFailure.message);
          return;
        }
      } catch {
        // Fallback cleanly to closed-window notice below
      }

      finishError('Jendela otorisasi Google ditutup sebelum proses selesai.');
    };

    const closedTimer = window.setInterval(() => {
      if (verifyingClosed || settled) return;
      try {
        if (popup.closed) {
          verifyingClosed = true;
          window.clearInterval(closedTimer);
          void verifyAfterClose();
        }
      } catch {
        // ignore cross-origin closed check transient error
      }
    }, 350);

    const timeoutTimer = window.setTimeout(() => {
      try {
        if (!popup.closed) popup.close();
      } catch {
        // ignore
      }
      finishError('Waktu otorisasi Google habis. Silakan coba kembali.');
    }, 3 * 60 * 1000);
  });
}

export async function disconnectWorkspaceAccountOnServer(clearLinks = false): Promise<{
  settings: GoogleWorkspaceSettingsDto;
}> {
  return workspaceApiFetch<{ settings: GoogleWorkspaceSettingsDto }>(
    '/api/workspace/disconnect',
    {
      method: 'POST',
      body: JSON.stringify({ confirmed: true, clearLinks }),
    },
  );
}

export async function saveWorkspaceConfig(payload: {
  driveRootFolderId?: string | null;
  driveRootFolderName?: string;
  driveAutoUploadDocs?: boolean;
  driveAutoBackupEnabled?: boolean;
  sheetsSpreadsheetId?: string | null;
  sheetsSpreadsheetName?: string | null;
  sheetsSpreadsheetUrl?: string | null;
  sheetsAutoSyncEnabled?: boolean;
  docsTemplates?: GoogleDocsTemplateConfig[];
}): Promise<{ settings: GoogleWorkspaceSettingsDto }> {
  return workspaceApiFetch<{ settings: GoogleWorkspaceSettingsDto }>(
    '/api/workspace/config',
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    },
  );
}

export async function testWorkspaceConnections(): Promise<WorkspaceConnectionTestResponse> {
  return workspaceApiFetch<WorkspaceConnectionTestResponse>(
    '/api/workspace/test-connection',
    {
      method: 'POST',
      body: JSON.stringify({}),
    },
  );
}

export async function listDriveFoldersClient(parentId?: string): Promise<{
  folders: DriveFolderItem[];
}> {
  const qs = parentId ? `?parentId=${encodeURIComponent(parentId)}` : '';
  return workspaceApiFetch<{ folders: DriveFolderItem[] }>(
    `/api/workspace/drive/folders${qs}`,
  );
}

export async function initDriveFolderHierarchy(): Promise<{
  settings: GoogleWorkspaceSettingsDto;
  rootFolderId: string;
  rootFolderName: string;
  rootWebViewLink?: string;
}> {
  return workspaceApiFetch('/api/workspace/drive/init-folders', {
    method: 'POST',
    body: JSON.stringify({ confirmed: true }),
  });
}

export async function fetchGlobalDriveBackupAudit(): Promise<GlobalDriveBackupAuditSummary> {
  return workspaceApiFetch<GlobalDriveBackupAuditSummary>('/api/workspace/drive/backup-audit');
}

export async function fetchApplicantDriveStatus(
  applicantId: number,
): Promise<ApplicantDriveStatusResponse> {
  return workspaceApiFetch<ApplicantDriveStatusResponse>(
    `/api/workspace/drive/applicant/${applicantId}/status`,
  );
}

export async function uploadApplicantBundleToDrive(
  applicantId: number,
  options?: {
    documentTypes?: string[];
    includeBiodataSummary?: boolean;
  },
): Promise<{
  uploadedCount: number;
  newCount: number;
  replacedCount: number;
  skippedCount: number;
  folderId: string;
  folderUrl?: string;
  files: Array<{
    id: string;
    name: string;
    webViewLink?: string;
    documentType?: string;
    action: 'UPLOADED' | 'REPLACED';
  }>;
  skippedFiles: Array<{
    documentType: string;
    fileName: string;
    driveFileId: string;
    reason: string;
  }>;
}> {
  return workspaceApiFetch('/api/workspace/drive/upload-applicant', {
    method: 'POST',
    body: JSON.stringify({
      confirmed: true,
      applicantId,
      ...(options?.documentTypes ? { documentTypes: options.documentTypes } : {}),
      ...(options?.includeBiodataSummary !== undefined
        ? { includeBiodataSummary: options.includeBiodataSummary }
        : {}),
    }),
  });
}

export async function uploadPaymentPdfToDrive(payload: {
  applicantId: number;
  docKind: Exclude<PaymentDriveDocKind, 'BUKTI_BAYAR_AWAL'>;
  base64Data: string;
  documentDate: string;
  billingSnapshotSummary?: Record<string, unknown>;
}): Promise<{
  skippedDuplicate: boolean;
  archive: ApplicantPaymentDriveArchiveDto;
  folderName: string;
  message: string;
}> {
  return workspaceApiFetch('/api/workspace/drive/upload-payment-pdf', {
    method: 'POST',
    body: JSON.stringify({
      confirmed: true,
      isSimulation: false,
      ...payload,
    }),
  });
}

export async function downloadPrivateDriveFile(
  driveFileId: string,
  fallbackFileName: string,
  options?: { mode?: 'download' | 'preview' },
): Promise<{ blobUrl: string; mimeType: string; fileName: string } | void> {
  const token = getAuthToken();
  const inline = options?.mode === 'preview';
  const url = `/api/workspace/drive/files/${encodeURIComponent(driveFileId)}/download${inline ? '?inline=1' : ''}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (!res.ok) {
    let errorMessage = `Gagal mengunduh file dari Google Drive (${res.status}).`;
    try {
      const errJson = (await res.json()) as { error?: string };
      if (errJson?.error) errorMessage = errJson.error;
    } catch {
      // ignore non-json body
    }
    throw new Error(errorMessage);
  }

  const blob = await res.blob();
  const mimeType = res.headers.get('Content-Type') || blob.type || 'application/octet-stream';
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="([^"]+)"/i);
  const resolvedName = match?.[1] || fallbackFileName || 'dokumen-spmb';
  const blobUrl = URL.createObjectURL(blob);

  if (options?.mode === 'preview') {
    return { blobUrl, mimeType, fileName: resolvedName };
  }

  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = resolvedName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
}

export async function uploadSingleFileToDrive(payload: {
  categoryKey: WorkspaceFolderKey;
  fileName: string;
  mimeType: string;
  base64Data: string;
  registrationNumber?: string;
  applicantId?: number;
  applicantName?: string;
  description?: string;
}): Promise<{
  file: { id: string; name: string; webViewLink?: string };
  folderName: string;
}> {
  return workspaceApiFetch('/api/workspace/drive/upload-file', {
    method: 'POST',
    body: JSON.stringify({ confirmed: true, ...payload }),
  });
}

export async function backupDatabaseToDrive(): Promise<{
  file: { id: string; name: string; webViewLink?: string };
  settings: GoogleWorkspaceSettingsDto;
}> {
  return workspaceApiFetch('/api/workspace/drive/backup-db', {
    method: 'POST',
    body: JSON.stringify({ confirmed: true }),
  });
}

export async function listDriveSpreadsheetsClient(): Promise<{
  spreadsheets: DriveFolderItem[];
}> {
  return workspaceApiFetch<{ spreadsheets: DriveFolderItem[] }>(
    '/api/workspace/sheets/list',
  );
}

export async function createWorkspaceSpreadsheet(title?: string): Promise<{
  spreadsheetId: string;
  spreadsheetName: string;
  spreadsheetUrl: string;
  settings: GoogleWorkspaceSettingsDto;
}> {
  return workspaceApiFetch('/api/workspace/sheets/create', {
    method: 'POST',
    body: JSON.stringify({ confirmed: true, title }),
  });
}

export async function syncWorkspaceSheetsNow(params: {
  academicYearId?: number | null;
  autoSync?: boolean;
}): Promise<{
  skipped?: boolean;
  reason?: string;
  spreadsheetId?: string;
  spreadsheetName?: string;
  spreadsheetUrl?: string;
  syncedApplicants?: number;
  updatedRows?: number;
  appendedRows?: number;
  tabsUpdated?: string[];
  settings?: GoogleWorkspaceSettingsDto;
}> {
  return workspaceApiFetch('/api/workspace/sheets/sync', {
    method: 'POST',
    body: JSON.stringify({
      confirmed: true,
      academicYearId: params.academicYearId ?? undefined,
      autoSync: Boolean(params.autoSync),
    }),
  });
}

export async function generateWorkspaceGoogleDoc(payload: {
  templateType: GoogleDocsTemplateType;
  academicYearId?: number | null;
  applicantId?: number | null;
  customTitle?: string;
  docNumber?: string;
  customBody?: string;
  targetFolder?: WorkspaceFolderKey;
}): Promise<{
  documentId: string;
  documentUrl: string;
  title: string;
  folderName: string;
}> {
  return workspaceApiFetch('/api/workspace/docs/generate', {
    method: 'POST',
    body: JSON.stringify({ confirmed: true, ...payload }),
  });
}

export async function fetchApplicantSavedEmail(applicantId: number): Promise<{
  email: string | null;
}> {
  return workspaceApiFetch<{ email: string | null }>(
    `/api/workspace/applicants/${applicantId}/email`,
  );
}

export async function tryAutoSyncGoogleSheetsIfEnabled(
  academicYearId?: number | null,
): Promise<{ synced: boolean; reason?: string }> {
  try {
    const res = await syncWorkspaceSheetsNow({
      academicYearId,
      autoSync: true,
    });
    if (res.skipped) {
      return { synced: false, reason: res.reason || 'SKIPPED' };
    }
    return { synced: true };
  } catch {
    return { synced: false, reason: 'SKIPPED_OR_ERROR' };
  }
}
