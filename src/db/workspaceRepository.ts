import crypto from 'crypto';
import { createPool } from './index.ts';
import {
  DEFAULT_DOCS_TEMPLATES,
  WORKSPACE_ROOT_FOLDER_NAME,
  type ApplicantDriveSupersededDocItem,
  type ApplicantPaymentDriveArchiveDto,
  type GlobalDriveBackupAuditSummary,
  type GoogleDocsTemplateConfig,
  type GoogleWorkspaceLogItem,
  type GoogleWorkspaceSettingsDto,
  type PaymentDriveDocKind,
  type WorkspaceSubfolderMap,
  type WorkspaceTokenStatus,
} from '../lib/googleWorkspaceTypes.ts';

const pool = createPool();

let tablesReadyPromise: Promise<void> | null = null;

const REQUIRED_WORKSPACE_TABLES = [
  'google_workspace_settings',
  'google_workspace_logs',
  'applicant_workspace_emails',
  'google_workspace_oauth_tokens',
  'applicant_drive_document_links',
  'applicant_payment_drive_archives',
] as const;

export async function ensureWorkspaceTables(): Promise<void> {
  if (!tablesReadyPromise) {
    tablesReadyPromise = (async () => {
      const checkRes = await pool.query<{ table_name: string }>(
        `SELECT table_name
         FROM information_schema.tables
         WHERE table_schema = 'public'
           AND table_name = ANY($1::text[])`,
        [REQUIRED_WORKSPACE_TABLES],
      );
      const existingTables = new Set(checkRes.rows.map((row) => row.table_name));
      const hasAllTables = REQUIRED_WORKSPACE_TABLES.every((name) => existingTables.has(name));

      if (!hasAllTables) {
        await pool.query(`
          CREATE TABLE IF NOT EXISTS google_workspace_settings (
            id SERIAL PRIMARY KEY,
            is_connected BOOLEAN NOT NULL DEFAULT false,
            connected_email TEXT,
            connected_name TEXT,
            connected_at TIMESTAMP,
            drive_root_folder_id TEXT,
            drive_root_folder_name TEXT NOT NULL DEFAULT 'SPMB SMP XAVERIUS METRO 2027-2028',
            drive_subfolders JSONB NOT NULL DEFAULT '{}'::jsonb,
            drive_auto_upload_docs BOOLEAN NOT NULL DEFAULT false,
            drive_auto_backup_enabled BOOLEAN NOT NULL DEFAULT false,
            drive_last_backup_at TIMESTAMP,
            sheets_spreadsheet_id TEXT,
            sheets_spreadsheet_name TEXT,
            sheets_spreadsheet_url TEXT,
            sheets_auto_sync_enabled BOOLEAN NOT NULL DEFAULT false,
            sheets_last_sync_at TIMESTAMP,
            sheets_last_sync_summary JSONB,
            docs_templates JSONB,
            gmail_templates JSONB,
            gmail_sender_name TEXT NOT NULL DEFAULT 'Panitia SPMB SMP Xaverius Metro',
            updated_by_name TEXT,
            updated_at TIMESTAMP NOT NULL DEFAULT now()
          )
        `);

        await pool.query(`
          CREATE TABLE IF NOT EXISTS google_workspace_logs (
            id SERIAL PRIMARY KEY,
            service TEXT NOT NULL,
            action TEXT NOT NULL,
            status TEXT NOT NULL,
            target_id TEXT,
            target_name TEXT,
            recipient_email TEXT,
            subject TEXT,
            category TEXT,
            applicant_id INTEGER,
            applicant_reg_number TEXT,
            message TEXT NOT NULL,
            created_by_id INTEGER,
            created_by_name TEXT,
            created_at TIMESTAMP NOT NULL DEFAULT now()
          )
        `);

        await pool.query(`
          CREATE TABLE IF NOT EXISTS applicant_workspace_emails (
            applicant_id INTEGER PRIMARY KEY,
            email TEXT NOT NULL,
            updated_at TIMESTAMP NOT NULL DEFAULT now()
          )
        `);

        await pool.query(`
          CREATE TABLE IF NOT EXISTS google_workspace_oauth_tokens (
            id SERIAL PRIMARY KEY,
            provider TEXT NOT NULL UNIQUE DEFAULT 'google',
            connected_email TEXT,
            connected_name TEXT,
            encrypted_refresh_token TEXT,
            encrypted_access_token TEXT,
            access_token_expires_at TIMESTAMP,
            token_scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
            token_status TEXT NOT NULL DEFAULT 'DISCONNECTED',
            token_error_message TEXT,
            connected_by_user_id INTEGER,
            connected_by_name TEXT,
            last_refreshed_at TIMESTAMP,
            created_at TIMESTAMP NOT NULL DEFAULT now(),
            updated_at TIMESTAMP NOT NULL DEFAULT now()
          )
        `);

        await pool.query(`
          CREATE TABLE IF NOT EXISTS applicant_drive_document_links (
            id SERIAL PRIMARY KEY,
            applicant_id INTEGER NOT NULL REFERENCES applicants(id) ON DELETE CASCADE,
            registration_number TEXT NOT NULL,
            document_type TEXT NOT NULL,
            source_file_name TEXT NOT NULL,
            mime_type TEXT NOT NULL,
            file_size INTEGER NOT NULL DEFAULT 0,
            content_sha256 TEXT NOT NULL,
            drive_file_id TEXT NOT NULL,
            drive_file_name TEXT NOT NULL,
            drive_folder_id TEXT NOT NULL,
            drive_folder_name TEXT NOT NULL,
            drive_web_view_link TEXT,
            status TEXT NOT NULL DEFAULT 'ACTIVE',
            superseded_by_drive_file_id TEXT,
            error_message TEXT,
            uploaded_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
            uploaded_by_name TEXT,
            uploaded_at TIMESTAMP NOT NULL DEFAULT now(),
            updated_at TIMESTAMP NOT NULL DEFAULT now()
          )
        `);

        await pool.query(`
          CREATE TABLE IF NOT EXISTS applicant_payment_drive_archives (
            id SERIAL PRIMARY KEY,
            applicant_id INTEGER NOT NULL REFERENCES applicants(id) ON DELETE CASCADE,
            registration_number TEXT NOT NULL,
            applicant_name TEXT NOT NULL,
            doc_kind TEXT NOT NULL,
            version_number INTEGER NOT NULL DEFAULT 1,
            is_latest BOOLEAN NOT NULL DEFAULT true,
            document_date TEXT NOT NULL,
            file_name TEXT NOT NULL,
            mime_type TEXT NOT NULL DEFAULT 'application/pdf',
            file_size INTEGER NOT NULL DEFAULT 0,
            content_sha256 TEXT NOT NULL,
            drive_file_id TEXT NOT NULL,
            drive_folder_id TEXT NOT NULL,
            drive_folder_name TEXT NOT NULL,
            drive_web_view_link TEXT,
            billing_snapshot_summary JSONB,
            uploaded_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
            uploaded_by_name TEXT,
            created_at TIMESTAMP NOT NULL DEFAULT now()
          )
        `);
      }

      const existing = await pool.query(
        `SELECT id FROM google_workspace_settings ORDER BY id ASC LIMIT 1`,
      );
      if (existing.rowCount === 0) {
        await pool.query(
          `INSERT INTO google_workspace_settings (
            drive_root_folder_name,
            docs_templates
          ) VALUES ($1, $2::jsonb)`,
          [
            WORKSPACE_ROOT_FOLDER_NAME,
            JSON.stringify(DEFAULT_DOCS_TEMPLATES),
          ],
        );
      }
    })().catch((err) => {
      tablesReadyPromise = null;
      throw err;
    });
  }
  return tablesReadyPromise;
}

