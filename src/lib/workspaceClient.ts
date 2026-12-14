import { apiFetch } from './api.ts';
import { getWorkspaceAccessToken } from './googleWorkspaceAuth.ts';
import type {
  GmailTemplateCategory,
  GoogleDocsTemplateConfig,
  GoogleDocsTemplateType,
  GoogleWorkspaceLogItem,
  GoogleWorkspaceSettingsDto,
  GmailTemplateConfig,
  WorkspaceFolderKey,
} from './googleWorkspaceTypes.ts';

export interface WorkspaceStatusResponse {
  settings: GoogleWorkspaceSettingsDto;
  logs: GoogleWorkspaceLogItem[];
}

export interface WorkspaceServiceCheck {
  service: 'DRIVE' | 'SHEETS' | 'DOCS' | 'GMAIL';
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

function buildWorkspaceHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra || {});
  const token = getWorkspaceAccessToken();
  if (token) {
    headers.set('X-Google-Access-Token', token);
  }
  return headers;
}

export async function workspaceApiFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  return apiFetch<T>(path, {
    ...options,
    headers: buildWorkspaceHeaders(options.headers),
  });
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

export async function connectWorkspaceAccountOnServer(): Promise<{
  settings: GoogleWorkspaceSettingsDto;
}> {
  return workspaceApiFetch<{ settings: GoogleWorkspaceSettingsDto }>(
    '/api/workspace/connect',
    {
      method: 'POST',
      body: JSON.stringify({ confirmed: true }),
    },
  );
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
  gmailTemplates?: GmailTemplateConfig[];
  gmailSenderName?: string;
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

export async function uploadApplicantBundleToDrive(applicantId: number): Promise<{
  uploadedCount: number;
  folderUrl?: string;
  files: Array<{ id: string; name: string; webViewLink?: string }>;
}> {
  return workspaceApiFetch('/api/workspace/drive/upload-applicant', {
    method: 'POST',
    body: JSON.stringify({ confirmed: true, applicantId }),
  });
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
  spreadsheetId: string;
  spreadsheetName: string;
  spreadsheetUrl: string;
  syncedApplicants: number;
  updatedRows: number;
  appendedRows: number;
  tabsUpdated: string[];
  settings: GoogleWorkspaceSettingsDto;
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

export async function previewWorkspaceGmail(payload: {
  category: GmailTemplateCategory;
  applicantId?: number | null;
  academicYearId?: number | null;
  extraNotes?: string;
}): Promise<{
  subject: string;
  body: string;
  savedEmail: string | null;
  applicantName: string | null;
  registrationNumber: string | null;
}> {
  return workspaceApiFetch('/api/workspace/gmail/preview', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function sendWorkspaceGmail(payload: {
  toEmail: string;
  subject: string;
  bodyText: string;
  category: GmailTemplateCategory;
  applicantId?: number | null;
  registrationNumber?: string | null;
  attachment?: {
    fileName: string;
    mimeType: string;
    base64Content: string;
  } | null;
}): Promise<{
  messageId: string;
  toEmail: string;
  status: 'TERKIRIM';
}> {
  return workspaceApiFetch('/api/workspace/gmail/send', {
    method: 'POST',
    body: JSON.stringify({ confirmed: true, ...payload }),
  });
}

export async function tryAutoSyncGoogleSheetsIfEnabled(
  academicYearId?: number | null,
): Promise<{ synced: boolean; reason?: string }> {
  const token = getWorkspaceAccessToken();
  if (!token) {
    return { synced: false, reason: 'NO_TOKEN' };
  }
  try {
    await syncWorkspaceSheetsNow({ academicYearId, autoSync: true });
    return { synced: true };
  } catch {
    return { synced: false, reason: 'SKIPPED_OR_ERROR' };
  }
}
