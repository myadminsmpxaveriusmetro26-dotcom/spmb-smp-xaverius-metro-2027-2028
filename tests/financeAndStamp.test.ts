import assert from 'node:assert/strict';
import type { ApplicantDetail, SchoolSettingsData } from '../src/lib/api.ts';
import {
  DEFAULT_FEE_CONFIG,
  PAYMENT_COMPONENT_CATALOG,
  computeApplicantFinance,
  getComponentDisplayName,
  resolveFeeConfig,
} from '../src/lib/finance.ts';
import {
  buildApplicantPaymentPrintHtml,
  buildApplicantUniformPrintHtml,
  buildPaymentReceiptPrintHtml,
  buildPaymentsRecapPrintHtml,
  buildUniformRecapPrintHtml,
} from '../src/lib/printDocument.ts';
import {
  buildApplicantPaymentPdfDoc,
  buildApplicantUniformPdfDoc,
  buildPaymentReceiptPdfDoc,
} from '../src/lib/paymentPdf.ts';
import { getDefaultPermissions, resolveEffectivePermissions } from '../src/lib/security.ts';
import {
  DEFAULT_STAMP_PLACEMENT,
  computeStampHtmlStyle,
  computeStampPdfPlacement,
  extractSignatureAssetsFromFeeConfig,
  mergeSignatureAssetsIntoFeeConfig,
  parseImageDimensionsFromDataUrl,
  resolveActiveSignatureAssets,
  resolveEffectivePrincipalStamp,
  resolveEffectiveSecretaryStamp,
  resolveEffectiveTreasurerStamp,
  sanitizeStampPlacementConfig,
  validateSignatureImageDataUrl,
} from '../src/lib/signatureAssets.ts';
import { buildTpaRecapPrintHtml } from '../src/lib/tpaPrintPdf.ts';

const SAMPLE_STAMP_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

// 1. Catalog section structure and exact ordering
{
  const secA = PAYMENT_COMPONENT_CATALOG.filter((c) => c.section === 'A');
  const secB = PAYMENT_COMPONENT_CATALOG.filter((c) => c.section === 'B');
  const secC = PAYMENT_COMPONENT_CATALOG.filter((c) => c.section === 'C');

  assert.equal(secA.length, 3, 'Section A must contain exactly 3 components (SPP, Komputer, UPP)');
  assert.deepEqual(
    secA.map((c) => c.key),
    ['SPP', 'PRAKTIK_KOMPUTER', 'UPP'],
    'Section A order must be 1. SPP, 2. PRAKTIK_KOMPUTER, 3. UPP',
  );
  assert.deepEqual(
    secA.map((c) => c.no),
    [1, 2, 3],
  );
  assert.equal(
    secA[0].sectionLabel,
    'A. RINCIAN BIAYA PENDIDIKAN (SPP, KOMPUTER & UPP)',
  );
  assert.equal(secA[1].category, 'KOMPUTER');

  assert.equal(secB.length, 8, 'Section B (Dana Siswa) must contain 8 items (no Komputer)');
  assert.equal(
    secB.some((c) => c.key === 'PRAKTIK_KOMPUTER'),
    false,
    'PRAKTIK_KOMPUTER must not remain in Section B',
  );
  assert.equal(secB[0].sectionLabel, 'B. DANA SISWA');
  assert.deepEqual(
    secB.map((c) => c.no),
    [4, 5, 6, 7, 8, 9, 10, 11],
  );

  assert.equal(secC.length, 6);
  assert.equal(getComponentDisplayName('OTHER_FEES'), 'Dana Siswa (Berurutan)');
  console.log('✓ Test 1: Section A & Section B catalog structure and numbering passed');
}

// 2. Finance totals: educationTotal = SPP + Komputer + UPP, otherFeesTotal = Dana Siswa (no double count)
{
  const finance = computeApplicantFinance(
    { initialPaymentStatus: 'Belum bayar', initialPaymentAmount: 0 },
    {
      sppMonthly: 350000,
      sppMonths: 2, // 700.000
      praktikKomputer: 25000,
      uppAmount: 1500000,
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
    },
    [],
    DEFAULT_FEE_CONFIG,
  );

  // Education = 700.000 + 25.000 + 1.500.000 = 2.225.000
  assert.equal(finance.sppTotal, 700000);
  assert.equal(finance.praktikKomputer, 25000);
  assert.equal(finance.uppAmount, 1500000);
  assert.equal(finance.educationTotal, 2225000);

  // Dana Siswa = 950.000 + 145.000 + 50.000 + 45.000 + 60.000 = 1.250.000
  assert.equal(finance.uangKegiatanTotal, 950000);
  assert.equal(finance.otherFeesTotal, 1250000);

  // Uniform = 130.000
  assert.equal(finance.uniformTotal, 130000);

  // Total bill = 2.225.000 + 1.250.000 + 130.000 = 3.605.000 (praktikKomputer counted ONCE)
  const sumFromLines = finance.lineItems.reduce((s, li) => s + li.totalBill, 0);
  assert.equal(finance.totalBill, 3605000);
  assert.equal(sumFromLines, finance.totalBill);
  assert.deepEqual(
    finance.lineItems.slice(0, 4).map((li) => ({ key: li.componentKey, sec: li.section })),
    [
      { key: 'SPP', sec: 'A' },
      { key: 'PRAKTIK_KOMPUTER', sec: 'A' },
      { key: 'UPP', sec: 'A' },
      { key: 'UANG_KEGIATAN', sec: 'B' },
    ],
  );
  console.log('✓ Test 2: Section A + Dana Siswa calculations verified with zero double-counting');
}

