export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/documents',
] as const;

export const WORKSPACE_REQUIRED_APIS = [
  'Google Drive API',
  'Google Sheets API',
  'Google Docs API',
] as const;

export type WorkspaceTokenStatus =
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'REVOKED'
  | 'ERROR';

export type WorkspaceFolderKey =
  | 'data_pendaftar'
  | 'dokumen_persyaratan'
  | 'hasil_tes'
  | 'hasil_wawancara'
  | 'pembayaran'
  | 'seragam'
  | 'berita_acara'
  | 'laporan'
  | 'backup_database';

export interface WorkspaceFolderDef {
  key: WorkspaceFolderKey;
  name: string;
  description: string;
}

export const WORKSPACE_ROOT_FOLDER_NAME = 'SPMB SMP XAVERIUS METRO 2027-2028';

export const WORKSPACE_SUBFOLDERS: WorkspaceFolderDef[] = [
  {
    key: 'data_pendaftar',
    name: 'DATA PENDAFTAR',
    description: 'Formulir pendaftaran & ringkasan biodata calon murid',
  },
  {
    key: 'dokumen_persyaratan',
    name: 'DOKUMEN PERSYARATAN',
    description: 'Foto, KK, Akta Kelahiran, Ijazah/SKL, rapor & piagam penghargaan',
  },
  {
    key: 'hasil_tes',
    name: 'HASIL TES',
    description: 'Hasil & pengumuman Tes Potensi Akademik (TPA)',
  },
  {
    key: 'hasil_wawancara',
    name: 'HASIL WAWANCARA',
    description: 'Jadwal, catatan & hasil wawancara calon murid/orang tua',
  },
  {
    key: 'pembayaran',
    name: 'PEMBAYARAN',
    description: 'Bukti pembayaran, rincian biaya pendidikan & kuitansi resmi',
  },
  {
    key: 'seragam',
    name: 'SERAGAM',
    description: 'Rincian dan rekapitulasi pembelian seragam sekolah',
  },
  {
    key: 'berita_acara',
    name: 'BERITA ACARA',
    description: 'Berita acara pelaksanaan SPMB, hasil tes & wawancara',
  },
  {
    key: 'laporan',
    name: 'LAPORAN',
    description: 'Laporan pendaftaran, rekapitulasi berkas & laporan keuangan',
  },
  {
    key: 'backup_database',
    name: 'BACKUP DATABASE',
    description: 'Cadangan data JSON lengkap sistem SPMB secara berkala',
  },
];

export const SHEETS_MANAGED_TABS: Array<{
  title: string;
  description: string;
}> = [
  { title: 'Semua_Pendaftar', description: 'Daftar lengkap seluruh pendaftar & status proses' },
  { title: 'Biodata_Sekolah_Wilayah', description: 'Biodata lengkap, asal SD/MI & wilayah domisili' },
  { title: 'Orang_Tua_Wali', description: 'Data ayah, ibu, wali, penghasilan & kontak' },
  { title: 'Kelengkapan_Berkas', description: 'Status pengembalian & daftar dokumen terlampir' },
  { title: 'Wawancara', description: 'Jadwal, pewawancara, status & catatan wawancara' },
  { title: 'Hasil_TPA', description: 'Skor TPA, batas kelulusan & status kelulusan' },
  { title: 'Pembayaran', description: 'Rincian tagihan SPP, UPP, biaya lainnya & status bayar' },
  { title: 'Seragam', description: 'Kuantitas & nominal pembelian 6 jenis seragam' },
  { title: 'Rekap_Pendaftaran', description: 'Rekapitulasi pendaftar per kategori & jalur' },
  { title: 'Rekap_Keuangan', description: 'Rekapitulasi tagihan, pemasukan & tunggakan' },
];

export type GoogleDocsTemplateType =
  | 'SURAT_PEMBERITAHUAN'
  | 'SURAT_WAWANCARA'
  | 'SURAT_HASIL_SELEKSI'
  | 'BERITA_ACARA_SPMB'
  | 'BERITA_ACARA_TPA'
  | 'BERITA_ACARA_WAWANCARA'
  | 'LAPORAN_KEGIATAN_SPMB'
  | 'LAPORAN_PEMBAYARAN'
  | 'LAPORAN_SERAGAM'
  | 'DOKUMEN_KUSTOM';

