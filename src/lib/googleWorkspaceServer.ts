import {
  SHEETS_MANAGED_TABS,
  WORKSPACE_ROOT_FOLDER_NAME,
  WORKSPACE_SUBFOLDERS,
  buildApplicantDriveFolderName,
  type WorkspaceSubfolderMap,
} from './googleWorkspaceTypes.ts';
import type {
  FinanceRecapSummary,
  ReportSummary,
  WorkspaceAssetErrorCode,
  WorkspaceTokenErrorCode,
} from './api.ts';

export class WorkspaceTokenError extends Error {
  code: WorkspaceTokenErrorCode;
  status: number;

  constructor(
    message: string,
    code: WorkspaceTokenErrorCode = 'WORKSPACE_TOKEN_INVALID',
    status = 428,
  ) {
    super(message);
    this.name = 'WorkspaceTokenError';
    this.code = code;
    this.status = status;
  }
}

export class WorkspaceAssetAccessError extends Error {
  code: WorkspaceAssetErrorCode;
  status: number;
  assetType: 'ROOT_FOLDER' | 'SUBFOLDER' | 'SPREADSHEET';
  httpStatus?: number;

  constructor(
    message: string,
    code: WorkspaceAssetErrorCode = 'WORKSPACE_LEGACY_ASSET_INACCESSIBLE',
    assetType: 'ROOT_FOLDER' | 'SUBFOLDER' | 'SPREADSHEET' = 'ROOT_FOLDER',
    httpStatus?: number,
    status = 409,
  ) {
    super(message);
    this.name = 'WorkspaceAssetAccessError';
    this.code = code;
    this.assetType = assetType;
    this.httpStatus = httpStatus;
    this.status = status;
  }
}

export function normalizeWorkspaceTokenHeader(
  raw: string | string[] | undefined,
): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') return null;
  return trimmed;
}

export function extractWorkspaceAccessTokenFromHeaders(
  headers: Record<string, string | string[] | undefined>,
): string | null {
  return (
    normalizeWorkspaceTokenHeader(headers['x-google-access-token']) ||
    normalizeWorkspaceTokenHeader(headers['x-workspace-access-token'])
  );
}

export function buildWorkspaceHeaderDiagnostics(
  headers: Record<string, string | string[] | undefined>,
): {
  hasAuthorizationHeader: boolean;
  hasGoogleAccessTokenHeader: boolean;
  hasWorkspaceAccessTokenHeader: boolean;
  hasResolvedWorkspaceToken: boolean;
  tokenSourceHeader: 'x-google-access-token' | 'x-workspace-access-token' | 'none';
} {
  const hasAuthorizationHeader = Boolean(
    normalizeWorkspaceTokenHeader(headers.authorization),
  );
  const googleToken = normalizeWorkspaceTokenHeader(headers['x-google-access-token']);
  const workspaceToken = normalizeWorkspaceTokenHeader(headers['x-workspace-access-token']);
  const tokenSourceHeader = googleToken
    ? 'x-google-access-token'
    : workspaceToken
      ? 'x-workspace-access-token'
      : 'none';

  return {
    hasAuthorizationHeader,
    hasGoogleAccessTokenHeader: Boolean(googleToken),
    hasWorkspaceAccessTokenHeader: Boolean(workspaceToken),
    hasResolvedWorkspaceToken: Boolean(googleToken || workspaceToken),
    tokenSourceHeader,
  };
}

export function classifyGoogleTokenError(message: string): WorkspaceTokenErrorCode {
  // Only return WORKSPACE_TOKEN_EXPIRED when expiration is explicitly confirmed by Google
  if (/\bexpired\b|kedaluwarsa/i.test(message)) {
    return 'WORKSPACE_TOKEN_EXPIRED';
  }
  return 'WORKSPACE_TOKEN_INVALID';
}

interface GoogleApiErrorPayload {
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
  error_description?: string;
}

async function googleFetchJson<T>(
  url: string,
  accessToken: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${accessToken}`);
  if (!headers.has('Content-Type') && init.body && typeof init.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers });
  const text = await res.text();
  let parsed: unknown = {};
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text };
    }
  }

  if (!res.ok) {
    const errObj = parsed as GoogleApiErrorPayload;
    const msg =
      errObj?.error?.message ||
      errObj?.error_description ||
      `Google API error (${res.status})`;
    if (res.status === 401) {
      const code = classifyGoogleTokenError(msg);
      throw new WorkspaceTokenError(
        code === 'WORKSPACE_TOKEN_EXPIRED'
          ? 'Token akses Google Workspace sudah kedaluwarsa. Silakan otorisasi ulang dengan Akun Google.'
          : 'Token akses Google Workspace tidak valid atau ditolak oleh Google. Silakan otorisasi ulang dengan Akun Google.',
        code,
      );
    }
    const err = new Error(msg);
    (err as Error & { status?: number }).status = res.status;
    throw err;
  }

  return parsed as T;
}

export interface TokenInfoResult {
  email?: string;
  scope?: string;
  expires_in?: string;
  grantedScopes: string[];
}

interface GoogleTokenInfoPayload {
  email?: unknown;
  scope?: unknown;
  expires_in?: unknown;
  error?: unknown;
  error_description?: unknown;
}

interface ParsedTokenInfoExpiresIn {
  valueStr: string;
  seconds: number;
}

function parseTokenInfoExpiresIn(raw: unknown): ParsedTokenInfoExpiresIn | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null;
    return { valueStr: String(raw), seconds: raw };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return null;
    return { valueStr: trimmed, seconds: parsed };
  }
  return null;
}

export async function inspectGoogleTokenInfo(accessToken: string): Promise<TokenInfoResult> {
  const cleanToken = typeof accessToken === 'string' ? accessToken.trim() : '';
  if (!cleanToken) {
    throw new WorkspaceTokenError(
      'Token akses Google Workspace tidak ditemukan. Silakan masuk dengan Akun Google.',
      'WORKSPACE_TOKEN_MISSING',
    );
  }

  // Keep GET method until non-production POST verification completes (Uji A)
  const url = `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(cleanToken)}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'GET',
      headers: {
        'Cache-Control': 'no-store',
      },
    });
  } catch {
    throw new Error(
      'Gagal menghubungi layanan verifikasi Google Workspace. Sesi Google Anda tetap dipertahankan — silakan periksa koneksi dan coba lagi.',
    );
  }

  let rawText = '';
  try {
    rawText = await res.text();
  } catch {
    throw new Error(
      'Gagal membaca respons layanan verifikasi Google Workspace. Sesi Google Anda tetap dipertahankan — silakan coba lagi.',
    );
  }

  let data: GoogleTokenInfoPayload | null = null;
  if (rawText) {
    try {
      const parsed = JSON.parse(rawText) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        data = parsed as GoogleTokenInfoPayload;
      }
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    if (res.status === 400 || res.status === 401) {
      const rawDesc =
        typeof data?.error_description === 'string'
          ? data.error_description.trim()
          : typeof data?.error === 'string'
            ? data.error.trim()
            : '';
      const code = classifyGoogleTokenError(rawDesc);
      throw new WorkspaceTokenError(
        code === 'WORKSPACE_TOKEN_EXPIRED'
          ? 'Token akses Google Workspace sudah kedaluwarsa. Silakan otorisasi ulang dengan Akun Google.'
          : 'Token akses Google Workspace tidak valid atau telah dicabut. Silakan otorisasi ulang dengan Akun Google.',
        code,
      );
    }

    // Operational failures (403, 429, 5xx, etc.): do NOT classify as WorkspaceTokenError
    // so the browser preserves the valid Workspace token in memory.
    const operationalMsg =
      res.status === 429
        ? 'Layanan verifikasi Google Workspace sedang menerima terlalu banyak permintaan (HTTP 429). Sesi Google Anda tetap dipertahankan — silakan coba lagi beberapa saat.'
        : res.status === 403
          ? 'Layanan verifikasi Google Workspace menolak permintaan sementara (HTTP 403). Sesi Google Anda tetap dipertahankan — silakan coba kembali.'
          : `Layanan verifikasi Google Workspace mengalami gangguan sementara (HTTP ${res.status}). Sesi Google Anda tetap dipertahankan — silakan coba kembali.`;
    const err = new Error(operationalMsg);
    (err as Error & { status?: number }).status = res.status;
    throw err;
  }

  if (!data) {
    throw new Error(
      'Respons layanan verifikasi Google Workspace tidak valid. Sesi Google Anda tetap dipertahankan — silakan coba lagi.',
    );
  }

  const parsedExpiresIn = parseTokenInfoExpiresIn(data.expires_in);
  if (!parsedExpiresIn) {
    throw new Error(
      'Respons masa berlaku token Google Workspace tidak valid. Sesi Google Anda tetap dipertahankan — silakan coba lagi.',
    );
  }

  if (parsedExpiresIn.seconds <= 0) {
    throw new WorkspaceTokenError(
      'Token akses Google Workspace sudah kedaluwarsa. Silakan otorisasi ulang dengan Akun Google.',
      'WORKSPACE_TOKEN_EXPIRED',
    );
  }

  const scopeStr = typeof data.scope === 'string' ? data.scope : undefined;
  const grantedScopes = scopeStr ? scopeStr.split(/\s+/).filter(Boolean) : [];
  const email = typeof data.email === 'string' ? data.email : undefined;

  return {
    email,
    scope: scopeStr,
    expires_in: parsedExpiresIn.valueStr,
    grantedScopes,
  };
}

