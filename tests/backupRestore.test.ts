import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { asc, eq } from 'drizzle-orm';
import * as schema from '../src/db/schema.ts';
import { exportFullBackup, restoreFullBackup } from '../src/db/repository.ts';
import { BackupValidationError, type FullBackupSnapshot } from '../src/db/backupRestore.ts';
import {
  computeCanonicalSha256,
  decryptBackupEnvelope,
  encryptBackupEnvelope,
  isEncryptedPasswordHash,
  protectBackupUsersInPlace,
} from '../src/lib/backupCrypto.ts';
import { hashPassword, verifyPassword, getDefaultPermissions } from '../src/lib/security.ts';
import type { FeeConfig } from '../src/lib/finance.ts';

const SCHEMA_DDL = `
CREATE TABLE users (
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

CREATE TABLE profiles (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  phone TEXT,
  position TEXT,
  avatar_url TEXT,
  theme_preference TEXT NOT NULL DEFAULT 'light',
  updated_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE academic_years (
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

CREATE TABLE applicants (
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

CREATE TABLE parents (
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

CREATE TABLE applicant_documents (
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

CREATE TABLE registration_status (
  id SERIAL PRIMARY KEY,
  applicant_id INTEGER NOT NULL REFERENCES applicants(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  notes TEXT,
  changed_by INTEGER REFERENCES users(id),
  changed_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE activity_logs (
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

CREATE TABLE school_settings (
  id SERIAL PRIMARY KEY,
  school_name TEXT NOT NULL DEFAULT 'SMP Xaverius Metro',
  app_name TEXT NOT NULL DEFAULT 'SPMB SMP XAVERIUS METRO',
  tagline TEXT NOT NULL DEFAULT 'Smart Admission Management System',
  logo_data TEXT,
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  website TEXT,
  principal_name TEXT NOT NULL DEFAULT '',
  principal_nip TEXT,
  committee_head_name TEXT NOT NULL DEFAULT '',
  secretary_niy TEXT,
  treasurer_name TEXT NOT NULL DEFAULT '',
  treasurer_niy TEXT,
  reg_number_format TEXT NOT NULL DEFAULT 'SPMB-{TAHUN}-{URUT}',
  default_initial_payment_amount INTEGER NOT NULL DEFAULT 0,
  notify_on_new_applicant BOOLEAN NOT NULL DEFAULT true,
  notify_on_incomplete_docs BOOLEAN NOT NULL DEFAULT true,
  notify_on_duplicate_nisn BOOLEAN NOT NULL DEFAULT true,
  income_options JSONB,
  fee_config JSONB,
  updated_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE applicant_payments (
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

CREATE TABLE applicant_payment_transactions (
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

CREATE TABLE notifications (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'INFO',
  is_read BOOLEAN NOT NULL DEFAULT false,
  related_applicant_id INTEGER REFERENCES applicants(id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE tpa_settings (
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

CREATE TABLE applicant_tpa_scores (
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

CREATE TABLE tpa_history (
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

CREATE TABLE tpa_announcements (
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

CREATE TABLE google_workspace_settings (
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

CREATE TABLE google_workspace_logs (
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

CREATE TABLE applicant_workspace_emails (
  applicant_id INTEGER PRIMARY KEY,
  email TEXT NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT now()
);
`;

async function createIsolatedDb() {
  const client = new PGlite();
  await client.exec(SCHEMA_DDL);
  const db = drizzle(client, { schema });
  // Cast to defaultDb type because drizzle-orm/pglite and node-postgres share the PgDatabase query interface
  return { client, db: db as unknown as Parameters<typeof exportFullBackup>[0] extends never ? never : any };
}