export interface GoogleDocsTemplateConfig {
  type: GoogleDocsTemplateType;
  label: string;
  targetFolder: WorkspaceFolderKey;
  defaultTitle: string;
  openingText: string;
  closingText: string;
}

export const DEFAULT_DOCS_TEMPLATES: GoogleDocsTemplateConfig[] = [
  {
    type: 'SURAT_PEMBERITAHUAN',
    label: 'Surat Pemberitahuan Resmi SPMB',
    targetFolder: 'data_pendaftar',
    defaultTitle: 'Surat Pemberitahuan SPMB - {nama_siswa} ({no_pendaftaran})',
    openingText:
      'Dengan hormat, melalui surat ini Panitia Sistem Penerimaan Murid Baru (SPMB) {nama_sekolah} Tahun Ajaran {tahun_ajaran} menyampaikan informasi resmi terkait status pendaftaran calon murid baru sebagai berikut:',
    closingText:
      'Demikian surat pemberitahuan ini disampaikan. Atas perhatian dan kerja sama Bapak/Ibu Orang Tua/Wali Murid, kami ucapkan terima kasih.',
  },
  {
    type: 'SURAT_WAWANCARA',
    label: 'Surat Panggilan Wawancara',
    targetFolder: 'hasil_wawancara',
    defaultTitle: 'Surat Panggilan Wawancara - {nama_siswa} ({no_pendaftaran})',
    openingText:
      'Dengan hormat, Panitia SPMB {nama_sekolah} Tahun Ajaran {tahun_ajaran} mengundang Bapak/Ibu Orang Tua/Wali beserta calon murid baru untuk mengikuti sesi wawancara penerimaan murid baru sesuai jadwal berikut:',
    closingText:
      'Mohon hadir 15 menit sebelum jadwal dengan membawa kelengkapan berkas pendaftaran. Terima kasih atas perhatian Bapak/Ibu.',
  },
  {
    type: 'SURAT_HASIL_SELEKSI',
    label: 'Surat Keputusan Hasil Seleksi',
    targetFolder: 'hasil_tes',
    defaultTitle: 'Surat Hasil Seleksi SPMB - {nama_siswa} ({no_pendaftaran})',
    openingText:
      'Berdasarkan hasil verifikasi berkas, wawancara, dan Tes Potensi Akademik (TPA) SPMB {nama_sekolah} Tahun Ajaran {tahun_ajaran}, bersama ini ditetapkan hasil seleksi calon murid baru:',
    closingText:
      'Calon murid yang dinyatakan diterima dimohon segera menyelesaikan proses administrasi daftar ulang dan pengukuran seragam sesuai jadwal panitia.',
  },
  {
    type: 'BERITA_ACARA_SPMB',
    label: 'Berita Acara Pelaksanaan SPMB',
    targetFolder: 'berita_acara',
    defaultTitle: 'Berita Acara Pelaksanaan SPMB TA {tahun_ajaran}',
    openingText:
      'Pada hari ini, bertempat di {nama_sekolah}, Panitia Sistem Penerimaan Murid Baru (SPMB) Tahun Ajaran {tahun_ajaran} telah melaksanakan rapat verifikasi dan rekapitulasi pelaksanaan penerimaan murid baru dengan rincian sebagai berikut:',
    closingText:
      'Demikian Berita Acara ini dibuat dengan sebenar-benarnya untuk dapat dipergunakan sebagaimana mestinya.',
  },
  {
    type: 'BERITA_ACARA_TPA',
    label: 'Berita Acara Hasil Tes (TPA)',
    targetFolder: 'berita_acara',
    defaultTitle: 'Berita Acara Hasil TPA SPMB TA {tahun_ajaran}',
    openingText:
      'Pada hari ini, bertempat di {nama_sekolah}, telah dilaksanakan pemeriksaan dan penetapan hasil Tes Potensi Akademik (TPA) calon murid baru SPMB Tahun Ajaran {tahun_ajaran} dengan hasil sebagai berikut:',
    closingText:
      'Demikian Berita Acara Hasil Tes Potensi Akademik (TPA) ini disahkan untuk menjadi dasar pengumuman kelulusan resmi.',
  },
  {
    type: 'BERITA_ACARA_WAWANCARA',
    label: 'Berita Acara Hasil Wawancara',
    targetFolder: 'hasil_wawancara',
    defaultTitle: 'Berita Acara Hasil Wawancara SPMB TA {tahun_ajaran}',
    openingText:
      'Pada hari ini, bertempat di {nama_sekolah}, tim pewawancara SPMB Tahun Ajaran {tahun_ajaran} telah melaksanakan wawancara terhadap calon murid baru dan orang tua/wali dengan rekapitulasi sebagai berikut:',
    closingText:
      'Demikian Berita Acara Hasil Wawancara ini dibuat sebagai dokumentasi resmi panitia SPMB.',
  },
  {
    type: 'LAPORAN_KEGIATAN_SPMB',
    label: 'Laporan Kegiatan & Pendaftaran SPMB',
    targetFolder: 'laporan',
    defaultTitle: 'Laporan Kegiatan SPMB TA {tahun_ajaran}',
    openingText:
      'Laporan resmi pelaksanaan Sistem Penerimaan Murid Baru (SPMB) {nama_sekolah} Tahun Ajaran {tahun_ajaran} yang mencakup statistik pendaftar, jalur masuk, kelengkapan berkas, dan status penerimaan.',
    closingText:
      'Laporan ini disusun berdasarkan data aktual sistem administrasi SPMB {nama_sekolah}.',
  },
  {
    type: 'LAPORAN_PEMBAYARAN',
    label: 'Laporan Rekapitulasi Pembayaran',
    targetFolder: 'pembayaran',
    defaultTitle: 'Laporan Rekapitulasi Pembayaran SPMB TA {tahun_ajaran}',
    openingText:
      'Berikut adalah laporan rekapitulasi tagihan biaya pendidikan (SPP, UPP, biaya kegiatan) serta realisasi pembayaran calon murid baru {nama_sekolah} Tahun Ajaran {tahun_ajaran}.',
    closingText:
      'Laporan keuangan ini disusun dan diverifikasi bersama Bendahara Sekolah untuk pertanggungjawaban administrasi SPMB.',
  },
  {
    type: 'LAPORAN_SERAGAM',
    label: 'Laporan Rekapitulasi Seragam',
    targetFolder: 'seragam',
    defaultTitle: 'Laporan Pembelian Seragam SPMB TA {tahun_ajaran}',
    openingText:
      'Berikut adalah rekapitulasi pemesanan dan pembelian seragam sekolah calon murid baru {nama_sekolah} Tahun Ajaran {tahun_ajaran}.',
    closingText:
      'Rekapitulasi ini menjadi acuan pengadaan dan distribusi perlengkapan seragam siswa baru.',
  },
  {
    type: 'DOKUMEN_KUSTOM',
    label: 'Dokumen Resmi Kustom',
    targetFolder: 'laporan',
    defaultTitle: 'Dokumen Resmi SPMB {nama_sekolah} TA {tahun_ajaran}',
    openingText:
      'Dokumen resmi Panitia Sistem Penerimaan Murid Baru (SPMB) {nama_sekolah} Tahun Ajaran {tahun_ajaran}.',
    closingText:
      'Diterbitkan secara resmi oleh Panitia SPMB {nama_sekolah}.',
  },
];