// ---------------------------------------------------------------------------
// A. GOOGLE DRIVE SERVICE
// ---------------------------------------------------------------------------

export interface DriveUserAbout {
  user: {
    emailAddress: string;
    displayName: string;
  };
}

export async function verifyDriveAbout(accessToken: string): Promise<DriveUserAbout['user']> {
  const data = await googleFetchJson<DriveUserAbout>(
    'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)',
    accessToken,
  );
  return data.user;
}

export interface DriveFileSummary {
  id: string;
  name: string;
  mimeType: string;
  webViewLink?: string;
  modifiedTime?: string;
}

export async function listDriveFolders(
  accessToken: string,
  parentId?: string,
): Promise<DriveFileSummary[]> {
  const parentClause = parentId ? ` and '${parentId.replace(/'/g, "\\'")}' in parents` : '';
  const q = `mimeType = 'application/vnd.google-apps.folder' and trashed = false${parentClause}`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,webViewLink,modifiedTime)&orderBy=modifiedTime%20desc&pageSize=50`;
  const data = await googleFetchJson<{ files?: DriveFileSummary[] }>(url, accessToken);
  return data.files || [];
}

export async function listDriveSpreadsheets(accessToken: string): Promise<DriveFileSummary[]> {
  const q = `mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,webViewLink,modifiedTime)&orderBy=modifiedTime%20desc&pageSize=50`;
  const data = await googleFetchJson<{ files?: DriveFileSummary[] }>(url, accessToken);
  return data.files || [];
}

export async function getDriveFileIfActive(
  accessToken: string,
  fileId: string,
  options: {
    strict?: boolean;
    assetType?: 'ROOT_FOLDER' | 'SUBFOLDER';
    assetLabel?: string;
  } = {},
): Promise<(DriveFileSummary & { trashed?: boolean; parents?: string[] }) | null> {
  const {
    strict = false,
    assetType = 'ROOT_FOLDER',
    assetLabel = 'Folder Google Drive yang tersimpan',
  } = options;

  try {
    const file = await googleFetchJson<
      DriveFileSummary & { trashed?: boolean; parents?: string[] }
    >(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,webViewLink,trashed,parents`,
      accessToken,
    );
    if (file.trashed) {
      if (strict) {
        throw new WorkspaceAssetAccessError(
          `${assetLabel} berada di Sampah (Trash) Google Drive. Sistem menghentikan proses agar tidak membuat folder ganda atau menimpa ID folder lama.`,
          'WORKSPACE_ASSET_NOT_FOUND',
          assetType,
          404,
        );
      }
      return null;
    }
    return file;
  } catch (err) {
    if (err instanceof WorkspaceTokenError || err instanceof WorkspaceAssetAccessError) {
      throw err;
    }
    if (!strict) {
      return null;
    }
    const httpStatus = (err as { status?: number } | null)?.status;
    if (httpStatus === 403) {
      throw new WorkspaceAssetAccessError(
        `Akses ke ${assetLabel} ditolak oleh Google Drive (HTTP 403). ID folder lama di database tetap dipertahankan dan tidak diganti otomatis.`,
        'WORKSPACE_ASSET_ACCESS_DENIED',
        assetType,
        403,
      );
    }
    if (httpStatus === 404) {
      throw new WorkspaceAssetAccessError(
        `${assetLabel} tidak ditemukan atau tidak dapat diakses oleh akun Google saat ini (HTTP 404). ID folder lama di database tetap dipertahankan agar tidak terjadi folder ganda.`,
        'WORKSPACE_ASSET_NOT_FOUND',
        assetType,
        404,
      );
    }
    throw new WorkspaceAssetAccessError(
      `Gagal memverifikasi ${assetLabel}: ${err instanceof Error ? err.message : 'Kesalahan Google Drive API'}. ID folder lama di database tetap dipertahankan.`,
      'WORKSPACE_LEGACY_ASSET_INACCESSIBLE',
      assetType,
      httpStatus,
    );
  }
}