async function seedFullDataset(db: any) {
  const adminHash = hashPassword('AdminXaverius#2026');
  const opHash = hashPassword('OperatorTest#2026');

  const insertedUsers = await db
    .insert(schema.users)
    .values([
      {
        uid: 'firebase-uid-admin-001',
        username: 'admin_xaverius',
        email: 'admin@test.local',
        passwordHash: adminHash,
        role: 'ADMINISTRATOR',
        isActive: true,
        permissions: getDefaultPermissions('ADMINISTRATOR'),
        lastLoginAt: new Date('2026-01-15T08:30:00.000Z'),
        createdAt: new Date('2025-11-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-15T08:30:00.000Z'),
      },
      {
        uid: 'local-operator-002',
        username: 'operator_ppdb',
        email: 'operator@test.local',
        passwordHash: opHash,
        role: 'OPERATOR',
        isActive: true,
        permissions: {
          ...getDefaultPermissions('OPERATOR'),
          canExportReports: false,
        },
        lastLoginAt: new Date('2026-01-16T09:00:00.000Z'),
        createdAt: new Date('2025-11-02T00:00:00.000Z'),
        updatedAt: new Date('2026-01-16T09:00:00.000Z'),
      },
      {
        uid: 'firebase-uid-kepsek-003',
        username: 'kepala_sekolah',
        email: 'kepsek@test.local',
        passwordHash: null,
        role: 'KEPALA_SEKOLAH',
        isActive: true,
        permissions: getDefaultPermissions('KEPALA_SEKOLAH'),
        createdAt: new Date('2025-11-03T00:00:00.000Z'),
        updatedAt: new Date('2025-11-03T00:00:00.000Z'),
      },
      {
        uid: 'local-panitia-004',
        username: 'panitia_tpa',
        email: 'panitia@test.local',
        passwordHash: hashPassword('PanitiaTpa#1'),
        role: 'PANITIA',
        isActive: true,
        permissions: getDefaultPermissions('PANITIA'),
        createdAt: new Date('2025-11-04T00:00:00.000Z'),
        updatedAt: new Date('2025-11-04T00:00:00.000Z'),
      },
      {
        uid: 'local-bendahara-005',
        username: 'bendahara_spmb',
        email: 'bendahara@test.local',
        passwordHash: hashPassword('Bendahara#2'),
        role: 'OPERATOR',
        isActive: false,
        permissions: getDefaultPermissions('OPERATOR'),
        createdAt: new Date('2025-11-05T00:00:00.000Z'),
        updatedAt: new Date('2025-11-05T00:00:00.000Z'),
      },
    ])
    .returning();

  for (const u of insertedUsers) {
    await db.insert(schema.profiles).values({
      userId: u.id,
      fullName: `Profil ${u.username}`,
      phone: '08120000000',
      position: u.role,
      themePreference: 'light',
      updatedAt: new Date('2026-01-10T00:00:00.000Z'),
    });
  }

  const feeConfig = {
    praktikKomputer: 30000,
    uangKegiatan: 650000,
    uangOsis: 110000,
    uangPramuka: 135000,
    uangPerpustakaan: 125000,
    tesPsikologi: 150000,
    bukuHk3p: 55000,
    fotoKartuAsuransi: 45000,
    sampulRapor: 65000,
    uniformPrices: {
      kaosOlahraga: 135000,
      seragamNasional: 195000,
      seragamPramuka: 220000,
      seragamYayasan: 195000,
      seragamBatik: 195000,
      seragamKhusus: 205000,
    },
    _signatureAssets: {
      committeeStampData: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      principalSignatureData: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
    },
  } as FeeConfig & { _signatureAssets: Record<string, string> };

  await db.insert(schema.schoolSettings).values({
    schoolName: 'SMP Xaverius Metro Test',
    appName: 'SPMB SMP XAVERIUS METRO',
    tagline: 'Unggul & Berkarakter',
    logoData: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    address: 'Jl. Test Pendidikan No. 1',
    phone: '0725-12345',
    email: 'info@test.local',
    website: 'https://test.local',
    principalName: 'Sr. Kepala Test',
    principalNip: '198001012005012001',
    committeeHeadName: 'Ketua Panitia Test',
    secretaryNiy: 'NIY-001',
    treasurerName: 'Bendahara Test',
    treasurerNiy: 'NIY-002',
    regNumberFormat: 'SPMB-{TAHUN}-{URUT}',
    defaultInitialPaymentAmount: 550000,
    notifyOnNewApplicant: false,
    notifyOnIncompleteDocs: true,
    notifyOnDuplicateNisn: false,
    incomeOptions: ['< Rp 2.000.000', 'Rp 2.000.000 - Rp 5.000.000'],
    feeConfig,
    updatedAt: new Date('2026-01-12T10:00:00.000Z'),
  });

  const [year1, year2] = await db
    .insert(schema.academicYears)
    .values([
      {
        code: '2026/2027',
        name: 'Tahun Ajaran 2026/2027',
        registrationPrefix: '2026',
        status: 'ACTIVE',
        isActive: true,
        startDate: '2025-11-01',
        endDate: '2026-07-01',
        quota: 240,
        initialPaymentNominal: 500000,
        notes: 'Gelombang Utama',
        createdBy: insertedUsers[0].id,
        createdAt: new Date('2025-11-01T01:00:00.000Z'),
        updatedAt: new Date('2025-11-01T01:00:00.000Z'),
      },
      {
        code: '2027/2028',
        name: 'Tahun Ajaran 2027/2028',
        registrationPrefix: '2027',
        status: 'DRAFT',
        isActive: false,
        quota: 260,
        initialPaymentNominal: 550000,
        createdBy: insertedUsers[1].id,
        createdAt: new Date('2026-01-01T01:00:00.000Z'),
        updatedAt: new Date('2026-01-01T01:00:00.000Z'),
      },
    ])
    .returning();

  const [app1, app2, app3] = await db
    .insert(schema.applicants)
    .values([
      {
        academicYearId: year1.id,
        registrationNumber: 'SPMB-2026-0001',
        registrationDate: '2026-01-10',
        fullName: 'Siswa Uji Satu',
        gender: 'Laki-laki',
        nisn: '0011223344',
        birthPlace: 'Metro',
        birthDate: '2013-05-12',
        religion: 'Katolik',
        address: 'Jl. Mawar 1',
        village: 'Metro',
        district: 'Metro Pusat',
        city: 'Kota Metro',
        province: 'Lampung',
        whatsappNumber: '081234567890',
        originSchoolName: 'SD Xaverius Metro',
        graduationYear: '2026',
        registrationPath: 'Reguler',
        currentStatus: 'Terverifikasi',
        initialPaymentStatus: 'Lunas',
        initialPaymentAmount: 500000,
        initialPaymentDate: '2026-01-11',
        initialPaymentMethod: 'Transfer',
        initialPaymentProofData: 'data:image/png;base64,QUFBQkJD',
        initialPaymentProofName: 'bukti-awal-1.png',
        createdBy: insertedUsers[1].id,
        updatedBy: insertedUsers[3].id,
        createdAt: new Date('2026-01-10T04:00:00.000Z'),
        updatedAt: new Date('2026-01-11T05:00:00.000Z'),
      },
      {
        academicYearId: year1.id,
        registrationNumber: 'SPMB-2026-0002',
        registrationDate: '2026-01-11',
        fullName: 'Siswa Uji Dua',
        gender: 'Perempuan',
        nisn: '0011223355',
        birthPlace: 'Metro',
        birthDate: '2013-08-22',
        religion: 'Kristen',
        address: 'Jl. Melati 2',
        village: 'Iringmulyo',
        district: 'Metro Timur',
        city: 'Kota Metro',
        province: 'Lampung',
        whatsappNumber: '081234567891',
        originSchoolName: 'SD Negeri 1 Metro',
        graduationYear: '2026',
        registrationPath: 'Prestasi',
        currentStatus: 'Menunggu Verifikasi',
        initialPaymentStatus: '-',
        initialPaymentAmount: 0,
        createdBy: insertedUsers[0].id,
        updatedBy: insertedUsers[1].id,
        createdAt: new Date('2026-01-11T04:00:00.000Z'),
        updatedAt: new Date('2026-01-11T04:00:00.000Z'),
      },
      {
        academicYearId: year2.id,
        registrationNumber: 'SPMB-2027-0001',
        registrationDate: '2026-02-01',
        fullName: 'Siswa Uji Tiga',
        gender: 'Laki-laki',
        nisn: '0011223366',
        birthPlace: 'Bandar Lampung',
        birthDate: '2014-01-15',
        religion: 'Islam',
        address: 'Jl. Anggrek 3',
        village: 'Yosorejo',
        district: 'Metro Timur',
        city: 'Kota Metro',
        province: 'Lampung',
        whatsappNumber: '081234567892',
        originSchoolName: 'SD Muhamadiyah',
        graduationYear: '2027',
        registrationPath: 'Reguler',
        currentStatus: 'Terverifikasi',
        initialPaymentStatus: '-',
        initialPaymentAmount: 0,
        createdBy: insertedUsers[3].id,
        updatedBy: insertedUsers[3].id,
        createdAt: new Date('2026-02-01T04:00:00.000Z'),
        updatedAt: new Date('2026-02-01T04:00:00.000Z'),
      },
    ])
    .returning();

  await db.insert(schema.parents).values([
    {
      applicantId: app1.id,
      fatherName: 'Ayah Uji Satu',
      motherName: 'Ibu Uji Satu',
      updatedAt: new Date('2026-01-10T04:05:00.000Z'),
    },
    {
      applicantId: app2.id,
      fatherName: 'Ayah Uji Dua',
      motherName: 'Ibu Uji Dua',
      updatedAt: new Date('2026-01-11T04:05:00.000Z'),
    },
    {
      applicantId: app3.id,
      fatherName: 'Ayah Uji Tiga',
      motherName: 'Ibu Uji Tiga',
      updatedAt: new Date('2026-02-01T04:05:00.000Z'),
    },
  ]);

  const bigPayload = Buffer.alloc(60000, 'X').toString('base64');
  await db.insert(schema.applicantDocuments).values([
    {
      applicantId: app1.id,
      documentType: 'KK',
      fileName: 'kk-siswa-1.pdf',
      mimeType: 'application/pdf',
      fileSize: 45000,
      fileData: `data:application/pdf;base64,${bigPayload}`,
      uploadedBy: insertedUsers[1].id,
      uploadedAt: new Date('2026-01-10T05:00:00.000Z'),
    },
    {
      applicantId: app1.id,
      documentType: 'AKTA',
      fileName: 'akta-siswa-1.png',
      mimeType: 'image/png',
      fileSize: 1200,
      fileData: 'data:image/png;base64,QUFBQkJDREVG',
      uploadedBy: insertedUsers[3].id,
      uploadedAt: new Date('2026-01-10T05:10:00.000Z'),
    },
    {
      applicantId: app2.id,
      documentType: 'PAS_FOTO',
      fileName: 'foto-siswa-2.jpg',
      mimeType: 'image/jpeg',
      fileSize: 2400,
      fileData: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
      uploadedBy: insertedUsers[0].id,
      uploadedAt: new Date('2026-01-11T05:10:00.000Z'),
    },
  ]);

  await db.insert(schema.registrationStatus).values([
    {
      applicantId: app1.id,
      status: 'Menunggu Verifikasi',
      notes: 'Baru daftar',
      changedBy: insertedUsers[1].id,
      changedAt: new Date('2026-01-10T04:00:00.000Z'),
    },
    {
      applicantId: app1.id,
      status: 'Terverifikasi',
      notes: 'Berkas lengkap',
      changedBy: insertedUsers[3].id,
      changedAt: new Date('2026-01-11T09:30:00.000Z'),
    },
  ]);

  await db.insert(schema.applicantPayments).values([
    {
      applicantId: app1.id,
      sppMonthly: 425000,
      sppMonths: 3,
      uppAmount: 2250000,
      praktikKomputer: 30000,
      uangKegiatan: 650000,
      uangOsis: 110000,
      uangPramuka: 135000,
      uangPerpustakaan: 125000,
      tesPsikologi: 150000,
      bukuHk3p: 55000,
      fotoKartuAsuransi: 45000,
      sampulRapor: 65000,
      qtyKaosOlahraga: 2,
      priceKaosOlahraga: 135000,
      qtySeragamNasional: 1,
      priceSeragamNasional: 195000,
      qtySeragamPramuka: 1,
      priceSeragamPramuka: 220000,
      qtySeragamYayasan: 0,
      priceSeragamYayasan: 195000,
      qtySeragamBatik: 1,
      priceSeragamBatik: 195000,
      qtySeragamKhusus: 0,
      priceSeragamKhusus: 205000,
      notes: 'Keringanan UPP khusus',
      updatedBy: insertedUsers[4].id,
      createdAt: new Date('2026-01-11T10:00:00.000Z'),
      updatedAt: new Date('2026-01-12T10:00:00.000Z'),
    },
  ]);

  await db.insert(schema.applicantPaymentTransactions).values([
    {
      applicantId: app1.id,
      transactionNumber: 'TRX-2026-0001',
      amount: 1500000,
      paymentDate: '2026-01-12',
      paymentMethod: 'Transfer Bank',
      receiptNumber: 'KW-0001',
      verifierName: 'Bendahara Test',
      verifierNiy: 'NIY-002',
      status: 'TERKONFIRMASI',
      allocationMode: 'MANUAL',
      allocationCategory: 'UPP_DAN_SPP',
      allocations: [
        { key: 'uppAmount', label: 'UPP', amount: 1075000 },
        { key: 'spp', label: 'SPP Bulan 1', amount: 425000 },
      ],
      notes: 'Cicilan pertama',
      proofData: 'data:image/png;base64,UFJPT0YxMjM=',
      proofName: 'transfer-1.png',
      createdBy: insertedUsers[4].id,
      createdAt: new Date('2026-01-12T11:00:00.000Z'),
    },
  ]);

  await db.insert(schema.tpaSettings).values([
    {
      academicYearId: year1.id,
      passingScore: 72,
      googleFormUrl: 'https://forms.gle/test-tpa',
      googleSheetUrl: 'https://docs.google.com/spreadsheets/d/test',
      gasWebhookUrl: 'https://script.google.com/macros/s/test/exec',
      tpaScheduleInfo: 'Sabtu, 14 Februari 2026 pukul 08.00 WIB',
      lastSyncedAt: new Date('2026-01-20T07:00:00.000Z'),
      lastSyncSummary: {
        totalSheetRows: 40,
        matchedCount: 38,
        updatedCount: 2,
        skippedEmptyCount: 0,
        unmatchedCount: 2,
        unmatchedSamples: ['9999999999'],
      },
      updatedByName: 'panitia_tpa',
      updatedAt: new Date('2026-01-20T07:00:00.000Z'),
    },
  ]);

  await db.insert(schema.applicantTpaScores).values([
    {
      applicantId: app1.id,
      score: 88,
      hasAttended: true,
      notes: 'Nilai sangat baik',
      testDate: '2026-02-14',
      submittedAt: '2026-02-14 09:45:00',
      syncSource: 'MANUAL',
      inputByUserId: insertedUsers[3].id,
      inputByName: 'panitia_tpa',
      manualOverrideStatus: 'LULUS',
      manualOverrideReason: 'Nilai di atas batas kelulusan',
      createdAt: new Date('2026-02-14T10:00:00.000Z'),
      updatedAt: new Date('2026-02-14T10:00:00.000Z'),
    },
    {
      applicantId: app2.id,
      score: 65,
      hasAttended: true,
      notes: 'Remedial wawancara',
      testDate: '2026-02-14',
      syncSource: 'GOOGLE_SHEET',
      externalRowKey: 'ROW-12',
      rawScoreText: '65',
      inputByUserId: insertedUsers[1].id,
      inputByName: 'operator_ppdb',
      createdAt: new Date('2026-02-14T10:05:00.000Z'),
      updatedAt: new Date('2026-02-14T10:05:00.000Z'),
    },
  ]);

  await db.insert(schema.tpaHistory).values([
    {
      academicYearId: year1.id,
      applicantId: app1.id,
      actionType: 'SCORE_UPDATE',
      previousValue: '80',
      newValue: '88',
      reason: 'Koreksi soal bonus',
      changedByName: 'panitia_tpa',
      createdAt: new Date('2026-02-14T11:00:00.000Z'),
    },
    {
      academicYearId: year1.id,
      applicantId: null,
      actionType: 'PASSING_SCORE_CHANGE',
      previousValue: '70',
      newValue: '72',
      reason: 'Rapat panitia',
      changedByName: 'admin_xaverius',
      createdAt: new Date('2026-01-19T14:00:00.000Z'),
    },
  ]);

  await db.insert(schema.tpaAnnouncements).values([
    {
      announcementNumber: '421.3/015/SPMB-SMPXM/II/2026',
      announcementDate: '2026-02-18',
      academicYearId: year1.id,
      academicYearCode: '2026/2027',
      announcementType: 'LULUS_TPA',
      documentType: 'KOLEKTIF',
      selectionMode: 'AUTO_PASSED',
      showScores: true,
      sortMode: 'RANK_ASC',
      participantCount: 1,
      passingScoreSnapshot: 72,
      principalName: 'Sr. Kepala Test',
      principalNip: '198001012005012001',
      notes: 'Pengumuman Gelombang 1',
      snapshotItems: [
        {
          applicantId: app1.id,
          registrationNumber: 'SPMB-2026-0001',
          fullName: 'Siswa Uji Satu',
          originSchoolName: 'SD Xaverius Metro',
          score: 88,
          rank: 1,
          passingScore: 72,
          resultStatus: 'LULUS',
          isManualOverride: false,
        },
      ],
      createdByName: 'admin_xaverius',
      createdAt: new Date('2026-02-18T08:00:00.000Z'),
    },
  ]);

  // Seed 620 activityLogs to prove >500 cap is completely removed
  const logBatch = [];
  for (let i = 1; i <= 620; i++) {
    const u = insertedUsers[i % insertedUsers.length];
    logBatch.push({
      userId: u.id,
      userName: u.username,
      action: i % 2 === 0 ? 'UPDATE_APPLICANT' : 'CREATE_APPLICANT',
      entityType: 'APPLICANT',
      entityId: String(app1.id),
      description: `Log historis ke-${i}`,
      metadata: { seq: i },
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
    });
  }
  await db.insert(schema.activityLogs).values(logBatch);

  return { insertedUsers, year1, year2, app1, app2, app3, adminHash, opHash };
}

