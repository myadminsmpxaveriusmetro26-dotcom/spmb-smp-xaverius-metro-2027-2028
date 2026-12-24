import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { Pool, type QueryResult } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
  var _pgliteClient: PGlite | undefined;
  var _pgliteReadyPromise: Promise<void> | undefined;
}

const EMBEDDED_SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  uid TEXT NOT NULL UNIQUE,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  password_hash TEXT,
  role TEXT NOT NULL DEFAULT 'PANITIA',
  is_active BOOLEAN NOT NULL DEFAULT true,
  permissions JSONB,
  last_login_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT now(),
  updated_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS profiles (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  phone TEXT,
  position TEXT,
  avatar_url TEXT,
  theme_preference TEXT NOT NULL DEFAULT 'light',
  updated_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS academic_years (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  registration_prefix TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT',
  is_active BOOLEAN NOT NULL DEFAULT false,
  start_date TEXT,
  end_date TEXT,
  quota INTEGER NOT NULL DEFAULT 250,
  initial_payment_nominal INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT now(),
  updated_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS applicants (
  id SERIAL PRIMARY KEY,
  academic_year_id INTEGER NOT NULL REFERENCES academic_years(id),
  registration_number TEXT NOT NULL UNIQUE,
  registration_date TEXT NOT NULL,
  full_name TEXT NOT NULL,
  gender TEXT NOT NULL,
  nisn TEXT NOT NULL,
  nik TEXT,
  birth_place TEXT NOT NULL,
  birth_date TEXT NOT NULL,
  religion TEXT NOT NULL,
  address TEXT NOT NULL,
  village TEXT NOT NULL,
  district TEXT NOT NULL,
  city TEXT NOT NULL,
  province TEXT NOT NULL,
  whatsapp_number TEXT NOT NULL,
  origin_school_name TEXT NOT NULL,
  origin_school_npsn TEXT,
  origin_school_address TEXT,
  graduation_year TEXT NOT NULL,
  registration_path TEXT NOT NULL,
  academic_achievement TEXT,
  non_academic_achievement TEXT,
  scholarship_info TEXT,
  residence_choice TEXT NOT NULL DEFAULT 'Orang Tua/Wali',
  additional_notes TEXT,
  registration_mode TEXT NOT NULL DEFAULT 'Pendaftaran Offline',
  registration_wave TEXT,
  current_status TEXT NOT NULL DEFAULT 'Menunggu Verifikasi',
  file_return_status TEXT NOT NULL DEFAULT 'Belum kembali',
  file_submitted_date TEXT,
  file_returned_date TEXT,
  file_notes TEXT,
  file_receiver_name TEXT,
  interview_status TEXT NOT NULL DEFAULT 'Belum wawancara',
  interview_date TEXT,
  interview_time TEXT,
  interviewer_name TEXT,
  interview_notes TEXT,
  initial_payment_status TEXT NOT NULL DEFAULT '-',
  initial_payment_amount INTEGER NOT NULL DEFAULT 0,
  initial_payment_date TEXT,
  initial_payment_method TEXT,
  initial_payment_receipt_number TEXT,
  initial_payment_proof_data TEXT,
  initial_payment_proof_name TEXT,
  initial_payment_verifier_name TEXT,
  created_by INTEGER REFERENCES users(id),
  updated_by INTEGER REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT now(),
  updated_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS applicants_reg_num_idx ON applicants (registration_number);

CREATE TABLE IF NOT EXISTS parents (
  id SERIAL PRIMARY KEY,
  applicant_id INTEGER NOT NULL UNIQUE REFERENCES applicants(id) ON DELETE CASCADE,
  father_name TEXT NOT NULL,
  father_job TEXT,
  father_education TEXT,
  father_phone TEXT,
  father_income TEXT,
  mother_name TEXT NOT NULL,
  mother_job TEXT,
  mother_education TEXT,
  mother_phone TEXT,
  mother_income TEXT,
  guardian_name TEXT,
  guardian_phone TEXT,
  parent_address TEXT,
  updated_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS applicant_documents (
  id SERIAL PRIMARY KEY,
  applicant_id INTEGER NOT NULL REFERENCES applicants(id) ON DELETE CASCADE,
  document_type TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  file_data TEXT NOT NULL,
  uploaded_by INTEGER REFERENCES users(id),
  uploaded_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS registration_status (
  id SERIAL PRIMARY KEY,
  applicant_id INTEGER NOT NULL REFERENCES applicants(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  notes TEXT,
  changed_by INTEGER REFERENCES users(id),
  changed_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS activity_logs (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  user_name TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  description TEXT NOT NULL,
  metadata JSONB,
  created_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS school_settings (
  id SERIAL PRIMARY KEY,
  school_name TEXT NOT NULL DEFAULT 'SMP Xaverius Metro',
  app_name TEXT NOT NULL DEFAULT 'SPMB SMP XAVERIUS METRO',
  tagline TEXT NOT NULL DEFAULT 'Smart Admission Management System',
  logo_data TEXT,
  address TEXT NOT NULL DEFAULT 'Jl. Jenderal Sudirman No. 12, Metro Pusat, Kota Metro, Lampung',
  phone TEXT NOT NULL DEFAULT '(0725) 41234',
  email TEXT NOT NULL DEFAULT 'spmb@smpxaveriusmetro.sch.id',
  website TEXT DEFAULT 'https://smpxaveriusmetro.sch.id',
  principal_name TEXT NOT NULL DEFAULT 'Kepala SMP Xaverius Metro',
  principal_nip TEXT DEFAULT '-',
  committee_head_name TEXT NOT NULL DEFAULT 'Sekretaris SPMB',
  secretary_niy TEXT DEFAULT '-',
  treasurer_name TEXT NOT NULL DEFAULT 'Bendahara Sekolah',
  treasurer_niy TEXT DEFAULT '-',
  reg_number_format TEXT NOT NULL DEFAULT 'SPMB-{TAHUN}-{URUT}',
  default_initial_payment_amount INTEGER NOT NULL DEFAULT 0,
  notify_on_new_applicant BOOLEAN NOT NULL DEFAULT true,
  notify_on_incomplete_docs BOOLEAN NOT NULL DEFAULT true,
  notify_on_duplicate_nisn BOOLEAN NOT NULL DEFAULT true,
  income_options JSONB,
  fee_config JSONB,
  updated_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS applicant_payments (
  id SERIAL PRIMARY KEY,
  applicant_id INTEGER NOT NULL UNIQUE REFERENCES applicants(id) ON DELETE CASCADE,
  spp_monthly INTEGER NOT NULL DEFAULT 0,
  spp_months INTEGER NOT NULL DEFAULT 1,
  upp_amount INTEGER NOT NULL DEFAULT 0,
  praktik_komputer INTEGER NOT NULL DEFAULT 25000,
  uang_kegiatan INTEGER NOT NULL DEFAULT 600000,
  uang_osis INTEGER NOT NULL DEFAULT 100000,
  uang_pramuka INTEGER NOT NULL DEFAULT 125000,
  uang_perpustakaan INTEGER NOT NULL DEFAULT 125000,
  tes_psikologi INTEGER NOT NULL DEFAULT 145000,
  buku_hk3p INTEGER NOT NULL DEFAULT 50000,
  foto_kartu_asuransi INTEGER NOT NULL DEFAULT 45000,
  sampul_rapor INTEGER NOT NULL DEFAULT 60000,
  qty_kaos_olahraga INTEGER NOT NULL DEFAULT 0,
  price_kaos_olahraga INTEGER NOT NULL DEFAULT 130000,
  qty_seragam_nasional INTEGER NOT NULL DEFAULT 0,
  price_seragam_nasional INTEGER NOT NULL DEFAULT 190000,
  qty_seragam_pramuka INTEGER NOT NULL DEFAULT 0,
  price_seragam_pramuka INTEGER NOT NULL DEFAULT 215000,
  qty_seragam_yayasan INTEGER NOT NULL DEFAULT 0,
  price_seragam_yayasan INTEGER NOT NULL DEFAULT 190000,
  qty_seragam_batik INTEGER NOT NULL DEFAULT 0,
  price_seragam_batik INTEGER NOT NULL DEFAULT 190000,
  qty_seragam_khusus INTEGER NOT NULL DEFAULT 0,
  price_seragam_khusus INTEGER NOT NULL DEFAULT 200000,
  notes TEXT,
  updated_by INTEGER REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT now(),
  updated_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS applicant_payment_transactions (
  id SERIAL PRIMARY KEY,
  applicant_id INTEGER NOT NULL REFERENCES applicants(id) ON DELETE CASCADE,
  transaction_number TEXT,
  amount INTEGER NOT NULL DEFAULT 0,
  payment_date TEXT NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'Tunai di Sekolah',
  receipt_number TEXT,
  verifier_name TEXT,
  verifier_niy TEXT,
  status TEXT NOT NULL DEFAULT 'TERKONFIRMASI',
  allocation_mode TEXT NOT NULL DEFAULT 'AUTO',
  allocation_category TEXT NOT NULL DEFAULT 'AUTO',
  allocations JSONB,
  notes TEXT,
  proof_data TEXT,
  proof_name TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'INFO',
  is_read BOOLEAN NOT NULL DEFAULT false,
  related_applicant_id INTEGER REFERENCES applicants(id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tpa_settings (
  id SERIAL PRIMARY KEY,
  academic_year_id INTEGER NOT NULL UNIQUE REFERENCES academic_years(id) ON DELETE CASCADE,
  passing_score INTEGER NOT NULL DEFAULT 70,
  google_form_url TEXT,
  google_sheet_url TEXT,
  gas_webhook_url TEXT,
  tpa_schedule_info TEXT,
  last_synced_at TIMESTAMP,
  last_sync_summary JSONB,
  updated_by_name TEXT,
  updated_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS applicant_tpa_scores (
  id SERIAL PRIMARY KEY,
  applicant_id INTEGER NOT NULL UNIQUE REFERENCES applicants(id) ON DELETE CASCADE,
  score INTEGER,
  has_attended BOOLEAN NOT NULL DEFAULT false,
  notes TEXT,
  test_date TEXT,
  submitted_at TEXT,
  sync_source TEXT,
  external_row_key TEXT,
  raw_score_text TEXT,
  input_by_user_id INTEGER REFERENCES users(id),
  input_by_name TEXT,
  manual_override_status TEXT,
  manual_override_reason TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT now(),
  updated_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tpa_history (
  id SERIAL PRIMARY KEY,
  academic_year_id INTEGER REFERENCES academic_years(id) ON DELETE SET NULL,
  applicant_id INTEGER REFERENCES applicants(id) ON DELETE SET NULL,
  action_type TEXT NOT NULL,
  previous_value TEXT,
  new_value TEXT NOT NULL,
  reason TEXT,
  changed_by_name TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tpa_announcements (
  id SERIAL PRIMARY KEY,
  announcement_number TEXT NOT NULL UNIQUE,
  announcement_date TEXT NOT NULL,
  academic_year_id INTEGER REFERENCES academic_years(id) ON DELETE SET NULL,
  academic_year_code TEXT NOT NULL,
  announcement_type TEXT NOT NULL,
  document_type TEXT NOT NULL DEFAULT 'KOLEKTIF',
  selection_mode TEXT NOT NULL DEFAULT 'MANUAL',
  show_scores BOOLEAN NOT NULL DEFAULT true,
  sort_mode TEXT NOT NULL DEFAULT 'RANK_ASC',
  participant_count INTEGER NOT NULL DEFAULT 0,
  passing_score_snapshot INTEGER NOT NULL DEFAULT 70,
  principal_name TEXT NOT NULL,
  principal_nip TEXT,
  notes TEXT,
  snapshot_items JSONB NOT NULL,
  created_by_name TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT now()
);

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
);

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
);

CREATE TABLE IF NOT EXISTS applicant_workspace_emails (
  applicant_id INTEGER PRIMARY KEY,
  email TEXT NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT now()
);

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
);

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
);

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
);
`;

const hasPostgresConfig = Boolean(process.env.SQL_HOST);

function assertPersistentStorageInProduction(): void {
  if (!hasPostgresConfig && process.env.NODE_ENV === 'production') {
    throw new Error(
      'Database permanen (Cloud SQL PostgreSQL) belum terkonfigurasi: variabel SQL_HOST tidak ditemukan pada environment produksi.',
    );
  }
}

function getOrCreatePglite(): PGlite {
  assertPersistentStorageInProduction();
  if (!global._pgliteClient) {
    console.warn(
      '[AI Studio] SQL_HOST not set — using embedded in-memory PostgreSQL (PGlite). Provision Cloud SQL for persistent storage.',
    );
    global._pgliteClient = new PGlite();
    global._pgliteReadyPromise = (async () => {
      await global._pgliteClient!.waitReady;
      await global._pgliteClient!.exec(EMBEDDED_SCHEMA_DDL);
    })();
  }
  return global._pgliteClient;
}

export async function ensureDatabaseReady(): Promise<void> {
  if (hasPostgresConfig) return;
  assertPersistentStorageInProduction();
  getOrCreatePglite();
  if (global._pgliteReadyPromise) {
    await global._pgliteReadyPromise;
  }
}

export const createPool = (): Pool => {
  if (hasPostgresConfig) {
    if (!global._postgresPool) {
      const targetDatabase = process.env.SQL_DB_NAME || 'cloud_sql_development_database';

      global._postgresPool = new Pool({
        host: process.env.SQL_HOST,
        user: process.env.SQL_USER,
        password: process.env.SQL_PASSWORD,
        database: targetDatabase,
        max: 10,
        connectionTimeoutMillis: 15000,
      });

      global._postgresPool.on('error', (err) => {
        console.error('Unexpected error on idle SQL pool client:', err);
      });
    }
    return global._postgresPool;
  }

  if (!global._postgresPool) {
    const client = getOrCreatePglite();
    const pglitePoolShim = {
      async query<R extends Record<string, unknown> = Record<string, unknown>>(
        text: string,
        params?: unknown[],
      ): Promise<QueryResult<R>> {
        await ensureDatabaseReady();
        const res = await client.query<R>(text, params);
        return {
          command: '',
          oid: 0,
          fields: [],
          rows: res.rows,
          rowCount: res.affectedRows ?? res.rows.length,
        };
      },
      on() {
        return this;
      },
    };
    global._postgresPool = pglitePoolShim as unknown as Pool;
  }

  return global._postgresPool;
};

export const db: NodePgDatabase<typeof schema> = hasPostgresConfig
  ? drizzlePg(createPool(), { schema })
  : (drizzlePglite(getOrCreatePglite(), {
      schema,
    }) as unknown as NodePgDatabase<typeof schema>);