// 3. Legacy transaction compatibility (explicit PRAKTIK_KOMPUTER, legacy OTHER_FEES pool, AUTO waterfall)
{
  const paymentRec = {
    sppMonthly: 300000,
    sppMonths: 1,
    praktikKomputer: 25000,
    uppAmount: 1000000,
    uangKegiatan: 600000,
    uangOsis: 100000,
    uangPramuka: 125000,
    uangPerpustakaan: 125000,
    tesPsikologi: 145000,
    bukuHk3p: 50000,
    fotoKartuAsuransi: 45000,
    sampulRapor: 60000,
  };

  // Legacy OTHER_FEES payment must allocate ONLY to Section B (Dana Siswa) and NOT touch Section A Komputer
  const finLegacyGroup = computeApplicantFinance(
    { initialPaymentStatus: 'Belum bayar', initialPaymentAmount: 0 },
    paymentRec,
    [
      {
        amount: 600000,
        paymentDate: '2026-12-01',
        paymentMethod: 'Tunai',
        allocationCategory: 'OTHER_FEES',
        status: 'TERKONFIRMASI',
      },
    ],
    DEFAULT_FEE_CONFIG,
  );
  const kompItemAfterLegacy = finLegacyGroup.lineItems.find(
    (li) => li.componentKey === 'PRAKTIK_KOMPUTER',
  )!;
  const kegItemAfterLegacy = finLegacyGroup.lineItems.find(
    (li) => li.componentKey === 'UANG_KEGIATAN',
  )!;
  assert.equal(kompItemAfterLegacy.paidAmount, 0);
  assert.equal(kegItemAfterLegacy.paidAmount, 600000);
  assert.equal(kegItemAfterLegacy.status, 'LUNAS');

  // Explicit PRAKTIK_KOMPUTER payment + partial SPP + AUTO payment stays balanced
  const finExplicitAndAuto = computeApplicantFinance(
    { initialPaymentStatus: 'Sudah melakukan pembayaran awal', initialPaymentAmount: 300000 },
    paymentRec,
    [
      {
        amount: 25000,
        paymentDate: '2026-12-02',
        paymentMethod: 'Transfer',
        allocationMode: 'MANUAL',
        allocationCategory: 'MULTI',
        allocations: [
          {
            componentKey: 'PRAKTIK_KOMPUTER',
            componentName: 'Uang Komputer / Praktik Komputer',
            amount: 25000,
          },
        ],
        status: 'TERKONFIRMASI',
      },
    ],
    DEFAULT_FEE_CONFIG,
  );
  const sppLi = finExplicitAndAuto.lineItems.find((li) => li.componentKey === 'SPP')!;
  const kompLi = finExplicitAndAuto.lineItems.find((li) => li.componentKey === 'PRAKTIK_KOMPUTER')!;
  assert.equal(sppLi.paidAmount, 300000);
  assert.equal(kompLi.paidAmount, 25000);
  assert.equal(kompLi.status, 'LUNAS');
  assert.equal(finExplicitAndAuto.totalPaid + finExplicitAndAuto.remainingDue, finExplicitAndAuto.totalBill);
  console.log('✓ Test 3: Legacy OTHER_FEES, explicit PRAKTIK_KOMPUTER, and AUTO waterfall compatibility passed');
}

