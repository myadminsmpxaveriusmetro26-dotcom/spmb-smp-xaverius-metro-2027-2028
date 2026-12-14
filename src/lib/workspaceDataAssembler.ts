import { asc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  applicantDocuments,
  applicantPaymentTransactions,
  applicantPayments,
  applicantTpaScores,
  applicants,
  parents,
  tpaSettings,
} from '../db/schema.ts';
import {
  ensureSchoolSettings,
  getAcademicYears,
  getApplicantDetail,
  getReportSummary,
} from '../db/repository.ts';
import { getApplicantWorkspaceEmail } from '../db/workspaceRepository.ts';
import { formatRupiah } from './api.ts';
import { getDocumentTypeLabel, normalizeReligion } from './constants.ts';
import { computeApplicantFinance, resolveFeeConfig } from './finance.ts';
import type { SheetApplicantSyncRow } from './googleWorkspaceServer.ts';
import { computeTpaResultStatus, formatTpaResultLabel } from './tpa.ts';

export async function assembleWorkspaceSheetsPayload(academicYearId?: number): Promise<{
  academicYearId: number;
  academicYearCode: string;
  applicants: SheetApplicantSyncRow[];
  reportSummary: Awaited<ReturnType<typeof getReportSummary>>;
  financeSummary: Awaited<ReturnType<typeof getReportSummary>>['financeSummary'];
}> {
  const reportSummary = await getReportSummary(academicYearId);
  const years = await getAcademicYears();
  const targetYear =
    reportSummary.selectedYear ||
    years.find((y) => y.id === academicYearId) ||
    years.find((y) => y.isActive) ||
    years[0];

  if (!targetYear) {
    return {
      academicYearId: 0,
      academicYearCode: '-',
      applicants: [],
      reportSummary,
      financeSummary: reportSummary.financeSummary,
    };
  }

  const [
    yearApplicants,
    allParents,
    docMetaRows,
    allPaymentRows,
    allTxRows,
    allTpaScores,
    tpaConfigRows,
    settingsRow,
  ] = await Promise.all([
    db
      .select()
      .from(applicants)
      .where(eq(applicants.academicYearId, targetYear.id))
      .orderBy(asc(applicants.registrationNumber)),
    db.select().from(parents),
    db
      .select({
        applicantId: applicantDocuments.applicantId,
        documentType: applicantDocuments.documentType,
        fileName: applicantDocuments.fileName,
      })
      .from(applicantDocuments),
    db.select().from(applicantPayments),
    db.select().from(applicantPaymentTransactions),
    db.select().from(applicantTpaScores),
    db.select().from(tpaSettings).where(eq(tpaSettings.academicYearId, targetYear.id)),
    ensureSchoolSettings(),
  ]);

  const passingScore = tpaConfigRows[0]?.passingScore ?? 70;
  const feeConfig = resolveFeeConfig(settingsRow.feeConfig);

  const parentMap = new Map(allParents.map((p) => [p.applicantId, p]));
  const paymentMap = new Map(allPaymentRows.map((p) => [p.applicantId, p]));
  const tpaMap = new Map(allTpaScores.map((s) => [s.applicantId, s]));

  const docsMap = new Map<number, Array<{ documentType: string; fileName: string }>>();
  for (const d of docMetaRows) {
    const list = docsMap.get(d.applicantId) || [];
    list.push({ documentType: d.documentType, fileName: d.fileName });
    docsMap.set(d.applicantId, list);
  }

  const txMap = new Map<number, typeof allTxRows>();
  for (const tx of allTxRows) {
    const list = txMap.get(tx.applicantId) || [];
    list.push(tx);
    txMap.set(tx.applicantId, list);
  }

  const syncRows: SheetApplicantSyncRow[] = yearApplicants.map((app) => {
    const parent = parentMap.get(app.id);
    const docs = docsMap.get(app.id) || [];
    const tpa = tpaMap.get(app.id);
    const txRows = txMap.get(app.id) || [];
    const paymentRecord = paymentMap.get(app.id) || null;
    const finance = computeApplicantFinance(app, paymentRecord, txRows, feeConfig);

    const tpaComputed = computeTpaResultStatus(
      tpa?.score ?? null,
      passingScore,
      tpa?.manualOverrideStatus ?? null,
    );

    const uniformQuantities: Record<string, number> = {
      kaosOlahraga: paymentRecord?.qtyKaosOlahraga ?? 0,
      seragamNasional: paymentRecord?.qtySeragamNasional ?? 0,
      seragamPramuka: paymentRecord?.qtySeragamPramuka ?? 0,
      seragamYayasan: paymentRecord?.qtySeragamYayasan ?? 0,
      seragamBatik: paymentRecord?.qtySeragamBatik ?? 0,
      seragamKhusus: paymentRecord?.qtySeragamKhusus ?? 0,
    };

    const docLabels = docs
      .map((d) => `${getDocumentTypeLabel(d.documentType)} (${d.fileName})`)
      .join(', ');

    return {
      registrationNumber: app.registrationNumber,
      registrationDate: app.registrationDate,
      registrationMode: app.registrationMode,
      fullName: app.fullName,
      gender: app.gender,
      nisn: app.nisn,
      nik: app.nik,
      birthPlace: app.birthPlace,
      birthDate: app.birthDate,
      religion: normalizeReligion(app.religion),
      address: app.address,
      village: app.village,
      district: app.district,
      city: app.city,
      province: app.province,
      whatsappNumber: app.whatsappNumber,
      originSchoolName: app.originSchoolName,
      originSchoolNpsn: app.originSchoolNpsn,
      originSchoolAddress: app.originSchoolAddress,
      graduationYear: app.graduationYear,
      registrationPath: app.registrationPath,
      residenceChoice: app.residenceChoice,
      currentStatus: app.currentStatus,
      fileReturnStatus: app.fileReturnStatus,
      fileSubmittedDate: app.fileSubmittedDate,
      fileReturnedDate: app.fileReturnedDate,
      fileReceiverName: app.fileReceiverName,
      fileNotes: app.fileNotes,
      documentCount: docs.length,
      documentLabels: docLabels,
      interviewStatus: app.interviewStatus,
      interviewDate: app.interviewDate,
      interviewTime: app.interviewTime,
      interviewerName: app.interviewerName,
      interviewNotes: app.interviewNotes,
      initialPaymentStatus: app.initialPaymentStatus || '-',
      initialPaymentAmount: app.initialPaymentAmount,
      tpaAttended: Boolean(tpa?.hasAttended),
      tpaScore: tpa?.score ?? null,
      tpaPassingScore: passingScore,
      tpaResultStatus: formatTpaResultLabel(tpaComputed.resultStatus),
      tpaOverrideStatus: tpa?.manualOverrideStatus ?? null,
      tpaSyncSource: tpa?.syncSource ?? null,
      tpaTestDate: tpa?.testDate ?? null,
      tpaNotes: tpa?.notes ?? null,
      fatherName: parent?.fatherName || '-',
      fatherJob: parent?.fatherJob ?? null,
      fatherEducation: parent?.fatherEducation ?? null,
      fatherPhone: parent?.fatherPhone ?? null,
      fatherIncome: parent?.fatherIncome ?? null,
      motherName: parent?.motherName || '-',
      motherJob: parent?.motherJob ?? null,
      motherEducation: parent?.motherEducation ?? null,
      motherPhone: parent?.motherPhone ?? null,
      motherIncome: parent?.motherIncome ?? null,
      guardianName: parent?.guardianName ?? null,
      guardianPhone: parent?.guardianPhone ?? null,
      parentAddress: parent?.parentAddress ?? null,
      sppMonthly: finance.sppMonthly,
      sppMonths: finance.sppMonths,
      sppTotal: finance.sppTotal,
      uppAmount: finance.uppAmount,
      otherFeesTotal: finance.otherFeesTotal,
      uniformTotalQty: finance.uniformTotalQty,
      uniformTotal: finance.uniformTotal,
      totalBill: finance.totalBill,
      totalPaid: finance.totalPaid,
      totalPendingConfirmation: finance.totalPendingConfirmation,
      remainingDue: finance.remainingDue,
      billingStatus: finance.billingStatus,
      transactionCount: txRows.length,
      uniformQuantities,
    };
  });

  return {
    academicYearId: targetYear.id,
    academicYearCode: targetYear.code,
    applicants: syncRows,
    reportSummary,
    financeSummary: reportSummary.financeSummary,
  };
}