function mergeDocsTemplates(raw: unknown): GoogleDocsTemplateConfig[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_DOCS_TEMPLATES;
  }
  const byType = new Map<string, Partial<GoogleDocsTemplateConfig>>();
  for (const item of raw) {
    if (item && typeof item === 'object' && typeof (item as { type?: unknown }).type === 'string') {
      byType.set((item as { type: string }).type, item as Partial<GoogleDocsTemplateConfig>);
    }
  }
  return DEFAULT_DOCS_TEMPLATES.map((def) => {
    const saved = byType.get(def.type);
    if (!saved) return def;
    return {
      ...def,
      label: typeof saved.label === 'string' && saved.label.trim() ? saved.label.trim() : def.label,
      defaultTitle:
        typeof saved.defaultTitle === 'string' && saved.defaultTitle.trim()
          ? saved.defaultTitle.trim()
          : def.defaultTitle,
      openingText:
        typeof saved.openingText === 'string' && saved.openingText.trim()
          ? saved.openingText.trim()
          : def.openingText,
      closingText:
        typeof saved.closingText === 'string' && saved.closingText.trim()
          ? saved.closingText.trim()
          : def.closingText,
    };
  });
}

function mapSettingsRow(row: Record<string, unknown>): GoogleWorkspaceSettingsDto {
  return {
    isConnected: Boolean(row.is_connected),
    connectedEmail: typeof row.connected_email === 'string' ? row.connected_email : null,
    connectedName: typeof row.connected_name === 'string' ? row.connected_name : null,
    connectedAt: row.connected_at ? new Date(String(row.connected_at)).toISOString() : null,
    driveRootFolderId:
      typeof row.drive_root_folder_id === 'string' ? row.drive_root_folder_id : null,
    driveRootFolderName:
      typeof row.drive_root_folder_name === 'string' && row.drive_root_folder_name
        ? row.drive_root_folder_name
        : WORKSPACE_ROOT_FOLDER_NAME,
    driveSubfolders:
      row.drive_subfolders && typeof row.drive_subfolders === 'object'
        ? (row.drive_subfolders as WorkspaceSubfolderMap)
        : {},
    driveAutoUploadDocs: Boolean(row.drive_auto_upload_docs),
    driveAutoBackupEnabled: Boolean(row.drive_auto_backup_enabled),
    driveLastBackupAt: row.drive_last_backup_at
      ? new Date(String(row.drive_last_backup_at)).toISOString()
      : null,
    sheetsSpreadsheetId:
      typeof row.sheets_spreadsheet_id === 'string' ? row.sheets_spreadsheet_id : null,
    sheetsSpreadsheetName:
      typeof row.sheets_spreadsheet_name === 'string' ? row.sheets_spreadsheet_name : null,
    sheetsSpreadsheetUrl:
      typeof row.sheets_spreadsheet_url === 'string' ? row.sheets_spreadsheet_url : null,
    sheetsAutoSyncEnabled: Boolean(row.sheets_auto_sync_enabled),
    sheetsLastSyncAt: row.sheets_last_sync_at
      ? new Date(String(row.sheets_last_sync_at)).toISOString()
      : null,
    sheetsLastSyncSummary:
      row.sheets_last_sync_summary && typeof row.sheets_last_sync_summary === 'object'
        ? (row.sheets_last_sync_summary as GoogleWorkspaceSettingsDto['sheetsLastSyncSummary'])
        : null,
    docsTemplates: mergeDocsTemplates(row.docs_templates),
    updatedByName: typeof row.updated_by_name === 'string' ? row.updated_by_name : null,
    updatedAt: row.updated_at ? new Date(String(row.updated_at)).toISOString() : null,
  };
}