// 4. Stamp validation, placement sanitization, coordinates, and fee_config JSONB persistence
{
  const okPng = validateSignatureImageDataUrl(SAMPLE_STAMP_PNG_DATA_URL, 'Stempel Sekolah');
  assert.equal(okPng.valid, true);

  const badSvg = validateSignatureImageDataUrl('data:image/svg+xml;base64,PHN2Zz4=', 'Stempel');
  assert.equal(badSvg.valid, false);

  const clamped = sanitizeStampPlacementConfig({
    positionPreset: 'RIGHT_OVERLAP',
    offsetXMm: 99,
    offsetYMm: -99,
    sizeMm: 50,
    opacity: 0.1,
  });
  assert.equal(clamped.positionPreset, 'RIGHT_OVERLAP');
  assert.equal(clamped.offsetXMm, 25);
  assert.equal(clamped.offsetYMm, -10);
  assert.equal(clamped.sizeMm, 34);
  assert.equal(clamped.opacity, 0.45);

  const htmlStyle = computeStampHtmlStyle(DEFAULT_STAMP_PLACEMENT);
  assert.ok(htmlStyle.sizePx > 0);
  assert.equal(htmlStyle.opacity, 0.96);

  const pdfPlacement = computeStampPdfPlacement(
    { positionPreset: 'CENTER_OVERLAP', offsetXMm: 2, offsetYMm: -1, sizeMm: 20, opacity: 0.9 },
    114,
    200,
  );
  assert.equal(pdfPlacement.centerX, 114 + 18 + 2);
  assert.equal(pdfPlacement.topY, 199);
  assert.equal(pdfPlacement.sizeMm, 20);
  assert.equal(pdfPlacement.opacity, 0.9);

  const merged = mergeSignatureAssetsIntoFeeConfig(DEFAULT_FEE_CONFIG, {
    principalSignatureData: null,
    principalSignatureActive: true,
    officialStampData: SAMPLE_STAMP_PNG_DATA_URL,
    officialStampActive: true,
    officialStampConfig: clamped,
    officialStampDriveFileId: 'drive_file_123',
    officialStampDriveFileName: 'Stempel_Resmi.png',
    officialStampDriveFolderId: 'folder_adm_1',
    officialStampDriveFolderName: 'ADMINISTRASI',
    officialStampDriveUrl: 'https://drive.google.com/file/d/drive_file_123/view',
    officialStampUploadedAt: '2026-12-17T10:00:00.000Z',
    officialStampUploadedBy: 'Bendahara Sekolah',
    secretarySignatureData: null,
    secretarySignatureActive: true,
    secretaryStampData: null,
    secretaryStampActive: true,
    treasurerSignatureData: null,
    treasurerSignatureActive: true,
    treasurerStampData: null,
    treasurerStampActive: true,
  });

  // FeeConfig values unaffected
  const resolvedFee = resolveFeeConfig(merged);
  assert.equal(resolvedFee.praktikKomputer, DEFAULT_FEE_CONFIG.praktikKomputer);

  // Signature + Drive metadata preserved
  const extracted = extractSignatureAssetsFromFeeConfig(merged);
  assert.equal(extracted.officialStampData, SAMPLE_STAMP_PNG_DATA_URL);
  assert.equal(extracted.officialStampDriveFileId, 'drive_file_123');
  assert.equal(extracted.officialStampDriveFolderName, 'ADMINISTRASI');
  assert.equal(extracted.officialStampConfig?.positionPreset, 'RIGHT_OVERLAP');
  assert.equal(extracted.officialStampConfig?.sizeMm, 34);
  console.log('✓ Test 4: Stamp validation, coordinate helpers, and Drive metadata roundtrip passed');
}

// 5. Role permissions for canManageStamp (Bendahara/OPERATOR + ADMINISTRATOR)
{
  const adminPerms = getDefaultPermissions('ADMINISTRATOR');
  const operatorPerms = getDefaultPermissions('OPERATOR');
  const principalPerms = getDefaultPermissions('KEPALA_SEKOLAH');
  const committeePerms = getDefaultPermissions('PANITIA');

  assert.equal(adminPerms.canManageStamp, true);
  assert.equal(operatorPerms.canManageStamp, true);
  assert.equal(principalPerms.canManageStamp, false);
  assert.equal(committeePerms.canManageStamp, false);

  const legacyOperatorEffective = resolveEffectivePermissions('OPERATOR', {
    ...operatorPerms,
    canManageStamp: undefined,
  });
  assert.equal(legacyOperatorEffective.canManageStamp, true);
  console.log('✓ Test 5: Bendahara & RBAC canManageStamp permissions verified');
}