async function findFolderByName(
  accessToken: string,
  name: string,
  parentId?: string,
): Promise<DriveFileSummary | null> {
  const safeName = name.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const parentFilter = parentId
    ? ` and '${parentId.replace(/'/g, "\\'")}' in parents`
    : ` and 'root' in parents`;
  const q = `name = '${safeName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false${parentFilter}`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,webViewLink)&pageSize=5`;
  const data = await googleFetchJson<{ files?: DriveFileSummary[] }>(url, accessToken);
  return data.files?.[0] || null;
}

async function createDriveFolder(
  accessToken: string,
  name: string,
  parentId?: string,
): Promise<DriveFileSummary> {
  const body: Record<string, unknown> = {
    name,
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentId) {
    body.parents = [parentId];
  }
  return googleFetchJson<DriveFileSummary>(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,webViewLink',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
  );
}

export async function findOrCreateDriveFolder(
  accessToken: string,
  name: string,
  parentId?: string,
): Promise<DriveFileSummary> {
  const existing = await findFolderByName(accessToken, name, parentId);
  if (existing) return existing;
  return createDriveFolder(accessToken, name, parentId);
}

export async function findOrCreateApplicantDriveFolder(
  accessToken: string,
  dokumenPersyaratanFolderId: string,
  registrationNumber: string,
  fullName: string,
  savedFolderId?: string | null,
): Promise<DriveFileSummary> {
  if (savedFolderId && savedFolderId.trim()) {
    const existingById = await getDriveFileIfActive(accessToken, savedFolderId.trim(), {
      strict: false,
    });
    if (existingById) return existingById;
  }

  const folderName = buildApplicantDriveFolderName(registrationNumber, fullName);
  const exact = await findFolderByName(accessToken, folderName, dokumenPersyaratanFolderId);
  if (exact) return exact;

  // Check if an existing folder for the same registration number already exists (prevents duplicates if name changed)
  const safeRegPrefix = `${registrationNumber.trim()} - `.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const safeParentId = dokumenPersyaratanFolderId.replace(/'/g, "\\'");
  const q = `name contains '${safeRegPrefix}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false and '${safeParentId}' in parents`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,webViewLink)&pageSize=10`;
  const matches = await googleFetchJson<{ files?: DriveFileSummary[] }>(url, accessToken);
  const regMatch = (matches.files || []).find((f) =>
    f.name.startsWith(`${registrationNumber.trim()} - `),
  );
  if (regMatch) return regMatch;

  return createDriveFolder(accessToken, folderName, dokumenPersyaratanFolderId);
}

export async function ensureWorkspaceDriveHierarchy(
  accessToken: string,
  existingRootId?: string | null,
  existingSubfolders?: WorkspaceSubfolderMap | null,
  customRootName?: string | null,
): Promise<{
  rootFolderId: string;
  rootFolderName: string;
  rootWebViewLink?: string;
  subfolders: WorkspaceSubfolderMap;
}> {
  const rootName = customRootName?.trim() || WORKSPACE_ROOT_FOLDER_NAME;
  let rootFolder: DriveFileSummary | null = null;

  if (existingRootId && existingRootId.trim()) {
    // Strictly protect existing root folder ID: never silently fall back to creating a duplicate folder
    rootFolder = await getDriveFileIfActive(accessToken, existingRootId.trim(), {
      strict: true,
      assetType: 'ROOT_FOLDER',
      assetLabel: `Folder induk Google Drive "${rootName}"`,
    });
  } else {
    rootFolder = await findOrCreateDriveFolder(accessToken, rootName);
  }

  if (!rootFolder) {
    throw new WorkspaceAssetAccessError(
      `Folder induk Google Drive "${rootName}" tidak dapat diverifikasi.`,
      'WORKSPACE_LEGACY_ASSET_INACCESSIBLE',
      'ROOT_FOLDER',
    );
  }

  const subfolders: WorkspaceSubfolderMap = {};
  for (const def of WORKSPACE_SUBFOLDERS) {
    const saved = existingSubfolders?.[def.key];
    let folder: DriveFileSummary | null = null;
    if (saved?.id && saved.id.trim()) {
      // Strictly protect existing subfolder ID: never silently create a duplicate or overwrite DB
      folder = await getDriveFileIfActive(accessToken, saved.id.trim(), {
        strict: true,
        assetType: 'SUBFOLDER',
        assetLabel: `Subfolder "${def.name}"`,
      });
    } else {
      folder = await findOrCreateDriveFolder(accessToken, def.name, rootFolder.id);
    }

    if (!folder) {
      throw new WorkspaceAssetAccessError(
        `Subfolder "${def.name}" tidak dapat diverifikasi.`,
        'WORKSPACE_LEGACY_ASSET_INACCESSIBLE',
        'SUBFOLDER',
      );
    }

    subfolders[def.key] = {
      id: folder.id,
      name: folder.name,
      webViewLink: folder.webViewLink,
    };
  }

  return {
    rootFolderId: rootFolder.id,
    rootFolderName: rootFolder.name,
    rootWebViewLink: rootFolder.webViewLink,
    subfolders,
  };
}

export async function uploadBufferToDriveFolder(
  accessToken: string,
  params: {
    folderId: string;
    fileName: string;
    mimeType: string;
    buffer: Buffer;
    description?: string;
    appProperties?: Record<string, string>;
  },
): Promise<DriveFileSummary & { size?: string }> {
  const boundary = `spmb_drive_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const metadata = {
    name: params.fileName,
    parents: [params.folderId],
    ...(params.description ? { description: params.description } : {}),
    ...(params.appProperties ? { appProperties: params.appProperties } : {}),
  };

  const part1 = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${params.mimeType || 'application/octet-stream'}\r\n\r\n`,
    'utf8',
  );
  const part2 = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  const multipartBody = Buffer.concat([part1, params.buffer, part2]);

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink,size',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    },
  );

  const text = await res.text();
  let parsed: DriveFileSummary & GoogleApiErrorPayload = {} as DriveFileSummary &
    GoogleApiErrorPayload;
  if (text) {
    try {
      parsed = JSON.parse(text) as DriveFileSummary & GoogleApiErrorPayload;
    } catch {
      parsed = {} as DriveFileSummary & GoogleApiErrorPayload;
    }
  }

  if (!res.ok) {
    const msg =
      parsed?.error?.message ||
      parsed?.error_description ||
      `Gagal mengunggah file "${params.fileName}" ke Google Drive (${res.status}).`;

    if (res.status === 401) {
      const code = classifyGoogleTokenError(msg);
      throw new WorkspaceTokenError(
        code === 'WORKSPACE_TOKEN_EXPIRED'
          ? 'Token akses Google Workspace sudah kedaluwarsa. Silakan otorisasi ulang dengan Akun Google.'
          : 'Token akses Google Workspace tidak valid atau ditolak oleh Google. Silakan otorisasi ulang dengan Akun Google.',
        code,
      );
    }

    const err = new Error(msg);
    (err as Error & { status?: number }).status = res.status;
    throw err;
  }
  return parsed as DriveFileSummary & { size?: string };
}

