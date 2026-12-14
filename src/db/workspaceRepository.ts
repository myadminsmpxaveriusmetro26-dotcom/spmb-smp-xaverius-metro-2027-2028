import { createPool } from './index.ts';
import {
  DEFAULT_DOCS_TEMPLATES,
  DEFAULT_GMAIL_TEMPLATES,
  WORKSPACE_ROOT_FOLDER_NAME,
  type GmailTemplateConfig,
  type GoogleDocsTemplateConfig,
  type GoogleWorkspaceLogItem,
  type GoogleWorkspaceSettingsDto,
  type WorkspaceSubfolderMap,
} from '../lib/googleWorkspaceTypes.ts';

const pool = createPool();

let tablesReadyPromise: Promise<void> | null = null;

export async function ensureWorkspaceTables(): Promise<void> {
  if (!tablesReadyPromise) {
    tablesReadyPromise = (async () => {
      const existing = await pool.query(
        `SELECT id FROM google_workspace_settings ORDER BY id ASC LIMIT 1`,
      );
      if (existing.rowCount === 0) {
        await pool.query(
          `INSERT INTO google_workspace_settings (
            drive_root_folder_name,
            docs_templates,
            gmail_templates
          ) VALUES ($1, $2::jsonb, $3::jsonb)`,
          [
            WORKSPACE_ROOT_FOLDER_NAME,
            JSON.stringify(DEFAULT_DOCS_TEMPLATES),
            JSON.stringify(DEFAULT_GMAIL_TEMPLATES),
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

function mergeGmailTemplates(raw: unknown): GmailTemplateConfig[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_GMAIL_TEMPLATES;
  }
  const byCat = new Map<string, Partial<GmailTemplateConfig>>();
  for (const item of raw) {
    if (
      item &&
      typeof item === 'object' &&
      typeof (item as { category?: unknown }).category === 'string'
    ) {
      byCat.set(
        (item as { category: string }).category,
        item as Partial<GmailTemplateConfig>,
      );
    }
  }
  return DEFAULT_GMAIL_TEMPLATES.map((def) => {
    const saved = byCat.get(def.category);
    if (!saved) return def;
    return {
      ...def,
      label: typeof saved.label === 'string' && saved.label.trim() ? saved.label.trim() : def.label,
      subject:
        typeof saved.subject === 'string' && saved.subject.trim()
          ? saved.subject.trim()
          : def.subject,
      body: typeof saved.body === 'string' && saved.body.trim() ? saved.body : def.body,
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
    gmailTemplates: mergeGmailTemplates(row.gmail_templates),
    gmailSenderName:
      typeof row.gmail_sender_name === 'string' && row.gmail_sender_name.trim()
        ? row.gmail_sender_name
        : 'Panitia SPMB SMP Xaverius Metro',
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
    gmailTemplates: GmailTemplateConfig[];
    gmailSenderName: string;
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
  const nextGmail =
    patch.gmailTemplates !== undefined
      ? mergeGmailTemplates(patch.gmailTemplates)
      : current.gmailTemplates;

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
      gmail_templates = $18::jsonb,
      gmail_sender_name = $19,
      updated_by_name = $20,
      updated_at = NOW()
    WHERE id = $21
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
      JSON.stringify(nextGmail),
      patch.gmailSenderName !== undefined
        ? patch.gmailSenderName.trim() || current.gmailSenderName
        : current.gmailSenderName,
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
