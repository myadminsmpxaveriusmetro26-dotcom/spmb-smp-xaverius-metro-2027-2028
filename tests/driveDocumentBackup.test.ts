import assert from 'node:assert/strict';
import type { ApplicantDetail, SchoolSettingsData } from '../src/lib/api.ts';
import { BACKUP_TABLE_NAMES } from '../src/db/backupRestore.ts';
import { createPool, db, ensureDatabaseReady } from '../src/db/index.ts';
import { academicYears, applicantDocuments, applicants } from '../src/db/schema.ts';
import {
  computeBase64DataSha256,
  findKnownDriveFileById,
  findLatestPaymentDriveArchive,
  getGlobalDriveBackupAuditSummary,
  listApplicantDriveDocumentLinks,
  listApplicantPaymentDriveArchives,
  markApplicantDriveLinkStatus,
  recordApplicantDriveDocumentBackup,
  recordApplicantPaymentDriveArchive,
} from '../src/db/workspaceRepository.ts';
import { DEFAULT_FEE_CONFIG } from '../src/lib/finance.ts';
import { findOrCreateApplicantDriveFolder } from '../src/lib/googleWorkspaceServer.ts';
import {
  PAYMENT_DRIVE_DOC_KIND_LABELS,
  buildApplicantDocumentDriveFileName,
  buildApplicantDriveFolderName,
  buildPaymentArchiveDriveFileName,
  sanitizeDrivePathSegment,
} from '../src/lib/googleWorkspaceTypes.ts';
import { generatePaymentPdfAssetForDrive } from '../src/lib/paymentPdf.ts';

function runTest(name: string, fn: () => Promise<void> | void) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      console.log(`[PASS] ${name}`);
    });
}