export async function findDriveFileByNameInFolder(
  accessToken: string,
  folderId: string,
  fileName: string,
): Promise<(DriveFileSummary & { appProperties?: Record<string, string> }) | null> {
  const safeName = fileName.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const safeFolderId = folderId.replace(/'/g, "\\'");
  const q = `name = '${safeName}' and mimeType != 'application/vnd.google-apps.folder' and trashed = false and '${safeFolderId}' in parents`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,webViewLink,modifiedTime,appProperties)&orderBy=modifiedTime%20desc&pageSize=5`;
  const data = await googleFetchJson<{
    files?: Array<DriveFileSummary & { appProperties?: Record<string, string> }>;
  }>(url, accessToken);
  return data.files?.[0] || null;
}

export async function replaceDriveFileBuffer(
  accessToken: string,
  fileId: string,
  params: {
    fileName?: string;
    mimeType: string;
    buffer: Buffer;
    description?: string;
    appProperties?: Record<string, string>;
  },
): Promise<DriveFileSummary & { size?: string }> {
  const boundary = `spmb_drive_patch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const metadata: Record<string, unknown> = {
    ...(params.fileName ? { name: params.fileName } : {}),
    ...(params.description ? { description: params.description } : {}),
    ...(params.appProperties ? { appProperties: params.appProperties } : {}),
  };

  const part1 = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${params.mimeType || 'application/octet-stream'}\r\n\r\n`,
    'utf8',
  );
  const part2 = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  const multipartBody = Buffer.concat([part1, params.buffer, part2]);

  const res = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=multipart&fields=id,name,mimeType,webViewLink,size`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    },
  );

  const text = await res.text();
  let parsed: DriveFileSummary & GoogleApiErrorPayload = {} as DriveFileSummary &
    GoogleApiErrorPayload;
  if (text) {
    try {
      parsed = JSON.parse(text) as DriveFileSummary & GoogleApiErrorPayload;
    } catch {
      parsed = {} as DriveFileSummary & GoogleApiErrorPayload;
    }
  }

  if (!res.ok) {
    const msg =
      parsed?.error?.message ||
      parsed?.error_description ||
      `Gagal memperbarui file di Google Drive (${res.status}).`;

    if (res.status === 401) {
      const code = classifyGoogleTokenError(msg);
      throw new WorkspaceTokenError(
        code === 'WORKSPACE_TOKEN_EXPIRED'
          ? 'Token akses Google Workspace sudah kedaluwarsa. Silakan otorisasi ulang dengan Akun Google.'
          : 'Token akses Google Workspace tidak valid atau ditolak oleh Google. Silakan otorisasi ulang dengan Akun Google.',
        code,
      );
    }

    const err = new Error(msg);
    (err as Error & { status?: number }).status = res.status;
    throw err;
  }
  return parsed as DriveFileSummary & { size?: string };
}

export async function downloadDriveFileContent(
  accessToken: string,
  driveFileId: string,
): Promise<{
  id: string;
  name: string;
  mimeType: string;
  webViewLink?: string;
  buffer: Buffer;
}> {
  const meta = await googleFetchJson<
    DriveFileSummary & { trashed?: boolean; size?: string }
  >(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?fields=id,name,mimeType,webViewLink,trashed,size`,
    accessToken,
  );
  if (meta.trashed) {
    const err = new Error('File di Google Drive berada di Sampah (Trash) atau telah dihapus.');
    (err as Error & { status?: number }).status = 404;
    throw err;
  }

  const mediaRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?alt=media`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );
  if (!mediaRes.ok) {
    const msg = `Gagal mengunduh isi file "${meta.name}" dari Google Drive (${mediaRes.status}).`;
    if (mediaRes.status === 401) {
      throw new WorkspaceTokenError(
        'Token akses Google Workspace tidak valid atau kedaluwarsa. Silakan otorisasi ulang dengan Akun Google.',
        'WORKSPACE_TOKEN_EXPIRED',
      );
    }
    const err = new Error(msg);
    (err as Error & { status?: number }).status = mediaRes.status;
    throw err;
  }

  const arrayBuf = await mediaRes.arrayBuffer();
  return {
    id: meta.id,
    name: meta.name,
    mimeType: meta.mimeType || 'application/octet-stream',
    webViewLink: meta.webViewLink,
    buffer: Buffer.from(arrayBuf),
  };
}

export async function moveDriveFileToFolder(
  accessToken: string,
  fileId: string,
  targetFolderId: string,
): Promise<DriveFileSummary> {
  const current = await getDriveFileIfActive(accessToken, fileId, { strict: false });
  const previousParents = current?.parents?.join(',') || '';
  const query = new URLSearchParams({
    addParents: targetFolderId,
    fields: 'id,name,mimeType,webViewLink',
  });
  if (previousParents) {
    query.set('removeParents', previousParents);
  }
  return googleFetchJson<DriveFileSummary>(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?${query.toString()}`,
    accessToken,
    {
      method: 'PATCH',
      body: JSON.stringify({}),
    },
  );
}

// ---------------------------------------------------------------------------
// B. GOOGLE SHEETS SERVICE (Multi-Tab, Idempotent Upsert by Reg Number)
// ---------------------------------------------------------------------------

interface SpreadsheetMetaResponse {
  spreadsheetId: string;
  properties?: { title?: string };
  spreadsheetUrl?: string;
  sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
}

export async function verifySpreadsheetMeta(
  accessToken: string,
  spreadsheetId: string,
): Promise<SpreadsheetMetaResponse> {
  return googleFetchJson<SpreadsheetMetaResponse>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,properties.title,spreadsheetUrl,sheets.properties(sheetId,title)`,
    accessToken,
  );
}

export async function verifyLegacySpreadsheetAccess(
  accessToken: string,
  spreadsheetId: string,
): Promise<SpreadsheetMetaResponse> {
  try {
    return await verifySpreadsheetMeta(accessToken, spreadsheetId);
  } catch (err) {
    if (err instanceof WorkspaceTokenError || err instanceof WorkspaceAssetAccessError) {
      throw err;
    }
    const httpStatus = (err as { status?: number } | null)?.status;
    if (httpStatus === 403) {
      throw new WorkspaceAssetAccessError(
        'Akses ke Spreadsheet Master Google Sheets yang tersimpan ditolak (HTTP 403). ID Spreadsheet lama tetap dipertahankan dan tidak diganti otomatis.',
        'WORKSPACE_ASSET_ACCESS_DENIED',
        'SPREADSHEET',
        403,
      );
    }
    if (httpStatus === 404) {
      throw new WorkspaceAssetAccessError(
        'Spreadsheet Master Google Sheets yang tersimpan tidak ditemukan atau tidak dapat diakses akun ini (HTTP 404). ID Spreadsheet lama tetap dipertahankan.',
        'WORKSPACE_ASSET_NOT_FOUND',
        'SPREADSHEET',
        404,
      );
    }
    throw new WorkspaceAssetAccessError(
      `Gagal mengakses Spreadsheet Master Google Sheets yang tersimpan: ${err instanceof Error ? err.message : 'Kesalahan Sheets API'}. ID Spreadsheet lama tetap dipertahankan.`,
      'WORKSPACE_LEGACY_ASSET_INACCESSIBLE',
      'SPREADSHEET',
      httpStatus,
    );
  }
}

