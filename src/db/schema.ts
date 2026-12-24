import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { FeeConfig, PaymentAllocationItem } from '../lib/finance.ts';
import type { TpaSyncSummary } from '../lib/tpa.ts';
import type {
  GoogleDocsTemplateConfig,
  GoogleWorkspaceSettingsDto,
  WorkspaceSubfolderMap,
} from '../lib/googleWorkspaceTypes.ts';

export interface UserPermissions {
  canCreateApplicant: boolean;
  canEditApplicant: boolean;
  canDeleteApplicant: boolean;
  canVerifyApplicant: boolean;
  canViewReports: boolean;
  canExportReports: boolean;
  canManageAcademicYears: boolean;
  canManageUsers: boolean;
  canManageSettings: boolean;
  canBackupRestore: boolean;
  canManageStamp?: boolean;
}

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  username: text('username').notNull().unique(),
  email: text('email').notNull(),
  passwordHash: text('password_hash'),
  role: text('role').notNull().default('PANITIA'),
  isActive: boolean('is_active').notNull().default(true),
  permissions: jsonb('permissions').$type<UserPermissions>(),
  lastLoginAt: timestamp('last_login_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const profiles = pgTable('profiles', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  fullName: text('full_name').notNull(),
  phone: text('phone'),
  position: text('position'),
  avatarUrl: text('avatar_url'),
  themePreference: text('theme_preference').default('light').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const academicYears = pgTable('academic_years', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  registrationPrefix: text('registration_prefix').notNull(),
  status: text('status').notNull().default('DRAFT'),
  isActive: boolean('is_active').notNull().default(false),
  startDate: text('start_date'),
  endDate: text('end_date'),
  quota: integer('quota').default(250).notNull(),
  initialPaymentNominal: integer('initial_payment_nominal').default(0).notNull(),
  notes: text('notes'),
  createdBy: integer('created_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const applicants = pgTable(
  'applicants',
  {
    id: serial('id').primaryKey(),
    academicYearId: integer('academic_year_id')
      .references(() => academicYears.id)
      .notNull(),
    registrationNumber: text('registration_number').notNull().unique(),
    registrationDate: text('registration_date').notNull(),

    // A. Data Calon Murid
    fullName: text('full_name').notNull(),
    gender: text('gender').notNull(),
    nisn: text('nisn').notNull(),
    nik: text('nik'),
    birthPlace: text('birth_place').notNull(),
    birthDate: text('birth_date').notNull(),
    religion: text('religion').notNull(),
    address: text('address').notNull(),
    village: text('village').notNull(),
    district: text('district').notNull(),
    city: text('city').notNull(),
    province: text('province').notNull(),
    whatsappNumber: text('whatsapp_number').notNull(),

    // B. Data Asal Sekolah
    originSchoolName: text('origin_school_name').notNull(),
    originSchoolNpsn: text('origin_school_npsn'),
    originSchoolAddress: text('origin_school_address'),
    graduationYear: text('graduation_year').notNull(),

    // D. Data Tambahan
    registrationPath: text('registration_path').notNull(),
    academicAchievement: text('academic_achievement'),
    nonAcademicAchievement: text('non_academic_achievement'),
    scholarshipInfo: text('scholarship_info'),
    residenceChoice: text('residence_choice').notNull().default('Orang Tua/Wali'),
    additionalNotes: text('additional_notes'),

    // E. Status Pendaftaran & Proses SPMB
    registrationMode: text('registration_mode').notNull().default('Pendaftaran Offline'),
    registrationWave: text('registration_wave'),
    currentStatus: text('current_status').notNull().default('Menunggu Verifikasi'),

    // F. Status Pengembalian Berkas
    fileReturnStatus: text('file_return_status').notNull().default('Belum kembali'),
    fileSubmittedDate: text('file_submitted_date'),
    fileReturnedDate: text('file_returned_date'),
    fileNotes: text('file_notes'),
    fileReceiverName: text('file_receiver_name'),

    // G. Status Wawancara
    interviewStatus: text('interview_status').notNull().default('Belum wawancara'),
    interviewDate: text('interview_date'),
    interviewTime: text('interview_time'),
    interviewerName: text('interviewer_name'),
    interviewNotes: text('interview_notes'),

    // H. Status Pembayaran Awal
    initialPaymentStatus: text('initial_payment_status')
      .notNull()
      .default('-'),
    initialPaymentAmount: integer('initial_payment_amount').notNull().default(0),
    initialPaymentDate: text('initial_payment_date'),
    initialPaymentMethod: text('initial_payment_method'),
    initialPaymentReceiptNumber: text('initial_payment_receipt_number'),
    initialPaymentProofData: text('initial_payment_proof_data'),
    initialPaymentProofName: text('initial_payment_proof_name'),
    initialPaymentVerifierName: text('initial_payment_verifier_name'),

    createdBy: integer('created_by').references(() => users.id),
    updatedBy: integer('updated_by').references(() => users.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('applicants_reg_num_idx').on(table.registrationNumber),
  ],
);

export const parents = pgTable('parents', {
  id: serial('id').primaryKey(),
  applicantId: integer('applicant_id')
    .references(() => applicants.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  fatherName: text('father_name').notNull(),
  fatherJob: text('father_job'),
  fatherEducation: text('father_education'),
  fatherPhone: text('father_phone'),
  fatherIncome: text('father_income'),
  motherName: text('mother_name').notNull(),
  motherJob: text('mother_job'),
  motherEducation: text('mother_education'),
  motherPhone: text('mother_phone'),
  motherIncome: text('mother_income'),
  guardianName: text('guardian_name'),
  guardianPhone: text('guardian_phone'),
  parentAddress: text('parent_address'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const applicantDocuments = pgTable('applicant_documents', {
  id: serial('id').primaryKey(),
  applicantId: integer('applicant_id')
    .references(() => applicants.id, { onDelete: 'cascade' })
    .notNull(),
  documentType: text('document_type').notNull(),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull(),
  fileSize: integer('file_size').notNull(),
  fileData: text('file_data').notNull(),
  uploadedBy: integer('uploaded_by').references(() => users.id),
  uploadedAt: timestamp('uploaded_at').defaultNow().notNull(),
});

export const registrationStatus = pgTable('registration_status', {
  id: serial('id').primaryKey(),
  applicantId: integer('applicant_id')
    .references(() => applicants.id, { onDelete: 'cascade' })
    .notNull(),
  status: text('status').notNull(),
  notes: text('notes'),
  changedBy: integer('changed_by').references(() => users.id),
  changedAt: timestamp('changed_at').defaultNow().notNull(),
});

export const activityLogs = pgTable('activity_logs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id),
  userName: text('user_name').notNull(),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id'),
  description: text('description').notNull(),
  metadata: jsonb('metadata').$type<Record<string, unknown>>(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const schoolSettings = pgTable('school_settings', {
  id: serial('id').primaryKey(),
  schoolName: text('school_name').notNull().default('SMP Xaverius Metro'),
  appName: text('app_name').notNull().default('SPMB SMP XAVERIUS METRO'),
  tagline: text('tagline').notNull().default('Smart Admission Management System'),
  logoData: text('logo_data'),
  address: text('address')
    .notNull()
    .default('Jl. Jenderal Sudirman No. 12, Metro Pusat, Kota Metro, Lampung'),
  phone: text('phone').notNull().default('(0725) 41234'),
  email: text('email').notNull().default('spmb@smpxaveriusmetro.sch.id'),
  website: text('website').default('https://smpxaveriusmetro.sch.id'),
  principalName: text('principal_name').notNull().default('Kepala SMP Xaverius Metro'),
  principalNip: text('principal_nip').default('-'),
  committeeHeadName: text('committee_head_name').notNull().default('Sekretaris SPMB'),
  secretaryNiy: text('secretary_niy').default('-'),
  treasurerName: text('treasurer_name').notNull().default('Bendahara Sekolah'),
  treasurerNiy: text('treasurer_niy').default('-'),
  regNumberFormat: text('reg_number_format').notNull().default('SPMB-{TAHUN}-{URUT}'),
  defaultInitialPaymentAmount: integer('default_initial_payment_amount').notNull().default(0),
  notifyOnNewApplicant: boolean('notify_on_new_applicant').notNull().default(true),
  notifyOnIncompleteDocs: boolean('notify_on_incomplete_docs').notNull().default(true),
  notifyOnDuplicateNisn: boolean('notify_on_duplicate_nisn').notNull().default(true),
  incomeOptions: jsonb('income_options').$type<string[]>(),
  feeConfig: jsonb('fee_config').$type<FeeConfig>(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const applicantPayments = pgTable('applicant_payments', {
  id: serial('id').primaryKey(),
  applicantId: integer('applicant_id')
    .references(() => applicants.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  // A. Biaya Pendidikan
  sppMonthly: integer('spp_monthly').notNull().default(0),
  sppMonths: integer('spp_months').notNull().default(1),
  uppAmount: integer('upp_amount').notNull().default(0),
  // B. Biaya Lainnya
  praktikKomputer: integer('praktik_komputer').notNull().default(25000),
  uangKegiatan: integer('uang_kegiatan').notNull().default(600000),
  uangOsis: integer('uang_osis').notNull().default(100000),
  uangPramuka: integer('uang_pramuka').notNull().default(125000),
  uangPerpustakaan: integer('uang_perpustakaan').notNull().default(125000),
  tesPsikologi: integer('tes_psikologi').notNull().default(145000),
  bukuHk3p: integer('buku_hk3p').notNull().default(50000),
  fotoKartuAsuransi: integer('foto_kartu_asuransi').notNull().default(45000),
  sampulRapor: integer('sampul_rapor').notNull().default(60000),
  // C. Pembelian Seragam
  qtyKaosOlahraga: integer('qty_kaos_olahraga').notNull().default(0),
  priceKaosOlahraga: integer('price_kaos_olahraga').notNull().default(130000),
  qtySeragamNasional: integer('qty_seragam_nasional').notNull().default(0),
  priceSeragamNasional: integer('price_seragam_nasional').notNull().default(190000),
  qtySeragamPramuka: integer('qty_seragam_pramuka').notNull().default(0),
  priceSeragamPramuka: integer('price_seragam_pramuka').notNull().default(215000),
  qtySeragamYayasan: integer('qty_seragam_yayasan').notNull().default(0),
  priceSeragamYayasan: integer('price_seragam_yayasan').notNull().default(190000),
  qtySeragamBatik: integer('qty_seragam_batik').notNull().default(0),
  priceSeragamBatik: integer('price_seragam_batik').notNull().default(190000),
  qtySeragamKhusus: integer('qty_seragam_khusus').notNull().default(0),
  priceSeragamKhusus: integer('price_seragam_khusus').notNull().default(200000),
  notes: text('notes'),
  updatedBy: integer('updated_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const applicantPaymentTransactions = pgTable('applicant_payment_transactions', {
  id: serial('id').primaryKey(),
  applicantId: integer('applicant_id')
    .references(() => applicants.id, { onDelete: 'cascade' })
    .notNull(),
  transactionNumber: text('transaction_number'),
  amount: integer('amount').notNull().default(0),
  paymentDate: text('payment_date').notNull(),
  paymentMethod: text('payment_method').notNull().default('Tunai di Sekolah'),
  receiptNumber: text('receipt_number'),
  verifierName: text('verifier_name'),
  verifierNiy: text('verifier_niy'),
  status: text('status').notNull().default('TERKONFIRMASI'),
  allocationMode: text('allocation_mode').notNull().default('AUTO'),
  allocationCategory: text('allocation_category').notNull().default('AUTO'),
  allocations: jsonb('allocations').$type<PaymentAllocationItem[]>(),
  notes: text('notes'),
  proofData: text('proof_data'),
  proofName: text('proof_name'),
  createdBy: integer('created_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  message: text('message').notNull(),
  category: text('category').notNull().default('INFO'),
  isRead: boolean('is_read').notNull().default(false),
  relatedApplicantId: integer('related_applicant_id').references(() => applicants.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export interface TpaAnnouncementSnapshotItem {
  applicantId: number;
  registrationNumber: string;
  fullName: string;
  originSchoolName: string;
  gender?: string | null;
  nisn?: string | null;
  birthPlace?: string | null;
  birthDate?: string | null;
  address?: string | null;
  registrationPath?: string | null;
  registrationWave?: string | null;
  score: number | null;
  rank?: number | null;
  passingScore: number;
  resultStatus: string;
  isManualOverride?: boolean;
  interviewStatus?: string | null;
  interviewDate?: string | null;
  interviewTime?: string | null;
  interviewNotes?: string | null;
}

export const tpaSettings = pgTable('tpa_settings', {
  id: serial('id').primaryKey(),
  academicYearId: integer('academic_year_id')
    .references(() => academicYears.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  passingScore: integer('passing_score').notNull().default(70),
  googleFormUrl: text('google_form_url'),
  googleSheetUrl: text('google_sheet_url'),
  gasWebhookUrl: text('gas_webhook_url'),
  tpaScheduleInfo: text('tpa_schedule_info'),
  lastSyncedAt: timestamp('last_synced_at'),
  lastSyncSummary: jsonb('last_sync_summary').$type<TpaSyncSummary | null>(),
  updatedByName: text('updated_by_name'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const applicantTpaScores = pgTable('applicant_tpa_scores', {
  id: serial('id').primaryKey(),
  applicantId: integer('applicant_id')
    .references(() => applicants.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  score: integer('score'),
  hasAttended: boolean('has_attended').notNull().default(false),
  notes: text('notes'),
  testDate: text('test_date'),
  submittedAt: text('submitted_at'),
  syncSource: text('sync_source'),
  externalRowKey: text('external_row_key'),
  rawScoreText: text('raw_score_text'),
  inputByUserId: integer('input_by_user_id').references(() => users.id),
  inputByName: text('input_by_name'),
  manualOverrideStatus: text('manual_override_status'),
  manualOverrideReason: text('manual_override_reason'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const tpaHistory = pgTable('tpa_history', {
  id: serial('id').primaryKey(),
  academicYearId: integer('academic_year_id').references(() => academicYears.id, {
    onDelete: 'set null',
  }),
  applicantId: integer('applicant_id').references(() => applicants.id, {
    onDelete: 'set null',
  }),
  actionType: text('action_type').notNull(),
  previousValue: text('previous_value'),
  newValue: text('new_value').notNull(),
  reason: text('reason'),
  changedByName: text('changed_by_name').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const tpaAnnouncements = pgTable('tpa_announcements', {
  id: serial('id').primaryKey(),
  announcementNumber: text('announcement_number').notNull().unique(),
  announcementDate: text('announcement_date').notNull(),
  academicYearId: integer('academic_year_id').references(() => academicYears.id, {
    onDelete: 'set null',
  }),
  academicYearCode: text('academic_year_code').notNull(),
  announcementType: text('announcement_type').notNull(),
  documentType: text('document_type').notNull().default('KOLEKTIF'),
  selectionMode: text('selection_mode').notNull().default('MANUAL'),
  showScores: boolean('show_scores').notNull().default(true),
  sortMode: text('sort_mode').notNull().default('RANK_ASC'),
  participantCount: integer('participant_count').notNull().default(0),
  passingScoreSnapshot: integer('passing_score_snapshot').notNull().default(70),
  principalName: text('principal_name').notNull(),
  principalNip: text('principal_nip'),
  notes: text('notes'),
  snapshotItems: jsonb('snapshot_items')
    .$type<TpaAnnouncementSnapshotItem[]>()
    .notNull(),
  createdByName: text('created_by_name').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const googleWorkspaceSettings = pgTable('google_workspace_settings', {
  id: serial('id').primaryKey(),
  isConnected: boolean('is_connected').notNull().default(false),
  connectedEmail: text('connected_email'),
  connectedName: text('connected_name'),
  connectedAt: timestamp('connected_at'),
  driveRootFolderId: text('drive_root_folder_id'),
  driveRootFolderName: text('drive_root_folder_name')
    .notNull()
    .default('SPMB SMP XAVERIUS METRO 2027-2028'),
  driveSubfolders: jsonb('drive_subfolders')
    .$type<WorkspaceSubfolderMap>()
    .notNull()
    .default({}),
  driveAutoUploadDocs: boolean('drive_auto_upload_docs').notNull().default(false),
  driveAutoBackupEnabled: boolean('drive_auto_backup_enabled').notNull().default(false),
  driveLastBackupAt: timestamp('drive_last_backup_at'),
  sheetsSpreadsheetId: text('sheets_spreadsheet_id'),
  sheetsSpreadsheetName: text('sheets_spreadsheet_name'),
  sheetsSpreadsheetUrl: text('sheets_spreadsheet_url'),
  sheetsAutoSyncEnabled: boolean('sheets_auto_sync_enabled').notNull().default(false),
  sheetsLastSyncAt: timestamp('sheets_last_sync_at'),
  sheetsLastSyncSummary: jsonb('sheets_last_sync_summary').$type<
    GoogleWorkspaceSettingsDto['sheetsLastSyncSummary']
  >(),
  docsTemplates: jsonb('docs_templates').$type<GoogleDocsTemplateConfig[] | null>(),
  gmailTemplates: jsonb('gmail_templates').$type<
    Array<{ category: string; label: string; subject: string; body: string }> | null
  >(),
  gmailSenderName: text('gmail_sender_name')
    .notNull()
    .default('Panitia SPMB SMP Xaverius Metro'),
  updatedByName: text('updated_by_name'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const googleWorkspaceLogs = pgTable('google_workspace_logs', {
  id: serial('id').primaryKey(),
  service: text('service').notNull(),
  action: text('action').notNull(),
  status: text('status').notNull(),
  targetId: text('target_id'),
  targetName: text('target_name'),
  recipientEmail: text('recipient_email'),
  subject: text('subject'),
  category: text('category'),
  applicantId: integer('applicant_id'),
  applicantRegNumber: text('applicant_reg_number'),
  message: text('message').notNull(),
  createdById: integer('created_by_id'),
  createdByName: text('created_by_name'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const applicantWorkspaceEmails = pgTable('applicant_workspace_emails', {
  applicantId: integer('applicant_id').primaryKey(),
  email: text('email').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const googleWorkspaceOauthTokens = pgTable('google_workspace_oauth_tokens', {
  id: serial('id').primaryKey(),
  provider: text('provider').notNull().unique().default('google'),
  connectedEmail: text('connected_email'),
  connectedName: text('connected_name'),
  encryptedRefreshToken: text('encrypted_refresh_token'),
  encryptedAccessToken: text('encrypted_access_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at'),
  tokenScopes: jsonb('token_scopes').$type<string[]>().notNull().default([]),
  tokenStatus: text('token_status').notNull().default('DISCONNECTED'),
  tokenErrorMessage: text('token_error_message'),
  connectedByUserId: integer('connected_by_user_id'),
  connectedByName: text('connected_by_name'),
  lastRefreshedAt: timestamp('last_refreshed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const applicantDriveDocumentLinks = pgTable('applicant_drive_document_links', {
  id: serial('id').primaryKey(),
  applicantId: integer('applicant_id')
    .references(() => applicants.id, { onDelete: 'cascade' })
    .notNull(),
  registrationNumber: text('registration_number').notNull(),
  documentType: text('document_type').notNull(),
  sourceFileName: text('source_file_name').notNull(),
  mimeType: text('mime_type').notNull(),
  fileSize: integer('file_size').notNull().default(0),
  contentSha256: text('content_sha256').notNull(),
  driveFileId: text('drive_file_id').notNull(),
  driveFileName: text('drive_file_name').notNull(),
  driveFolderId: text('drive_folder_id').notNull(),
  driveFolderName: text('drive_folder_name').notNull(),
  driveWebViewLink: text('drive_web_view_link'),
  status: text('status').notNull().default('ACTIVE'),
  supersededByDriveFileId: text('superseded_by_drive_file_id'),
  errorMessage: text('error_message'),
  uploadedById: integer('uploaded_by_id').references(() => users.id, { onDelete: 'set null' }),
  uploadedByName: text('uploaded_by_name'),
  uploadedAt: timestamp('uploaded_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const applicantPaymentDriveArchives = pgTable('applicant_payment_drive_archives', {
  id: serial('id').primaryKey(),
  applicantId: integer('applicant_id')
    .references(() => applicants.id, { onDelete: 'cascade' })
    .notNull(),
  registrationNumber: text('registration_number').notNull(),
  applicantName: text('applicant_name').notNull(),
  docKind: text('doc_kind').notNull(),
  versionNumber: integer('version_number').notNull().default(1),
  isLatest: boolean('is_latest').notNull().default(true),
  documentDate: text('document_date').notNull(),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull().default('application/pdf'),
  fileSize: integer('file_size').notNull().default(0),
  contentSha256: text('content_sha256').notNull(),
  driveFileId: text('drive_file_id').notNull(),
  driveFolderId: text('drive_folder_id').notNull(),
  driveFolderName: text('drive_folder_name').notNull(),
  driveWebViewLink: text('drive_web_view_link'),
  billingSnapshotSummary: jsonb('billing_snapshot_summary').$type<Record<string, unknown> | null>(),
  uploadedById: integer('uploaded_by_id').references(() => users.id, { onDelete: 'set null' }),
  uploadedByName: text('uploaded_by_name'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Relations
export const usersRelations = relations(users, ({ one, many }) => ({
  profile: one(profiles, {
    fields: [users.id],
    references: [profiles.userId],
  }),
  activityLogs: many(activityLogs),
}));

export const profilesRelations = relations(profiles, ({ one }) => ({
  user: one(users, {
    fields: [profiles.userId],
    references: [users.id],
  }),
}));

export const academicYearsRelations = relations(academicYears, ({ many }) => ({
  applicants: many(applicants),
}));

export const applicantsRelations = relations(applicants, ({ one, many }) => ({
  academicYear: one(academicYears, {
    fields: [applicants.academicYearId],
    references: [academicYears.id],
  }),
  parent: one(parents, {
    fields: [applicants.id],
    references: [parents.applicantId],
  }),
  payment: one(applicantPayments, {
    fields: [applicants.id],
    references: [applicantPayments.applicantId],
  }),
  paymentTransactions: many(applicantPaymentTransactions),
  documents: many(applicantDocuments),
  statusHistory: many(registrationStatus),
}));

export const applicantPaymentsRelations = relations(applicantPayments, ({ one }) => ({
  applicant: one(applicants, {
    fields: [applicantPayments.applicantId],
    references: [applicants.id],
  }),
}));

export const applicantPaymentTransactionsRelations = relations(
  applicantPaymentTransactions,
  ({ one }) => ({
    applicant: one(applicants, {
      fields: [applicantPaymentTransactions.applicantId],
      references: [applicants.id],
    }),
  }),
);

export const parentsRelations = relations(parents, ({ one }) => ({
  applicant: one(applicants, {
    fields: [parents.applicantId],
    references: [applicants.id],
  }),
}));

export const applicantDocumentsRelations = relations(applicantDocuments, ({ one }) => ({
  applicant: one(applicants, {
    fields: [applicantDocuments.applicantId],
    references: [applicants.id],
  }),
}));

export const registrationStatusRelations = relations(registrationStatus, ({ one }) => ({
  applicant: one(applicants, {
    fields: [registrationStatus.applicantId],
    references: [applicants.id],
  }),
}));