export interface WorkspaceSubfolderMap {
  [key: string]: { id: string; name: string; webViewLink?: string };
}

export interface GoogleWorkspaceSettingsDto {
  isConnected: boolean;
  connectedEmail: string | null;
  connectedName: string | null;
  connectedAt: string | null;
  hasRefreshToken?: boolean;
  tokenStatus?: WorkspaceTokenStatus;
  tokenErrorMessage?: string | null;
  lastRefreshedAt?: string | null;
  oauthConfigured?: boolean;
  missingEnvVars?: string[];
  expectedRedirectUri?: string | null;
  oauthEnvDetails?: {
    googleClientIdConfigured: boolean;
    googleClientSecretConfigured: boolean;
    encryptionKeyConfigured: boolean;
    googleRedirectUriExplicitConfigured: boolean;
    clientIdHint: string | null;
    requiredApis: string[];
    requiredScopes: string[];
  };
  driveRootFolderId: string | null;
  driveRootFolderName: string;
  driveSubfolders: WorkspaceSubfolderMap;
  driveAutoUploadDocs: boolean;
  driveAutoBackupEnabled: boolean;
  driveLastBackupAt: string | null;
  sheetsSpreadsheetId: string | null;
  sheetsSpreadsheetName: string | null;
  sheetsSpreadsheetUrl: string | null;
  sheetsAutoSyncEnabled: boolean;
  sheetsLastSyncAt: string | null;
  sheetsLastSyncSummary: {
    syncedApplicants: number;
    updatedRows: number;
    appendedRows: number;
    tabsUpdated: string[];
  } | null;
  docsTemplates: GoogleDocsTemplateConfig[];
  updatedByName: string | null;
  updatedAt: string | null;
}