export async function getWorkspaceSettings(): Promise<GoogleWorkspaceSettingsDto> {
  await ensureWorkspaceTables();
  const res = await pool.query(
    `SELECT * FROM google_workspace_settings ORDER BY id ASC LIMIT 1`,
  );
  if (res.rows[0]) {
    return mapSettingsRow(res.rows[0]);
  }
  return mapSettingsRow({});
}

export async function updateWorkspaceSettings(
  patch: Partial<{
    isConnected: boolean;
    connectedEmail: string | null;
    connectedName: string | null;
    connectedAt: Date | null;
    driveRootFolderId: string | null;
    driveRootFolderName: string;
    driveSubfolders: WorkspaceSubfolderMap;
    driveAutoUploadDocs: boolean;
    driveAutoBackupEnabled: boolean;
    driveLastBackupAt: Date | null;
    sheetsSpreadsheetId: string | null;
    sheetsSpreadsheetName: string | null;
    sheetsSpreadsheetUrl: string | null;
    sheetsAutoSyncEnabled: boolean;
    sheetsLastSyncAt: Date | null;
    sheetsLastSyncSummary: GoogleWorkspaceSettingsDto['sheetsLastSyncSummary'];
    docsTemplates: GoogleDocsTemplateConfig[];
  }>,
  updatedByName: string,
): Promise<GoogleWorkspaceSettingsDto> {
  await ensureWorkspaceTables();
  const current = await getWorkspaceSettings();
  const rowRes = await pool.query(
    `SELECT id FROM google_workspace_settings ORDER BY id ASC LIMIT 1`,
  );
  const id = rowRes.rows[0]?.id;
  if (!id) {
    throw new Error('Pengaturan Google Workspace tidak ditemukan.');
  }

  const nextDocs =
    patch.docsTemplates !== undefined
      ? mergeDocsTemplates(patch.docsTemplates)
      : current.docsTemplates;

  const updatedRes = await pool.query(
    `UPDATE google_workspace_settings SET
      is_connected = $1,
      connected_email = $2,
      connected_name = $3,
      connected_at = $4,
      drive_root_folder_id = $5,
      drive_root_folder_name = $6,
      drive_subfolders = $7::jsonb,
      drive_auto_upload_docs = $8,
      drive_auto_backup_enabled = $9,
      drive_last_backup_at = $10,
      sheets_spreadsheet_id = $11,
      sheets_spreadsheet_name = $12,
      sheets_spreadsheet_url = $13,
      sheets_auto_sync_enabled = $14,
      sheets_last_sync_at = $15,
      sheets_last_sync_summary = $16::jsonb,
      docs_templates = $17::jsonb,
      updated_by_name = $18,
      updated_at = NOW()
    WHERE id = $19
    RETURNING *`,
    [
      patch.isConnected !== undefined ? patch.isConnected : current.isConnected,
      patch.connectedEmail !== undefined ? patch.connectedEmail : current.connectedEmail,
      patch.connectedName !== undefined ? patch.connectedName : current.connectedName,
      patch.connectedAt !== undefined
        ? patch.connectedAt
        : current.connectedAt
          ? new Date(current.connectedAt)
          : null,
      patch.driveRootFolderId !== undefined
        ? patch.driveRootFolderId
        : current.driveRootFolderId,
      patch.driveRootFolderName !== undefined
        ? patch.driveRootFolderName
        : current.driveRootFolderName,
      JSON.stringify(
        patch.driveSubfolders !== undefined
          ? patch.driveSubfolders
          : current.driveSubfolders,
      ),
      patch.driveAutoUploadDocs !== undefined
        ? patch.driveAutoUploadDocs
        : current.driveAutoUploadDocs,
      patch.driveAutoBackupEnabled !== undefined
        ? patch.driveAutoBackupEnabled
        : current.driveAutoBackupEnabled,
      patch.driveLastBackupAt !== undefined
        ? patch.driveLastBackupAt
        : current.driveLastBackupAt
          ? new Date(current.driveLastBackupAt)
          : null,
      patch.sheetsSpreadsheetId !== undefined
        ? patch.sheetsSpreadsheetId
        : current.sheetsSpreadsheetId,
      patch.sheetsSpreadsheetName !== undefined
        ? patch.sheetsSpreadsheetName
        : current.sheetsSpreadsheetName,
      patch.sheetsSpreadsheetUrl !== undefined
        ? patch.sheetsSpreadsheetUrl
        : current.sheetsSpreadsheetUrl,
      patch.sheetsAutoSyncEnabled !== undefined
        ? patch.sheetsAutoSyncEnabled
        : current.sheetsAutoSyncEnabled,
      patch.sheetsLastSyncAt !== undefined
        ? patch.sheetsLastSyncAt
        : current.sheetsLastSyncAt
          ? new Date(current.sheetsLastSyncAt)
          : null,
      JSON.stringify(
        patch.sheetsLastSyncSummary !== undefined
          ? patch.sheetsLastSyncSummary
          : current.sheetsLastSyncSummary,
      ),
      JSON.stringify(nextDocs),
      updatedByName,
      id,
    ],
  );

  return mapSettingsRow(updatedRes.rows[0]);
}

