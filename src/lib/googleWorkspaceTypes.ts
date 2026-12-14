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

export type GmailTemplateCategory =
  | 'PENDAFTARAN_BERHASIL'
  | 'KELENGKAPAN_BERKAS'
  | 'JADWAL_TES'
  | 'JADWAL_WAWANCARA'
  | 'HASIL_SELEKSI'
  | 'PEMBAYARAN'
  | 'INFORMASI_ADMIN'
  | 'KIRIM_LAPORAN';

export interface GmailTemplateConfig {
  category: GmailTemplateCategory;
  label: string;
  subject: string;
  body: string;
}

export const DEFAULT_GMAIL_TEMPLATES: GmailTemplateConfig[] = [
  {
    category: 'PENDAFTARAN_BERHASIL',
    label: 'Konfirmasi Pendaftaran Berhasil',
    subject: 'Konfirmasi Pendaftaran SPMB {nama_sekolah} - {no_pendaftaran}',
    body: `Yth. Bapak/Ibu Orang Tua/Wali dari {nama_siswa},

Terima kasih telah melakukan pendaftaran calon murid baru di {nama_sekolah} Tahun Ajaran {tahun_ajaran}.

Berikut ringkasan data pendaftaran Anda:
- Nomor Pendaftaran : {no_pendaftaran}
- Nama Calon Murid  : {nama_siswa}
- Asal Sekolah      : {asal_sekolah}
- Jalur Pendaftaran : {jalur_pendaftaran}
- Status Saat Ini   : {status_penerimaan}

Simpan nomor pendaftaran di atas untuk memantau status kelengkapan berkas, jadwal wawancara, dan hasil seleksi.

Hormat kami,
Panitia SPMB {nama_sekolah}
Telp: {telepon_sekolah}`,
  },
  {
    category: 'KELENGKAPAN_BERKAS',
    label: 'Pemberitahuan Kelengkapan Berkas',
    subject: 'Status Berkas Pendaftaran SPMB {nama_siswa} ({no_pendaftaran})',
    body: `Yth. Bapak/Ibu Orang Tua/Wali dari {nama_siswa},

Kami informasikan status kelengkapan berkas pendaftaran SPMB {nama_sekolah} Tahun Ajaran {tahun_ajaran}:
- Nomor Pendaftaran : {no_pendaftaran}
- Status Berkas     : {status_berkas}
- Catatan Panitia   : {catatan_berkas}

Apabila masih terdapat berkas persyaratan yang belum lengkap, mohon segera melengkapinya ke sekretariat panitia SPMB {nama_sekolah}.

Hormat kami,
Panitia SPMB {nama_sekolah}
Telp: {telepon_sekolah}`,
  },
  {
    category: 'JADWAL_TES',
    label: 'Jadwal Tes Potensi Akademik (TPA)',
    subject: 'Informasi Jadwal Tes Potensi Akademik (TPA) - {no_pendaftaran}',
    body: `Yth. Bapak/Ibu Orang Tua/Wali dari {nama_siswa},

Calon murid dengan Nomor Pendaftaran {no_pendaftaran} dijadwalkan untuk mengikuti Tes Potensi Akademik (TPA) SPMB {nama_sekolah} Tahun Ajaran {tahun_ajaran}.

- Nama Peserta      : {nama_siswa}
- Nomor Pendaftaran : {no_pendaftaran}
- Informasi Jadwal  : {jadwal_tpa}

Mohon menyiapkan perangkat/alat tulis serta memastikan Nomor Pendaftaran diisi dengan benar saat mengerjakan tes.

Hormat kami,
Panitia SPMB {nama_sekolah}
Telp: {telepon_sekolah}`,
  },
  {
    category: 'JADWAL_WAWANCARA',
    label: 'Pemberitahuan Jadwal Wawancara',
    subject: 'Jadwal Wawancara SPMB {nama_sekolah} - {nama_siswa}',
    body: `Yth. Bapak/Ibu Orang Tua/Wali dari {nama_siswa},

Berikut adalah jadwal wawancara calon murid baru dan orang tua/wali di {nama_sekolah}:
- Nomor Pendaftaran : {no_pendaftaran}
- Status Wawancara  : {status_wawancara}
- Tanggal Wawancara : {jadwal_wawancara}
- Waktu             : {jam_wawancara}
- Lokasi            : {alamat_sekolah}

Mohon hadir tepat waktu. Jika berhalangan, silakan menghubungi panitia melalui telepon {telepon_sekolah}.

Hormat kami,
Panitia SPMB {nama_sekolah}`,
  },
  {
    category: 'HASIL_SELEKSI',
    label: 'Pengumuman Hasil Seleksi / TPA',
    subject: 'Pengumuman Hasil Seleksi SPMB {nama_sekolah} - {no_pendaftaran}',
    body: `Yth. Bapak/Ibu Orang Tua/Wali dari {nama_siswa},

Berdasarkan hasil seleksi penerimaan murid baru dan Tes Potensi Akademik (TPA) {nama_sekolah} Tahun Ajaran {tahun_ajaran}, bersama ini kami sampaikan:
- Nomor Pendaftaran : {no_pendaftaran}
- Nama Calon Murid  : {nama_siswa}
- Nilai TPA         : {nilai_tpa}
- Status TPA        : {status_tpa}
- Status Penerimaan : {status_penerimaan}

Untuk informasi daftar ulang dan administrasi selanjutnya, silakan menghubungi Sekretariat SPMB {nama_sekolah}.

Hormat kami,
Kepala Sekolah & Panitia SPMB {nama_sekolah}`,
  },
  {
    category: 'PEMBAYARAN',
    label: 'Pemberitahuan Pembayaran & Tagihan',
    subject: 'Rincian Pembayaran SPMB {nama_sekolah} - {nama_siswa}',
    body: `Yth. Bapak/Ibu Orang Tua/Wali dari {nama_siswa},

Berikut ringkasan administrasi pembayaran pendidikan dan seragam SPMB {nama_sekolah} Tahun Ajaran {tahun_ajaran}:
- Nomor Pendaftaran   : {no_pendaftaran}
- Status Bayar Awal   : {status_bayar_awal}
- Total Tagihan       : {total_tagihan}
- Sudah Dibayarkan    : {total_bayar}
- Sisa Tagihan        : {sisa_tagihan}

Pembayaran dapat dilakukan melalui Bendahara Sekolah atau metode transfer sesuai petunjuk panitia SPMB.

Hormat kami,
Bendahara & Panitia SPMB {nama_sekolah}
Telp: {telepon_sekolah}`,
  },
  {
    category: 'INFORMASI_ADMIN',
    label: 'Informasi Administrasi Panitia',
    subject: 'Informasi Administrasi SPMB {nama_sekolah} TA {tahun_ajaran}',
    body: `Yth. Bapak/Ibu,

Berikut disampaikan informasi administrasi terbaru terkait pelaksanaan SPMB {nama_sekolah} Tahun Ajaran {tahun_ajaran}.

{catatan_tambahan}

Terima kasih atas kerja samanya.

Hormat kami,
Panitia SPMB {nama_sekolah}`,
  },
  {
    category: 'KIRIM_LAPORAN',
    label: 'Pengiriman Laporan & Dokumen Resmi',
    subject: 'Laporan & Dokumen SPMB {nama_sekolah} TA {tahun_ajaran}',
    body: `Yth. Pimpinan / Panitia {nama_sekolah},

Terlampir/disampaikan ringkasan laporan dan tautan dokumen resmi SPMB {nama_sekolah} Tahun Ajaran {tahun_ajaran} per {tanggal_hari_ini}.

{catatan_tambahan}

Hormat kami,
Sistem Administrasi SPMB {nama_sekolah}`,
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
  gmailTemplates: GmailTemplateConfig[];
  gmailSenderName: string;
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