export interface GoogleWorkspaceLogItem {
  id: number;
  service: 'DRIVE' | 'SHEETS' | 'DOCS' | 'GMAIL' | 'AUTH' | string;
  action: string;
  status: 'SUCCESS' | 'FAILED' | 'TERKIRIM' | 'GAGAL' | string;
  targetId: string | null;
  targetName: string | null;
  recipientEmail: string | null;
  subject: string | null;
  category: string | null;
  applicantId: number | null;
  applicantRegNumber: string | null;
  message: string;
  createdByName: string | null;
  createdAt: string;
}

export function interpolateWorkspaceTemplate(
  template: string,
  vars: Record<string, string | number | null | undefined>,
): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, key) => {
    const val = vars[key];
    return val !== undefined && val !== null && String(val).trim() !== ''
      ? String(val)
      : '-';
  });
}

export type PaymentDriveDocKind =
  | 'RINCIAN_BIAYA_PENDIDIKAN'
  | 'RINCIAN_BIAYA_SERAGAM'
  | 'GABUNGAN_BIAYA_DAN_SERAGAM'
  | 'KUITANSI_PEMBAYARAN'
  | 'BUKTI_BAYAR_AWAL';

export const PAYMENT_DRIVE_DOC_KIND_LABELS: Record<PaymentDriveDocKind, string> = {
  RINCIAN_BIAYA_PENDIDIKAN: 'Rincian Biaya Pendidikan & Dana Siswa',
  RINCIAN_BIAYA_SERAGAM: 'Rincian Biaya Seragam',
  GABUNGAN_BIAYA_DAN_SERAGAM: 'Gabungan Rincian Biaya Pendidikan & Seragam',
  KUITANSI_PEMBAYARAN: 'Kuitansi Resmi Pembayaran',
  BUKTI_BAYAR_AWAL: 'Bukti Pembayaran Awal',
};

export type ApplicantDocumentDriveSyncStatus =
  | 'TERSIMPAN_DI_DRIVE'
  | 'PERUBAHAN_BELUM_DIUNGGAH'
  | 'BELUM_DIUNGGAH'
  | 'PERLU_UNGGAH_ULANG';

export interface ApplicantDocumentDriveItemStatus {
  docId: number;
  documentType: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  uploadedAt: string;
  contentSha256: string;
  driveStatus: ApplicantDocumentDriveSyncStatus;
  driveFileId: string | null;
  driveFileName: string | null;
  driveFolderId: string | null;
  driveFolderName: string | null;
  driveWebViewLink: string | null;
  driveUploadedAt: string | null;
  uploadedByName: string | null;
}

export interface ApplicantDriveSupersededDocItem {
  id: number;
  documentType: string;
  driveFileId: string;
  driveFileName: string;
  driveWebViewLink: string | null;
  supersededByDriveFileId: string | null;
  uploadedByName: string | null;
  uploadedAt: string;
}