export async function createSpmbSpreadsheet(
  accessToken: string,
  title: string,
  targetFolderId?: string | null,
): Promise<{
  spreadsheetId: string;
  spreadsheetName: string;
  spreadsheetUrl: string;
}> {
  const created = await googleFetchJson<SpreadsheetMetaResponse>(
    'https://sheets.googleapis.com/v4/spreadsheets',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        properties: { title },
        sheets: SHEETS_MANAGED_TABS.map((t) => ({
          properties: { title: t.title },
        })),
      }),
    },
  );

  if (targetFolderId) {
    try {
      await moveDriveFileToFolder(accessToken, created.spreadsheetId, targetFolderId);
    } catch {
      // Keep created spreadsheet even if folder move fails
    }
  }

  return {
    spreadsheetId: created.spreadsheetId,
    spreadsheetName: created.properties?.title || title,
    spreadsheetUrl:
      created.spreadsheetUrl ||
      `https://docs.google.com/spreadsheets/d/${created.spreadsheetId}/edit`,
  };
}

function columnLetter(colCount: number): string {
  let n = colCount;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result || 'A';
}

export interface SheetApplicantSyncRow {
  registrationNumber: string;
  registrationDate: string;
  registrationMode: string;
  fullName: string;
  gender: string;
  nisn: string;
  nik: string | null;
  birthPlace: string;
  birthDate: string;
  religion: string;
  address: string;
  village: string;
  district: string;
  city: string;
  province: string;
  whatsappNumber: string;
  originSchoolName: string;
  originSchoolNpsn: string | null;
  originSchoolAddress: string | null;
  graduationYear: string;
  registrationPath: string;
  residenceChoice: string;
  currentStatus: string;
  fileReturnStatus: string;
  fileSubmittedDate: string | null;
  fileReturnedDate: string | null;
  fileReceiverName: string | null;
  fileNotes: string | null;
  documentCount: number;
  documentLabels: string;
  interviewStatus: string;
  interviewDate: string | null;
  interviewTime: string | null;
  interviewerName: string | null;
  interviewNotes: string | null;
  initialPaymentStatus: string;
  initialPaymentAmount: number;
  tpaAttended: boolean;
  tpaScore: number | null;
  tpaPassingScore: number;
  tpaResultStatus: string;
  tpaOverrideStatus: string | null;
  tpaSyncSource: string | null;
  tpaTestDate: string | null;
  tpaNotes: string | null;
  fatherName: string;
  fatherJob: string | null;
  fatherEducation: string | null;
  fatherPhone: string | null;
  fatherIncome: string | null;
  motherName: string;
  motherJob: string | null;
  motherEducation: string | null;
  motherPhone: string | null;
  motherIncome: string | null;
  guardianName: string | null;
  guardianPhone: string | null;
  parentAddress: string | null;
  sppMonthly: number;
  sppMonths: number;
  sppTotal: number;
  uppAmount: number;
  otherFeesTotal: number;
  uniformTotalQty: number;
  uniformTotal: number;
  totalBill: number;
  totalPaid: number;
  totalPendingConfirmation: number;
  remainingDue: number;
  billingStatus: string;
  transactionCount: number;
  uniformQuantities: Record<string, number>;
}