export async function logWorkspaceEvent(params: {
  service: 'DRIVE' | 'SHEETS' | 'DOCS' | 'GMAIL' | 'AUTH';
  action: string;
  status: 'SUCCESS' | 'FAILED' | 'TERKIRIM' | 'GAGAL';
  targetId?: string | null;
  targetName?: string | null;
  recipientEmail?: string | null;
  subject?: string | null;
  category?: string | null;
  applicantId?: number | null;
  applicantRegNumber?: string | null;
  message: string;
  createdById?: number | null;
  createdByName?: string | null;
}) {
  try {
    await ensureWorkspaceTables();
    await pool.query(
      `INSERT INTO google_workspace_logs (
        service, action, status, target_id, target_name, recipient_email,
        subject, category, applicant_id, applicant_reg_number, message,
        created_by_id, created_by_name
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        params.service,
        params.action,
        params.status,
        params.targetId ?? null,
        params.targetName ?? null,
        params.recipientEmail ?? null,
        params.subject ?? null,
        params.category ?? null,
        params.applicantId ?? null,
        params.applicantRegNumber ?? null,
        params.message,
        params.createdById ?? null,
        params.createdByName ?? null,
      ],
    );
  } catch (err) {
    console.error('Failed to log Google Workspace event:', err);
  }
}

export async function listWorkspaceLogs(options?: {
  service?: string;
  limit?: number;
}): Promise<GoogleWorkspaceLogItem[]> {
  await ensureWorkspaceTables();
  const limit = Math.min(200, Math.max(1, options?.limit ?? 80));
  const service = options?.service?.trim().toUpperCase();
  const res = service
    ? await pool.query(
        `SELECT * FROM google_workspace_logs
         WHERE service = $1
         ORDER BY created_at DESC, id DESC
         LIMIT $2`,
        [service, limit],
      )
    : await pool.query(
        `SELECT * FROM google_workspace_logs
         ORDER BY created_at DESC, id DESC
         LIMIT $1`,
        [limit],
      );

  return res.rows.map((r) => ({
    id: Number(r.id),
    service: String(r.service),
    action: String(r.action),
    status: String(r.status),
    targetId: r.target_id ? String(r.target_id) : null,
    targetName: r.target_name ? String(r.target_name) : null,
    recipientEmail: r.recipient_email ? String(r.recipient_email) : null,
    subject: r.subject ? String(r.subject) : null,
    category: r.category ? String(r.category) : null,
    applicantId: r.applicant_id !== null && r.applicant_id !== undefined ? Number(r.applicant_id) : null,
    applicantRegNumber: r.applicant_reg_number ? String(r.applicant_reg_number) : null,
    message: String(r.message),
    createdByName: r.created_by_name ? String(r.created_by_name) : null,
    createdAt: new Date(String(r.created_at)).toISOString(),
  }));
}

export async function getApplicantWorkspaceEmail(applicantId: number): Promise<string | null> {
  await ensureWorkspaceTables();
  const res = await pool.query(
    `SELECT email FROM applicant_workspace_emails WHERE applicant_id = $1 LIMIT 1`,
    [applicantId],
  );
  return res.rows[0]?.email ? String(res.rows[0].email) : null;
}

export async function setApplicantWorkspaceEmail(applicantId: number, email: string): Promise<void> {
  await ensureWorkspaceTables();
  const clean = email.trim().toLowerCase();
  if (!clean) return;
  await pool.query(
    `INSERT INTO applicant_workspace_emails (applicant_id, email, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (applicant_id) DO UPDATE SET
       email = EXCLUDED.email,
       updated_at = NOW()`,
    [applicantId, clean],
  );
}

export interface WorkspaceOAuthTokenRecord {
  provider: string;
  connectedEmail: string | null;
  connectedName: string | null;
  encryptedRefreshToken: string | null;
  encryptedAccessToken: string | null;
  accessTokenExpiresAt: Date | null;
  tokenScopes: string[];
  tokenStatus: WorkspaceTokenStatus;
  tokenErrorMessage: string | null;
  connectedByUserId: number | null;
  connectedByName: string | null;
  lastRefreshedAt: Date | null;
  updatedAt: Date;
}

export interface WorkspaceOAuthPublicSummary {
  hasRefreshToken: boolean;
  tokenStatus: WorkspaceTokenStatus;
  tokenErrorMessage: string | null;
  lastRefreshedAt: string | null;
}

function normalizeTokenStatus(raw: unknown, hasRefreshToken: boolean): WorkspaceTokenStatus {
  if (raw === 'CONNECTED' || raw === 'DISCONNECTED' || raw === 'REVOKED' || raw === 'ERROR') {
    return raw;
  }
  return hasRefreshToken ? 'CONNECTED' : 'DISCONNECTED';
}

function mapOAuthTokenRow(row: Record<string, unknown>): WorkspaceOAuthTokenRecord {
  const encryptedRefreshToken =
    typeof row.encrypted_refresh_token === 'string' && row.encrypted_refresh_token
      ? row.encrypted_refresh_token
      : null;
  return {
    provider: typeof row.provider === 'string' ? row.provider : 'google',
    connectedEmail: typeof row.connected_email === 'string' ? row.connected_email : null,
    connectedName: typeof row.connected_name === 'string' ? row.connected_name : null,
    encryptedRefreshToken,
    encryptedAccessToken:
      typeof row.encrypted_access_token === 'string' && row.encrypted_access_token
        ? row.encrypted_access_token
        : null,
    accessTokenExpiresAt: row.access_token_expires_at
      ? new Date(String(row.access_token_expires_at))
      : null,
    tokenScopes: Array.isArray(row.token_scopes)
      ? row.token_scopes.filter((s): s is string => typeof s === 'string')
      : [],
    tokenStatus: normalizeTokenStatus(row.token_status, Boolean(encryptedRefreshToken)),
    tokenErrorMessage:
      typeof row.token_error_message === 'string' ? row.token_error_message : null,
    connectedByUserId:
      row.connected_by_user_id !== null && row.connected_by_user_id !== undefined
        ? Number(row.connected_by_user_id)
        : null,
    connectedByName: typeof row.connected_by_name === 'string' ? row.connected_by_name : null,
    lastRefreshedAt: row.last_refreshed_at
      ? new Date(String(row.last_refreshed_at))
      : null,
    updatedAt: row.updated_at ? new Date(String(row.updated_at)) : new Date(),
  };
}

export async function getWorkspaceOAuthTokenRecord(): Promise<WorkspaceOAuthTokenRecord | null> {
  await ensureWorkspaceTables();
  const res = await pool.query(
    `SELECT * FROM google_workspace_oauth_tokens WHERE provider = 'google' LIMIT 1`,
  );
  if (!res.rows[0]) return null;
  return mapOAuthTokenRow(res.rows[0]);
}

export async function getWorkspaceOAuthPublicSummary(): Promise<WorkspaceOAuthPublicSummary> {
  const row = await getWorkspaceOAuthTokenRecord();
  if (!row) {
    return {
      hasRefreshToken: false,
      tokenStatus: 'DISCONNECTED',
      tokenErrorMessage: null,
      lastRefreshedAt: null,
    };
  }
  return {
    hasRefreshToken: Boolean(row.encryptedRefreshToken),
    tokenStatus: row.tokenStatus,
    tokenErrorMessage: row.tokenErrorMessage,
    lastRefreshedAt: row.lastRefreshedAt ? row.lastRefreshedAt.toISOString() : null,
  };
}

export async function upsertWorkspaceOAuthTokens(params: {
  connectedEmail: string | null;
  connectedName: string | null;
  encryptedRefreshToken: string;
  encryptedAccessToken: string;
  accessTokenExpiresAt: Date;
  tokenScopes: string[];
  connectedByUserId: number | null;
  connectedByName: string | null;
}): Promise<WorkspaceOAuthTokenRecord> {
  await ensureWorkspaceTables();
  const res = await pool.query(
    `INSERT INTO google_workspace_oauth_tokens (
      provider,
      connected_email,
      connected_name,
      encrypted_refresh_token,
      encrypted_access_token,
      access_token_expires_at,
      token_scopes,
      token_status,
      token_error_message,
      connected_by_user_id,
      connected_by_name,
      last_refreshed_at,
      updated_at
    ) VALUES ('google', $1, $2, $3, $4, $5, $6::jsonb, 'CONNECTED', NULL, $7, $8, NOW(), NOW())
    ON CONFLICT (provider) DO UPDATE SET
      connected_email = EXCLUDED.connected_email,
      connected_name = EXCLUDED.connected_name,
      encrypted_refresh_token = EXCLUDED.encrypted_refresh_token,
      encrypted_access_token = EXCLUDED.encrypted_access_token,
      access_token_expires_at = EXCLUDED.access_token_expires_at,
      token_scopes = EXCLUDED.token_scopes,
      token_status = 'CONNECTED',
      token_error_message = NULL,
      connected_by_user_id = EXCLUDED.connected_by_user_id,
      connected_by_name = EXCLUDED.connected_by_name,
      last_refreshed_at = NOW(),
      updated_at = NOW()
    RETURNING *`,
    [
      params.connectedEmail,
      params.connectedName,
      params.encryptedRefreshToken,
      params.encryptedAccessToken,
      params.accessTokenExpiresAt,
      JSON.stringify(params.tokenScopes),
      params.connectedByUserId,
      params.connectedByName,
    ],
  );
  return mapOAuthTokenRow(res.rows[0]);
}

export async function updateWorkspaceAccessTokenOnly(params: {
  encryptedAccessToken: string;
  accessTokenExpiresAt: Date;
  encryptedRefreshToken?: string | null;
  tokenScopes?: string[];
}): Promise<void> {
  await ensureWorkspaceTables();
  await pool.query(
    `UPDATE google_workspace_oauth_tokens SET
      encrypted_access_token = $1,
      access_token_expires_at = $2,
      encrypted_refresh_token = COALESCE($3, encrypted_refresh_token),
      token_scopes = COALESCE($4::jsonb, token_scopes),
      token_status = 'CONNECTED',
      token_error_message = NULL,
      last_refreshed_at = NOW(),
      updated_at = NOW()
    WHERE provider = 'google'`,
    [
      params.encryptedAccessToken,
      params.accessTokenExpiresAt,
      params.encryptedRefreshToken ?? null,
      params.tokenScopes ? JSON.stringify(params.tokenScopes) : null,
    ],
  );
}

export async function markWorkspaceOAuthStatus(params: {
  tokenStatus: WorkspaceTokenStatus;
  tokenErrorMessage: string | null;
  clearTokens?: boolean;
  disconnectSettings?: boolean;
  updatedByName?: string;
}): Promise<void> {
  await ensureWorkspaceTables();
  if (params.clearTokens) {
    await pool.query(
      `UPDATE google_workspace_oauth_tokens SET
        encrypted_refresh_token = NULL,
        encrypted_access_token = NULL,
        access_token_expires_at = NULL,
        token_status = $1,
        token_error_message = $2,
        updated_at = NOW()
      WHERE provider = 'google'`,
      [params.tokenStatus, params.tokenErrorMessage],
    );
  } else {
    await pool.query(
      `UPDATE google_workspace_oauth_tokens SET
        token_status = $1,
        token_error_message = $2,
        updated_at = NOW()
      WHERE provider = 'google'`,
      [params.tokenStatus, params.tokenErrorMessage],
    );
  }

  if (params.disconnectSettings) {
    await updateWorkspaceSettings(
      { isConnected: false },
      params.updatedByName || 'Sistem OAuth Workspace',
    );
  }
}

export async function clearWorkspaceOAuthTokens(): Promise<void> {
  await ensureWorkspaceTables();
  await pool.query(
    `UPDATE google_workspace_oauth_tokens SET
      encrypted_refresh_token = NULL,
      encrypted_access_token = NULL,
      access_token_expires_at = NULL,
      token_status = 'DISCONNECTED',
      token_error_message = NULL,
      updated_at = NOW()
    WHERE provider = 'google'`,
  );
}

export interface ApplicantDriveDocumentLinkRow {
  id: number;
  applicantId: number;
  registrationNumber: string;
  documentType: string;
  sourceFileName: string;
  mimeType: string;
  fileSize: number;
  contentSha256: string;
  driveFileId: string;
  driveFileName: string;
  driveFolderId: string;
  driveFolderName: string;
  driveWebViewLink: string | null;
  status: string;
  supersededByDriveFileId: string | null;
  errorMessage: string | null;
  uploadedById: number | null;
  uploadedByName: string | null;
  uploadedAt: string;
  updatedAt: string;
}

function mapDriveDocLinkRow(row: Record<string, unknown>): ApplicantDriveDocumentLinkRow {
  return {
    id: Number(row.id),
    applicantId: Number(row.applicant_id),
    registrationNumber: String(row.registration_number),
    documentType: String(row.document_type),
    sourceFileName: String(row.source_file_name),
    mimeType: String(row.mime_type),
    fileSize: Number(row.file_size || 0),
    contentSha256: String(row.content_sha256),
    driveFileId: String(row.drive_file_id),
    driveFileName: String(row.drive_file_name),
    driveFolderId: String(row.drive_folder_id),
    driveFolderName: String(row.drive_folder_name),
    driveWebViewLink: row.drive_web_view_link ? String(row.drive_web_view_link) : null,
    status: String(row.status || 'ACTIVE'),
    supersededByDriveFileId: row.superseded_by_drive_file_id
      ? String(row.superseded_by_drive_file_id)
      : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    uploadedById: row.uploaded_by_id ? Number(row.uploaded_by_id) : null,
    uploadedByName: row.uploaded_by_name ? String(row.uploaded_by_name) : null,
    uploadedAt: row.uploaded_at ? new Date(String(row.uploaded_at)).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(String(row.updated_at)).toISOString() : new Date().toISOString(),
  };
}

function mapPaymentDriveArchiveRow(row: Record<string, unknown>): ApplicantPaymentDriveArchiveDto {
  return {
    id: Number(row.id),
    applicantId: Number(row.applicant_id),
    registrationNumber: String(row.registration_number),
    applicantName: String(row.applicant_name),
    docKind: String(row.doc_kind) as PaymentDriveDocKind,
    versionNumber: Number(row.version_number || 1),
    isLatest: Boolean(row.is_latest),
    documentDate: String(row.document_date),
    fileName: String(row.file_name),
    mimeType: String(row.mime_type || 'application/pdf'),
    fileSize: Number(row.file_size || 0),
    contentSha256: String(row.content_sha256),
    driveFileId: String(row.drive_file_id),
    driveFolderId: String(row.drive_folder_id),
    driveFolderName: String(row.drive_folder_name),
    driveWebViewLink: row.drive_web_view_link ? String(row.drive_web_view_link) : null,
    billingSnapshotSummary:
      row.billing_snapshot_summary && typeof row.billing_snapshot_summary === 'object'
        ? (row.billing_snapshot_summary as Record<string, unknown>)
        : null,
    uploadedByName: row.uploaded_by_name ? String(row.uploaded_by_name) : null,
    createdAt: row.created_at ? new Date(String(row.created_at)).toISOString() : new Date().toISOString(),
  };
}

export async function listApplicantDriveDocumentLinks(
  applicantId: number,
): Promise<{
  active: ApplicantDriveDocumentLinkRow[];
  superseded: ApplicantDriveSupersededDocItem[];
}> {
  await ensureWorkspaceTables();
  const res = await pool.query<Record<string, unknown>>(
    `SELECT * FROM applicant_drive_document_links
     WHERE applicant_id = $1
     ORDER BY uploaded_at DESC, id DESC`,
    [applicantId],
  );
  const mapped = res.rows.map(mapDriveDocLinkRow);
  const active = mapped.filter((r) => r.status === 'ACTIVE' || r.status === 'MISSING_IN_DRIVE');
  const superseded: ApplicantDriveSupersededDocItem[] = mapped
    .filter((r) => r.status === 'SUPERSEDED')
    .map((r) => ({
      id: r.id,
      documentType: r.documentType,
      driveFileId: r.driveFileId,
      driveFileName: r.driveFileName,
      driveWebViewLink: r.driveWebViewLink,
      supersededByDriveFileId: r.supersededByDriveFileId,
      uploadedByName: r.uploadedByName,
      uploadedAt: r.uploadedAt,
    }));
  return { active, superseded };
}

export async function recordApplicantDriveDocumentBackup(params: {
  applicantId: number;
  registrationNumber: string;
  documentType: string;
  sourceFileName: string;
  mimeType: string;
  fileSize: number;
  contentSha256: string;
  driveFileId: string;
  driveFileName: string;
  driveFolderId: string;
  driveFolderName: string;
  driveWebViewLink?: string | null;
  uploadedById?: number | null;
  uploadedByName?: string | null;
}): Promise<{
  link: ApplicantDriveDocumentLinkRow;
  replacedPreviousDriveFileId: string | null;
}> {
  await ensureWorkspaceTables();
  const existingActive = await pool.query<{ id: number; drive_file_id: string }>(
    `SELECT id, drive_file_id FROM applicant_drive_document_links
     WHERE applicant_id = $1 AND document_type = $2 AND status = 'ACTIVE'
     ORDER BY id DESC`,
    [params.applicantId, params.documentType],
  );

  let replacedPreviousDriveFileId: string | null = null;
  if (existingActive.rows.length > 0) {
    replacedPreviousDriveFileId = existingActive.rows[0].drive_file_id;
    await pool.query(
      `UPDATE applicant_drive_document_links
       SET status = 'SUPERSEDED',
           superseded_by_drive_file_id = $1,
           updated_at = NOW()
       WHERE applicant_id = $2 AND document_type = $3 AND status = 'ACTIVE'`,
      [params.driveFileId, params.applicantId, params.documentType],
    );
  }

  const inserted = await pool.query<Record<string, unknown>>(
    `INSERT INTO applicant_drive_document_links (
      applicant_id, registration_number, document_type, source_file_name,
      mime_type, file_size, content_sha256, drive_file_id, drive_file_name,
      drive_folder_id, drive_folder_name, drive_web_view_link, status,
      uploaded_by_id, uploaded_by_name
    ) VALUES (
      $1, $2, $3, $4,
      $5, $6, $7, $8, $9,
      $10, $11, $12, 'ACTIVE',
      $13, $14
    ) RETURNING *`,
    [
      params.applicantId,
      params.registrationNumber,
      params.documentType,
      params.sourceFileName,
      params.mimeType,
      params.fileSize,
      params.contentSha256,
      params.driveFileId,
      params.driveFileName,
      params.driveFolderId,
      params.driveFolderName,
      params.driveWebViewLink ?? null,
      params.uploadedById ?? null,
      params.uploadedByName ?? null,
    ],
  );

  return {
    link: mapDriveDocLinkRow(inserted.rows[0]),
    replacedPreviousDriveFileId,
  };
}

export async function markApplicantDriveLinkStatus(
  linkId: number,
  status: 'ACTIVE' | 'MISSING_IN_DRIVE' | 'FAILED',
  errorMessage?: string | null,
): Promise<void> {
  await ensureWorkspaceTables();
  await pool.query(
    `UPDATE applicant_drive_document_links
     SET status = $1, error_message = $2, updated_at = NOW()
     WHERE id = $3`,
    [status, errorMessage ?? null, linkId],
  );
}

export async function listApplicantPaymentDriveArchives(
  applicantId: number,
): Promise<ApplicantPaymentDriveArchiveDto[]> {
  await ensureWorkspaceTables();
  const res = await pool.query<Record<string, unknown>>(
    `SELECT * FROM applicant_payment_drive_archives
     WHERE applicant_id = $1
     ORDER BY created_at DESC, id DESC`,
    [applicantId],
  );
  return res.rows.map(mapPaymentDriveArchiveRow);
}

export async function findLatestPaymentDriveArchive(
  applicantId: number,
  docKind: PaymentDriveDocKind,
): Promise<ApplicantPaymentDriveArchiveDto | null> {
  await ensureWorkspaceTables();
  const res = await pool.query<Record<string, unknown>>(
    `SELECT * FROM applicant_payment_drive_archives
     WHERE applicant_id = $1 AND doc_kind = $2
     ORDER BY version_number DESC, id DESC
     LIMIT 1`,
    [applicantId, docKind],
  );
  return res.rows[0] ? mapPaymentDriveArchiveRow(res.rows[0]) : null;
}

export async function recordApplicantPaymentDriveArchive(params: {
  applicantId: number;
  registrationNumber: string;
  applicantName: string;
  docKind: PaymentDriveDocKind;
  versionNumber: number;
  documentDate: string;
  fileName: string;
  mimeType?: string;
  fileSize: number;
  contentSha256: string;
  driveFileId: string;
  driveFolderId: string;
  driveFolderName: string;
  driveWebViewLink?: string | null;
  billingSnapshotSummary?: Record<string, unknown> | null;
  uploadedById?: number | null;
  uploadedByName?: string | null;
}): Promise<ApplicantPaymentDriveArchiveDto> {
  await ensureWorkspaceTables();
  // Preserve all previous versions in Drive and DB; only update is_latest flag
  await pool.query(
    `UPDATE applicant_payment_drive_archives
     SET is_latest = false
     WHERE applicant_id = $1 AND doc_kind = $2 AND is_latest = true`,
    [params.applicantId, params.docKind],
  );

  const res = await pool.query<Record<string, unknown>>(
    `INSERT INTO applicant_payment_drive_archives (
      applicant_id, registration_number, applicant_name, doc_kind, version_number,
      is_latest, document_date, file_name, mime_type, file_size, content_sha256,
      drive_file_id, drive_folder_id, drive_folder_name, drive_web_view_link,
      billing_snapshot_summary, uploaded_by_id, uploaded_by_name
    ) VALUES (
      $1, $2, $3, $4, $5,
      true, $6, $7, $8, $9, $10,
      $11, $12, $13, $14,
      $15::jsonb, $16, $17
    ) RETURNING *`,
    [
      params.applicantId,
      params.registrationNumber,
      params.applicantName,
      params.docKind,
      params.versionNumber,
      params.documentDate,
      params.fileName,
      params.mimeType || 'application/pdf',
      params.fileSize,
      params.contentSha256,
      params.driveFileId,
      params.driveFolderId,
      params.driveFolderName,
      params.driveWebViewLink ?? null,
      params.billingSnapshotSummary ? JSON.stringify(params.billingSnapshotSummary) : null,
      params.uploadedById ?? null,
      params.uploadedByName ?? null,
    ],
  );
  return mapPaymentDriveArchiveRow(res.rows[0]);
}

export async function findKnownDriveFileById(driveFileId: string): Promise<{
  driveFileId: string;
  fileName: string | null;
  applicantId: number | null;
  source: 'APPLICANT_DOC' | 'PAYMENT_ARCHIVE' | 'WORKSPACE_LOG';
} | null> {
  await ensureWorkspaceTables();
  const docRes = await pool.query<{
    drive_file_id: string;
    drive_file_name: string;
    applicant_id: number;
  }>(
    `SELECT drive_file_id, drive_file_name, applicant_id
     FROM applicant_drive_document_links
     WHERE drive_file_id = $1
     LIMIT 1`,
    [driveFileId],
  );
  if (docRes.rows[0]) {
    return {
      driveFileId: docRes.rows[0].drive_file_id,
      fileName: docRes.rows[0].drive_file_name,
      applicantId: Number(docRes.rows[0].applicant_id),
      source: 'APPLICANT_DOC',
    };
  }

  const payRes = await pool.query<{
    drive_file_id: string;
    file_name: string;
    applicant_id: number;
  }>(
    `SELECT drive_file_id, file_name, applicant_id
     FROM applicant_payment_drive_archives
     WHERE drive_file_id = $1
     LIMIT 1`,
    [driveFileId],
  );
  if (payRes.rows[0]) {
    return {
      driveFileId: payRes.rows[0].drive_file_id,
      fileName: payRes.rows[0].file_name,
      applicantId: Number(payRes.rows[0].applicant_id),
      source: 'PAYMENT_ARCHIVE',
    };
  }

  const logRes = await pool.query<{
    target_id: string;
    target_name: string | null;
    applicant_id: number | null;
  }>(
    `SELECT target_id, target_name, applicant_id
     FROM google_workspace_logs
     WHERE service = 'DRIVE' AND status = 'SUCCESS' AND target_id = $1
     LIMIT 1`,
    [driveFileId],
  );
  if (logRes.rows[0]) {
    return {
      driveFileId: logRes.rows[0].target_id,
      fileName: logRes.rows[0].target_name,
      applicantId: logRes.rows[0].applicant_id ? Number(logRes.rows[0].applicant_id) : null,
      source: 'WORKSPACE_LOG',
    };
  }

  return null;
}

export function computeBase64DataSha256(dataUrlOrBase64: string): string {
  const clean = dataUrlOrBase64.includes(',') ? dataUrlOrBase64.split(',')[1] : dataUrlOrBase64;
  const buf = Buffer.from(clean || '', 'base64');
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export async function getGlobalDriveBackupAuditSummary(): Promise<GlobalDriveBackupAuditSummary> {
  await ensureWorkspaceTables();
  const [docCountRes, appWithDocsRes, activeLinksRes, payCountRes] = await Promise.all([
    pool.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM applicant_documents WHERE file_data IS NOT NULL AND length(file_data) > 0`,
    ),
    pool.query<{ total: number }>(
      `SELECT count(DISTINCT applicant_id)::int AS total FROM applicant_documents WHERE file_data IS NOT NULL AND length(file_data) > 0`,
    ),
    pool.query<{
      applicant_id: number;
      document_type: string;
      content_sha256: string;
      status: string;
    }>(
      `SELECT applicant_id, document_type, content_sha256, status
       FROM applicant_drive_document_links
       WHERE status = 'ACTIVE'`,
    ),
    pool.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM applicant_payment_drive_archives`,
    ),
  ]);

  const totalDocumentsInDb = Number(docCountRes.rows[0]?.total ?? 0);
  const totalApplicantsWithDocs = Number(appWithDocsRes.rows[0]?.total ?? 0);
  const totalPaymentArchivesInDrive = Number(payCountRes.rows[0]?.total ?? 0);

  const linkMap = new Map<string, { sha256: string }>();
  for (const row of activeLinksRes.rows) {
    linkMap.set(`${row.applicant_id}:${row.document_type}`, { sha256: row.content_sha256 });
  }

  let totalDocumentsBackedUpInDrive = 0;
  let totalChangedDocumentsPendingSync = 0;

  if (totalDocumentsInDb > 0) {
    const batchSize = 50;
    let offset = 0;
    while (offset < totalDocumentsInDb) {
      const batch = await pool.query<{
        applicant_id: number;
        document_type: string;
        file_data: string;
      }>(
        `SELECT applicant_id, document_type, file_data
         FROM applicant_documents
         WHERE file_data IS NOT NULL AND length(file_data) > 0
         ORDER BY id ASC
         LIMIT $1 OFFSET $2`,
        [batchSize, offset],
      );
      if (batch.rows.length === 0) break;
      for (const doc of batch.rows) {
        const linked = linkMap.get(`${doc.applicant_id}:${doc.document_type}`);
        if (!linked) continue;
        const sha = computeBase64DataSha256(doc.file_data);
        if (linked.sha256 === sha) {
          totalDocumentsBackedUpInDrive += 1;
        } else {
          totalChangedDocumentsPendingSync += 1;
        }
      }
      offset += batch.rows.length;
    }
  }

  const totalDocumentsNotYetBackedUp = Math.max(
    0,
    totalDocumentsInDb - totalDocumentsBackedUpInDrive - totalChangedDocumentsPendingSync,
  );

  return {
    totalApplicantsWithDocs,
    totalDocumentsInDb,
    totalDocumentsBackedUpInDrive,
    totalDocumentsNotYetBackedUp,
    totalChangedDocumentsPendingSync,
    totalPaymentArchivesInDrive,
    legacyDocumentsNote:
      totalDocumentsNotYetBackedUp > 0
        ? `Terdapat ${totalDocumentsNotYetBackedUp} dokumen persyaratan di PostgreSQL yang belum memiliki tautan backup terverifikasi di Google Drive. File asli tetap aman di PostgreSQL dan tidak dipindahkan atau dihapus otomatis.`
        : totalDocumentsInDb === 0
          ? 'Belum ada dokumen persyaratan pendaftar yang tersimpan di PostgreSQL.'
          : 'Seluruh dokumen persyaratan pendaftar di PostgreSQL telah terverifikasi memiliki salinan aktif di folder Google Drive DOKUMEN PERSYARATAN.',
  };
}