export interface ApplicantPaymentDriveArchiveDto {
  id: number;
  applicantId: number;
  registrationNumber: string;
  applicantName: string;
  docKind: PaymentDriveDocKind;
  versionNumber: number;
  isLatest: boolean;
  documentDate: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  contentSha256: string;
  driveFileId: string;
  driveFolderId: string;
  driveFolderName: string;
  driveWebViewLink: string | null;
  billingSnapshotSummary: Record<string, unknown> | null;
  uploadedByName: string | null;
  createdAt: string;
}

export interface ApplicantDriveStatusResponse {
  applicantId: number;
  registrationNumber: string;
  fullName: string;
  workspaceConnected: boolean;
  driveAutoUploadDocs: boolean;
  applicantFolderId: string | null;
  applicantFolderName: string | null;
  applicantFolderUrl: string | null;
  storageAudit: {
    totalDocumentsInDb: number;
    backedUpActiveCount: number;
    changedSinceBackupCount: number;
    unbackedCount: number;
    needsReuploadCount: number;
    hasInitialPaymentProofInDb: boolean;
    initialPaymentProofBackedUp: boolean;
  };
  documents: ApplicantDocumentDriveItemStatus[];
  supersededDocuments: ApplicantDriveSupersededDocItem[];
  paymentArchives: ApplicantPaymentDriveArchiveDto[];
}

export interface GlobalDriveBackupAuditSummary {
  totalApplicantsWithDocs: number;
  totalDocumentsInDb: number;
  totalDocumentsBackedUpInDrive: number;
  totalDocumentsNotYetBackedUp: number;
  totalChangedDocumentsPendingSync: number;
  totalPaymentArchivesInDrive: number;
  legacyDocumentsNote: string;
}

export function sanitizeDrivePathSegment(raw: string): string {
  return String(raw || '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildApplicantDriveFolderName(
  registrationNumber: string,
  fullName: string,
): string {
  const reg = sanitizeDrivePathSegment(registrationNumber) || 'NO_REG';
  const name = sanitizeDrivePathSegment(fullName) || 'Calon_Murid';
  return `${reg} - ${name}`;
}

export function buildApplicantDocumentDriveFileName(params: {
  registrationNumber: string;
  fullName: string;
  documentType: string;
  originalFileName: string;
}): string {
  const reg = sanitizeDrivePathSegment(params.registrationNumber).replace(/\s+/g, '_');
  const name = sanitizeDrivePathSegment(params.fullName).replace(/\s+/g, '_');
  const docType = sanitizeDrivePathSegment(params.documentType).replace(/\s+/g, '_');
  const rawOrig = sanitizeDrivePathSegment(params.originalFileName || 'dokumen').replace(/\s+/g, '_');
  const cleanOrig = rawOrig.startsWith(`${reg}_`) ? rawOrig.slice(reg.length + 1) : rawOrig;
  return `${reg}_${name}_${docType}_${cleanOrig}`;
}

export function buildPaymentArchiveDriveFileName(params: {
  registrationNumber: string;
  fullName: string;
  docKind: PaymentDriveDocKind;
  documentDate: string;
  versionNumber: number;
}): string {
  const reg = sanitizeDrivePathSegment(params.registrationNumber).replace(/\s+/g, '_');
  const name = sanitizeDrivePathSegment(params.fullName).replace(/\s+/g, '_');
  const dateTag = sanitizeDrivePathSegment(params.documentDate || new Date().toISOString().slice(0, 10)).replace(/\s+/g, '-');
  const kindSlugMap: Record<PaymentDriveDocKind, string> = {
    RINCIAN_BIAYA_PENDIDIKAN: 'Rincian_Biaya_Pendidikan',
    RINCIAN_BIAYA_SERAGAM: 'Rincian_Biaya_Seragam',
    GABUNGAN_BIAYA_DAN_SERAGAM: 'Gabungan_Biaya_Pendidikan_Seragam',
    KUITANSI_PEMBAYARAN: 'Kuitansi_Pembayaran',
    BUKTI_BAYAR_AWAL: 'Bukti_Pembayaran_Awal',
  };
  const kindLabel = kindSlugMap[params.docKind] || 'Dokumen_Pembayaran';
  const ver = Math.max(1, Math.floor(params.versionNumber || 1));
  return `${reg}_${name}_${kindLabel}_${dateTag}_v${ver}.pdf`;
}