async function withMockedFetch(
  handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> | Response,
  fn: () => Promise<void>,
) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = handler as typeof globalThis.fetch;
  try {
    await fn();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

const SAMPLE_PNG_DATA_URL_V1 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SAMPLE_PNG_DATA_URL_V2 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR42mP8z8BQzwAEjDAGNgAA5gMB/f8G80kAAAAASUVORK5CYII=';

async function main() {
  // 1. Deterministic naming & path sanitization helpers
  await runTest('Drive folder and file naming helpers preserve regNumber, name, docType, date, version & ext', () => {
    assert.equal(sanitizeDrivePathSegment('Budi / Santoso:*?"<>|'), 'Budi _ Santoso_______');
    assert.equal(
      buildApplicantDriveFolderName('SPMB-2027-001', 'Budi Santoso'),
      'SPMB-2027-001 - Budi Santoso',
    );
    assert.equal(
      buildApplicantDocumentDriveFileName({
        registrationNumber: 'SPMB-2027-001',
        fullName: 'Budi Santoso',
        documentType: 'PIAGAM_1',
        originalFileName: 'piagam-juara-1.pdf',
      }),
      'SPMB-2027-001_Budi_Santoso_PIAGAM_1_piagam-juara-1.pdf',
    );
    // Does not double-prefix if original file name already starts with registration number
    assert.equal(
      buildApplicantDocumentDriveFileName({
        registrationNumber: 'SPMB-2027-001',
        fullName: 'Budi Santoso',
        documentType: 'FOTO',
        originalFileName: 'SPMB-2027-001_pasfoto.jpg',
      }),
      'SPMB-2027-001_Budi_Santoso_FOTO_pasfoto.jpg',
    );
    assert.equal(
      buildPaymentArchiveDriveFileName({
        registrationNumber: 'SPMB-2027-001',
        fullName: 'Budi Santoso',
        docKind: 'RINCIAN_BIAYA_PENDIDIKAN',
        documentDate: '2026-12-18',
        versionNumber: 2,
      }),
      'SPMB-2027-001_Budi_Santoso_Rincian_Biaya_Pendidikan_2026-12-18_v2.pdf',
    );
    assert.equal(
      buildPaymentArchiveDriveFileName({
        registrationNumber: 'SPMB-2027-001',
        fullName: 'Budi Santoso',
        docKind: 'GABUNGAN_BIAYA_DAN_SERAGAM',
        documentDate: '2026-12-18',
        versionNumber: 1,
      }),
      'SPMB-2027-001_Budi_Santoso_Gabungan_Biaya_Pendidikan_Seragam_2026-12-18_v1.pdf',
    );
    assert.ok(PAYMENT_DRIVE_DOC_KIND_LABELS.RINCIAN_BIAYA_SERAGAM.includes('Seragam'));
  });

  // 2. Database repository lifecycle, audit summary, replacement preservation, PDF versioning & allowlist
  await runTest('PGlite Drive tracking preserves legacy DB docs, detects diffs, versions PDFs & enforces ID allowlist', async () => {
    await ensureDatabaseReady();
    const pool = createPool();
    assert.equal(BACKUP_TABLE_NAMES.length, 14);

    // Seed clean academic year + applicant + 6 required document types
    const [year] = await db
      .insert(academicYears)
      .values({
        code: '2027/2028',
        name: 'TA 2027/2028',
        registrationPrefix: 'SPMB-2027',
        status: 'ACTIVE',
        isActive: true,
        quota: 250,
        initialPaymentNominal: 500000,
      })
      .returning();

    const [app1] = await db
      .insert(applicants)
      .values({
        academicYearId: year.id,
        registrationNumber: 'SPMB-2027-0101',
        registrationDate: '2026-12-18',
        fullName: 'Clara Wijaya',
        gender: 'Perempuan',
        nisn: '0123456789',
        birthPlace: 'Metro',
        birthDate: '2014-05-10',
        religion: 'Katolik',
        address: 'Jl. Imam Bonjol 10',
        village: 'Hadimulyo',
        district: 'Metro Pusat',
        city: 'Kota Metro',
        province: 'Lampung',
        whatsappNumber: '081234567890',
        originSchoolName: 'SD Xaverius Metro',
        graduationYear: '2027',
        registrationPath: 'Jalur Prestasi',
      })
      .returning();

    const docTypes = ['FOTO', 'AKTA', 'KK', 'PIAGAM_1', 'IJAZAH', 'LAINNYA'];
    for (const dt of docTypes) {
      await db.insert(applicantDocuments).values({
        applicantId: app1.id,
        documentType: dt,
        fileName: `${dt.toLowerCase()}.png`,
        mimeType: 'image/png',
        fileSize: 96,
        fileData: SAMPLE_PNG_DATA_URL_V1,
      });
    }

    // Legacy pre-check: all 6 PostgreSQL docs exist ONLY in PostgreSQL before any Drive upload
    const initialAudit = await getGlobalDriveBackupAuditSummary();
    assert.equal(initialAudit.totalApplicantsWithDocs, 1);
    assert.equal(initialAudit.totalDocumentsInDb, 6);
    assert.equal(initialAudit.totalDocumentsBackedUpInDrive, 0);
    assert.equal(initialAudit.totalDocumentsNotYetBackedUp, 6);
    assert.equal(initialAudit.totalChangedDocumentsPendingSync, 0);

    // Record Drive backups for FOTO and AKTA
    const shaV1 = computeBase64DataSha256(SAMPLE_PNG_DATA_URL_V1);
    const shaV2 = computeBase64DataSha256(SAMPLE_PNG_DATA_URL_V2);

    const recFoto = await recordApplicantDriveDocumentBackup({
      applicantId: app1.id,
      registrationNumber: app1.registrationNumber,
      documentType: 'FOTO',
      sourceFileName: 'foto.png',
      mimeType: 'image/png',
      fileSize: 96,
      contentSha256: shaV1,
      driveFileId: 'drive_file_foto_v1_0001',
      driveFileName: 'SPMB-2027-0101_Clara_Wijaya_FOTO_foto.png',
      driveFolderId: 'drive_folder_clara_001',
      driveFolderName: 'SPMB-2027-0101 - Clara Wijaya',
      driveWebViewLink: null,
      uploadedByName: 'Admin Uji',
    });
    assert.equal(recFoto.replacedPreviousDriveFileId, null);

    await recordApplicantDriveDocumentBackup({
      applicantId: app1.id,
      registrationNumber: app1.registrationNumber,
      documentType: 'AKTA',
      sourceFileName: 'akta.png',
      mimeType: 'image/png',
      fileSize: 96,
      contentSha256: shaV1,
      driveFileId: 'drive_file_akta_v1_0001',
      driveFileName: 'SPMB-2027-0101_Clara_Wijaya_AKTA_akta.png',
      driveFolderId: 'drive_folder_clara_001',
      driveFolderName: 'SPMB-2027-0101 - Clara Wijaya',
      uploadedByName: 'Admin Uji',
    });

    const afterTwoAudit = await getGlobalDriveBackupAuditSummary();
    assert.equal(afterTwoAudit.totalDocumentsBackedUpInDrive, 2);
    assert.equal(afterTwoAudit.totalDocumentsNotYetBackedUp, 4);

    // Simulate applicant replacing AKTA blob in PostgreSQL before Drive sync
    await pool.query(
      `UPDATE applicant_documents SET file_data = $1 WHERE applicant_id = $2 AND document_type = 'AKTA'`,
      [SAMPLE_PNG_DATA_URL_V2, app1.id],
    );

    const changedAudit = await getGlobalDriveBackupAuditSummary();
    assert.equal(changedAudit.totalDocumentsBackedUpInDrive, 1);
    assert.equal(changedAudit.totalChangedDocumentsPendingSync, 1);
    assert.equal(changedAudit.totalDocumentsNotYetBackedUp, 4);

    // Upload updated AKTA -> old AKTA v1 must become SUPERSEDED (never deleted!)
    const replacedAkta = await recordApplicantDriveDocumentBackup({
      applicantId: app1.id,
      registrationNumber: app1.registrationNumber,
      documentType: 'AKTA',
      sourceFileName: 'akta-revisi.png',
      mimeType: 'image/png',
      fileSize: 120,
      contentSha256: shaV2,
      driveFileId: 'drive_file_akta_v2_0002',
      driveFileName: 'SPMB-2027-0101_Clara_Wijaya_AKTA_akta-revisi.png',
      driveFolderId: 'drive_folder_clara_001',
      driveFolderName: 'SPMB-2027-0101 - Clara Wijaya',
      uploadedByName: 'Admin Uji',
    });
    assert.equal(replacedAkta.replacedPreviousDriveFileId, 'drive_file_akta_v1_0001');

    const linksAfterReplace = await listApplicantDriveDocumentLinks(app1.id);
    assert.equal(linksAfterReplace.active.length, 2);
    assert.equal(linksAfterReplace.superseded.length, 1);
    assert.equal(linksAfterReplace.superseded[0].driveFileId, 'drive_file_akta_v1_0001');
    assert.equal(linksAfterReplace.superseded[0].supersededByDriveFileId, 'drive_file_akta_v2_0002');

    // Missing file marking does not drop record
    await markApplicantDriveLinkStatus(
      recFoto.link.id,
      'MISSING_IN_DRIVE',
      'File dihapus manual di Drive',
    );
    const linksAfterMissing = await listApplicantDriveDocumentLinks(app1.id);
    assert.equal(
      linksAfterMissing.active.find((l) => l.documentType === 'FOTO')?.status,
      'MISSING_IN_DRIVE',
    );

    // Payment PDF versioning in PEMBAYARAN
    const archV1 = await recordApplicantPaymentDriveArchive({
      applicantId: app1.id,
      registrationNumber: app1.registrationNumber,
      applicantName: app1.fullName,
      docKind: 'RINCIAN_BIAYA_PENDIDIKAN',
      versionNumber: 1,
      documentDate: '2026-12-18',
      fileName: 'SPMB-2027-0101_Clara_Wijaya_Rincian_Biaya_Pendidikan_2026-12-18_v1.pdf',
      fileSize: 4200,
      contentSha256: 'pdf_sha_v1',
      driveFileId: 'drive_pdf_edu_v1_0001',
      driveFolderId: 'drive_folder_pembayaran',
      driveFolderName: 'PEMBAYARAN',
      uploadedByName: 'Bendahara',
    });
    assert.equal(archV1.isLatest, true);

    const archV2 = await recordApplicantPaymentDriveArchive({
      applicantId: app1.id,
      registrationNumber: app1.registrationNumber,
      applicantName: app1.fullName,
      docKind: 'RINCIAN_BIAYA_PENDIDIKAN',
      versionNumber: 2,
      documentDate: '2026-12-19',
      fileName: 'SPMB-2027-0101_Clara_Wijaya_Rincian_Biaya_Pendidikan_2026-12-19_v2.pdf',
      fileSize: 4350,
      contentSha256: 'pdf_sha_v2',
      driveFileId: 'drive_pdf_edu_v2_0002',
      driveFolderId: 'drive_folder_pembayaran',
      driveFolderName: 'PEMBAYARAN',
      uploadedByName: 'Bendahara',
    });
    assert.equal(archV2.isLatest, true);

    const allPayArchives = await listApplicantPaymentDriveArchives(app1.id);
    assert.equal(allPayArchives.length, 2, 'Both v1 and v2 PDF archives must be preserved');
    const v1Row = allPayArchives.find((a) => a.versionNumber === 1)!;
    const v2Row = allPayArchives.find((a) => a.versionNumber === 2)!;
    assert.equal(v1Row.isLatest, false);
    assert.equal(v2Row.isLatest, true);

    const latestEdu = await findLatestPaymentDriveArchive(app1.id, 'RINCIAN_BIAYA_PENDIDIKAN');
    assert.equal(latestEdu?.driveFileId, 'drive_pdf_edu_v2_0002');

    // Allowlist security check for proxy download endpoint
    assert.equal((await findKnownDriveFileById('drive_file_akta_v1_0001'))?.source, 'APPLICANT_DOC');
    assert.equal((await findKnownDriveFileById('drive_pdf_edu_v2_0002'))?.source, 'PAYMENT_ARCHIVE');
    assert.equal(
      await findKnownDriveFileById('arbitrary_unlisted_drive_id_999'),
      null,
      'Unknown Drive IDs must not pass archive allowlist',
    );
  });

  // 3. Generate all 3 official Payment PDF types for Folder PEMBAYARAN
  await runTest('generatePaymentPdfAssetForDrive builds valid %PDF- bytes for all 3 PEMBAYARAN doc kinds', async () => {
    const sampleApplicant: ApplicantDetail = {
      id: 99,
      academicYearId: 1,
      academicYear: {
        id: 1,
        code: '2027/2028',
        name: 'TA 2027/2028',
        registrationPrefix: 'SPMB-2027',
        status: 'ACTIVE',
        isActive: true,
        startDate: null,
        endDate: null,
        quota: 250,
        initialPaymentNominal: 500000,
        notes: null,
      },
      registrationNumber: 'SPMB-2027-0199',
      registrationDate: '2026-12-18',
      registrationMode: 'Pendaftaran Offline',
      fullName: 'Daniel Pratama',
      gender: 'Laki-laki',
      nisn: '0123499999',
      nik: null,
      birthPlace: 'Metro',
      birthDate: '2014-08-17',
      religion: 'Katolik',
      address: 'Jl. Jenderal Sudirman 5',
      village: 'Metro',
      district: 'Metro Pusat',
      city: 'Kota Metro',
      province: 'Lampung',
      whatsappNumber: '081299990000',
      originSchoolName: 'SD Xaverius Metro',
      originSchoolNpsn: null,
      originSchoolAddress: null,
      graduationYear: '2027',
      registrationPath: 'Jalur Reguler',
      academicAchievement: null,
      nonAcademicAchievement: null,
      scholarshipInfo: null,
      residenceChoice: 'Orang Tua/Wali',
      additionalNotes: null,
      currentStatus: 'Terverifikasi',
      fileReturnStatus: 'Sudah kembali',
      fileSubmittedDate: '2026-12-18',
      fileReturnedDate: null,
      fileNotes: null,
      fileReceiverName: 'Panitia',
      interviewStatus: 'Sudah wawancara',
      interviewDate: '2026-12-18',
      interviewTime: '09:00',
      interviewerName: 'Pewawancara',
      interviewNotes: null,
      initialPaymentStatus: 'Sudah bayar',
      initialPaymentAmount: 500000,
      initialPaymentDate: '2026-12-18',
      initialPaymentMethod: 'Tunai di Sekolah',
      initialPaymentReceiptNumber: 'KWT-001',
      initialPaymentProofData: null,
      initialPaymentProofName: null,
      initialPaymentVerifierName: 'Bendahara Sekolah',
      createdAt: '2026-12-18T01:00:00.000Z',
      updatedAt: '2026-12-18T01:00:00.000Z',
      createdByName: 'Admin',
      updatedByName: 'Admin',
      parent: {
        fatherName: 'Budi Pratama',
        fatherJob: 'Wiraswasta',
        fatherEducation: 'S1',
        fatherPhone: '081211112222',
        fatherIncome: 'Rp 3.000.000 - Rp 5.000.000',
        motherName: 'Siti Aminah',
        motherJob: 'Guru',
        motherEducation: 'S1',
        motherPhone: '081233334444',
        motherIncome: 'Rp 3.000.000 - Rp 5.000.000',
        guardianName: null,
        guardianPhone: null,
        parentAddress: null,
      },
      documents: [],
      statusHistory: [],
      duplicateMatches: [],
      paymentRecord: {
        sppMonthly: 350000,
        sppMonths: 1,
        uppAmount: 1500000,
        praktikKomputer: 25000,
        uangKegiatan: 600000,
        uangOsis: 100000,
        uangPramuka: 125000,
        uangPerpustakaan: 125000,
        tesPsikologi: 145000,
        bukuHk3p: 50000,
        fotoKartuAsuransi: 45000,
        sampulRapor: 60000,
        qtyKaosOlahraga: 1,
        priceKaosOlahraga: 130000,
        qtySeragamNasional: 1,
        priceSeragamNasional: 160000,
        qtySeragamPramuka: 0,
        priceSeragamPramuka: 160000,
        qtySeragamYayasan: 0,
        priceSeragamYayasan: 160000,
        qtySeragamBatik: 0,
        priceSeragamBatik: 100000,
        qtySeragamKhusus: 0,
        priceSeragamKhusus: 110000,
      },
      paymentTransactions: [],
    };

    const settings: SchoolSettingsData = {
      id: 1,
      schoolName: 'SMP Xaverius Metro',
      appName: 'SPMB SMP Xaverius Metro',
      tagline: 'Cerdas & Berkarakter',
      logoData: null,
      address: 'Jl. Jenderal Sudirman No. 12, Metro',
      phone: '(0725) 41234',
      email: 'info@smpxaveriusmetro.sch.id',
      website: 'https://smpxaveriusmetro.sch.id',
      principalName: 'Kepala Sekolah',
      principalNip: '-',
      committeeHeadName: 'Sekretaris',
      secretaryNiy: '-',
      treasurerName: 'Bendahara Sekolah',
      treasurerNiy: 'NIY-001',
      regNumberFormat: 'SPMB-2027-XXXX',
      defaultInitialPaymentAmount: 500000,
      notifyOnNewApplicant: true,
      notifyOnIncompleteDocs: true,
      notifyOnDuplicateNisn: true,
      feeConfig: DEFAULT_FEE_CONFIG,
    };

    const eduAsset = await generatePaymentPdfAssetForDrive(
      sampleApplicant,
      settings,
      'RINCIAN_BIAYA_PENDIDIKAN',
    );
    const uniformAsset = await generatePaymentPdfAssetForDrive(
      sampleApplicant,
      settings,
      'RINCIAN_BIAYA_SERAGAM',
    );
    const combinedAsset = await generatePaymentPdfAssetForDrive(
      sampleApplicant,
      settings,
      'GABUNGAN_BIAYA_DAN_SERAGAM',
    );

    for (const asset of [eduAsset, uniformAsset, combinedAsset]) {
      const buf = Buffer.from(asset.base64Data, 'base64');
      assert.equal(
        buf.subarray(0, 5).toString('ascii'),
        '%PDF-',
        `${asset.fileName} must start with %PDF- magic bytes`,
      );
      assert.ok(buf.length > 1000, `${asset.fileName} must contain rendered PDF payload`);
    }

    assert.equal(eduAsset.billingSnapshotSummary.docKind, 'RINCIAN_BIAYA_PENDIDIKAN');
    assert.equal(uniformAsset.billingSnapshotSummary.docKind, 'RINCIAN_BIAYA_SERAGAM');
    assert.equal(combinedAsset.billingSnapshotSummary.docKind, 'GABUNGAN_BIAYA_DAN_SERAGAM');
    assert.equal(combinedAsset.billingSnapshotSummary.uniformTotal, 290000);
    assert.equal(combinedAsset.billingSnapshotSummary.educationTotal, 1875000);
  });

  // 4. Folder deduplication in DOKUMEN PERSYARATAN (reuses existing prefix match, zero POST creates)
  await runTest('findOrCreateApplicantDriveFolder reuses existing applicant folder without creating duplicates', async () => {
    let postCalls = 0;
    await withMockedFetch(async (input, init) => {
      const url = String(input);
      const method = (init?.method || 'GET').toUpperCase();
      if (method === 'POST') {
        postCalls += 1;
        return new Response(JSON.stringify({ id: 'should_not_create' }), { status: 200 });
      }
      if (url.includes('/drive/v3/files?q=')) {
        return new Response(
          JSON.stringify({
            files: [
              {
                id: 'existing_folder_id_0101',
                name: 'SPMB-2027-0101 - Clara Wijaya',
                mimeType: 'application/vnd.google-apps.folder',
                webViewLink: 'https://drive.google.com/drive/folders/existing_folder_id_0101',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    }, async () => {
      const folder = await findOrCreateApplicantDriveFolder(
        'mock-access-token',
        'parent_dokumen_persyaratan',
        'SPMB-2027-0101',
        'Clara Wijaya (Updated)',
        null,
      );
      assert.equal(folder.id, 'existing_folder_id_0101');
      assert.equal(postCalls, 0, 'Must never create a duplicate folder when prefix matches');
    });
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