// 6. Conditional stamp rendering & Section A/B labels in Print HTML
{
  const mockApplicant: ApplicantDetail = {
    id: 1,
    academicYearId: 1,
    academicYear: {
      id: 1,
      code: '2027/2028',
      name: 'TA 2027/2028',
      registrationPrefix: '2728',
      status: 'ACTIVE',
      isActive: true,
      startDate: null,
      endDate: null,
      quota: 200,
      initialPaymentNominal: 100000,
      notes: null,
    },
    registrationNumber: 'SPMB-2728-0001',
    registrationDate: '2026-12-17',
    registrationMode: 'OFFLINE',
    fullName: 'Budi Santoso',
    gender: 'Laki-laki',
    nisn: '0123456789',
    nik: null,
    birthPlace: 'Metro',
    birthDate: '2014-05-10',
    religion: 'Katolik',
    address: 'Jl. Diponegoro No. 1',
    village: 'Metro',
    district: 'Metro Pusat',
    city: 'Kota Metro',
    province: 'Lampung',
    whatsappNumber: '081234567890',
    originSchoolName: 'SD Xaverius Metro',
    originSchoolNpsn: null,
    originSchoolAddress: null,
    graduationYear: '2027',
    registrationPath: 'Reguler',
    academicAchievement: null,
    nonAcademicAchievement: null,
    scholarshipInfo: null,
    residenceChoice: 'Bersama Orang Tua',
    additionalNotes: null,
    currentStatus: 'TERVERIFIKASI',
    fileReturnStatus: 'BELUM',
    fileSubmittedDate: null,
    fileReturnedDate: null,
    fileNotes: null,
    fileReceiverName: null,
    interviewStatus: 'BELUM',
    interviewDate: null,
    interviewTime: null,
    interviewerName: null,
    interviewNotes: null,
    initialPaymentStatus: 'Belum bayar',
    initialPaymentAmount: 0,
    initialPaymentDate: null,
    initialPaymentMethod: null,
    initialPaymentReceiptNumber: null,
    initialPaymentProofData: null,
    initialPaymentProofName: null,
    initialPaymentVerifierName: null,
    createdAt: '2026-12-17T00:00:00.000Z',
    updatedAt: '2026-12-17T00:00:00.000Z',
    createdByName: null,
    updatedByName: null,
    parent: {
      fatherName: 'Andi Santoso',
      fatherJob: null,
      fatherEducation: null,
      fatherPhone: null,
      fatherIncome: null,
      motherName: 'Maria Sari',
      motherJob: null,
      motherEducation: null,
      motherPhone: null,
      motherIncome: null,
      guardianName: null,
      guardianPhone: null,
      parentAddress: null,
    },
    documents: [],
    statusHistory: [],
    duplicateMatches: [],
  };

  const mockSettings: SchoolSettingsData = {
    id: 1,
    schoolName: 'SMP Xaverius Metro',
    appName: 'SPMB',
    tagline: 'Test',
    logoData: null,
    address: 'Jl. Jenderal Sudirman',
    phone: '(0725) 41234',
    email: 'spmb@smpxaveriusmetro.sch.id',
    website: null,
    principalName: 'Kepala Sekolah',
    principalNip: '123',
    committeeHeadName: 'Sekretaris',
    secretaryNiy: '456',
    treasurerName: 'Bendahara Sekolah',
    treasurerNiy: '789',
    regNumberFormat: 'SPMB-{YEAR}-{SEQ}',
    defaultInitialPaymentAmount: 100000,
    notifyOnNewApplicant: true,
    notifyOnIncompleteDocs: true,
    notifyOnDuplicateNisn: true,
    feeConfig: DEFAULT_FEE_CONFIG,
    signatureAssets: {
      principalSignatureData: null,
      principalSignatureActive: true,
      officialStampData: SAMPLE_STAMP_PNG_DATA_URL,
      officialStampActive: true,
      officialStampConfig: {
        positionPreset: 'CENTER_OVERLAP',
        offsetXMm: 3,
        offsetYMm: -2,
        sizeMm: 22,
        opacity: 0.9,
      },
      secretarySignatureData: null,
      secretarySignatureActive: true,
      secretaryStampData: null,
      secretaryStampActive: true,
      treasurerSignatureData: null,
      treasurerSignatureActive: true,
      treasurerStampData: null,
      treasurerStampActive: true,
    },
  };

  const officialPaymentHtml = buildApplicantPaymentPrintHtml(mockApplicant, mockSettings);
  assert.ok(
    officialPaymentHtml.includes('A. RINCIAN BIAYA PENDIDIKAN (SPP, KOMPUTER &amp; UPP)'),
    'Official print HTML must render renamed Section A header',
  );
  assert.ok(
    officialPaymentHtml.includes('B. DANA SISWA'),
    'Official print HTML must render renamed Section B Dana Siswa header',
  );
  assert.ok(
    officialPaymentHtml.includes(SAMPLE_STAMP_PNG_DATA_URL),
    'Official payment print HTML must include school stamp when active',
  );
  assert.ok(
    officialPaymentHtml.includes('opacity:0.9'),
    'Official payment print HTML must apply configured stamp opacity',
  );

  const simPaymentHtml = buildApplicantPaymentPrintHtml(mockApplicant, mockSettings, {
    isSimulation: true,
  });
  assert.equal(
    simPaymentHtml.includes(SAMPLE_STAMP_PNG_DATA_URL),
    false,
    'Simulation payment print HTML must NOT display official school stamp',
  );

  const simUniformHtml = buildApplicantUniformPrintHtml(mockApplicant, mockSettings, {
    isSimulation: true,
  });
  assert.equal(
    simUniformHtml.includes(SAMPLE_STAMP_PNG_DATA_URL),
    false,
    'Simulation uniform print HTML must NOT display official school stamp',
  );

  const simReceiptHtml = buildPaymentReceiptPrintHtml(mockApplicant, mockSettings, null, {
    isSimulation: true,
  });
  assert.equal(
    simReceiptHtml.includes(SAMPLE_STAMP_PNG_DATA_URL),
    false,
    'Simulation receipt print HTML must NOT display official school stamp',
  );

  const recapHtml = buildPaymentsRecapPrintHtml([], undefined, '2027/2028', mockSettings);
  assert.ok(recapHtml.includes('Dana Siswa'), 'Recap print HTML must label Dana Siswa');
  assert.equal(recapHtml.includes('Biaya Lain'), false);

  // Verify ALL 5 Treasurer documents include Bendahara identity + Treasurer Signature + Official School Stamp
  const SAMPLE_SIG_PNG_DATA_URL =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const fullSigSettings: SchoolSettingsData = {
    ...mockSettings,
    treasurerName: 'Sr. Maria Goretti, S.Pd',
    treasurerNiy: 'NIY-2027-88',
    signatureAssets: {
      ...mockSettings.signatureAssets!,
      treasurerSignatureData: SAMPLE_SIG_PNG_DATA_URL,
      treasurerSignatureActive: true,
    },
  };

  // Doc 1: Kuitansi Pembayaran
  const receiptHtml = buildPaymentReceiptPrintHtml(mockApplicant, fullSigSettings);
  assert.ok(receiptHtml.includes(SAMPLE_STAMP_PNG_DATA_URL), 'Doc 1 (Kuitansi) must contain stamp');
  assert.ok(receiptHtml.includes(SAMPLE_SIG_PNG_DATA_URL), 'Doc 1 (Kuitansi) must contain Treasurer signature');
  assert.ok(receiptHtml.includes('Sr. Maria Goretti, S.Pd'), 'Doc 1 (Kuitansi) must contain Treasurer name');
  assert.ok(receiptHtml.includes('NIY-2027-88'), 'Doc 1 (Kuitansi) must contain Treasurer NIY');

  // Doc 2: Rincian Biaya Pendidikan
  const tuitionHtml = buildApplicantPaymentPrintHtml(mockApplicant, fullSigSettings);
  assert.ok(tuitionHtml.includes(SAMPLE_STAMP_PNG_DATA_URL), 'Doc 2 (Rincian Biaya) must contain stamp');
  assert.ok(tuitionHtml.includes(SAMPLE_SIG_PNG_DATA_URL), 'Doc 2 (Rincian Biaya) must contain Treasurer signature');
  assert.ok(tuitionHtml.includes('Sr. Maria Goretti, S.Pd'), 'Doc 2 (Rincian Biaya) must contain Treasurer name');

  // Doc 3: Dokumen Pembelian Seragam
  const uniformHtml = buildApplicantUniformPrintHtml(mockApplicant, fullSigSettings);
  assert.ok(uniformHtml.includes(SAMPLE_STAMP_PNG_DATA_URL), 'Doc 3 (Seragam) must contain stamp');
  assert.ok(uniformHtml.includes(SAMPLE_SIG_PNG_DATA_URL), 'Doc 3 (Seragam) must contain Treasurer signature');

  // Doc 4 & 5: Daftar Pembayaran / Rekapitulasi Pembayaran & Seragam SPMB (Bendahara must carry the stamp!)
  const uniformRecapHtml = buildUniformRecapPrintHtml([], 0, 0, '2027/2028', '', fullSigSettings);
  assert.ok(uniformRecapHtml.includes(SAMPLE_STAMP_PNG_DATA_URL), 'Doc 4 (Rekap Seragam) must contain stamp on Bendahara');
  assert.ok(uniformRecapHtml.includes(SAMPLE_SIG_PNG_DATA_URL), 'Doc 4 (Rekap Seragam) must contain Treasurer signature');

  const paymentsRecapHtml = buildPaymentsRecapPrintHtml([], undefined, '2027/2028', fullSigSettings);
  assert.ok(paymentsRecapHtml.includes(SAMPLE_STAMP_PNG_DATA_URL), 'Doc 5 (Rekap Pembayaran) must contain stamp on Bendahara');
  assert.ok(paymentsRecapHtml.includes(SAMPLE_SIG_PNG_DATA_URL), 'Doc 5 (Rekap Pembayaran) must contain Treasurer signature');
  assert.ok(paymentsRecapHtml.includes('Sr. Maria Goretti, S.Pd'), 'Doc 5 (Rekap Pembayaran) must contain Treasurer name');

  // Verify safe stamp box expansion (no overlap on Name/NIY even for 22mm stamp)
  const expectedSpaceHeight = computeStampHtmlStyle(fullSigSettings.signatureAssets!.officialStampConfig).spaceHeightPx;
  assert.ok(
    receiptHtml.includes(`height:${expectedSpaceHeight}px`),
    `Sig-space must expand safely to ${expectedSpaceHeight}px for larger stamps so Name/NIY are never overlapped`,
  );

  // Test 8: Dedicated Stempel Bendahara, independent active toggles, fallback & PNG dimension parsing
  const DEDICATED_TREASURER_STAMP_PNG =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNk+M9QzwAEjDAGACSVA0F4N6N9AAAAAElFTkSuQmCC';

  // PNG dimension parser works without DOM/Image
  assert.deepEqual(parseImageDimensionsFromDataUrl(SAMPLE_STAMP_PNG_DATA_URL), { width: 1, height: 1 });
  assert.deepEqual(parseImageDimensionsFromDataUrl(DEDICATED_TREASURER_STAMP_PNG), { width: 2, height: 2 });

  // Roundtrip in fee_config JSONB
  const mergedWithTreasurerStamp = mergeSignatureAssetsIntoFeeConfig(DEFAULT_FEE_CONFIG, {
    ...fullSigSettings.signatureAssets!,
    treasurerStampData: DEDICATED_TREASURER_STAMP_PNG,
    treasurerStampActive: true,
  });
  const extractedTreasurerStamp = extractSignatureAssetsFromFeeConfig(mergedWithTreasurerStamp);
  assert.equal(extractedTreasurerStamp.treasurerStampData, DEDICATED_TREASURER_STAMP_PNG);
  assert.equal(extractedTreasurerStamp.treasurerStampActive, true);

  // Precedence: dedicated > legacy officialStampData; disabled => always null
  assert.equal(
    resolveEffectiveTreasurerStamp(extractedTreasurerStamp),
    DEDICATED_TREASURER_STAMP_PNG,
    'Dedicated Bendahara stamp must take priority over legacy officialStampData',
  );
  assert.equal(
    resolveEffectiveTreasurerStamp({
      ...extractedTreasurerStamp,
      treasurerStampActive: false,
    }),
    null,
    'Disabling treasurerStampActive must hide stamp even when officialStampData exists',
  );
  assert.equal(
    resolveEffectiveTreasurerStamp({
      ...fullSigSettings.signatureAssets!,
      treasurerStampData: null,
      treasurerStampActive: true,
    }),
    SAMPLE_STAMP_PNG_DATA_URL,
    'Legacy fallback to officialStampData must keep working when no dedicated Bendahara stamp is uploaded',
  );

  // Independent toggles in HTML print docs
  const sigOffSettings: SchoolSettingsData = {
    ...fullSigSettings,
    signatureAssets: {
      ...fullSigSettings.signatureAssets!,
      treasurerSignatureActive: false,
      treasurerStampData: DEDICATED_TREASURER_STAMP_PNG,
      treasurerStampActive: true,
    },
  };
  const receiptSigOff = buildPaymentReceiptPrintHtml(mockApplicant, sigOffSettings);
  assert.equal(receiptSigOff.includes(SAMPLE_SIG_PNG_DATA_URL), false, 'Signature OFF must hide Bendahara signature');
  assert.ok(receiptSigOff.includes(DEDICATED_TREASURER_STAMP_PNG), 'Signature OFF must keep Bendahara stamp visible');

  const stampOffSettings: SchoolSettingsData = {
    ...fullSigSettings,
    signatureAssets: {
      ...fullSigSettings.signatureAssets!,
      treasurerSignatureActive: true,
      treasurerStampData: DEDICATED_TREASURER_STAMP_PNG,
      treasurerStampActive: false,
      secretaryStampData: SAMPLE_STAMP_PNG_DATA_URL,
      secretaryStampActive: true,
    },
  };
  const receiptStampOff = buildPaymentReceiptPrintHtml(mockApplicant, stampOffSettings);
  assert.ok(receiptStampOff.includes(SAMPLE_SIG_PNG_DATA_URL), 'Stamp OFF must keep Bendahara signature visible');
  assert.equal(receiptStampOff.includes(DEDICATED_TREASURER_STAMP_PNG), false, 'Stamp OFF must hide dedicated Bendahara stamp');
  assert.equal(receiptStampOff.includes(SAMPLE_STAMP_PNG_DATA_URL), false, 'Stamp OFF must NOT fall back to officialStampData');

  // Principal & Secretary stamps remain unaffected by Bendahara toggles
  const activeResolved = resolveActiveSignatureAssets(stampOffSettings.signatureAssets);
  assert.equal(activeResolved.officialStampData, SAMPLE_STAMP_PNG_DATA_URL);
  assert.equal(activeResolved.secretaryStampData, SAMPLE_STAMP_PNG_DATA_URL);
  assert.equal(activeResolved.treasurerStampData, null);
  assert.equal(activeResolved.treasurerSignatureData, SAMPLE_SIG_PNG_DATA_URL);

  // Full 3-way independence when sharing the saved school stamp (`officialStampData`)
  const sharedStampBase = {
    ...fullSigSettings.signatureAssets!,
    officialStampData: SAMPLE_STAMP_PNG_DATA_URL,
    secretaryStampData: null,
    treasurerStampData: null,
  };
  // Principal OFF must NOT hide Bendahara or Sekretaris
  const principalOff = {
    ...sharedStampBase,
    officialStampActive: false,
    treasurerStampActive: true,
    secretaryStampActive: true,
  };
  assert.equal(resolveEffectivePrincipalStamp(principalOff), null);
  assert.equal(resolveEffectiveTreasurerStamp(principalOff), SAMPLE_STAMP_PNG_DATA_URL);
  assert.equal(resolveEffectiveSecretaryStamp(principalOff), SAMPLE_STAMP_PNG_DATA_URL);

  // Bendahara OFF must NOT hide Principal or Sekretaris
  const treasurerOff = {
    ...sharedStampBase,
    officialStampActive: true,
    treasurerStampActive: false,
    secretaryStampActive: true,
  };
  assert.equal(resolveEffectivePrincipalStamp(treasurerOff), SAMPLE_STAMP_PNG_DATA_URL);
  assert.equal(resolveEffectiveTreasurerStamp(treasurerOff), null);
  assert.equal(resolveEffectiveSecretaryStamp(treasurerOff), SAMPLE_STAMP_PNG_DATA_URL);

  // Sekretaris OFF must NOT hide Principal or Bendahara
  const secretaryOff = {
    ...sharedStampBase,
    officialStampActive: true,
    treasurerStampActive: true,
    secretaryStampActive: false,
  };
  assert.equal(resolveEffectivePrincipalStamp(secretaryOff), SAMPLE_STAMP_PNG_DATA_URL);
  assert.equal(resolveEffectiveTreasurerStamp(secretaryOff), SAMPLE_STAMP_PNG_DATA_URL);
  assert.equal(resolveEffectiveSecretaryStamp(secretaryOff), null);

  // HTML print output obeys ONLY that official's toggle
  const emptyTpaSummary = {
    totalApplicants: 0,
    attendedCount: 0,
    notAttendedCount: 0,
    scoredCount: 0,
    unscoredCount: 0,
    acceptedCount: 0,
    notAcceptedCount: 0,
    pendingScoreCount: 0,
    highestScore: null,
    lowestScore: null,
    averageScore: null,
  };
  const tpaPrincipalOnOnly = buildTpaRecapPrintHtml([], emptyTpaSummary, 70, '2027/2028', {
    ...fullSigSettings,
    signatureAssets: {
      ...sharedStampBase,
      officialStampActive: true,
      treasurerStampActive: false,
      secretaryStampActive: false,
    },
  });
  assert.ok(tpaPrincipalOnOnly.includes(SAMPLE_STAMP_PNG_DATA_URL), 'TPA recap (Principal ON) must render school stamp even if Bendahara/Sekretaris OFF');

  const tpaPrincipalOff = buildTpaRecapPrintHtml([], emptyTpaSummary, 70, '2027/2028', {
    ...fullSigSettings,
    signatureAssets: {
      ...sharedStampBase,
      officialStampActive: false,
      treasurerStampActive: true,
      secretaryStampActive: true,
    },
  });
  assert.equal(tpaPrincipalOff.includes(SAMPLE_STAMP_PNG_DATA_URL), false, 'TPA recap (Principal OFF) must NOT render school stamp even if Bendahara/Sekretaris ON');

  const receiptTreasurerOnOnly = buildPaymentReceiptPrintHtml(mockApplicant, {
    ...fullSigSettings,
    signatureAssets: {
      ...sharedStampBase,
      officialStampActive: false,
      treasurerStampActive: true,
      secretaryStampActive: false,
    },
  });
  assert.ok(receiptTreasurerOnOnly.includes(SAMPLE_STAMP_PNG_DATA_URL), 'Receipt (Bendahara ON) must render school stamp even if Principal/Sekretaris OFF');

  console.log('✓ Test 6 & 8: Conditional stamp rules, ALL 5 Treasurer docs, dedicated Bendahara stamp & full 3-official independence verified');
}