async function runTests() {
  console.log('=== Menjalankan Audit & Pengujian Backup/Restore Database SPMB (PostgreSQL/PGlite) ===');
  const tempSafetyDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'spmb-safety-'));

  try {
    // -----------------------------------------------------------------------
    // TEST 1 & 2: Full Export 14 tables + Pagination + >500 logs + Encryption
    // -----------------------------------------------------------------------
    const { db: db1 } = await createIsolatedDb();
    const seed1 = await seedFullDataset(db1);

    const exported1 = await exportFullBackup({
      dbClient: db1,
      pageSize: 50,
      heavyPageSize: 2,
    });

    assert.equal(exported1.schemaVersion, '1.4', 'Schema version must be 1.4');
    assert.equal(exported1.integrity.verifiedComplete, true, 'Integrity verifiedComplete must be true');
    assert.equal(exported1.data.users.length, 5, 'All 5 users must be exported');
    assert.equal(exported1.data.activityLogs.length, 620, 'All 620 activityLogs must be exported (no 500 cap)');
    assert.equal(exported1.data.schoolSettings.length, 1);
    assert.equal(exported1.data.academicYears.length, 2);
    assert.equal(exported1.data.applicants.length, 3);
    assert.equal(exported1.data.parents.length, 3);
    assert.equal(exported1.data.applicantDocuments.length, 3);
    assert.equal(exported1.data.registrationStatus.length, 2);
    assert.equal(exported1.data.applicantPayments.length, 1);
    assert.equal(exported1.data.applicantPaymentTransactions.length, 1);
    assert.equal(exported1.data.tpaSettings.length, 1);
    assert.equal(exported1.data.applicantTpaScores.length, 2);
    assert.equal(exported1.data.tpaHistory.length, 2);
    assert.equal(exported1.data.tpaAnnouncements.length, 1);
    assert.equal(
      computeCanonicalSha256(exported1.data),
      exported1.integrity.checksumSha256,
      'Canonical SHA-256 must match',
    );
    console.log('[PASS] Test 1: Export penuh 14 kelompok tabel + pagination + >500 activityLogs (620 baris) + checksum');

    // Field-level passwordHash encryption & Full-file envelope encryption
    const protectedBackup = protectBackupUsersInPlace(exported1, 'test-server-secret');
    for (const u of protectedBackup.data.users) {
      if (u.passwordHash !== null) {
        assert.ok(
          isEncryptedPasswordHash(u.passwordHash),
          'Exported passwordHash must be encrypted with enc:v1:',
        );
        assert.notEqual(u.passwordHash, seed1.adminHash);
      }
    }
    const envelope = encryptBackupEnvelope(protectedBackup, 'RahasiaXaverius!2026');
    assert.equal(envelope.format, 'SPMB_ENCRYPTED_BACKUP');
    assert.equal(envelope.requiresPassphrase, true);
    assert.throws(
      () => decryptBackupEnvelope(envelope, 'SalahPassword'),
      /Kata sandi dekripsi backup salah/,
      'Wrong passphrase must reject cleanly',
    );
    const decryptedFromEnvelope = decryptBackupEnvelope<FullBackupSnapshot>(
      envelope,
      'RahasiaXaverius!2026',
    );
    assert.equal(decryptedFromEnvelope.data.activityLogs.length, 620);
    console.log('[PASS] Test 2: Enkripsi passwordHash AES-256-GCM + envelope terenkripsi & proteksi passphrase');

    // -----------------------------------------------------------------------
    // TEST 3 & 4: Restore with Shifted IDs (oldId != newId), User/Admin Protection, Non-Backup Tables
    // -----------------------------------------------------------------------
    const { db: db2 } = await createIsolatedDb();
    // Advance SERIAL counters & seed existing users, notifications, workspace tables
    const preUsers = await db2
      .insert(schema.users)
      .values([
        {
          uid: 'dummy-1',
          username: 'dummy_deleted_1',
          email: 'd1@test.local',
          role: 'PANITIA',
          isActive: false,
        },
        {
          uid: 'firebase-uid-admin-001',
          username: 'admin_xaverius',
          email: 'admin@test.local',
          passwordHash: seed1.adminHash,
          role: 'ADMINISTRATOR',
          isActive: true,
          permissions: getDefaultPermissions('ADMINISTRATOR'),
        },
        {
          uid: 'existing-active-not-in-backup',
          username: 'guru_baru_aktif',
          email: 'gurubaru@test.local',
          passwordHash: hashPassword('GuruBaru#1'),
          role: 'OPERATOR',
          isActive: true,
          permissions: getDefaultPermissions('OPERATOR'),
        },
      ])
      .returning();
    const executingAdminId = preUsers[1].id;
    const preservedUserId = preUsers[2].id;

    // Shift academic_years & applicants SERIAL so restored IDs != exported IDs!
    const [preYear] = await db2
      .insert(schema.academicYears)
      .values({
        code: 'PRE-OLD-YEAR',
        name: 'Pre Existing',
        registrationPrefix: 'PRE',
        status: 'DRAFT',
        isActive: false,
        quota: 100,
        initialPaymentNominal: 0,
      })
      .returning();
    const [preApp] = await db2
      .insert(schema.applicants)
      .values({
        academicYearId: preYear.id,
        registrationNumber: 'PRE-0001',
        registrationDate: '2025-01-01',
        fullName: 'Pre Applicant',
        gender: 'Laki-laki',
        nisn: '9999990001',
        birthPlace: 'Metro',
        birthDate: '2013-01-01',
        religion: 'Katolik',
        address: 'Jl. Pre',
        village: 'Metro',
        district: 'Metro',
        city: 'Metro',
        province: 'Lampung',
        whatsappNumber: '080000',
        originSchoolName: 'SD Pre',
        graduationYear: '2025',
        registrationPath: 'Reguler',
      })
      .returning();
    // Advance sequences explicitly so restored year1.id != 1 and app1.id != 1
    await db2.delete(schema.applicants).where(eq(schema.applicants.id, preApp.id));
    await db2.delete(schema.academicYears).where(eq(schema.academicYears.id, preYear.id));
    // Re-insert temp applicant at id=1 just to verify notifications relinking works
    const [oldAppForNotif] = await db2
      .insert(schema.academicYears)
      .values({
        code: 'PRE-TEMP-2',
        name: 'Pre Temp 2',
        registrationPrefix: 'PRT',
        status: 'DRAFT',
        isActive: false,
        quota: 10,
        initialPaymentNominal: 0,
      })
      .returning();
    const [tempAppSlot] = await db2
      .insert(schema.applicants)
      .values({
        academicYearId: oldAppForNotif.id,
        registrationNumber: 'PRT-0001',
        registrationDate: '2025-01-01',
        fullName: 'Temp App',
        gender: 'Laki-laki',
        nisn: '9999990002',
        birthPlace: 'Metro',
        birthDate: '2013-01-01',
        religion: 'Katolik',
        address: 'Jl. Pre',
        village: 'Metro',
        district: 'Metro',
        city: 'Metro',
        province: 'Lampung',
        whatsappNumber: '080000',
        originSchoolName: 'SD Pre',
        graduationYear: '2025',
        registrationPath: 'Reguler',
      })
      .returning();

    // Seed non-backup tables on db2
    await db2.insert(schema.notifications).values({
      title: 'Notif Penting',
      message: 'Jangan terhapus',
      relatedApplicantId: tempAppSlot.id,
    });
    await db2.insert(schema.googleWorkspaceSettings).values({
      isConnected: true,
      connectedEmail: 'panitia@smpxaveriusmetro.sch.id',
      driveRootFolderName: 'Folder Workspace Tersimpan',
    });
    await db2.insert(schema.googleWorkspaceLogs).values({
      service: 'DRIVE',
      action: 'UPLOAD',
      status: 'SUCCESS',
      message: 'Log workspace tetap aman',
    });
    await db2.insert(schema.applicantWorkspaceEmails).values({
      applicantId: 999,
      email: 'ortu@example.com',
    });

    // Attempt malicious backup modification where backup tries to deactivate executing admin (still keeping valid checksum)
    const tamperedAdminBackup = structuredClone(protectedBackup);
    const adminInBackup = tamperedAdminBackup.data.users.find(
      (u) => u.uid === 'firebase-uid-admin-001',
    );
    assert.ok(adminInBackup);
    adminInBackup.isActive = false;
    adminInBackup.role = 'PANITIA';
    // Recompute checksum over unprotected payload to test admin self-protection specifically
    const unprotectedForChecksum = structuredClone(exported1);
    const admUnprot = unprotectedForChecksum.data.users.find(
      (u) => u.uid === 'firebase-uid-admin-001',
    )!;
    admUnprot.isActive = false;
    admUnprot.role = 'PANITIA';
    tamperedAdminBackup.integrity.checksumSha256 = computeCanonicalSha256(
      unprotectedForChecksum.data,
    );

    const restoreReport2 = await restoreFullBackup(
      tamperedAdminBackup,
      executingAdminId,
      'admin_xaverius',
      {
        dbClient: db2,
        confirmed: true,
        requireConfirmation: true,
        saveSafetyBackup: true,
        safetyBackupDir: tempSafetyDir,
        encryptionSecretOverride: 'test-server-secret',
        verifyFirebaseUsers: async (uids) => ({
          status: 'PARTIAL_MISSING',
          checkedCount: 2,
          verifiedUids: ['firebase-uid-admin-001'],
          missingUids: uids.includes('firebase-uid-kepsek-003')
            ? ['firebase-uid-kepsek-003']
            : [],
          localOnlyUids: uids.filter((u) => u.startsWith('local-')),
          message: 'Mock partial check',
        }),
      },
    );

    assert.equal(restoreReport2.success, true);
    assert.ok(restoreReport2.safetyBackupPath && fs.existsSync(restoreReport2.safetyBackupPath));
    assert.equal(restoreReport2.integrityChecks.activeAdminProtected, true);
    assert.equal(restoreReport2.firebaseAuthStatus.status, 'PARTIAL_MISSING');
    assert.equal(restoreReport2.restoredCounts.activityLogs, 620);
    assert.equal(restoreReport2.afterCounts.activityLogs, 621, '620 historical + 1 RESTORE_DB');

    // Verify shifted IDs genuinely differed from old IDs and all FKs remapped properly!
    const db2Years = await db2.select().from(schema.academicYears).orderBy(asc(schema.academicYears.id));
    const db2Apps = await db2.select().from(schema.applicants).orderBy(asc(schema.applicants.id));
    const db2Users = await db2.select().from(schema.users).orderBy(asc(schema.users.id));
    assert.notEqual(db2Years[0].id, 1, 'yearId shifted (oldId != newId)');
    assert.notEqual(db2Apps[0].id, 1, 'applicantId shifted (oldId != newId)');

    const db2Admin = db2Users.find((u: any) => u.id === executingAdminId);
    assert.equal(db2Admin.isActive, true, 'Executing admin protected from deactivation');
    assert.equal(db2Admin.role, 'ADMINISTRATOR', 'Executing admin protected from role downgrade');

    const db2Preserved = db2Users.find((u: any) => u.id === preservedUserId);
    assert.ok(db2Preserved && db2Preserved.isActive, 'Active user outside backup must be preserved');

    const db2Operator = db2Users.find((u: any) => u.username === 'operator_ppdb');
    assert.ok(db2Operator && db2Operator.passwordHash, 'Restored user passwordHash exists');
    assert.equal(
      verifyPassword('OperatorTest#2026', db2Operator.passwordHash),
      true,
      'Original passwordHash works directly without re-hashing!',
    );
    assert.equal(db2Operator.permissions.canExportReports, false, 'Custom permissions JSONB preserved');

    // Verify historical createdBy / updatedBy / uploadedBy / changedBy / inputByUserId NOT overwritten to executingAdminId
    assert.equal(db2Apps[0].createdBy, db2Operator.id, 'Applicant createdBy remapped to operator ID, not admin');
    const db2Panitia = db2Users.find((u: any) => u.username === 'panitia_tpa');
    assert.equal(db2Apps[0].updatedBy, db2Panitia.id, 'Applicant updatedBy remapped to panitia ID');
    const db2TpaScores = await db2.select().from(schema.applicantTpaScores).orderBy(asc(schema.applicantTpaScores.id));
    assert.equal(db2TpaScores[0].inputByUserId, db2Panitia.id, 'TPA score inputByUserId remapped accurately');

    // Verify non-backup tables untouched
    const wsSettingsAfter = await db2.select().from(schema.googleWorkspaceSettings);
    const wsLogsAfter = await db2.select().from(schema.googleWorkspaceLogs);
    const wsEmailsAfter = await db2.select().from(schema.applicantWorkspaceEmails);
    const notifsAfter = await db2.select().from(schema.notifications);
    assert.equal(wsSettingsAfter.length, 1);
    assert.equal(wsSettingsAfter[0].connectedEmail, 'panitia@smpxaveriusmetro.sch.id');
    assert.equal(wsLogsAfter.length, 1);
    assert.equal(wsEmailsAfter.length, 1);
    assert.equal(notifsAfter.length, 1);
    console.log('[PASS] Test 3 & 4: Restore dg shifted IDs (yearIdMap/applicantIdMap/userIdMap), proteksi Admin, preservasi user & tabel non-backup');

    // -----------------------------------------------------------------------
    // TEST 5: Repeated Roundtrip (Backup -> Restore -> Backup -> Restore)
    // -----------------------------------------------------------------------
    const exported2 = await exportFullBackup({ dbClient: db2 });
    const { db: db3 } = await createIsolatedDb();
    await restoreFullBackup(exported2, executingAdminId, 'admin_xaverius', {
      dbClient: db3,
      confirmed: true,
      saveSafetyBackup: false,
      verifyFirebaseUsers: async () => ({
        status: 'VERIFIED',
        checkedCount: 0,
        verifiedUids: [],
        missingUids: [],
        localOnlyUids: [],
        message: 'ok',
      }),
    });
    const exported3 = await exportFullBackup({ dbClient: db3 });

    assert.equal(exported3.data.academicYears.length, exported2.data.academicYears.length);
    assert.equal(exported3.data.applicants.length, exported2.data.applicants.length);
    assert.equal(exported3.data.applicantDocuments.length, exported2.data.applicantDocuments.length);
    assert.equal(exported3.data.applicantPayments.length, exported2.data.applicantPayments.length);
    assert.equal(
      exported3.data.applicantPaymentTransactions.length,
      exported2.data.applicantPaymentTransactions.length,
    );
    assert.equal(exported3.data.tpaAnnouncements.length, exported2.data.tpaAnnouncements.length);
    assert.equal(
      computeCanonicalSha256(exported3.data.tpaAnnouncements[0].snapshotItems),
      computeCanonicalSha256(exported1.data.tpaAnnouncements[0].snapshotItems),
      'TPA announcement snapshotItems must remain bit-for-bit identical across roundtrips',
    );
    assert.equal(
      computeCanonicalSha256(exported3.data.schoolSettings[0].feeConfig),
      computeCanonicalSha256(exported1.data.schoolSettings[0].feeConfig),
      'schoolSettings feeConfig & _signatureAssets must remain identical across roundtrips',
    );
    console.log('[PASS] Test 5: Roundtrip berulang (Export->Restore->Export->Restore) konsisten 100%');

    // -----------------------------------------------------------------------
    // TEST 6: schoolSettings no-wipe when absent & insert when empty
    // -----------------------------------------------------------------------
    const exportedWithoutSettings = structuredClone(exported1);
    exportedWithoutSettings.data.schoolSettings = [];
    exportedWithoutSettings.integrity.checksumSha256 = computeCanonicalSha256(
      exportedWithoutSettings.data,
    );
    await restoreFullBackup(exportedWithoutSettings, executingAdminId, 'admin_xaverius', {
      dbClient: db3,
      confirmed: true,
      saveSafetyBackup: false,
      verifyFirebaseUsers: async () => ({
        status: 'VERIFIED',
        checkedCount: 0,
        verifiedUids: [],
        missingUids: [],
        localOnlyUids: [],
        message: 'ok',
      }),
    });
    const db3SettingsAfter = await db3.select().from(schema.schoolSettings);
    assert.equal(db3SettingsAfter.length, 1, 'Existing schoolSettings must NOT be wiped if absent in backup');
    assert.equal(db3SettingsAfter[0].schoolName, 'SMP Xaverius Metro Test');
    console.log('[PASS] Test 6: schoolSettings INSERT/UPDATE & tidak terhapus saat backup kosong');

    // -----------------------------------------------------------------------
    // TEST 7: Real v1.3 Compatibility Test (spmb-backup-before-master-upgrade.json)
    // -----------------------------------------------------------------------
    const v13Path = path.resolve(process.cwd(), 'backups/spmb-backup-before-master-upgrade.json');
    const v13Json = JSON.parse(fs.readFileSync(v13Path, 'utf8'));
    const { db: dbV13 } = await createIsolatedDb();
    const [v13Admin] = await dbV13
      .insert(schema.users)
      .values({
        uid: 'v13-admin-uid',
        username: 'admin_v13',
        email: 'adminv13@test.local',
        passwordHash: hashPassword('V13Pass#2026'),
        role: 'ADMINISTRATOR',
        isActive: true,
        permissions: getDefaultPermissions('ADMINISTRATOR'),
      })
      .returning();

    const v13Report = await restoreFullBackup(v13Json, v13Admin.id, 'admin_v13', {
      dbClient: dbV13,
      confirmed: true,
      saveSafetyBackup: false,
      verifyFirebaseUsers: async () => ({
        status: 'VERIFIED',
        checkedCount: 1,
        verifiedUids: ['v13-admin-uid'],
        missingUids: [],
        localOnlyUids: [],
        message: 'ok',
      }),
    });
    assert.equal(v13Report.success, true);
    assert.equal(v13Report.schemaVersion, '1.3');
    assert.equal(v13Report.afterCounts.academicYears, v13Json.data.academicYears.length);
    assert.equal(v13Report.afterCounts.applicants, v13Json.data.applicants.length);
    assert.equal(v13Report.afterCounts.parents, v13Json.data.parents.length);
    assert.equal(v13Report.afterCounts.applicantDocuments, v13Json.data.applicantDocuments.length);
    assert.equal(v13Report.afterCounts.registrationStatus, v13Json.data.registrationStatus.length);
    assert.equal(v13Report.afterCounts.applicantPayments, v13Json.data.applicantPayments.length);
    assert.equal(v13Report.afterCounts.tpaSettings, v13Json.data.tpaSettings.length);
    assert.equal(v13Report.afterCounts.applicantTpaScores, v13Json.data.applicantTpaScores.length);
    assert.equal(v13Report.afterCounts.tpaHistory, v13Json.data.tpaHistory.length);
    assert.equal(
      v13Report.afterCounts.activityLogs,
      v13Json.data.activityLogs.length + 1,
    );
    assert.equal(v13Report.afterCounts.users, 1, 'Pre-existing user must stay preserved on v1.3 restore');
    const reExportV13AsV14 = await exportFullBackup({ dbClient: dbV13 });
    assert.equal(reExportV13AsV14.schemaVersion, '1.4');
    console.log(
      `[PASS] Test 7: Kompatibilitas penuh backup v1.3 asli (${v13Report.afterCounts.applicants} pendaftar, ${v13Report.afterCounts.applicantDocuments} dokumen, ${v13Report.afterCounts.applicantTpaScores} TPA scores) -> upgrade aman ke v1.4`,
    );

    // -----------------------------------------------------------------------
    // TEST 8 & 9: Strict Validation & Full PostgreSQL ROLLBACK on Errors
    // -----------------------------------------------------------------------
    const { db: dbRollback } = await createIsolatedDb();
    await seedFullDataset(dbRollback);
    const beforeRollback = await exportFullBackup({ dbClient: dbRollback });

    // 8a. Missing confirmation
    await assert.rejects(
      () =>
        restoreFullBackup(exported1, 1, 'admin_xaverius', {
          dbClient: dbRollback,
          requireConfirmation: true,
          confirmed: false,
          saveSafetyBackup: false,
        }),
      (err: unknown) => err instanceof BackupValidationError,
    );

    // 8b. Bad checksum
    const badChecksum = structuredClone(exported1);
    badChecksum.integrity.checksumSha256 = '0'.repeat(64);
    await assert.rejects(
      () =>
        restoreFullBackup(badChecksum, 1, 'admin_xaverius', {
          dbClient: dbRollback,
          confirmed: true,
          saveSafetyBackup: false,
        }),
      /Checksum integritas/,
    );

    // 8c. Negative payment amount (NO silent default!)
    const badPayment = structuredClone(exported1);
    badPayment.data.applicantPayments[0].uppAmount = -10000;
    badPayment.integrity.checksumSha256 = computeCanonicalSha256(badPayment.data);
    await assert.rejects(
      () =>
        restoreFullBackup(badPayment, 1, 'admin_xaverius', {
          dbClient: dbRollback,
          confirmed: true,
          saveSafetyBackup: false,
        }),
      (err: unknown) =>
        err instanceof BackupValidationError &&
        (err.report.invalidRecords?.length ?? 0) > 0,
    );

    // 8d. Orphan document FK (missing applicantId)
    const orphanDoc = structuredClone(exported1);
    orphanDoc.data.applicantDocuments[0].applicantId = 99999;
    orphanDoc.integrity.checksumSha256 = computeCanonicalSha256(orphanDoc.data);
    await assert.rejects(
      () =>
        restoreFullBackup(orphanDoc, 1, 'admin_xaverius', {
          dbClient: dbRollback,
          confirmed: true,
          saveSafetyBackup: false,
        }),
      (err: unknown) =>
        err instanceof BackupValidationError &&
        (err.report.missingRelations?.length ?? 0) > 0,
    );

    // 8e. Missing user FK in v1.4 backup
    const missingUserFk = structuredClone(exported1);
    missingUserFk.data.applicants[0].createdBy = 88888;
    missingUserFk.integrity.checksumSha256 = computeCanonicalSha256(missingUserFk.data);
    await assert.rejects(
      () =>
        restoreFullBackup(missingUserFk, 1, 'admin_xaverius', {
          dbClient: dbRollback,
          confirmed: true,
          saveSafetyBackup: false,
        }),
      (err: unknown) =>
        err instanceof BackupValidationError &&
        (err.report.missingRelations?.length ?? 0) > 0,
    );

    // 8f. Plaintext passwordHash rejected
    const plaintextPw = structuredClone(exported1);
    plaintextPw.data.users[0].passwordHash = 'admin123';
    plaintextPw.integrity.checksumSha256 = computeCanonicalSha256(plaintextPw.data);
    await assert.rejects(
      () =>
        restoreFullBackup(plaintextPw, 1, 'admin_xaverius', {
          dbClient: dbRollback,
          confirmed: true,
          saveSafetyBackup: false,
        }),
      /passwordHash bukan format hash yang aman/,
    );

    // 8g. Corrupted document fileData rejected
    const badDocData = structuredClone(exported1);
    badDocData.data.applicantDocuments[0].fileData = 'data:application/pdf;base64';
    badDocData.integrity.checksumSha256 = computeCanonicalSha256(badDocData.data);
    await assert.rejects(
      () =>
        restoreFullBackup(badDocData, 1, 'admin_xaverius', {
          dbClient: dbRollback,
          confirmed: true,
          saveSafetyBackup: false,
        }),
      /fileData/,
    );

    // 8h. Force mid-transaction DB failure (duplicate announcementNumber bypassing precheck? No, e.g. invalid FK / UID conflict mid-tx)
    const uidConflictBackup = structuredClone(exported1);
    const uAdmin = uidConflictBackup.data.users.find((u) => u.username === 'admin_xaverius')!;
    const uOp = uidConflictBackup.data.users.find((u) => u.username === 'operator_ppdb')!;
    // In dbRollback, admin_xaverius has uid='firebase-uid-admin-001' (id=1), operator_ppdb has uid='local-operator-002' (id=2).
    // Give backup user 'operator_ppdb' admin's uid and 'admin_xaverius' operator's username? Let's test uid of user 1 + username of user 2!
    uOp.uid = 'firebase-uid-admin-001';
    uAdmin.uid = 'different-uid-999';
    uidConflictBackup.integrity.checksumSha256 = computeCanonicalSha256(uidConflictBackup.data);
    await assert.rejects(
      () =>
        restoreFullBackup(uidConflictBackup, 1, 'admin_xaverius', {
          dbClient: dbRollback,
          confirmed: true,
          saveSafetyBackup: false,
        }),
      /Konflik akun pengguna/,
    );

    // Confirm database state in dbRollback remained 100% UNCHANGED after all 8 failure scenarios!
    const afterFailedRestores = await exportFullBackup({ dbClient: dbRollback });
    assert.equal(
      afterFailedRestores.integrity.checksumSha256,
      beforeRollback.integrity.checksumSha256,
      'Database state must remain 100% unchanged (atomic rollback) after failed restores',
    );
    console.log('[PASS] Test 8 & 9: Validasi ketat, penolakan data korup/plaintext, & atomic ROLLBACK PostgreSQL terverifikasi');

    console.log('\nSEMUA PENGUJIAN BACKUP & RESTORE LULUS 100%!');
  } finally {
    await fs.promises.rm(tempSafetyDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