export async function syncWorkspaceSheetsData(
  accessToken: string,
  spreadsheetId: string,
  payload: {
    academicYearCode: string;
    applicants: SheetApplicantSyncRow[];
    reportSummary: Pick<ReportSummary, 'breakdowns'>;
    financeSummary?: FinanceRecapSummary;
  },
): Promise<{
  spreadsheetId: string;
  spreadsheetName: string;
  spreadsheetUrl: string;
  syncedApplicants: number;
  updatedRows: number;
  appendedRows: number;
  tabsUpdated: string[];
}> {
  const meta = await verifyLegacySpreadsheetAccess(accessToken, spreadsheetId);
  const existingTitles = new Set(
    (meta.sheets || []).map((s) => s.properties?.title || '').filter(Boolean),
  );

  // Create missing managed tabs without touching any existing user tabs
  const missingTabs = SHEETS_MANAGED_TABS.filter((t) => !existingTitles.has(t.title));
  if (missingTabs.length > 0) {
    await googleFetchJson(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: missingTabs.map((t) => ({
            addSheet: { properties: { title: t.title } },
          })),
        }),
      },
    );
  }

  let totalUpdatedRows = 0;
  let totalAppendedRows = 0;
  const tabsUpdated: string[] = [];

  const upsertTabByRegNo = async (
    tabName: string,
    headers: string[],
    rows: Array<{ regNo: string; cells: Array<string | number> }>,
  ) => {
    const endCol = columnLetter(headers.length);
    const readUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${tabName}!A1:${endCol}`)}`;
    const existingData = await googleFetchJson<{ values?: string[][] }>(readUrl, accessToken);
    const existingRows = existingData.values || [];

    const regRowIndex = new Map<string, number>();
    for (let i = 1; i < existingRows.length; i++) {
      const regCell = String(existingRows[i]?.[0] || '').trim();
      if (regCell && !regRowIndex.has(regCell)) {
        regRowIndex.set(regCell, i + 1); // 1-based sheet row
      }
    }

    const batchUpdates: Array<{ range: string; values: Array<Array<string | number>> }> = [];
    // Ensure header row in row 1
    const firstRow = existingRows[0] || [];
    const headerMismatch =
      firstRow.length !== headers.length || headers.some((h, idx) => firstRow[idx] !== h);
    if (headerMismatch) {
      batchUpdates.push({
        range: `'${tabName}'!A1:${endCol}1`,
        values: [headers],
      });
    }

    const appendValues: Array<Array<string | number>> = [];
    for (const item of rows) {
      const existingRowNum = regRowIndex.get(item.regNo);
      if (existingRowNum) {
        batchUpdates.push({
          range: `'${tabName}'!A${existingRowNum}:${endCol}${existingRowNum}`,
          values: [item.cells],
        });
        totalUpdatedRows += 1;
      } else {
        appendValues.push(item.cells);
        totalAppendedRows += 1;
      }
    }

    if (batchUpdates.length > 0) {
      await googleFetchJson(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
        accessToken,
        {
          method: 'POST',
          body: JSON.stringify({
            valueInputOption: 'RAW',
            data: batchUpdates,
          }),
        },
      );
    }

    if (appendValues.length > 0) {
      await googleFetchJson(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`'${tabName}'!A1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
        accessToken,
        {
          method: 'POST',
          body: JSON.stringify({ values: appendValues }),
        },
      );
    }

    tabsUpdated.push(tabName);
  };

  // Tab 1: Semua_Pendaftar
  await upsertTabByRegNo(
    'Semua_Pendaftar',
    [
      'No. Pendaftaran',
      'Tgl Daftar',
      'Mode Pendaftaran',
      'Nama Lengkap',
      'Jenis Kelamin',
      'NISN',
      'Asal SD/MI',
      'Kecamatan',
      'WhatsApp',
      'Jalur',
      'Status Penerimaan',
      'Status Berkas',
      'Status Wawancara',
      'Pembayaran Awal',
      'Nilai TPA',
      'Status TPA',
      'Total Tagihan',
      'Sudah Dibayar',
      'Sisa Tagihan',
    ],
    payload.applicants.map((a) => ({
      regNo: a.registrationNumber,
      cells: [
        a.registrationNumber,
        a.registrationDate,
        a.registrationMode,
        a.fullName,
        a.gender,
        a.nisn,
        a.originSchoolName,
        a.district,
        a.whatsappNumber,
        a.registrationPath,
        a.currentStatus,
        a.fileReturnStatus,
        a.interviewStatus,
        a.initialPaymentStatus || '-',
        a.tpaScore ?? '-',
        a.tpaResultStatus,
        a.totalBill,
        a.totalPaid,
        a.remainingDue,
      ],
    })),
  );

  // Tab 2: Biodata_Sekolah_Wilayah
  await upsertTabByRegNo(
    'Biodata_Sekolah_Wilayah',
    [
      'No. Pendaftaran',
      'Nama Lengkap',
      'Jenis Kelamin',
      'NISN',
      'NIK',
      'Tempat Lahir',
      'Tanggal Lahir',
      'Agama',
      'Alamat Domisili',
      'Kelurahan',
      'Kecamatan',
      'Kota/Kabupaten',
      'Provinsi',
      'WhatsApp',
      'Asal Sekolah',
      'NPSN Sekolah',
      'Tahun Lulus',
      'Tempat Tinggal',
    ],
    payload.applicants.map((a) => ({
      regNo: a.registrationNumber,
      cells: [
        a.registrationNumber,
        a.fullName,
        a.gender,
        a.nisn,
        a.nik || '-',
        a.birthPlace,
        a.birthDate,
        a.religion,
        a.address,
        a.village,
        a.district,
        a.city,
        a.province,
        a.whatsappNumber,
        a.originSchoolName,
        a.originSchoolNpsn || '-',
        a.graduationYear,
        a.residenceChoice,
      ],
    })),
  );

  // Tab 3: Orang_Tua_Wali
  await upsertTabByRegNo(
    'Orang_Tua_Wali',
    [
      'No. Pendaftaran',
      'Nama Calon Murid',
      'Nama Ayah',
      'Pekerjaan Ayah',
      'Pendidikan Ayah',
      'HP Ayah',
      'Penghasilan Ayah',
      'Nama Ibu',
      'Pekerjaan Ibu',
      'Pendidikan Ibu',
      'HP Ibu',
      'Penghasilan Ibu',
      'Nama Wali',
      'HP Wali',
      'Alamat Orang Tua',
    ],
    payload.applicants.map((a) => ({
      regNo: a.registrationNumber,
      cells: [
        a.registrationNumber,
        a.fullName,
        a.fatherName,
        a.fatherJob || '-',
        a.fatherEducation || '-',
        a.fatherPhone || '-',
        a.fatherIncome || '-',
        a.motherName,
        a.motherJob || '-',
        a.motherEducation || '-',
        a.motherPhone || '-',
        a.motherIncome || '-',
        a.guardianName || '-',
        a.guardianPhone || '-',
        a.parentAddress || '-',
      ],
    })),
  );

  // Tab 4: Kelengkapan_Berkas
  await upsertTabByRegNo(
    'Kelengkapan_Berkas',
    [
      'No. Pendaftaran',
      'Nama Lengkap',
      'Status Pengembalian Berkas',
      'Tgl Diserahkan',
      'Tgl Dikembalikan',
      'Petugas Penerima',
      'Jumlah Lampiran',
      'Daftar Lampiran',
      'Catatan Berkas',
    ],
    payload.applicants.map((a) => ({
      regNo: a.registrationNumber,
      cells: [
        a.registrationNumber,
        a.fullName,
        a.fileReturnStatus,
        a.fileSubmittedDate || '-',
        a.fileReturnedDate || '-',
        a.fileReceiverName || '-',
        a.documentCount,
        a.documentLabels || '-',
        a.fileNotes || '-',
      ],
    })),
  );

  // Tab 5: Wawancara
  await upsertTabByRegNo(
    'Wawancara',
    [
      'No. Pendaftaran',
      'Nama Lengkap',
      'Status Wawancara',
      'Tanggal Wawancara',
      'Jam Wawancara',
      'Pewawancara',
      'Catatan Wawancara',
    ],
    payload.applicants.map((a) => ({
      regNo: a.registrationNumber,
      cells: [
        a.registrationNumber,
        a.fullName,
        a.interviewStatus,
        a.interviewDate || '-',
        a.interviewTime || '-',
        a.interviewerName || '-',
        a.interviewNotes || '-',
      ],
    })),
  );

  // Tab 6: Hasil_TPA
  await upsertTabByRegNo(
    'Hasil_TPA',
    [
      'No. Pendaftaran',
      'Nama Lengkap',
      'Asal Sekolah',
      'Keikutsertaan TPA',
      'Nilai TPA',
      'Batas Kelulusan',
      'Status Hasil TPA',
      'Override Manual',
      'Sumber Data',
      'Tanggal Tes',
      'Catatan',
    ],
    payload.applicants.map((a) => ({
      regNo: a.registrationNumber,
      cells: [
        a.registrationNumber,
        a.fullName,
        a.originSchoolName,
        a.tpaAttended ? 'Sudah Ikut' : 'Belum Ikut',
        a.tpaScore ?? '-',
        a.tpaPassingScore,
        a.tpaResultStatus,
        a.tpaOverrideStatus || '-',
        a.tpaSyncSource || '-',
        a.tpaTestDate || '-',
        a.tpaNotes || '-',
      ],
    })),
  );

  // Tab 7: Pembayaran
  await upsertTabByRegNo(
    'Pembayaran',
    [
      'No. Pendaftaran',
      'Nama Lengkap',
      'Status Pembayaran Awal',
      'Nominal Awal',
      'SPP/Bln',
      'Jml Bulan SPP',
      'Total SPP',
      'UPP',
      'Total Biaya Lainnya',
      'Total Seragam',
      'Total Tagihan',
      'Sudah Dibayar',
      'Menunggu Konfirmasi',
      'Sisa Tagihan',
      'Status Tagihan',
      'Jml Transaksi',
    ],
    payload.applicants.map((a) => ({
      regNo: a.registrationNumber,
      cells: [
        a.registrationNumber,
        a.fullName,
        a.initialPaymentStatus || '-',
        a.initialPaymentAmount,
        a.sppMonthly,
        a.sppMonths,
        a.sppTotal,
        a.uppAmount,
        a.otherFeesTotal,
        a.uniformTotal,
        a.totalBill,
        a.totalPaid,
        a.totalPendingConfirmation,
        a.remainingDue,
        a.billingStatus,
        a.transactionCount,
      ],
    })),
  );

  // Tab 8: Seragam
  await upsertTabByRegNo(
    'Seragam',
    [
      'No. Pendaftaran',
      'Nama Lengkap',
      'Kaos Olahraga',
      'Seragam Nasional',
      'Seragam Pramuka',
      'Seragam Yayasan',
      'Seragam Batik',
      'Seragam Khusus',
      'Total Item Seragam',
      'Total Biaya Seragam',
    ],
    payload.applicants.map((a) => ({
      regNo: a.registrationNumber,
      cells: [
        a.registrationNumber,
        a.fullName,
        a.uniformQuantities.kaosOlahraga || 0,
        a.uniformQuantities.seragamNasional || 0,
        a.uniformQuantities.seragamPramuka || 0,
        a.uniformQuantities.seragamYayasan || 0,
        a.uniformQuantities.seragamBatik || 0,
        a.uniformQuantities.seragamKhusus || 0,
        a.uniformTotalQty,
        a.uniformTotal,
      ],
    })),
  );

  // Summary Tab 9: Rekap_Pendaftaran
  const recapRows: Array<Array<string | number>> = [
    ['REKAPITULASI PENDAFTARAN SPMB SMP XAVERIUS METRO', '', '', '', '', ''],
    ['Tahun Ajaran', payload.academicYearCode, 'Diperbarui', new Date().toLocaleString('id-ID'), '', ''],
    [],
    ['Kategori / Kelompok', 'Label', 'Laki-laki', 'Perempuan', 'Total', 'Diterima'],
  ];
  const pushBreakdown = (
    groupLabel: string,
    rows: Array<{ label: string; male: number; female: number; total: number; accepted: number }>,
  ) => {
    for (const r of rows) {
      recapRows.push([groupLabel, r.label, r.male, r.female, r.total, r.accepted]);
    }
  };
  pushBreakdown('Jenis Kelamin', payload.reportSummary.breakdowns.byGender);
  pushBreakdown('Mode Pendaftaran', payload.reportSummary.breakdowns.byRegistrationMode);
  pushBreakdown('Jalur Pendaftaran', payload.reportSummary.breakdowns.byPath);
  pushBreakdown('Status Penerimaan', payload.reportSummary.breakdowns.byStatus);
  pushBreakdown('Kelengkapan Berkas', payload.reportSummary.breakdowns.byFileReturnStatus);
  pushBreakdown('Status Wawancara', payload.reportSummary.breakdowns.byInterviewStatus);
  pushBreakdown('Pembayaran Awal', payload.reportSummary.breakdowns.byInitialPaymentStatus);
  pushBreakdown('Asal Sekolah', payload.reportSummary.breakdowns.byOriginSchool);

  await googleFetchJson(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent("'Rekap_Pendaftaran'!A1:F300")}:clear`,
    accessToken,
    { method: 'POST', body: JSON.stringify({}) },
  );
  await googleFetchJson(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent("'Rekap_Pendaftaran'!A1")}?valueInputOption=RAW`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({ values: recapRows }),
    },
  );
  tabsUpdated.push('Rekap_Pendaftaran');

  // Summary Tab 10: Rekap_Keuangan
  const fin = payload.financeSummary;
  const finRows: Array<Array<string | number>> = [
    ['REKAPITULASI KEUANGAN & SERAGAM SPMB SMP XAVERIUS METRO', '', ''],
    ['Tahun Ajaran', payload.academicYearCode, new Date().toLocaleString('id-ID')],
    [],
    ['Komponen / Indikator', 'Jumlah / Keterangan', 'Nominal (Rp)'],
    ['Total Pendaftar Dihitung', fin?.totalApplicants ?? 0, ''],
    ['Total Tagihan Seluruh Siswa', '', fin?.totalBillingAll ?? 0],
    ['Total Terbayar Terkonfirmasi', '', fin?.totalPaidConfirmed ?? 0],
    ['Menunggu Konfirmasi', '', fin?.totalPendingConfirmation ?? 0],
    ['Total Sisa Tagihan / Tunggakan', '', fin?.totalArrears ?? 0],
    ['Siswa Lunas', fin?.applicantsPaidFullCount ?? 0, ''],
    ['Siswa Memiliki Tunggakan', fin?.applicantsWithArrearsCount ?? 0, ''],
    [],
    ['RINCIAN PER KOMPONEN BIAYA', '', ''],
    ['Total SPP', `${fin?.sppRecap.sppPayersCount ?? 0} siswa`, fin?.components.totalSpp ?? 0],
    ['Total UPP', `${fin?.uppRecap.uppPayersCount ?? 0} siswa`, fin?.components.totalUpp ?? 0],
    ['Praktik Komputer', '', fin?.components.totalPraktikKomputer ?? 0],
    ['Uang Kegiatan (Pokok)', '', fin?.components.totalUangKegiatanPokok ?? 0],
    ['Uang OSIS', '', fin?.components.totalUangOsis ?? 0],
    ['Uang Pramuka', '', fin?.components.totalUangPramuka ?? 0],
    ['Uang Perpustakaan', '', fin?.components.totalUangPerpustakaan ?? 0],
    ['Tes Psikologi', '', fin?.components.totalTesPsikologi ?? 0],
    ['Buku HK3P', '', fin?.components.totalBukuHk3p ?? 0],
    ['Foto, Kartu & Asuransi', '', fin?.components.totalFotoKartuAsuransi ?? 0],
    ['Sampul Rapor', '', fin?.components.totalSampulRapor ?? 0],
    [],
    ['REKAPITULASI SERAGAM', 'Total Qty', 'Total Nominal (Rp)'],
    ...(fin?.uniformRecap || []).map((u) => [
      u.fullName,
      `${u.totalQty} ${u.unit}`,
      u.totalAmount,
    ]),
    ['TOTAL SERAGAM KESELURUHAN', fin?.uniformGrandTotalQty ?? 0, fin?.uniformGrandTotalAmount ?? 0],
  ];

  await googleFetchJson(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent("'Rekap_Keuangan'!A1:D100")}:clear`,
    accessToken,
    { method: 'POST', body: JSON.stringify({}) },
  );
  await googleFetchJson(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent("'Rekap_Keuangan'!A1")}?valueInputOption=RAW`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({ values: finRows }),
    },
  );
  tabsUpdated.push('Rekap_Keuangan');

  return {
    spreadsheetId,
    spreadsheetName: meta.properties?.title || 'SPMB Spreadsheet',
    spreadsheetUrl:
      meta.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    syncedApplicants: payload.applicants.length,
    updatedRows: totalUpdatedRows,
    appendedRows: totalAppendedRows,
    tabsUpdated,
  };
}

// ---------------------------------------------------------------------------
// C. GOOGLE DOCS SERVICE (Official Branded Editable School Documents)
// ---------------------------------------------------------------------------

interface DocsStructuralElement {
  startIndex?: number;
  endIndex?: number;
  table?: {
    tableRows?: Array<{
      tableCells?: Array<{
        content?: Array<{
          startIndex?: number;
          endIndex?: number;
        }>;
      }>;
    }>;
  };
}

interface DocsDocumentResponse {
  documentId: string;
  title: string;
  body?: {
    content?: DocsStructuralElement[];
  };
}

export async function createFormattedGoogleDoc(
  accessToken: string,
  params: {
    title: string;
    schoolName: string;
    schoolAddress: string;
    schoolPhone: string;
    schoolEmail: string;
    heading: string;
    subHeading?: string;
    docNumber?: string;
    docDateLabel: string;
    openingText: string;
    keyValues?: Array<[string, string]>;
    tableData?: {
      headers: string[];
      rows: string[][];
    } | null;
    closingText: string;
    leftSignerRole: string;
    leftSignerName: string;
    leftSignerNiy?: string | null;
    rightSignerRole: string;
    rightSignerName: string;
    rightSignerNiy?: string | null;
    targetFolderId?: string | null;
  },
): Promise<{
  documentId: string;
  documentUrl: string;
  title: string;
}> {
  const created = await googleFetchJson<DocsDocumentResponse>(
    'https://docs.googleapis.com/v1/documents',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ title: params.title }),
    },
  );
  const documentId = created.documentId;

  // Build sequential text segments and style ranges cleanly
  const chunks: Array<{ text: string; bold?: boolean; fontSize?: number; center?: boolean }> = [
    { text: `${params.schoolName.toUpperCase()}\n`, bold: true, fontSize: 15, center: true },
    {
      text: `${params.schoolAddress}\nTelp: ${params.schoolPhone} | Email: ${params.schoolEmail}\n`,
      fontSize: 9.5,
      center: true,
    },
    { text: '______________________________________________________________________________\n\n', center: true },
    { text: `${params.heading.toUpperCase()}\n`, bold: true, fontSize: 13, center: true },
  ];

  if (params.subHeading) {
    chunks.push({ text: `${params.subHeading}\n`, bold: true, fontSize: 11, center: true });
  }
  if (params.docNumber) {
    chunks.push({ text: `Nomor: ${params.docNumber}\n`, fontSize: 10.5, center: true });
  }
  chunks.push({ text: '\n' });
  chunks.push({ text: `${params.openingText}\n\n`, fontSize: 11 });

  if (params.keyValues && params.keyValues.length > 0) {
    for (const [k, v] of params.keyValues) {
      chunks.push({ text: `${k}: `, bold: true, fontSize: 10.5 });
      chunks.push({ text: `${v}\n`, fontSize: 10.5 });
    }
    chunks.push({ text: '\n' });
  }

  let fullPrefix = '';
  const styleRanges: Array<{
    start: number;
    end: number;
    bold?: boolean;
    fontSize?: number;
    center?: boolean;
  }> = [];

  for (const ch of chunks) {
    const start = 1 + fullPrefix.length;
    fullPrefix += ch.text;
    const end = 1 + fullPrefix.length;
    styleRanges.push({
      start,
      end,
      bold: ch.bold,
      fontSize: ch.fontSize,
      center: ch.center,
    });
  }

  const batch1Requests: Array<Record<string, unknown>> = [
    {
      insertText: {
        location: { index: 1 },
        text: fullPrefix,
      },
    },
  ];

  for (const r of styleRanges) {
    if (r.bold || r.fontSize) {
      batch1Requests.push({
        updateTextStyle: {
          range: { startIndex: r.start, endIndex: r.end },
          textStyle: {
            ...(r.bold ? { bold: true } : {}),
            ...(r.fontSize
              ? { fontSize: { magnitude: r.fontSize, unit: 'PT' } }
              : {}),
            weightedFontFamily: { fontFamily: 'Times New Roman' },
          },
          fields: [
            r.bold ? 'bold' : '',
            r.fontSize ? 'fontSize' : '',
            'weightedFontFamily',
          ]
            .filter(Boolean)
            .join(','),
        },
      });
    }
    if (r.center) {
      batch1Requests.push({
        updateParagraphStyle: {
          range: { startIndex: r.start, endIndex: r.end },
          paragraphStyle: { alignment: 'CENTER' },
          fields: 'alignment',
        },
      });
    }
  }

  const tableRowsCount =
    params.tableData && params.tableData.headers.length > 0
      ? Math.min(80, 1 + params.tableData.rows.length)
      : 0;
  const tableColsCount = params.tableData?.headers.length || 0;
  const tableInsertIndex = 1 + fullPrefix.length;

  if (tableRowsCount > 0 && tableColsCount > 0) {
    batch1Requests.push({
      insertTable: {
        rows: tableRowsCount,
        columns: tableColsCount,
        location: { index: tableInsertIndex },
      },
    });
  }

  await googleFetchJson(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ requests: batch1Requests }),
    },
  );

  // Step 2: Populate native Google Docs table (if present) and append closing + signature block
  const latestDoc = await googleFetchJson<DocsDocumentResponse>(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}`,
    accessToken,
  );

  const batch2Requests: Array<Record<string, unknown>> = [];
  const bodyElements = latestDoc.body?.content || [];
  const docEndIndex = Math.max(
    1,
    (bodyElements[bodyElements.length - 1]?.endIndex ?? 2) - 1,
  );

  // Closing and signatures appended at the end of document
  const closingAndSig = [
    `\n${params.closingText}\n\n`,
    `Metro, ${params.docDateLabel}\n`,
    `${params.leftSignerRole}\t\t\t\t${params.rightSignerRole}\n\n\n\n`,
    `${params.leftSignerName}\t\t\t\t${params.rightSignerName}\n`,
    `${params.leftSignerNiy ? `NIY. ${params.leftSignerNiy}` : ''}\t\t\t\t${params.rightSignerNiy ? `NIY. ${params.rightSignerNiy}` : ''}\n`,
  ].join('');

  batch2Requests.push({
    insertText: {
      location: { index: docEndIndex },
      text: closingAndSig,
    },
  });

  // Populate table cells in reverse index order so earlier indices stay valid
  if (params.tableData && tableRowsCount > 0) {
    const tableElem = bodyElements.find((el) => el.table);
    const allMatrix: string[][] = [
      params.tableData.headers,
      ...params.tableData.rows.slice(0, tableRowsCount - 1),
    ];
    const cellInserts: Array<{ index: number; text: string; isHeader: boolean }> = [];
    const tableRows = tableElem?.table?.tableRows || [];
    for (let r = 0; r < Math.min(tableRows.length, allMatrix.length); r++) {
      const cells = tableRows[r]?.tableCells || [];
      for (let c = 0; c < Math.min(cells.length, allMatrix[r].length); c++) {
        const idx = cells[c]?.content?.[0]?.startIndex;
        const val = String(allMatrix[r][c] ?? '');
        if (typeof idx === 'number' && val) {
          cellInserts.push({ index: idx, text: val, isHeader: r === 0 });
        }
      }
    }
    cellInserts.sort((a, b) => b.index - a.index);
    for (const item of cellInserts) {
      batch2Requests.push({
        insertText: {
          location: { index: item.index },
          text: item.text,
        },
      });
      if (item.isHeader) {
        batch2Requests.push({
          updateTextStyle: {
            range: {
              startIndex: item.index,
              endIndex: item.index + item.text.length,
            },
            textStyle: { bold: true },
            fields: 'bold',
          },
        });
      }
    }
  }

  if (batch2Requests.length > 0) {
    await googleFetchJson(
      `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({ requests: batch2Requests }),
      },
    );
  }

  if (params.targetFolderId) {
    try {
      await moveDriveFileToFolder(accessToken, documentId, params.targetFolderId);
    } catch {
      // Keep created Doc even if folder move fails
    }
  }

  return {
    documentId,
    documentUrl: `https://docs.google.com/document/d/${documentId}/edit`,
    title: params.title,
  };
}