// 7. Verify PDF document builders generate valid PDF buffers with Treasurer Signature + Stamp
async function runPdfSmokeTests() {
  const SAMPLE_SIG_PNG =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const pdfSettings: SchoolSettingsData = {
    id: 1,
    schoolName: 'SMP Xaverius Metro',
    appName: 'SPMB',
    tagline: 'Test',
    logoData: null,
    address: 'Jl. Jenderal Sudirman',
    phone: '(0725) 41234',
    email: 'spmb@smpxaveriusmetro.sch.id',
    website: null,
    principalName: 'Kepala Sekolah',
    principalNip: '123',
    committeeHeadName: 'Sekretaris',
    secretaryNiy: '456',
    treasurerName: 'Bendahara Test',
    treasurerNiy: '998877',
    regNumberFormat: 'SPMB-{YEAR}-{SEQ}',
    defaultInitialPaymentAmount: 100000,
    notifyOnNewApplicant: true,
    notifyOnIncompleteDocs: true,
    notifyOnDuplicateNisn: true,
    feeConfig: DEFAULT_FEE_CONFIG,
    signatureAssets: {
      principalSignatureData: null,
      principalSignatureActive: true,
      officialStampData: SAMPLE_STAMP_PNG_DATA_URL,
      officialStampActive: true,
      officialStampConfig: {
        positionPreset: 'LEFT_OVERLAP',
        offsetXMm: 0,
        offsetYMm: 0,
        sizeMm: 22,
        opacity: 0.85,
      },
      secretarySignatureData: null,
      secretarySignatureActive: true,
      secretaryStampData: null,
      secretaryStampActive: true,
      treasurerSignatureData: SAMPLE_SIG_PNG,
      treasurerSignatureActive: true,
      treasurerStampData: null,
      treasurerStampActive: true,
    },
  };

  const mockApp: ApplicantDetail = {
    id: 1,
    academicYearId: 1,
    academicYear: {
      id: 1,
      code: '2027/2028',
      name: 'TA 2027/2028',
      registrationPrefix: '2728',
      status: 'ACTIVE',
      isActive: true,
      startDate: null,
      endDate: null,
      quota: 200,
      initialPaymentNominal: 100000,
      notes: null,
    },
    registrationNumber: 'SPMB-2728-0099',
    registrationDate: '2026-12-17',
    registrationMode: 'OFFLINE',
    fullName: 'Clara Wijaya',
    gender: 'Perempuan',
    nisn: '0123456799',
    nik: null,
    birthPlace: 'Metro',
    birthDate: '2014-05-10',
    religion: 'Katolik',
    address: 'Jl. Diponegoro No. 1',
    village: 'Metro',
    district: 'Metro Pusat',
    city: 'Kota Metro',
    province: 'Lampung',
    whatsappNumber: '081234567890',
    originSchoolName: 'SD Xaverius Metro',
    originSchoolNpsn: null,
    originSchoolAddress: null,
    graduationYear: '2027',
    registrationPath: 'Reguler',
    academicAchievement: null,
    nonAcademicAchievement: null,
    scholarshipInfo: null,
    residenceChoice: 'Bersama Orang Tua',
    additionalNotes: null,
    currentStatus: 'TERVERIFIKASI',
    fileReturnStatus: 'BELUM',
    fileSubmittedDate: null,
    fileReturnedDate: null,
    fileNotes: null,
    fileReceiverName: null,
    interviewStatus: 'BELUM',
    interviewDate: null,
    interviewTime: null,
    interviewerName: null,
    interviewNotes: null,
    initialPaymentStatus: 'Sudah melakukan pembayaran awal',
    initialPaymentAmount: 500000,
    initialPaymentDate: '2026-12-17',
    initialPaymentMethod: 'Tunai',
    initialPaymentReceiptNumber: 'KWT-TEST-01',
    initialPaymentProofData: null,
    initialPaymentProofName: null,
    initialPaymentVerifierName: null,
    createdAt: '2026-12-17T00:00:00.000Z',
    updatedAt: '2026-12-17T00:00:00.000Z',
    createdByName: null,
    updatedByName: null,
    parent: {
      fatherName: 'Hendro Wijaya',
      fatherJob: null,
      fatherEducation: null,
      fatherPhone: null,
      fatherIncome: null,
      motherName: 'Siti Aminah',
      motherJob: null,
      motherEducation: null,
      motherPhone: null,
      motherIncome: null,
      guardianName: null,
      guardianPhone: null,
      parentAddress: null,
    },
    documents: [],
    statusHistory: [],
    duplicateMatches: [],
  };

  const receiptPdf = await buildPaymentReceiptPdfDoc(mockApp, pdfSettings);
  assert.ok(receiptPdf.doc.output('arraybuffer').byteLength > 2000, 'Receipt PDF must render non-empty bytes');

  const tuitionPdf = await buildApplicantPaymentPdfDoc(mockApp, pdfSettings, { scope: 'EDUCATION_ONLY' });
  assert.ok(tuitionPdf.doc.output('arraybuffer').byteLength > 2000, 'Tuition PDF must render non-empty bytes');

  const uniformPdf = await buildApplicantUniformPdfDoc(mockApp, pdfSettings);
  assert.ok(uniformPdf.doc.output('arraybuffer').byteLength > 2000, 'Uniform PDF must render non-empty bytes');

  console.log('✓ Test 7: PDF generation with Treasurer signature & school stamp passed');
}

await runPdfSmokeTests();
console.log('\nALL FINANCE & STAMP TESTS PASSED!');