export async function buildWorkspaceTemplateVars(params: {
  applicantId?: number | null;
  academicYearId?: number | null;
  extraNotes?: string | null;
}): Promise<{
  vars: Record<string, string>;
  applicant: Awaited<ReturnType<typeof getApplicantDetail>> | null;
  savedEmail: string | null;
  academicYearCode: string;
}> {
  const [settingsRow, years] = await Promise.all([
    ensureSchoolSettings(),
    getAcademicYears(),
  ]);

  const applicant = params.applicantId ? await getApplicantDetail(params.applicantId) : null;
  const targetYear =
    applicant?.academicYear ||
    years.find((y) => y.id === params.academicYearId) ||
    years.find((y) => y.isActive) ||
    years[0] ||
    null;

  let tpaScoreRow: typeof applicantTpaScores.$inferSelect | null = null;
  let tpaConfigRow: typeof tpaSettings.$inferSelect | null = null;
  let savedEmail: string | null = null;

  if (targetYear) {
    const tpaConfigs = await db
      .select()
      .from(tpaSettings)
      .where(eq(tpaSettings.academicYearId, targetYear.id));
    tpaConfigRow = tpaConfigs[0] || null;
  }

  if (applicant) {
    const [scores, email] = await Promise.all([
      db
        .select()
        .from(applicantTpaScores)
        .where(eq(applicantTpaScores.applicantId, applicant.id)),
      getApplicantWorkspaceEmail(applicant.id),
    ]);
    tpaScoreRow = scores[0] || null;
    savedEmail = email;
  }

  const passingScore = tpaConfigRow?.passingScore ?? 70;
  const tpaStatusObj = applicant
    ? computeTpaResultStatus(
        tpaScoreRow?.score ?? null,
        passingScore,
        tpaScoreRow?.manualOverrideStatus ?? null,
      )
    : null;

  const todayStr = new Date().toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const vars: Record<string, string> = {
    nama_sekolah: settingsRow.schoolName || 'SMP Xaverius Metro',
    alamat_sekolah: settingsRow.address || 'Kota Metro, Lampung',
    telepon_sekolah: settingsRow.phone || '-',
    email_sekolah: settingsRow.email || '-',
    tahun_ajaran: targetYear?.code || '2027/2028',
    tanggal_hari_ini: todayStr,
    kepala_sekolah: settingsRow.principalName || 'Kepala SMP Xaverius Metro',
    sekretaris_spmb: settingsRow.committeeHeadName || 'Sekretaris SPMB',
    bendahara_sekolah: settingsRow.treasurerName || 'Bendahara Sekolah',
    jadwal_tpa:
      tpaConfigRow?.tpaScheduleInfo?.trim() ||
      'Sesuai jadwal resmi panitia SPMB SMP Xaverius Metro',
    catatan_tambahan: params.extraNotes?.trim() || '-',
    // Applicant-specific tokens
    no_pendaftaran: applicant?.registrationNumber || '-',
    nama_siswa: applicant?.fullName || '-',
    nisn: applicant?.nisn || '-',
    asal_sekolah: applicant?.originSchoolName || '-',
    jalur_pendaftaran: applicant?.registrationPath || '-',
    status_penerimaan: applicant?.currentStatus || '-',
    status_berkas: applicant?.fileReturnStatus || '-',
    catatan_berkas: applicant?.fileNotes || '-',
    status_wawancara: applicant?.interviewStatus || '-',
    jadwal_wawancara: applicant?.interviewDate || '-',
    jam_wawancara: applicant?.interviewTime || '-',
    pewawancara: applicant?.interviewerName || '-',
    status_bayar_awal: applicant?.initialPaymentStatus || '-',
    total_tagihan: applicant?.finance ? formatRupiah(applicant.finance.totalBill) : 'Rp 0',
    total_bayar: applicant?.finance ? formatRupiah(applicant.finance.totalPaid) : 'Rp 0',
    sisa_tagihan: applicant?.finance ? formatRupiah(applicant.finance.remainingDue) : 'Rp 0',
    nilai_tpa:
      tpaScoreRow?.score !== null && tpaScoreRow?.score !== undefined
        ? String(tpaScoreRow.score)
        : 'Belum Diinput',
    status_tpa: tpaStatusObj ? formatTpaResultLabel(tpaStatusObj.resultStatus) : 'Belum Diinput',
  };

  return {
    vars,
    applicant,
    savedEmail,
    academicYearCode: targetYear?.code || '2027/2028',
  };
}
