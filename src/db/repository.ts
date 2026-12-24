import crypto from 'node:crypto';
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  academicYears,
  activityLogs,
  applicantDocuments,
  applicantPayments,
  applicantPaymentTransactions,
  applicants,
  applicantTpaScores,
  notifications,
  parents,
  profiles,
  registrationStatus,
  schoolSettings,
  tpaAnnouncements,
  tpaHistory,
  tpaSettings,
  users,
  type TpaAnnouncementSnapshotItem,
  type UserPermissions,
} from './schema.ts';
import {
  getDefaultPermissions,
  hashPassword,
  resolveEffectivePermissions,
} from '../lib/security.ts';
import {
  computeApplicantFinance,
  formatTransactionAllocationSummary,
  getComponentDisplayName,
  isPaymentComponentKey,
  resolveFeeConfig,
  sanitizeNonNegInt,
  UNIFORM_CATALOG,
  type ComputedApplicantFinance,
  type FeeConfig,
  type PaymentAllocationItem,
} from '../lib/finance.ts';
import {
  formatRegistrationWaveLabel,
  normalizeRegistrationWave,
  normalizeReligion,
  REGISTRATION_WAVE_UNASSIGNED_KEY,
} from '../lib/constants.ts';
import {
  computeAnnouncementSnapshotWithRanks,
  computeTpaResultStatus,
  DEFAULT_TPA_GOOGLE_FORM_LONG_URL,
  DEFAULT_TPA_GOOGLE_FORM_URL,
  DEFAULT_TPA_GOOGLE_SHEET_URL,
  DEFAULT_TPA_PASSING_SCORE,
  type PublicTpaLookupResponse,
  type TpaAnnouncementSortMode,
  type TpaAnnouncementType,
  type TpaDocumentType,
  type TpaHistoryItem,
  type TpaIntegrationCheckItem,
  type TpaIntegrationConfig,
  type TpaIntegrationDiagnosticResponse,
  type TpaParticipantRow,
  type TpaSelectionMode,
  type TpaSummaryStats,
  type TpaSyncResult,
  type TpaSyncRowReport,
  type TpaSyncSummary,
} from '../lib/tpa.ts';
import {
  extractSignatureAssetsFromFeeConfig,
  mergeSignatureAssetsIntoFeeConfig,
} from '../lib/signatureAssets.ts';
import {
  decodeBeritaAcaraNotes,
  encodeBeritaAcaraNotes,
  normalizeBeritaAcaraMeta,
  type BeritaAcaraSavedMeta,
} from '../lib/beritaAcara.ts';
import {
  BackupValidationError,
  runExportFullBackup,
  runRestoreFullBackup,
  type ExportBackupOptions,
  type RestoreBackupOptions,
  type RestoreValidationReport,
} from './backupRestore.ts';
import type {
  PublicAdmissionStatusResponse,
  PublicLetterSettings,
  PublicPublishedTpaResult,
  PublicTpaAnnouncementLetterResponse,
} from '../lib/publicAdmission.ts';

function sanitizeDbError(context: string, error: unknown): Error {
  console.error(`[DB Error] ${context}:`, error);
  return new Error(`Operasi database gagal (${context}). Silakan coba lagi.`, {
    cause: error,
  });
}

export async function logActivity(params: {
  userId?: number | null;
  userName: string;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  description: string;
  metadata?: Record<string, unknown>;
}) {
  try {
    await db.insert(activityLogs).values({
      userId: params.userId ?? null,
      userName: params.userName,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId != null ? String(params.entityId) : null,
      description: params.description,
      metadata: params.metadata ?? null,
    });
  } catch (error) {
    console.error('Failed to write activity log:', error);
  }
}

export async function createNotification(params: {
  title: string;
  message: string;
  category?: 'INFO' | 'WARNING' | 'SUCCESS' | 'ERROR';
  relatedApplicantId?: number | null;
}) {
  try {
    await db.insert(notifications).values({
      title: params.title,
      message: params.message,
      category: params.category || 'INFO',
      relatedApplicantId: params.relatedApplicantId ?? null,
    });
  } catch (error) {
    console.error('Failed to create notification:', error);
  }
}

export async function ensureSchoolSettings() {
  try {
    const existing = await db.select().from(schoolSettings).limit(1);
    if (existing[0]) return existing[0];
    const inserted = await db.insert(schoolSettings).values({}).returning();
    return inserted[0];
  } catch (error) {
    throw sanitizeDbError('memuat pengaturan sekolah', error);
  }
}

export async function ensureInitialAcademicYear() {
  try {
    const existing = await db
      .select()
      .from(academicYears)
      .orderBy(desc(academicYears.isActive), desc(academicYears.code));

    if (existing.length > 0) return existing;

    const nowYear = new Date().getFullYear();
    const nextStart = nowYear >= 2027 ? nowYear : 2027;
    const code = `${nextStart}/${nextStart + 1}`;
    const shortCode = `${String(nextStart).slice(-2)}${String(nextStart + 1).slice(-2)}`;

    const inserted = await db
      .insert(academicYears)
      .values({
        code,
        name: `Tahun Ajaran ${code}`,
        registrationPrefix: `SPMB-${shortCode}-`,
        status: 'ACTIVE',
        isActive: true,
        startDate: `${nextStart}-01-02`,
        endDate: `${nextStart}-07-15`,
        quota: 250,
        initialPaymentNominal: 0,
        notes: 'Tahun ajaran awal sistem SPMB SMP Xaverius Metro',
      })
      .returning();

    return inserted;
  } catch (error) {
    throw sanitizeDbError('menyiapkan tahun ajaran awal', error);
  }
}

export async function getBootstrapStatus() {
  try {
    const res = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(users)
      .where(and(eq(users.role, 'ADMINISTRATOR'), eq(users.isActive, true)));
    return { needsAdminSetup: (res[0]?.count ?? 0) === 0 };
  } catch (error) {
    throw sanitizeDbError('memeriksa status aktivasi administrator', error);
  }
}

export async function bootstrapFirstAdmin(input: {
  username: string;
  email: string;
  fullName: string;
  password: string;
}) {
  try {
    return await db.transaction(async (tx) => {
      const existingAdmins = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(users)
        .where(and(eq(users.role, 'ADMINISTRATOR'), eq(users.isActive, true)));

      if ((existingAdmins[0]?.count ?? 0) > 0) {
        throw new Error('ADMIN_ALREADY_EXISTS');
      }

      const cleanUsername = input.username.trim().toLowerCase();
      const cleanEmail = input.email.trim().toLowerCase();
      const uid = `local-admin-${Date.now()}`;

      const [created] = await tx
        .insert(users)
        .values({
          uid,
          username: cleanUsername,
          email: cleanEmail,
          passwordHash: hashPassword(input.password),
          role: 'ADMINISTRATOR',
          isActive: true,
          permissions: getDefaultPermissions('ADMINISTRATOR'),
          lastLoginAt: new Date(),
        })
        .returning();

      await tx.insert(profiles).values({
        userId: created.id,
        fullName: input.fullName.trim(),
        position: 'Administrator Utama SPMB',
        themePreference: 'light',
      });

      return created;
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'ADMIN_ALREADY_EXISTS') {
      throw error;
    }
    throw sanitizeDbError('mendaftarkan administrator awal', error);
  }
}

export async function findUserForLogin(usernameOrEmail: string) {
  try {
    const clean = usernameOrEmail.trim().toLowerCase();
    const rows = await db
      .select({
        id: users.id,
        uid: users.uid,
        username: users.username,
        email: users.email,
        passwordHash: users.passwordHash,
        role: users.role,
        isActive: users.isActive,
        permissions: users.permissions,
        fullName: profiles.fullName,
        position: profiles.position,
        phone: profiles.phone,
        avatarUrl: profiles.avatarUrl,
        themePreference: profiles.themePreference,
      })
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .where(or(eq(users.username, clean), eq(users.email, clean)))
      .limit(1);

    return rows[0] || null;
  } catch (error) {
    throw sanitizeDbError('mencari akun login', error);
  }
}

export async function touchUserLogin(userId: number) {
  try {
    await db
      .update(users)
      .set({ lastLoginAt: new Date(), updatedAt: new Date() })
      .where(eq(users.id, userId));
  } catch (error) {
    console.error('Failed to update lastLoginAt:', error);
  }
}

export async function getAcademicYears() {
  try {
    await ensureInitialAcademicYear();
    const years = await db
      .select()
      .from(academicYears)
      .orderBy(desc(academicYears.isActive), desc(academicYears.code));

    const counts = await db
      .select({
        academicYearId: applicants.academicYearId,
        total: sql<number>`count(*)::int`,
        accepted: sql<number>`count(*) filter (where ${applicants.currentStatus} = 'Diterima')::int`,
      })
      .from(applicants)
      .groupBy(applicants.academicYearId);

    const countMap = new Map(counts.map((c) => [c.academicYearId, c]));
    return years.map((y) => ({
      ...y,
      applicantCount: countMap.get(y.id)?.total ?? 0,
      acceptedCount: countMap.get(y.id)?.accepted ?? 0,
    }));
  } catch (error) {
    throw sanitizeDbError('memuat daftar tahun ajaran', error);
  }
}

export async function createAcademicYear(
  input: {
    code: string;
    name: string;
    registrationPrefix?: string;
    startDate?: string;
    endDate?: string;
    quota?: number;
    initialPaymentNominal?: number;
    notes?: string;
    activateImmediately?: boolean;
  },
  userId: number,
) {
  try {
    const yearDigits = input.code.replace(/[^0-9]/g, '');
    const shortYear =
      yearDigits.length >= 8
        ? `${yearDigits.slice(2, 4)}${yearDigits.slice(6, 8)}`
        : yearDigits.slice(-4) || 'NEW';
    const prefix = input.registrationPrefix?.trim() || `SPMB-${shortYear}-`;

    return await db.transaction(async (tx) => {
      if (input.activateImmediately) {
        await tx
          .update(academicYears)
          .set({ isActive: false, updatedAt: new Date() })
          .where(eq(academicYears.isActive, true));
      }

      const [created] = await tx
        .insert(academicYears)
        .values({
          code: input.code.trim(),
          name: input.name.trim(),
          registrationPrefix: prefix,
          status: input.activateImmediately ? 'ACTIVE' : 'DRAFT',
          isActive: Boolean(input.activateImmediately),
          startDate: input.startDate || null,
          endDate: input.endDate || null,
          quota: input.quota && input.quota > 0 ? input.quota : 250,
          initialPaymentNominal:
            input.initialPaymentNominal && input.initialPaymentNominal >= 0
              ? input.initialPaymentNominal
              : 0,
          notes: input.notes || null,
          createdBy: userId,
        })
        .returning();

      return created;
    });
  } catch (error) {
    throw sanitizeDbError('membuat tahun ajaran baru', error);
  }
}

export async function updateAcademicYear(
  id: number,
  input: {
    code?: string;
    name?: string;
    registrationPrefix?: string;
    startDate?: string | null;
    endDate?: string | null;
    quota?: number;
    initialPaymentNominal?: number;
    notes?: string | null;
    status?: string;
  },
) {
  try {
    const [updated] = await db
      .update(academicYears)
      .set({
        ...(input.code !== undefined ? { code: input.code.trim() } : {}),
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.registrationPrefix !== undefined
          ? { registrationPrefix: input.registrationPrefix.trim() }
          : {}),
        ...(input.startDate !== undefined ? { startDate: input.startDate } : {}),
        ...(input.endDate !== undefined ? { endDate: input.endDate } : {}),
        ...(input.quota !== undefined ? { quota: input.quota } : {}),
        ...(input.initialPaymentNominal !== undefined
          ? { initialPaymentNominal: Math.max(0, Number(input.initialPaymentNominal) || 0) }
          : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        updatedAt: new Date(),
      })
      .where(eq(academicYears.id, id))
      .returning();

    return updated || null;
  } catch (error) {
    throw sanitizeDbError('memperbarui tahun ajaran', error);
  }
}

export async function activateAcademicYear(id: number) {
  try {
    return await db.transaction(async (tx) => {
      const target = await tx
        .select()
        .from(academicYears)
        .where(eq(academicYears.id, id))
        .limit(1);
      if (!target[0]) return null;

      await tx
        .update(academicYears)
        .set({ isActive: false, updatedAt: new Date() })
        .where(eq(academicYears.isActive, true));

      const [activated] = await tx
        .update(academicYears)
        .set({
          isActive: true,
          status: 'ACTIVE',
          updatedAt: new Date(),
        })
        .where(eq(academicYears.id, id))
        .returning();

      return activated;
    });
  } catch (error) {
    throw sanitizeDbError('mengaktifkan tahun ajaran', error);
  }
}

export async function setAcademicYearStatus(
  id: number,
  status: 'ACTIVE' | 'CLOSED' | 'ARCHIVED',
) {
  try {
    const existing = await db
      .select()
      .from(academicYears)
      .where(eq(academicYears.id, id))
      .limit(1);
    if (!existing[0]) return null;

    const [updated] = await db
      .update(academicYears)
      .set({
        status,
        isActive: status === 'ACTIVE' ? existing[0].isActive : false,
        updatedAt: new Date(),
      })
      .where(eq(academicYears.id, id))
      .returning();

    return updated;
  } catch (error) {
    throw sanitizeDbError('mengubah status tahun ajaran', error);
  }
}

export async function generateNextRegistrationNumber(academicYearId: number): Promise<string> {
  try {
    const [yearRow] = await db
      .select()
      .from(academicYears)
      .where(eq(academicYears.id, academicYearId))
      .limit(1);

    if (!yearRow) {
      throw new Error('Tahun ajaran tidak ditemukan.');
    }

    const settings = await ensureSchoolSettings();
    const yearDigits = yearRow.code.replace(/[^0-9]/g, '');
    const shortYear =
      yearDigits.length >= 8
        ? `${yearDigits.slice(2, 4)}${yearDigits.slice(6, 8)}`
        : yearDigits.slice(-4) || '0000';

    const existingRows = await db
      .select({ registrationNumber: applicants.registrationNumber })
      .from(applicants)
      .where(eq(applicants.academicYearId, academicYearId));

    let maxSeq = 0;
    for (const r of existingRows) {
      const match = r.registrationNumber.match(/(\d+)$/);
      if (match) {
        const num = Number.parseInt(match[1], 10);
        if (!Number.isNaN(num) && num > maxSeq) {
          maxSeq = num;
        }
      }
    }

    const nextSeq = String(maxSeq + 1).padStart(4, '0');
    const format = settings.regNumberFormat || 'SPMB-{TAHUN}-{URUT}';
    if (yearRow.registrationPrefix && !format.includes('{TAHUN}')) {
      return `${yearRow.registrationPrefix}${nextSeq}`;
    }
    if (yearRow.registrationPrefix && yearRow.registrationPrefix.endsWith('-')) {
      return `${yearRow.registrationPrefix}${nextSeq}`;
    }
    return format.replace('{TAHUN}', shortYear).replace('{URUT}', nextSeq);
  } catch (error) {
    throw sanitizeDbError('membuat nomor pendaftaran otomatis', error);
  }
}

export async function checkDuplicateNisn(
  nisn: string,
  academicYearId: number,
  excludeApplicantId?: number,
) {
  try {
    const cleanNisn = nisn.trim();
    if (!cleanNisn) return { isDuplicate: false, matches: [] };

    const conditions = [
      eq(applicants.nisn, cleanNisn),
      eq(applicants.academicYearId, academicYearId),
    ];
    if (excludeApplicantId) {
      conditions.push(ne(applicants.id, excludeApplicantId));
    }

    const matches = await db
      .select({
        id: applicants.id,
        fullName: applicants.fullName,
        registrationNumber: applicants.registrationNumber,
        currentStatus: applicants.currentStatus,
      })
      .from(applicants)
      .where(and(...conditions));

    return {
      isDuplicate: matches.length > 0,
      matches,
    };
  } catch (error) {
    throw sanitizeDbError('memeriksa duplikasi NISN', error);
  }
}

export interface ApplicantInputPayload {
  academicYearId: number;
  registrationDate?: string;
  registrationMode?: string;
  fullName: string;
  gender: string;
  nisn: string;
  nik?: string;
  birthPlace: string;
  birthDate: string;
  religion: string;
  address: string;
  village: string;
  district: string;
  city: string;
  province: string;
  whatsappNumber: string;
  originSchoolName: string;
  originSchoolNpsn?: string;
  originSchoolAddress?: string;
  graduationYear: string;
  registrationPath: string;
  registrationWave?: string | null;
  academicAchievement?: string;
  nonAcademicAchievement?: string;
  scholarshipInfo?: string;
  residenceChoice: string;
  additionalNotes?: string;
  currentStatus: string;
  statusNote?: string;
  // File Return
  fileReturnStatus?: string;
  fileSubmittedDate?: string;
  fileReturnedDate?: string;
  fileNotes?: string;
  fileReceiverName?: string;
  // Interview
  interviewStatus?: string;
  interviewDate?: string;
  interviewTime?: string;
  interviewerName?: string;
  interviewNotes?: string;
  // Initial Payment
  initialPaymentStatus?: string;
  initialPaymentAmount?: number;
  initialPaymentDate?: string;
  initialPaymentMethod?: string;
  initialPaymentReceiptNumber?: string;
  initialPaymentProofData?: string;
  initialPaymentProofName?: string;
  initialPaymentVerifierName?: string;
  parent: {
    fatherName: string;
    fatherJob?: string;
    fatherEducation?: string;
    fatherPhone?: string;
    fatherIncome?: string | null;
    motherName: string;
    motherJob?: string;
    motherEducation?: string;
    motherPhone?: string;
    motherIncome?: string | null;
    guardianName?: string;
    guardianPhone?: string;
    parentAddress?: string;
  };
  documents?: Array<{
    documentType: string;
    fileName: string;
    mimeType: string;
    fileSize: number;
    fileData: string;
  }>;
}

export async function createApplicant(
  payload: ApplicantInputPayload,
  userId: number,
  userName: string,
) {
  try {
    const registrationNumber = await generateNextRegistrationNumber(payload.academicYearId);
    const today = new Date().toISOString().slice(0, 10);
    const dupCheck = await checkDuplicateNisn(payload.nisn, payload.academicYearId);
    const settings = await ensureSchoolSettings();
    const [yearRow] = await db
      .select()
      .from(academicYears)
      .where(eq(academicYears.id, payload.academicYearId))
      .limit(1);

    const defaultNominal =
      yearRow && yearRow.initialPaymentNominal > 0
        ? yearRow.initialPaymentNominal
        : settings.defaultInitialPaymentAmount;

    const paymentNominal =
      payload.initialPaymentAmount !== undefined && payload.initialPaymentAmount !== null
        ? Math.max(0, Number(payload.initialPaymentAmount) || 0)
        : defaultNominal;

    const created = await db.transaction(async (tx) => {
      const [appRow] = await tx
        .insert(applicants)
        .values({
          academicYearId: payload.academicYearId,
          registrationNumber,
          registrationDate: payload.registrationDate || today,
          registrationMode: payload.registrationMode || 'Pendaftaran Offline',
          registrationWave: normalizeRegistrationWave(payload.registrationWave),
          fullName: payload.fullName.trim(),
          gender: payload.gender,
          nisn: payload.nisn.trim(),
          nik: payload.nik?.trim() || null,
          birthPlace: payload.birthPlace.trim(),
          birthDate: payload.birthDate,
          religion: normalizeReligion(payload.religion),
          address: payload.address.trim(),
          village: payload.village.trim(),
          district: payload.district.trim(),
          city: payload.city.trim(),
          province: payload.province.trim(),
          whatsappNumber: payload.whatsappNumber.trim(),
          originSchoolName: payload.originSchoolName.trim(),
          originSchoolNpsn: payload.originSchoolNpsn?.trim() || null,
          originSchoolAddress: payload.originSchoolAddress?.trim() || null,
          graduationYear: payload.graduationYear.trim(),
          registrationPath: payload.registrationPath,
          academicAchievement: payload.academicAchievement?.trim() || null,
          nonAcademicAchievement: payload.nonAcademicAchievement?.trim() || null,
          scholarshipInfo: payload.scholarshipInfo?.trim() || null,
          residenceChoice: payload.residenceChoice || 'Orang Tua/Wali',
          additionalNotes: payload.additionalNotes?.trim() || null,
          currentStatus: payload.currentStatus || 'Menunggu Verifikasi',
          fileReturnStatus: payload.fileReturnStatus || 'Belum kembali',
          fileSubmittedDate: payload.fileSubmittedDate || null,
          fileReturnedDate: payload.fileReturnedDate || null,
          fileNotes: payload.fileNotes?.trim() || null,
          fileReceiverName: payload.fileReceiverName?.trim() || null,
          interviewStatus: payload.interviewStatus || 'Belum wawancara',
          interviewDate: payload.interviewDate || null,
          interviewTime: payload.interviewTime || null,
          interviewerName: payload.interviewerName?.trim() || null,
          interviewNotes: payload.interviewNotes?.trim() || null,
          initialPaymentStatus:
            payload.initialPaymentStatus || '-',
          initialPaymentAmount: paymentNominal,
          initialPaymentDate: payload.initialPaymentDate || null,
          initialPaymentMethod: payload.initialPaymentMethod?.trim() || null,
          initialPaymentReceiptNumber:
            payload.initialPaymentReceiptNumber?.trim() || null,
          initialPaymentProofData: payload.initialPaymentProofData || null,
          initialPaymentProofName: payload.initialPaymentProofName || null,
          initialPaymentVerifierName:
            payload.initialPaymentVerifierName?.trim() || null,
          createdBy: userId,
          updatedBy: userId,
        })
        .returning();

      await tx.insert(parents).values({
        applicantId: appRow.id,
        fatherName: payload.parent.fatherName.trim(),
        fatherJob: payload.parent.fatherJob?.trim() || null,
        fatherEducation: payload.parent.fatherEducation?.trim() || null,
        fatherPhone: payload.parent.fatherPhone?.trim() || null,
        fatherIncome: payload.parent.fatherIncome?.trim() || null,
        motherName: payload.parent.motherName.trim(),
        motherJob: payload.parent.motherJob?.trim() || null,
        motherEducation: payload.parent.motherEducation?.trim() || null,
        motherPhone: payload.parent.motherPhone?.trim() || null,
        motherIncome: payload.parent.motherIncome?.trim() || null,
        guardianName: payload.parent.guardianName?.trim() || null,
        guardianPhone: payload.parent.guardianPhone?.trim() || null,
        parentAddress: payload.parent.parentAddress?.trim() || null,
      });

      if (payload.documents && payload.documents.length > 0) {
        await tx.insert(applicantDocuments).values(
          payload.documents.map((doc) => ({
            applicantId: appRow.id,
            documentType: doc.documentType,
            fileName: doc.fileName,
            mimeType: doc.mimeType,
            fileSize: doc.fileSize,
            fileData: doc.fileData,
            uploadedBy: userId,
          })),
        );
      }

      await tx.insert(registrationStatus).values({
        applicantId: appRow.id,
        status: appRow.currentStatus,
        notes:
          payload.statusNote ||
          `Pendaftaran baru (${appRow.registrationMode}) dicatat ke sistem SPMB.`,
        changedBy: userId,
      });

      return appRow;
    });

    await logActivity({
      userId,
      userName,
      action: 'CREATE_APPLICANT',
      entityType: 'APPLICANT',
      entityId: created.id,
      description: `${userName} menambahkan pendaftar baru ${created.fullName} (${created.registrationNumber}) melalui ${created.registrationMode}`,
      metadata: { registrationNumber: created.registrationNumber, nisn: created.nisn },
    });

    if (settings.notifyOnNewApplicant) {
      await createNotification({
        title: 'Pendaftar Baru Terdaftar',
        message: `${created.fullName} (${created.registrationNumber} · ${created.registrationMode}) dari ${created.originSchoolName} telah masuk.`,
        category: 'SUCCESS',
        relatedApplicantId: created.id,
      });
    }
    if (
      settings.notifyOnIncompleteDocs &&
      (created.currentStatus === 'Berkas Belum Lengkap' ||
        created.fileReturnStatus === 'Berkas belum lengkap')
    ) {
      await createNotification({
        title: 'Berkas Belum Lengkap',
        message: `Pendaftar ${created.fullName} (${created.registrationNumber}) ditandai berkas belum lengkap.`,
        category: 'WARNING',
        relatedApplicantId: created.id,
      });
    }
    if (settings.notifyOnDuplicateNisn && dupCheck.isDuplicate) {
      await createNotification({
        title: 'Peringatan NISN Ganda',
        message: `NISN ${created.nisn} milik ${created.fullName} terdeteksi ganda pada tahun ajaran yang sama.`,
        category: 'WARNING',
        relatedApplicantId: created.id,
      });
    }

    return {
      applicant: created,
      duplicateWarning: dupCheck.isDuplicate ? dupCheck.matches : [],
    };
  } catch (error) {
    throw sanitizeDbError('menyimpan data pendaftar', error);
  }
}

export async function updateApplicant(
  id: number,
  payload: ApplicantInputPayload,
  userId: number,
  userName: string,
) {
  try {
    const existingRows = await db
      .select()
      .from(applicants)
      .where(eq(applicants.id, id))
      .limit(1);
    const existing = existingRows[0];
    if (!existing) return null;

    const dupCheck = await checkDuplicateNisn(
      payload.nisn,
      payload.academicYearId,
      id,
    );

    const updated = await db.transaction(async (tx) => {
      const [appRow] = await tx
        .update(applicants)
        .set({
          academicYearId: payload.academicYearId,
          registrationDate: payload.registrationDate || existing.registrationDate,
          registrationMode: payload.registrationMode || existing.registrationMode,
          registrationWave:
            payload.registrationWave !== undefined
              ? normalizeRegistrationWave(payload.registrationWave)
              : existing.registrationWave,
          fullName: payload.fullName.trim(),
          gender: payload.gender,
          nisn: payload.nisn.trim(),
          nik: payload.nik?.trim() || null,
          birthPlace: payload.birthPlace.trim(),
          birthDate: payload.birthDate,
          religion: normalizeReligion(payload.religion),
          address: payload.address.trim(),
          village: payload.village.trim(),
          district: payload.district.trim(),
          city: payload.city.trim(),
          province: payload.province.trim(),
          whatsappNumber: payload.whatsappNumber.trim(),
          originSchoolName: payload.originSchoolName.trim(),
          originSchoolNpsn: payload.originSchoolNpsn?.trim() || null,
          originSchoolAddress: payload.originSchoolAddress?.trim() || null,
          graduationYear: payload.graduationYear.trim(),
          registrationPath: payload.registrationPath,
          academicAchievement: payload.academicAchievement?.trim() || null,
          nonAcademicAchievement: payload.nonAcademicAchievement?.trim() || null,
          scholarshipInfo: payload.scholarshipInfo?.trim() || null,
          residenceChoice: payload.residenceChoice || 'Orang Tua/Wali',
          additionalNotes: payload.additionalNotes?.trim() || null,
          currentStatus: payload.currentStatus ?? existing.currentStatus,
          fileReturnStatus: payload.fileReturnStatus ?? existing.fileReturnStatus,
          fileSubmittedDate:
            payload.fileSubmittedDate !== undefined
              ? payload.fileSubmittedDate || null
              : existing.fileSubmittedDate,
          fileReturnedDate:
            payload.fileReturnedDate !== undefined
              ? payload.fileReturnedDate || null
              : existing.fileReturnedDate,
          fileNotes:
            payload.fileNotes !== undefined
              ? payload.fileNotes?.trim() || null
              : existing.fileNotes,
          fileReceiverName:
            payload.fileReceiverName !== undefined
              ? payload.fileReceiverName?.trim() || null
              : existing.fileReceiverName,
          interviewStatus: payload.interviewStatus ?? existing.interviewStatus,
          interviewDate:
            payload.interviewDate !== undefined
              ? payload.interviewDate || null
              : existing.interviewDate,
          interviewTime:
            payload.interviewTime !== undefined
              ? payload.interviewTime || null
              : existing.interviewTime,
          interviewerName:
            payload.interviewerName !== undefined
              ? payload.interviewerName?.trim() || null
              : existing.interviewerName,
          interviewNotes:
            payload.interviewNotes !== undefined
              ? payload.interviewNotes?.trim() || null
              : existing.interviewNotes,
          initialPaymentStatus:
            payload.initialPaymentStatus ?? existing.initialPaymentStatus,
          initialPaymentAmount:
            payload.initialPaymentAmount !== undefined
              ? Math.max(0, Number(payload.initialPaymentAmount) || 0)
              : existing.initialPaymentAmount,
          initialPaymentDate:
            payload.initialPaymentDate !== undefined
              ? payload.initialPaymentDate || null
              : existing.initialPaymentDate,
          initialPaymentMethod:
            payload.initialPaymentMethod !== undefined
              ? payload.initialPaymentMethod?.trim() || null
              : existing.initialPaymentMethod,
          initialPaymentReceiptNumber:
            payload.initialPaymentReceiptNumber !== undefined
              ? payload.initialPaymentReceiptNumber?.trim() || null
              : existing.initialPaymentReceiptNumber,
          initialPaymentProofData:
            payload.initialPaymentProofData !== undefined
              ? payload.initialPaymentProofData || null
              : existing.initialPaymentProofData,
          initialPaymentProofName:
            payload.initialPaymentProofName !== undefined
              ? payload.initialPaymentProofName || null
              : existing.initialPaymentProofName,
          initialPaymentVerifierName:
            payload.initialPaymentVerifierName !== undefined
              ? payload.initialPaymentVerifierName?.trim() || null
              : existing.initialPaymentVerifierName,
          updatedBy: userId,
          updatedAt: new Date(),
        })
        .where(eq(applicants.id, id))
        .returning();

      await tx
        .insert(parents)
        .values({
          applicantId: id,
          fatherName: payload.parent.fatherName.trim(),
          fatherJob: payload.parent.fatherJob?.trim() || null,
          fatherEducation: payload.parent.fatherEducation?.trim() || null,
          fatherPhone: payload.parent.fatherPhone?.trim() || null,
          fatherIncome: payload.parent.fatherIncome?.trim() || null,
          motherName: payload.parent.motherName.trim(),
          motherJob: payload.parent.motherJob?.trim() || null,
          motherEducation: payload.parent.motherEducation?.trim() || null,
          motherPhone: payload.parent.motherPhone?.trim() || null,
          motherIncome: payload.parent.motherIncome?.trim() || null,
          guardianName: payload.parent.guardianName?.trim() || null,
          guardianPhone: payload.parent.guardianPhone?.trim() || null,
          parentAddress: payload.parent.parentAddress?.trim() || null,
        })
        .onConflictDoUpdate({
          target: parents.applicantId,
          set: {
            fatherName: payload.parent.fatherName.trim(),
            fatherJob: payload.parent.fatherJob?.trim() || null,
            fatherEducation: payload.parent.fatherEducation?.trim() || null,
            ...(payload.parent.fatherPhone !== undefined
              ? { fatherPhone: payload.parent.fatherPhone?.trim() || null }
              : {}),
            fatherIncome: payload.parent.fatherIncome?.trim() || null,
            motherName: payload.parent.motherName.trim(),
            motherJob: payload.parent.motherJob?.trim() || null,
            motherEducation: payload.parent.motherEducation?.trim() || null,
            ...(payload.parent.motherPhone !== undefined
              ? { motherPhone: payload.parent.motherPhone?.trim() || null }
              : {}),
            motherIncome: payload.parent.motherIncome?.trim() || null,
            guardianName: payload.parent.guardianName?.trim() || null,
            guardianPhone: payload.parent.guardianPhone?.trim() || null,
            parentAddress: payload.parent.parentAddress?.trim() || null,
            updatedAt: new Date(),
          },
        });

      if (payload.documents) {
        await tx
          .delete(applicantDocuments)
          .where(eq(applicantDocuments.applicantId, id));
        if (payload.documents.length > 0) {
          await tx.insert(applicantDocuments).values(
            payload.documents.map((doc) => ({
              applicantId: id,
              documentType: doc.documentType,
              fileName: doc.fileName,
              mimeType: doc.mimeType,
              fileSize: doc.fileSize,
              fileData: doc.fileData,
              uploadedBy: userId,
            })),
          );
        }
      }

      const resolvedNextStatus = payload.currentStatus ?? existing.currentStatus;
      if (existing.currentStatus !== resolvedNextStatus || payload.statusNote) {
        await tx.insert(registrationStatus).values({
          applicantId: id,
          status: resolvedNextStatus,
          notes:
            payload.statusNote ||
            `Status penerimaan diperbarui dari "${existing.currentStatus}" ke "${resolvedNextStatus}".`,
          changedBy: userId,
        });
      }

      return appRow;
    });

    // Log specific process status transitions immutably
    if (existing.fileReturnStatus !== updated.fileReturnStatus) {
      await logActivity({
        userId,
        userName,
        action: 'UPDATE_FILE_STATUS',
        entityType: 'APPLICANT',
        entityId: id,
        description: `${userName} mengubah status berkas ${updated.fullName} (${updated.registrationNumber}) menjadi "${updated.fileReturnStatus}"`,
      });
    }
    if (existing.interviewStatus !== updated.interviewStatus) {
      await logActivity({
        userId,
        userName,
        action: 'UPDATE_INTERVIEW_STATUS',
        entityType: 'APPLICANT',
        entityId: id,
        description: `${userName} mengubah status wawancara ${updated.fullName} (${updated.registrationNumber}) menjadi "${updated.interviewStatus}"`,
      });
    }
    if ((existing.registrationWave ?? null) !== (updated.registrationWave ?? null)) {
      await logActivity({
        userId,
        userName,
        action: 'UPDATE_REGISTRATION_WAVE',
        entityType: 'APPLICANT',
        entityId: id,
        description: `${userName} mengubah gelombang pendaftaran ${updated.fullName} (${updated.registrationNumber}) dari "${formatRegistrationWaveLabel(existing.registrationWave)}" menjadi "${formatRegistrationWaveLabel(updated.registrationWave)}"`,
      });
    }
    if (existing.initialPaymentStatus !== updated.initialPaymentStatus) {
      await logActivity({
        userId,
        userName,
        action: 'UPDATE_PAYMENT_STATUS',
        entityType: 'APPLICANT',
        entityId: id,
        description: `${userName} mengubah status pembayaran awal ${updated.fullName} (${updated.registrationNumber}) menjadi "${updated.initialPaymentStatus}"`,
      });
    }

    await logActivity({
      userId,
      userName,
      action: 'UPDATE_APPLICANT',
      entityType: 'APPLICANT',
      entityId: id,
      description: `${userName} memperbarui data pendaftar ${updated.fullName} (${updated.registrationNumber})`,
    });

    return {
      applicant: updated,
      duplicateWarning: dupCheck.isDuplicate ? dupCheck.matches : [],
    };
  } catch (error) {
    throw sanitizeDbError('memperbarui data pendaftar', error);
  }
}

export async function updateApplicantProcess(
  id: number,
  input: {
    currentStatus?: string;
    registrationWave?: string | null;
    statusNote?: string;
    fileReturnStatus?: string;
    fileSubmittedDate?: string | null;
    fileReturnedDate?: string | null;
    fileNotes?: string | null;
    fileReceiverName?: string | null;
    interviewStatus?: string;
    interviewDate?: string | null;
    interviewTime?: string | null;
    interviewerName?: string | null;
    interviewNotes?: string | null;
    initialPaymentStatus?: string;
    initialPaymentAmount?: number;
    initialPaymentDate?: string | null;
    initialPaymentMethod?: string | null;
    initialPaymentReceiptNumber?: string | null;
    initialPaymentProofData?: string | null;
    initialPaymentProofName?: string | null;
    initialPaymentVerifierName?: string | null;
  },
  userId: number,
  userName: string,
) {
  try {
    const [existing] = await db
      .select()
      .from(applicants)
      .where(eq(applicants.id, id))
      .limit(1);
    if (!existing) return null;

    const normalizedNextWave =
      input.registrationWave !== undefined
        ? normalizeRegistrationWave(input.registrationWave)
        : undefined;

    const [updated] = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(applicants)
        .set({
          ...(input.currentStatus !== undefined
            ? { currentStatus: input.currentStatus }
            : {}),
          ...(normalizedNextWave !== undefined
            ? { registrationWave: normalizedNextWave }
            : {}),
          ...(input.fileReturnStatus !== undefined
            ? { fileReturnStatus: input.fileReturnStatus }
            : {}),
          ...(input.fileSubmittedDate !== undefined
            ? { fileSubmittedDate: input.fileSubmittedDate || null }
            : {}),
          ...(input.fileReturnedDate !== undefined
            ? { fileReturnedDate: input.fileReturnedDate || null }
            : {}),
          ...(input.fileNotes !== undefined
            ? { fileNotes: input.fileNotes?.trim() || null }
            : {}),
          ...(input.fileReceiverName !== undefined
            ? { fileReceiverName: input.fileReceiverName?.trim() || null }
            : {}),
          ...(input.interviewStatus !== undefined
            ? { interviewStatus: input.interviewStatus }
            : {}),
          ...(input.interviewDate !== undefined
            ? { interviewDate: input.interviewDate || null }
            : {}),
          ...(input.interviewTime !== undefined
            ? { interviewTime: input.interviewTime || null }
            : {}),
          ...(input.interviewerName !== undefined
            ? { interviewerName: input.interviewerName?.trim() || null }
            : {}),
          ...(input.interviewNotes !== undefined
            ? { interviewNotes: input.interviewNotes?.trim() || null }
            : {}),
          ...(input.initialPaymentStatus !== undefined
            ? { initialPaymentStatus: input.initialPaymentStatus }
            : {}),
          ...(input.initialPaymentAmount !== undefined
            ? { initialPaymentAmount: Math.max(0, Number(input.initialPaymentAmount) || 0) }
            : {}),
          ...(input.initialPaymentDate !== undefined
            ? { initialPaymentDate: input.initialPaymentDate || null }
            : {}),
          ...(input.initialPaymentMethod !== undefined
            ? { initialPaymentMethod: input.initialPaymentMethod?.trim() || null }
            : {}),
          ...(input.initialPaymentReceiptNumber !== undefined
            ? {
                initialPaymentReceiptNumber:
                  input.initialPaymentReceiptNumber?.trim() || null,
              }
            : {}),
          ...(input.initialPaymentProofData !== undefined
            ? { initialPaymentProofData: input.initialPaymentProofData || null }
            : {}),
          ...(input.initialPaymentProofName !== undefined
            ? { initialPaymentProofName: input.initialPaymentProofName || null }
            : {}),
          ...(input.initialPaymentVerifierName !== undefined
            ? {
                initialPaymentVerifierName:
                  input.initialPaymentVerifierName?.trim() || null,
              }
            : {}),
          updatedBy: userId,
          updatedAt: new Date(),
        })
        .where(eq(applicants.id, id))
        .returning();

      const notesList: string[] = [];
      if (input.currentStatus && input.currentStatus !== existing.currentStatus) {
        notesList.push(`Status penerimaan: ${input.currentStatus}`);
      }
      if (
        input.fileReturnStatus &&
        input.fileReturnStatus !== existing.fileReturnStatus
      ) {
        notesList.push(`Status berkas: ${input.fileReturnStatus}`);
      }
      if (
        input.interviewStatus &&
        input.interviewStatus !== existing.interviewStatus
      ) {
        notesList.push(`Status wawancara: ${input.interviewStatus}`);
      }
      if (
        input.initialPaymentStatus &&
        input.initialPaymentStatus !== existing.initialPaymentStatus
      ) {
        notesList.push(`Status pembayaran awal: ${input.initialPaymentStatus}`);
      }
      if (
        normalizedNextWave !== undefined &&
        (existing.registrationWave ?? null) !== (normalizedNextWave ?? null)
      ) {
        notesList.push(
          `Gelombang: ${formatRegistrationWaveLabel(existing.registrationWave)} -> ${formatRegistrationWaveLabel(normalizedNextWave)}`,
        );
      }
      if (input.statusNote?.trim()) {
        notesList.push(input.statusNote.trim());
      }

      if (notesList.length > 0) {
        await tx.insert(registrationStatus).values({
          applicantId: id,
          status: row.currentStatus,
          notes: notesList.join(' · '),
          changedBy: userId,
        });
      }

      return [row];
    });

    // Immutable per-status audit logs
    if (
      input.fileReturnStatus &&
      input.fileReturnStatus !== existing.fileReturnStatus
    ) {
      await logActivity({
        userId,
        userName,
        action: 'UPDATE_FILE_STATUS',
        entityType: 'APPLICANT',
        entityId: id,
        description: `${userName} mengubah status berkas ${updated.fullName} (${updated.registrationNumber}) menjadi "${input.fileReturnStatus}"`,
      });
    }
    if (
      input.interviewStatus &&
      input.interviewStatus !== existing.interviewStatus
    ) {
      await logActivity({
        userId,
        userName,
        action: 'UPDATE_INTERVIEW_STATUS',
        entityType: 'APPLICANT',
        entityId: id,
        description: `${userName} mengubah status wawancara ${updated.fullName} (${updated.registrationNumber}) menjadi "${input.interviewStatus}"`,
      });
    }
    if (
      input.initialPaymentStatus &&
      input.initialPaymentStatus !== existing.initialPaymentStatus
    ) {
      await logActivity({
        userId,
        userName,
        action: 'UPDATE_PAYMENT_STATUS',
        entityType: 'APPLICANT',
        entityId: id,
        description: `${userName} mengubah status pembayaran awal ${updated.fullName} (${updated.registrationNumber}) menjadi "${input.initialPaymentStatus}"`,
      });
    }
    if (input.currentStatus && input.currentStatus !== existing.currentStatus) {
      await logActivity({
        userId,
        userName,
        action: 'CHANGE_STATUS',
        entityType: 'APPLICANT',
        entityId: id,
        description: `${userName} mengubah status penerimaan ${updated.fullName} (${updated.registrationNumber}) menjadi "${input.currentStatus}"`,
      });
    }
    if (
      normalizedNextWave !== undefined &&
      (existing.registrationWave ?? null) !== (normalizedNextWave ?? null)
    ) {
      await logActivity({
        userId,
        userName,
        action: 'UPDATE_REGISTRATION_WAVE',
        entityType: 'APPLICANT',
        entityId: id,
        description: `${userName} mengubah gelombang pendaftaran ${updated.fullName} (${updated.registrationNumber}) dari "${formatRegistrationWaveLabel(existing.registrationWave)}" menjadi "${formatRegistrationWaveLabel(normalizedNextWave)}"`,
      });
    }

    return updated;
  } catch (error) {
    throw sanitizeDbError('memperbarui status proses SPMB', error);
  }
}

export async function updateApplicantWave(
  id: number,
  registrationWave: string | null,
  userId: number,
  userName: string,
) {
  return updateApplicantProcess(
    id,
    { registrationWave },
    userId,
    userName,
  );
}

export async function updateApplicantStatus(
  id: number,
  status: string,
  notes: string | undefined,
  userId: number,
  userName: string,
) {
  return updateApplicantProcess(
    id,
    { currentStatus: status, statusNote: notes },
    userId,
    userName,
  );
}

export async function deleteApplicant(id: number, userId: number, userName: string) {
  try {
    const [existing] = await db
      .select()
      .from(applicants)
      .where(eq(applicants.id, id))
      .limit(1);
    if (!existing) return null;

    await db.delete(applicants).where(eq(applicants.id, id));

    await logActivity({
      userId,
      userName,
      action: 'DELETE_APPLICANT',
      entityType: 'APPLICANT',
      entityId: id,
      description: `${userName} menghapus data pendaftar ${existing.fullName} (${existing.registrationNumber})`,
    });

    return existing;
  } catch (error) {
    throw sanitizeDbError('menghapus data pendaftar', error);
  }
}

export async function getApplicantDetail(id: number) {
  try {
    const [appRow] = await db
      .select()
      .from(applicants)
      .where(eq(applicants.id, id))
      .limit(1);
    if (!appRow) return null;

    const [yearRow] = await db
      .select()
      .from(academicYears)
      .where(eq(academicYears.id, appRow.academicYearId))
      .limit(1);

    const [parentRow] = await db
      .select()
      .from(parents)
      .where(eq(parents.applicantId, id))
      .limit(1);

    const docs = await db
      .select()
      .from(applicantDocuments)
      .where(eq(applicantDocuments.applicantId, id))
      .orderBy(asc(applicantDocuments.id));

    const history = await db
      .select({
        id: registrationStatus.id,
        status: registrationStatus.status,
        notes: registrationStatus.notes,
        changedAt: registrationStatus.changedAt,
        changedByName: profiles.fullName,
      })
      .from(registrationStatus)
      .leftJoin(profiles, eq(profiles.userId, registrationStatus.changedBy))
      .where(eq(registrationStatus.applicantId, id))
      .orderBy(desc(registrationStatus.changedAt));

    const dup = await checkDuplicateNisn(appRow.nisn, appRow.academicYearId, appRow.id);

    let createdByName: string | null = null;
    let updatedByName: string | null = null;
    if (appRow.createdBy) {
      const [p] = await db
        .select({ fullName: profiles.fullName })
        .from(profiles)
        .where(eq(profiles.userId, appRow.createdBy))
        .limit(1);
      createdByName = p?.fullName ?? null;
    }
    if (appRow.updatedBy) {
      const [p] = await db
        .select({ fullName: profiles.fullName })
        .from(profiles)
        .where(eq(profiles.userId, appRow.updatedBy))
        .limit(1);
      updatedByName = p?.fullName ?? null;
    }

    const [settingsRow, paymentRows, txRows] = await Promise.all([
      ensureSchoolSettings(),
      db
        .select()
        .from(applicantPayments)
        .where(eq(applicantPayments.applicantId, id))
        .limit(1),
      db
        .select()
        .from(applicantPaymentTransactions)
        .where(eq(applicantPaymentTransactions.applicantId, id))
        .orderBy(desc(applicantPaymentTransactions.paymentDate), desc(applicantPaymentTransactions.id)),
    ]);

    const feeConfig = resolveFeeConfig(settingsRow.feeConfig);
    const paymentRecord = paymentRows[0] || null;
    const finance = computeApplicantFinance(appRow, paymentRecord, txRows, feeConfig);

    return {
      ...appRow,
      religion: normalizeReligion(appRow.religion),
      academicYear: yearRow || null,
      parent: parentRow || null,
      documents: docs,
      statusHistory: history,
      duplicateMatches: dup.matches,
      createdByName,
      updatedByName,
      paymentRecord,
      paymentTransactions: txRows,
      finance,
    };
  } catch (error) {
    throw sanitizeDbError('memuat detail pendaftar', error);
  }
}

export interface FinanceRecapSummary {
  totalApplicants: number;
  totalBillingAll: number;
  totalPaidConfirmed: number;
  totalPendingConfirmation: number;
  totalUnpaid: number;
  totalArrears: number;
  applicantsWithArrearsCount: number;
  applicantsPaidFullCount: number;
  components: {
    totalSpp: number;
    totalUpp: number;
    totalPraktikKomputer: number;
    totalUangKegiatan: number;
    totalUangKegiatanPokok: number;
    totalUangOsis: number;
    totalUangPramuka: number;
    totalUangPerpustakaan: number;
    totalTesPsikologi: number;
    totalBukuHk3p: number;
    totalFotoKartuAsuransi: number;
    totalSampulRapor: number;
    totalUniformAmount: number;
  };
  sppRecap: {
    totalSpp: number;
    sppPayersCount: number;
    avgSpp: number;
  };
  uppRecap: {
    totalUpp: number;
    uppPayersCount: number;
    avgUpp: number;
  };
  uniformRecap: Array<{
    key: string;
    shortName: string;
    fullName: string;
    unit: 'pcs' | 'set';
    totalQty: number;
    unitPrice: number;
    totalAmount: number;
  }>;
  uniformGrandTotalQty: number;
  uniformGrandTotalAmount: number;
}

export function buildFinanceRecap(
  finances: ComputedApplicantFinance[],
  feeConfig: FeeConfig,
): FinanceRecapSummary {
  let totalBillingAll = 0;
  let totalPaidConfirmed = 0;
  let totalPendingConfirmation = 0;
  let totalArrears = 0;
  let applicantsWithArrearsCount = 0;
  let applicantsPaidFullCount = 0;

  let totalSpp = 0;
  let sppPayersCount = 0;
  let totalUpp = 0;
  let uppPayersCount = 0;
  let totalPraktikKomputer = 0;
  let totalUangKegiatan = 0;
  let totalUangKegiatanPokok = 0;
  let totalUangOsis = 0;
  let totalUangPramuka = 0;
  let totalUangPerpustakaan = 0;
  let totalTesPsikologi = 0;
  let totalBukuHk3p = 0;
  let totalFotoKartuAsuransi = 0;
  let totalSampulRapor = 0;

  const uniformAgg = new Map<
    string,
    {
      key: string;
      shortName: string;
      fullName: string;
      unit: 'pcs' | 'set';
      totalQty: number;
      unitPrice: number;
      totalAmount: number;
    }
  >();

  for (const item of UNIFORM_CATALOG) {
    uniformAgg.set(item.key, {
      key: item.key,
      shortName: item.shortName,
      fullName: item.fullName,
      unit: item.unit,
      totalQty: 0,
      unitPrice: feeConfig.uniformPrices[item.key],
      totalAmount: 0,
    });
  }

  for (const f of finances) {
    totalBillingAll += f.totalBill;
    totalPaidConfirmed += f.totalPaid;
    totalPendingConfirmation += f.totalPendingConfirmation;
    totalArrears += f.remainingDue;
    if (f.remainingDue > 0) applicantsWithArrearsCount += 1;
    if (f.totalBill > 0 && f.remainingDue === 0) applicantsPaidFullCount += 1;

    totalSpp += f.sppTotal;
    if (f.sppTotal > 0) sppPayersCount += 1;
    totalUpp += f.uppAmount;
    if (f.uppAmount > 0) uppPayersCount += 1;

    totalPraktikKomputer += f.praktikKomputer;
    totalUangKegiatan += f.uangKegiatanTotal;
    totalUangKegiatanPokok += f.uangKegiatan;
    totalUangOsis += f.uangOsis;
    totalUangPramuka += f.uangPramuka;
    totalUangPerpustakaan += f.uangPerpustakaan;
    totalTesPsikologi += f.tesPsikologi;
    totalBukuHk3p += f.bukuHk3p;
    totalFotoKartuAsuransi += f.fotoKartuAsuransi;
    totalSampulRapor += f.sampulRapor;

    for (const u of f.uniforms) {
      const bucket = uniformAgg.get(u.key);
      if (bucket) {
        bucket.totalQty += u.qty;
        bucket.totalAmount += u.total;
      }
    }
  }

  const uniformRecap = Array.from(uniformAgg.values());
  const uniformGrandTotalQty = uniformRecap.reduce((s, r) => s + r.totalQty, 0);
  const uniformGrandTotalAmount = uniformRecap.reduce((s, r) => s + r.totalAmount, 0);

  return {
    totalApplicants: finances.length,
    totalBillingAll,
    totalPaidConfirmed,
    totalPendingConfirmation,
    totalUnpaid: totalArrears,
    totalArrears,
    applicantsWithArrearsCount,
    applicantsPaidFullCount,
    components: {
      totalSpp,
      totalUpp,
      totalPraktikKomputer,
      totalUangKegiatan,
      totalUangKegiatanPokok,
      totalUangOsis,
      totalUangPramuka,
      totalUangPerpustakaan,
      totalTesPsikologi,
      totalBukuHk3p,
      totalFotoKartuAsuransi,
      totalSampulRapor,
      totalUniformAmount: uniformGrandTotalAmount,
    },
    sppRecap: {
      totalSpp,
      sppPayersCount,
      avgSpp: sppPayersCount > 0 ? Math.round(totalSpp / sppPayersCount) : 0,
    },
    uppRecap: {
      totalUpp,
      uppPayersCount,
      avgUpp: uppPayersCount > 0 ? Math.round(totalUpp / uppPayersCount) : 0,
    },
    uniformRecap,
    uniformGrandTotalQty,
    uniformGrandTotalAmount,
  };
}

export async function upsertApplicantPaymentDetails(
  applicantId: number,
  input: {
    sppMonthly?: number;
    sppMonths?: number;
    uppAmount?: number;
    praktikKomputer?: number;
    uangKegiatan?: number;
    uangOsis?: number;
    uangPramuka?: number;
    uangPerpustakaan?: number;
    tesPsikologi?: number;
    bukuHk3p?: number;
    fotoKartuAsuransi?: number;
    sampulRapor?: number;
    qtyKaosOlahraga?: number;
    priceKaosOlahraga?: number;
    qtySeragamNasional?: number;
    priceSeragamNasional?: number;
    qtySeragamPramuka?: number;
    priceSeragamPramuka?: number;
    qtySeragamYayasan?: number;
    priceSeragamYayasan?: number;
    qtySeragamBatik?: number;
    priceSeragamBatik?: number;
    qtySeragamKhusus?: number;
    priceSeragamKhusus?: number;
    notes?: string | null;
    // Optional legacy initialPayment sync
    initialPaymentStatus?: string;
    initialPaymentAmount?: number;
    initialPaymentDate?: string | null;
    initialPaymentMethod?: string | null;
    initialPaymentReceiptNumber?: string | null;
    initialPaymentProofData?: string | null;
    initialPaymentProofName?: string | null;
    initialPaymentVerifierName?: string | null;
  },
  userId: number,
  userName: string,
) {
  try {
    const [existing] = await db
      .select()
      .from(applicants)
      .where(eq(applicants.id, applicantId))
      .limit(1);
    if (!existing) return null;

    const settings = await ensureSchoolSettings();
    const feeConfig = resolveFeeConfig(settings.feeConfig);

    const [currentPayment] = await db
      .select()
      .from(applicantPayments)
      .where(eq(applicantPayments.applicantId, applicantId))
      .limit(1);

    const values = {
      applicantId,
      sppMonthly: sanitizeNonNegInt(input.sppMonthly, currentPayment?.sppMonthly ?? 0),
      sppMonths: sanitizeNonNegInt(input.sppMonths, currentPayment?.sppMonths ?? 1),
      uppAmount: sanitizeNonNegInt(input.uppAmount, currentPayment?.uppAmount ?? 0),
      praktikKomputer: sanitizeNonNegInt(
        input.praktikKomputer,
        currentPayment?.praktikKomputer ?? feeConfig.praktikKomputer,
      ),
      uangKegiatan: sanitizeNonNegInt(
        input.uangKegiatan,
        currentPayment?.uangKegiatan ?? feeConfig.uangKegiatan,
      ),
      uangOsis: sanitizeNonNegInt(
        input.uangOsis,
        currentPayment?.uangOsis ?? feeConfig.uangOsis,
      ),
      uangPramuka: sanitizeNonNegInt(
        input.uangPramuka,
        currentPayment?.uangPramuka ?? feeConfig.uangPramuka,
      ),
      uangPerpustakaan: sanitizeNonNegInt(
        input.uangPerpustakaan,
        currentPayment?.uangPerpustakaan ?? feeConfig.uangPerpustakaan,
      ),
      tesPsikologi: sanitizeNonNegInt(
        input.tesPsikologi,
        currentPayment?.tesPsikologi ?? feeConfig.tesPsikologi,
      ),
      bukuHk3p: sanitizeNonNegInt(
        input.bukuHk3p,
        currentPayment?.bukuHk3p ?? feeConfig.bukuHk3p,
      ),
      fotoKartuAsuransi: sanitizeNonNegInt(
        input.fotoKartuAsuransi,
        currentPayment?.fotoKartuAsuransi ?? feeConfig.fotoKartuAsuransi,
      ),
      sampulRapor: sanitizeNonNegInt(
        input.sampulRapor,
        currentPayment?.sampulRapor ?? feeConfig.sampulRapor,
      ),
      qtyKaosOlahraga: sanitizeNonNegInt(
        input.qtyKaosOlahraga,
        currentPayment?.qtyKaosOlahraga ?? 0,
      ),
      priceKaosOlahraga: sanitizeNonNegInt(
        input.priceKaosOlahraga,
        currentPayment?.priceKaosOlahraga ?? feeConfig.uniformPrices.kaosOlahraga,
      ),
      qtySeragamNasional: sanitizeNonNegInt(
        input.qtySeragamNasional,
        currentPayment?.qtySeragamNasional ?? 0,
      ),
      priceSeragamNasional: sanitizeNonNegInt(
        input.priceSeragamNasional,
        currentPayment?.priceSeragamNasional ?? feeConfig.uniformPrices.seragamNasional,
      ),
      qtySeragamPramuka: sanitizeNonNegInt(
        input.qtySeragamPramuka,
        currentPayment?.qtySeragamPramuka ?? 0,
      ),
      priceSeragamPramuka: sanitizeNonNegInt(
        input.priceSeragamPramuka,
        currentPayment?.priceSeragamPramuka ?? feeConfig.uniformPrices.seragamPramuka,
      ),
      qtySeragamYayasan: sanitizeNonNegInt(
        input.qtySeragamYayasan,
        currentPayment?.qtySeragamYayasan ?? 0,
      ),
      priceSeragamYayasan: sanitizeNonNegInt(
        input.priceSeragamYayasan,
        currentPayment?.priceSeragamYayasan ?? feeConfig.uniformPrices.seragamYayasan,
      ),
      qtySeragamBatik: sanitizeNonNegInt(
        input.qtySeragamBatik,
        currentPayment?.qtySeragamBatik ?? 0,
      ),
      priceSeragamBatik: sanitizeNonNegInt(
        input.priceSeragamBatik,
        currentPayment?.priceSeragamBatik ?? feeConfig.uniformPrices.seragamBatik,
      ),
      qtySeragamKhusus: sanitizeNonNegInt(
        input.qtySeragamKhusus,
        currentPayment?.qtySeragamKhusus ?? 0,
      ),
      priceSeragamKhusus: sanitizeNonNegInt(
        input.priceSeragamKhusus,
        currentPayment?.priceSeragamKhusus ?? feeConfig.uniformPrices.seragamKhusus,
      ),
      notes: input.notes !== undefined ? (input.notes?.trim() || null) : (currentPayment?.notes ?? null),
      updatedBy: userId,
      updatedAt: new Date(),
    };

    await db.transaction(async (tx) => {
      await tx
        .insert(applicantPayments)
        .values(values)
        .onConflictDoUpdate({
          target: applicantPayments.applicantId,
          set: values,
        });

      const hasInitialUpdates =
        input.initialPaymentStatus !== undefined ||
        input.initialPaymentAmount !== undefined ||
        input.initialPaymentDate !== undefined ||
        input.initialPaymentMethod !== undefined ||
        input.initialPaymentReceiptNumber !== undefined ||
        input.initialPaymentProofData !== undefined ||
        input.initialPaymentProofName !== undefined ||
        input.initialPaymentVerifierName !== undefined;

      if (hasInitialUpdates) {
        await tx
          .update(applicants)
          .set({
            ...(input.initialPaymentStatus !== undefined
              ? { initialPaymentStatus: input.initialPaymentStatus }
              : {}),
            ...(input.initialPaymentAmount !== undefined
              ? { initialPaymentAmount: sanitizeNonNegInt(input.initialPaymentAmount, 0) }
              : {}),
            ...(input.initialPaymentDate !== undefined
              ? { initialPaymentDate: input.initialPaymentDate || null }
              : {}),
            ...(input.initialPaymentMethod !== undefined
              ? { initialPaymentMethod: input.initialPaymentMethod?.trim() || null }
              : {}),
            ...(input.initialPaymentReceiptNumber !== undefined
              ? {
                  initialPaymentReceiptNumber:
                    input.initialPaymentReceiptNumber?.trim() || null,
                }
              : {}),
            ...(input.initialPaymentProofData !== undefined
              ? { initialPaymentProofData: input.initialPaymentProofData || null }
              : {}),
            ...(input.initialPaymentProofName !== undefined
              ? { initialPaymentProofName: input.initialPaymentProofName || null }
              : {}),
            ...(input.initialPaymentVerifierName !== undefined
              ? {
                  initialPaymentVerifierName:
                    input.initialPaymentVerifierName?.trim() || null,
                }
              : {}),
            updatedBy: userId,
            updatedAt: new Date(),
          })
          .where(eq(applicants.id, applicantId));
      }
    });

    const detail = await getApplicantDetail(applicantId);
    if (detail) {
      await logActivity({
        userId,
        userName,
        action: 'UPDATE_PAYMENT_BILLING',
        entityType: 'APPLICANT',
        entityId: applicantId,
        description: `${userName} memperbarui rincian biaya & seragam ${detail.fullName} (${detail.registrationNumber}) — Total Tagihan: Rp${detail.finance.totalBill.toLocaleString('id-ID')}, Sudah Bayar: Rp${detail.finance.totalPaid.toLocaleString('id-ID')}.`,
      });
    }
    return detail;
  } catch (error) {
    throw sanitizeDbError('menyimpan rincian biaya dan seragam pendaftar', error);
  }
}

export async function addApplicantPaymentTransaction(
  applicantId: number,
  input: {
    amount: number;
    paymentDate?: string;
    paymentMethod?: string;
    receiptNumber?: string | null;
    verifierName?: string | null;
    verifierNiy?: string | null;
    status?: 'TERKONFIRMASI' | 'MENUNGGU_KONFIRMASI';
    allocationMode?: string | null;
    allocationCategory?: string | null;
    allocations?: Array<{
      componentKey: string;
      componentName?: string;
      amount: number;
    }> | null;
    notes?: string | null;
    proofData?: string | null;
    proofName?: string | null;
  },
  userId: number,
  userName: string,
) {
  try {
    const [existing] = await db
      .select()
      .from(applicants)
      .where(eq(applicants.id, applicantId))
      .limit(1);
    if (!existing) return null;

    const amount = sanitizeNonNegInt(input.amount, 0);
    if (amount <= 0) {
      throw new Error('Nominal pembayaran harus lebih dari Rp0.');
    }

    const [settingsRow, paymentRows, existingTxRows] = await Promise.all([
      ensureSchoolSettings(),
      db
        .select()
        .from(applicantPayments)
        .where(eq(applicantPayments.applicantId, applicantId))
        .limit(1),
      db
        .select()
        .from(applicantPaymentTransactions)
        .where(eq(applicantPaymentTransactions.applicantId, applicantId)),
    ]);

    const feeConfig = resolveFeeConfig(settingsRow.feeConfig);
    const currentFinance = computeApplicantFinance(
      existing,
      paymentRows[0] || null,
      existingTxRows,
      feeConfig,
    );
    const lineItemMap = new Map(currentFinance.lineItems.map((li) => [li.componentKey, li]));

    const today = new Date().toISOString().slice(0, 10);
    const status =
      input.status === 'MENUNGGU_KONFIRMASI' ? 'MENUNGGU_KONFIRMASI' : 'TERKONFIRMASI';

    const rawMode = String(input.allocationMode || '').toUpperCase();
    const rawCat = String(input.allocationCategory || 'AUTO').toUpperCase();
    const rawAllocInput = Array.isArray(input.allocations) ? input.allocations : [];

    let allocationMode: 'AUTO' | 'MANUAL' = 'AUTO';
    let allocationCategory = 'AUTO';
    let normalizedAllocations: PaymentAllocationItem[] | null = null;

    if (rawAllocInput.length > 0) {
      const seenKeys = new Set<string>();
      const built: PaymentAllocationItem[] = [];
      let sumAllocated = 0;

      for (const item of rawAllocInput) {
        const key = String(item.componentKey || '').toUpperCase();
        if (!isPaymentComponentKey(key)) {
          throw new Error(`Komponen biaya tidak dikenali: ${item.componentKey}`);
        }
        if (seenKeys.has(key)) {
          throw new Error(
            `Komponen "${getComponentDisplayName(key)}" tidak boleh muncul lebih dari satu kali dalam satu transaksi.`,
          );
        }
        seenKeys.add(key);

        const itemAmt = sanitizeNonNegInt(item.amount, 0);
        if (itemAmt <= 0) {
          throw new Error(
            `Nominal pembayaran untuk komponen "${getComponentDisplayName(key)}" harus lebih dari Rp0.`,
          );
        }

        const li = lineItemMap.get(key);
        if (li) {
          if (li.totalBill <= 0) {
            throw new Error(
              `Komponen "${li.name}" belum memiliki tagihan (Rp0). Atur tagihan atau jumlah seragam terlebih dahulu.`,
            );
          }
          if (itemAmt > li.unpaidAmount) {
            throw new Error(
              `Nominal "${li.name}" (Rp${itemAmt.toLocaleString('id-ID')}) melebihi sisa tagihan (Rp${li.unpaidAmount.toLocaleString('id-ID')}).`,
            );
          }
        }

        sumAllocated += itemAmt;
        built.push({
          componentKey: key,
          componentName: getComponentDisplayName(key),
          amount: itemAmt,
        });
      }

      if (sumAllocated !== amount) {
        throw new Error(
          `Total seluruh alokasi (Rp${sumAllocated.toLocaleString('id-ID')}) harus sama dengan nominal pembayaran (Rp${amount.toLocaleString('id-ID')}).`,
        );
      }

      allocationMode = 'MANUAL';
      allocationCategory = built.length > 1 ? 'MULTI' : built[0].componentKey;
      normalizedAllocations = built;
    } else if (isPaymentComponentKey(rawCat)) {
      const li = lineItemMap.get(rawCat);
      if (li) {
        if (li.totalBill <= 0) {
          throw new Error(
            `Komponen "${li.name}" belum memiliki tagihan (Rp0). Atur tagihan atau jumlah seragam terlebih dahulu.`,
          );
        }
        if (amount > li.unpaidAmount) {
          throw new Error(
            `Nominal "${li.name}" (Rp${amount.toLocaleString('id-ID')}) melebihi sisa tagihan (Rp${li.unpaidAmount.toLocaleString('id-ID')}).`,
          );
        }
      }
      allocationMode = 'MANUAL';
      allocationCategory = rawCat;
      normalizedAllocations = [
        {
          componentKey: rawCat,
          componentName: getComponentDisplayName(rawCat),
          amount,
        },
      ];
    } else if (rawCat === 'OTHER_FEES' || rawCat === 'UNIFORM') {
      allocationMode = rawMode === 'AUTO' ? 'AUTO' : 'MANUAL';
      allocationCategory = rawCat;
    } else if (rawMode === 'MANUAL') {
      throw new Error('Pilih minimal satu komponen biaya untuk metode alokasi manual.');
    } else {
      allocationMode = 'AUTO';
      allocationCategory = 'AUTO';
    }

    const cleanReg = existing.registrationNumber.replace(/[^A-Za-z0-9]/g, '');
    let nextSeq = existingTxRows.length + 1;
    const existingTrxNums = new Set(
      existingTxRows.map((t) => t.transactionNumber).filter(Boolean),
    );
    let transactionNumber = `TRX-${cleanReg}-${String(nextSeq).padStart(3, '0')}`;
    while (existingTrxNums.has(transactionNumber)) {
      nextSeq += 1;
      transactionNumber = `TRX-${cleanReg}-${String(nextSeq).padStart(3, '0')}`;
    }

    const treasurerName = settingsRow.treasurerName?.trim() || 'Bendahara Sekolah';
    const rawTreasurerNiy = settingsRow.treasurerNiy?.trim();
    const treasurerNiy = rawTreasurerNiy && rawTreasurerNiy !== '-' ? rawTreasurerNiy : null;
    const rawInputVerifier = input.verifierName?.trim();
    const safeVerifierName =
      rawInputVerifier && !/thomas\s*anggian/i.test(rawInputVerifier)
        ? rawInputVerifier
        : treasurerName;

    await db.insert(applicantPaymentTransactions).values({
      applicantId,
      transactionNumber,
      amount,
      paymentDate: input.paymentDate?.trim() || today,
      paymentMethod: input.paymentMethod?.trim() || 'Tunai di Sekolah',
      receiptNumber: input.receiptNumber?.trim() || null,
      verifierName: safeVerifierName,
      verifierNiy:
        input.verifierNiy !== undefined
          ? (input.verifierNiy?.trim() && input.verifierNiy.trim() !== '-'
              ? input.verifierNiy.trim()
              : null)
          : treasurerNiy,
      status,
      allocationMode,
      allocationCategory,
      allocations: normalizedAllocations,
      notes: input.notes?.trim() || null,
      proofData: input.proofData || null,
      proofName: input.proofName || null,
      createdBy: userId,
    });

    const allocSummary = normalizedAllocations
      ? formatTransactionAllocationSummary({
          amount,
          paymentDate: input.paymentDate?.trim() || today,
          paymentMethod: input.paymentMethod?.trim() || 'Tunai di Sekolah',
          status,
          allocations: normalizedAllocations,
        })
      : getComponentDisplayName(allocationCategory);

    await logActivity({
      userId,
      userName,
      action: 'ADD_PAYMENT_TX',
      entityType: 'APPLICANT',
      entityId: applicantId,
      description: `${userName} mencatat transaksi ${transactionNumber} sebesar Rp${amount.toLocaleString('id-ID')} (${status}) [${allocSummary}] untuk ${existing.fullName} (${existing.registrationNumber}).`,
    });

    return await getApplicantDetail(applicantId);
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Nominal') ||
        error.message.includes('Komponen') ||
        error.message.includes('Total seluruh alokasi') ||
        error.message.includes('Pilih minimal satu'))
    ) {
      throw error;
    }
    throw sanitizeDbError('mencatat transaksi pembayaran pendaftar', error);
  }
}

export async function updateApplicantPaymentTransactionStatus(
  applicantId: number,
  txId: number,
  status: 'TERKONFIRMASI' | 'MENUNGGU_KONFIRMASI',
  userId: number,
  userName: string,
) {
  try {
    const [existing] = await db
      .select()
      .from(applicantPaymentTransactions)
      .where(
        and(
          eq(applicantPaymentTransactions.id, txId),
          eq(applicantPaymentTransactions.applicantId, applicantId),
        ),
      )
      .limit(1);
    if (!existing) return null;

    let nextVerifierName = existing.verifierName;
    let nextVerifierNiy = existing.verifierNiy;
    if (!nextVerifierName || /thomas\s*anggian/i.test(nextVerifierName)) {
      const settingsRow = await ensureSchoolSettings();
      nextVerifierName = settingsRow.treasurerName?.trim() || 'Bendahara Sekolah';
      const rawNiy = settingsRow.treasurerNiy?.trim();
      nextVerifierNiy = rawNiy && rawNiy !== '-' ? rawNiy : null;
    }

    await db
      .update(applicantPaymentTransactions)
      .set({
        status,
        verifierName: nextVerifierName,
        verifierNiy: nextVerifierNiy,
      })
      .where(eq(applicantPaymentTransactions.id, txId));

    await logActivity({
      userId,
      userName,
      action: 'UPDATE_PAYMENT_TX',
      entityType: 'APPLICANT',
      entityId: applicantId,
      description: `${userName} mengubah status transaksi #${txId} (Rp${existing.amount.toLocaleString('id-ID')}) menjadi ${status}.`,
    });

    return await getApplicantDetail(applicantId);
  } catch (error) {
    throw sanitizeDbError('memperbarui status transaksi pembayaran', error);
  }
}

export async function deleteApplicantPaymentTransaction(
  applicantId: number,
  txId: number,
  userId: number,
  userName: string,
) {
  try {
    const [existing] = await db
      .select()
      .from(applicantPaymentTransactions)
      .where(
        and(
          eq(applicantPaymentTransactions.id, txId),
          eq(applicantPaymentTransactions.applicantId, applicantId),
        ),
      )
      .limit(1);
    if (!existing) return null;

    await db
      .delete(applicantPaymentTransactions)
      .where(eq(applicantPaymentTransactions.id, txId));

    await logActivity({
      userId,
      userName,
      action: 'DELETE_PAYMENT_TX',
      entityType: 'APPLICANT',
      entityId: applicantId,
      description: `${userName} menghapus catatan pembayaran #${txId} sebesar Rp${existing.amount.toLocaleString('id-ID')}.`,
    });

    return await getApplicantDetail(applicantId);
  } catch (error) {
    throw sanitizeDbError('menghapus catatan transaksi pembayaran', error);
  }
}

export async function applyFeeConfigToAcademicYear(
  academicYearId: number,
  feeConfig: FeeConfig,
) {
  await db
    .update(applicantPayments)
    .set({
      praktikKomputer: feeConfig.praktikKomputer,
      uangKegiatan: feeConfig.uangKegiatan,
      uangOsis: feeConfig.uangOsis,
      uangPramuka: feeConfig.uangPramuka,
      uangPerpustakaan: feeConfig.uangPerpustakaan,
      tesPsikologi: feeConfig.tesPsikologi,
      bukuHk3p: feeConfig.bukuHk3p,
      fotoKartuAsuransi: feeConfig.fotoKartuAsuransi,
      sampulRapor: feeConfig.sampulRapor,
      priceKaosOlahraga: feeConfig.uniformPrices.kaosOlahraga,
      priceSeragamNasional: feeConfig.uniformPrices.seragamNasional,
      priceSeragamPramuka: feeConfig.uniformPrices.seragamPramuka,
      priceSeragamYayasan: feeConfig.uniformPrices.seragamYayasan,
      priceSeragamBatik: feeConfig.uniformPrices.seragamBatik,
      priceSeragamKhusus: feeConfig.uniformPrices.seragamKhusus,
      updatedAt: new Date(),
    })
    .where(
      sql`${applicantPayments.applicantId} IN (SELECT id FROM applicants WHERE academic_year_id = ${academicYearId})`,
    );
}

export async function listPaymentsOverview(
  academicYearId?: number,
  search?: string,
) {
  try {
    const years = await ensureInitialAcademicYear();
    const targetYear =
      academicYearId === undefined
        ? years.find((y) => y.isActive) || years[0]
        : years.find((y) => y.id === academicYearId) ||
          years.find((y) => y.isActive) ||
          years[0];

    const settings = await ensureSchoolSettings();
    const feeConfig = resolveFeeConfig(settings.feeConfig);

    const conditions = [];
    if (targetYear) {
      conditions.push(eq(applicants.academicYearId, targetYear.id));
    }
    if (search && search.trim()) {
      const q = `%${search.trim()}%`;
      conditions.push(
        or(
          ilike(applicants.fullName, q),
          ilike(applicants.registrationNumber, q),
          ilike(applicants.nisn, q),
          ilike(applicants.originSchoolName, q),
        ),
      );
    }

    const whereCond = conditions.length > 0 ? and(...conditions) : undefined;
    const rows = await db
      .select()
      .from(applicants)
      .where(whereCond)
      .orderBy(asc(applicants.registrationNumber));

    const [allPaymentRows, allTxRows] = await Promise.all([
      db.select().from(applicantPayments),
      db.select().from(applicantPaymentTransactions),
    ]);

    const paymentMap = new Map(allPaymentRows.map((p) => [p.applicantId, p]));
    const txMap = new Map<number, typeof allTxRows>();
    for (const tx of allTxRows) {
      const list = txMap.get(tx.applicantId) || [];
      list.push(tx);
      txMap.set(tx.applicantId, list);
    }

    const items = rows.map((appRow) => {
      const finance = computeApplicantFinance(
        appRow,
        paymentMap.get(appRow.id) || null,
        txMap.get(appRow.id) || [],
        feeConfig,
      );
      return {
        id: appRow.id,
        academicYearId: appRow.academicYearId,
        academicYearCode: targetYear?.code || null,
        registrationNumber: appRow.registrationNumber,
        registrationDate: appRow.registrationDate,
        registrationMode: appRow.registrationMode,
        fullName: appRow.fullName,
        gender: appRow.gender,
        nisn: appRow.nisn,
        originSchoolName: appRow.originSchoolName,
        currentStatus: appRow.currentStatus,
        initialPaymentStatus: appRow.initialPaymentStatus,
        initialPaymentAmount: appRow.initialPaymentAmount,
        initialPaymentDate: appRow.initialPaymentDate,
        initialPaymentMethod: appRow.initialPaymentMethod,
        initialPaymentReceiptNumber: appRow.initialPaymentReceiptNumber,
        initialPaymentVerifierName: appRow.initialPaymentVerifierName,
        transactionCount: (txMap.get(appRow.id) || []).length,
        finance,
      };
    });

    const financeSummary = buildFinanceRecap(
      items.map((i) => i.finance),
      feeConfig,
    );

    return {
      selectedYear: targetYear || null,
      feeConfig,
      items,
      financeSummary,
    };
  } catch (error) {
    throw sanitizeDbError('memuat ringkasan pembayaran dan seragam', error);
  }
}

export async function listApplicants(filters: {
  academicYearId?: string;
  search?: string;
  gender?: string;
  originSchool?: string;
  district?: string;
  status?: string;
  registrationPath?: string;
  registrationMode?: string;
  registrationWave?: string;
  fileReturnStatus?: string;
  interviewStatus?: string;
  initialPaymentStatus?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}) {
  try {
    const conditions = [];
    if (filters.academicYearId && filters.academicYearId !== 'all') {
      const yrId = Number.parseInt(filters.academicYearId, 10);
      if (!Number.isNaN(yrId)) {
        conditions.push(eq(applicants.academicYearId, yrId));
      }
    }
    if (filters.gender && filters.gender !== 'all') {
      conditions.push(eq(applicants.gender, filters.gender));
    }
    if (filters.originSchool && filters.originSchool !== 'all') {
      conditions.push(eq(applicants.originSchoolName, filters.originSchool));
    }
    if (filters.district && filters.district !== 'all') {
      conditions.push(eq(applicants.district, filters.district));
    }
    if (filters.status && filters.status !== 'all') {
      conditions.push(eq(applicants.currentStatus, filters.status));
    }
    if (filters.registrationPath && filters.registrationPath !== 'all') {
      conditions.push(eq(applicants.registrationPath, filters.registrationPath));
    }
    if (filters.registrationMode && filters.registrationMode !== 'all') {
      conditions.push(eq(applicants.registrationMode, filters.registrationMode));
    }
    if (filters.registrationWave && filters.registrationWave !== 'all') {
      if (filters.registrationWave === REGISTRATION_WAVE_UNASSIGNED_KEY) {
        conditions.push(or(isNull(applicants.registrationWave), eq(applicants.registrationWave, '')));
      } else {
        const normalizedWave = normalizeRegistrationWave(filters.registrationWave);
        if (normalizedWave) {
          conditions.push(eq(applicants.registrationWave, normalizedWave));
        }
      }
    }
    if (filters.fileReturnStatus && filters.fileReturnStatus !== 'all') {
      conditions.push(eq(applicants.fileReturnStatus, filters.fileReturnStatus));
    }
    if (filters.interviewStatus && filters.interviewStatus !== 'all') {
      conditions.push(eq(applicants.interviewStatus, filters.interviewStatus));
    }
    if (filters.initialPaymentStatus && filters.initialPaymentStatus !== 'all') {
      conditions.push(eq(applicants.initialPaymentStatus, filters.initialPaymentStatus));
    }
    if (filters.search && filters.search.trim()) {
      const q = `%${filters.search.trim()}%`;
      conditions.push(
        or(
          ilike(applicants.fullName, q),
          ilike(applicants.registrationNumber, q),
          ilike(applicants.nisn, q),
          ilike(applicants.originSchoolName, q),
        ),
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 15));
    const offset = (page - 1) * pageSize;

    const dir = filters.sortDir === 'asc' ? asc : desc;
    const sortCol = (() => {
      switch (filters.sortBy) {
        case 'fullName':
          return applicants.fullName;
        case 'registrationNumber':
          return applicants.registrationNumber;
        case 'registrationDate':
          return applicants.registrationDate;
        case 'originSchoolName':
          return applicants.originSchoolName;
        case 'currentStatus':
          return applicants.currentStatus;
        default:
          return applicants.createdAt;
      }
    })();

    const rows = await db
      .select({
        id: applicants.id,
        academicYearId: applicants.academicYearId,
        academicYearCode: academicYears.code,
        registrationNumber: applicants.registrationNumber,
        registrationDate: applicants.registrationDate,
        registrationMode: applicants.registrationMode,
        registrationWave: applicants.registrationWave,
        fullName: applicants.fullName,
        gender: applicants.gender,
        nisn: applicants.nisn,
        birthDate: applicants.birthDate,
        religion: applicants.religion,
        originSchoolName: applicants.originSchoolName,
        district: applicants.district,
        whatsappNumber: applicants.whatsappNumber,
        registrationPath: applicants.registrationPath,
        currentStatus: applicants.currentStatus,
        fileReturnStatus: applicants.fileReturnStatus,
        interviewStatus: applicants.interviewStatus,
        initialPaymentStatus: applicants.initialPaymentStatus,
        initialPaymentAmount: applicants.initialPaymentAmount,
        createdAt: applicants.createdAt,
      })
      .from(applicants)
      .leftJoin(academicYears, eq(academicYears.id, applicants.academicYearId))
      .where(whereClause)
      .orderBy(dir(sortCol), desc(applicants.id))
      .limit(pageSize)
      .offset(offset);

    const totalRes = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(applicants)
      .where(whereClause);

    const dupGroups = await db
      .select({
        academicYearId: applicants.academicYearId,
        nisn: applicants.nisn,
        cnt: sql<number>`count(*)::int`,
      })
      .from(applicants)
      .groupBy(applicants.academicYearId, applicants.nisn);

    const dupSet = new Set(
      dupGroups
        .filter((d) => d.cnt > 1)
        .map((d) => `${d.academicYearId}:${d.nisn}`),
    );

    const docCounts = await db
      .select({
        applicantId: applicantDocuments.applicantId,
        cnt: sql<number>`count(*)::int`,
      })
      .from(applicantDocuments)
      .groupBy(applicantDocuments.applicantId);

    const docCountMap = new Map(docCounts.map((d) => [d.applicantId, d.cnt]));

    const yearScopeCondition =
      filters.academicYearId && filters.academicYearId !== 'all'
        ? eq(applicants.academicYearId, Number.parseInt(filters.academicYearId, 10))
        : undefined;

    const filterSourceRows = await db
      .select({
        originSchoolName: applicants.originSchoolName,
        district: applicants.district,
      })
      .from(applicants)
      .where(yearScopeCondition);

    const originSchools = Array.from(
      new Set(filterSourceRows.map((r) => r.originSchoolName).filter(Boolean)),
    ).sort();
    const districts = Array.from(
      new Set(filterSourceRows.map((r) => r.district).filter(Boolean)),
    ).sort();

    const [settingsRow, paymentRows, txRows] = await Promise.all([
      ensureSchoolSettings(),
      db.select().from(applicantPayments),
      db.select().from(applicantPaymentTransactions),
    ]);
    const feeConfig = resolveFeeConfig(settingsRow.feeConfig);
    const paymentMap = new Map(paymentRows.map((p) => [p.applicantId, p]));
    const txMap = new Map<number, typeof txRows>();
    for (const tx of txRows) {
      const list = txMap.get(tx.applicantId) || [];
      list.push(tx);
      txMap.set(tx.applicantId, list);
    }

    const waveCountRows = await db
      .select({
        registrationWave: applicants.registrationWave,
      })
      .from(applicants)
      .where(yearScopeCondition);

    const waveCounts = {
      total: waveCountRows.length,
      wave1: 0,
      wave2: 0,
      wave3: 0,
      unassigned: 0,
    };
    for (const row of waveCountRows) {
      const w = normalizeRegistrationWave(row.registrationWave);
      if (w === 'Gelombang 1') waveCounts.wave1 += 1;
      else if (w === 'Gelombang 2') waveCounts.wave2 += 1;
      else if (w === 'Gelombang 3') waveCounts.wave3 += 1;
      else waveCounts.unassigned += 1;
    }

    return {
      items: rows.map((r) => {
        const fin = computeApplicantFinance(
          r,
          paymentMap.get(r.id) || null,
          txMap.get(r.id) || [],
          feeConfig,
        );
        return {
          ...r,
          religion: normalizeReligion(r.religion),
          isDuplicateNisn: dupSet.has(`${r.academicYearId}:${r.nisn}`),
          documentCount: docCountMap.get(r.id) ?? 0,
          totalBill: fin.totalBill,
          totalPaid: fin.totalPaid,
          remainingDue: fin.remainingDue,
          billingStatus: fin.billingStatus,
          uniformTotalQty: fin.uniformTotalQty,
        };
      }),
      total: totalRes[0]?.count ?? 0,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil((totalRes[0]?.count ?? 0) / pageSize)),
      duplicateCount: dupGroups.filter((d) => d.cnt > 1).length,
      waveCounts,
      filterOptions: {
        originSchools,
        districts,
      },
    };
  } catch (error) {
    throw sanitizeDbError('memuat tabel data pendaftar', error);
  }
}

const MONTH_LABELS_ID: Record<string, string> = {
  '01': 'Jan',
  '02': 'Feb',
  '03': 'Mar',
  '04': 'Apr',
  '05': 'Mei',
  '06': 'Jun',
  '07': 'Jul',
  '08': 'Agu',
  '09': 'Sep',
  '10': 'Okt',
  '11': 'Nov',
  '12': 'Des',
};

export async function getDashboardStats(
  academicYearId?: number,
  registrationWave?: string,
) {
  try {
    const years = await ensureInitialAcademicYear();
    const targetYear =
      years.find((y) => y.id === academicYearId) ||
      years.find((y) => y.isActive) ||
      years[0];

    const yearCondition = targetYear
      ? eq(applicants.academicYearId, targetYear.id)
      : undefined;

    const allYearApplicants = await db
      .select()
      .from(applicants)
      .where(yearCondition);

    const waveCounts = {
      total: allYearApplicants.length,
      wave1: 0,
      wave2: 0,
      wave3: 0,
      unassigned: 0,
    };
    for (const a of allYearApplicants) {
      const w = normalizeRegistrationWave(a.registrationWave);
      if (w === 'Gelombang 1') waveCounts.wave1 += 1;
      else if (w === 'Gelombang 2') waveCounts.wave2 += 1;
      else if (w === 'Gelombang 3') waveCounts.wave3 += 1;
      else waveCounts.unassigned += 1;
    }

    const rawWaveFilter = (registrationWave || 'all').trim();
    const selectedWave =
      rawWaveFilter === REGISTRATION_WAVE_UNASSIGNED_KEY
        ? REGISTRATION_WAVE_UNASSIGNED_KEY
        : normalizeRegistrationWave(rawWaveFilter) || 'all';

    const matchesSelectedWave = (raw?: string | null) => {
      if (selectedWave === 'all') return true;
      const w = normalizeRegistrationWave(raw);
      if (selectedWave === REGISTRATION_WAVE_UNASSIGNED_KEY) return w === null;
      return w === selectedWave;
    };

    const yearApplicants = allYearApplicants.filter((a) =>
      matchesSelectedWave(a.registrationWave),
    );

    const totalApplicants = yearApplicants.length;
    const totalMale = yearApplicants.filter((a) => a.gender === 'Laki-laki').length;
    const totalFemale = yearApplicants.filter((a) => a.gender === 'Perempuan').length;
    const totalAccepted = yearApplicants.filter(
      (a) => a.currentStatus === 'Diterima',
    ).length;
    const totalNotAccepted = totalApplicants - totalAccepted;
    const totalUnverified = yearApplicants.filter(
      (a) => a.currentStatus === 'Menunggu Verifikasi',
    ).length;
    const totalIncompleteDocs = yearApplicants.filter(
      (a) => a.currentStatus === 'Berkas Belum Lengkap',
    ).length;

    // Online / Offline stats
    const onlineCount = yearApplicants.filter(
      (a) => a.registrationMode === 'Pendaftaran Online',
    ).length;
    const offlineCount = yearApplicants.filter(
      (a) => a.registrationMode === 'Pendaftaran Offline',
    ).length;
    const onlinePct =
      totalApplicants > 0 ? Math.round((onlineCount / totalApplicants) * 100) : 0;
    const offlinePct =
      totalApplicants > 0 ? Math.round((offlineCount / totalApplicants) * 100) : 0;

    // File return stats
    const filesReturnedCount = yearApplicants.filter(
      (a) => a.fileReturnStatus === 'Sudah kembali',
    ).length;
    const filesNotReturnedCount = yearApplicants.filter(
      (a) => a.fileReturnStatus === 'Belum kembali',
    ).length;
    const filesIncompleteCount = yearApplicants.filter(
      (a) => a.fileReturnStatus === 'Berkas belum lengkap',
    ).length;

    // Interview stats
    const interviewDoneCount = yearApplicants.filter(
      (a) => a.interviewStatus === 'Sudah wawancara',
    ).length;
    const interviewPendingCount = yearApplicants.filter(
      (a) => a.interviewStatus === 'Belum wawancara',
    ).length;
    const interviewScheduledCount = yearApplicants.filter(
      (a) =>
        a.interviewStatus === 'Dijadwalkan wawancara' ||
        a.interviewStatus === 'Wawancara dijadwalkan ulang',
    ).length;

    // Initial payment stats
    const paymentUndeterminedCount = yearApplicants.filter(
      (a) => !a.initialPaymentStatus || a.initialPaymentStatus === '-',
    ).length;
    const paymentDoneCount = yearApplicants.filter(
      (a) => a.initialPaymentStatus === 'Sudah melakukan pembayaran awal',
    ).length;
    const paymentNotDoneCount = yearApplicants.filter(
      (a) => a.initialPaymentStatus === 'Belum melakukan pembayaran awal',
    ).length;
    const paymentUnconfirmedCount = yearApplicants.filter(
      (a) => a.initialPaymentStatus === 'Pembayaran belum terkonfirmasi',
    ).length;

    // Monthly chart
    const monthBuckets = new Map<string, number>();
    for (const a of yearApplicants) {
      const ym = (a.registrationDate || '').slice(0, 7);
      if (ym.length === 7) {
        monthBuckets.set(ym, (monthBuckets.get(ym) ?? 0) + 1);
      }
    }
    const monthlyChart = Array.from(monthBuckets.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([ym, total]) => {
        const [yr, mo] = ym.split('-');
        return {
          monthKey: ym,
          label: `${MONTH_LABELS_ID[mo] || mo} ${yr}`,
          total,
        };
      });

    const genderChart = [
      { name: 'Laki-laki', value: totalMale },
      { name: 'Perempuan', value: totalFemale },
    ];

    const registrationModeChart = [
      { name: 'Pendaftaran Online', value: onlineCount },
      { name: 'Pendaftaran Offline', value: offlineCount },
    ];

    const schoolBuckets = new Map<string, number>();
    for (const a of yearApplicants) {
      const key = a.originSchoolName.trim() || 'Lainnya';
      schoolBuckets.set(key, (schoolBuckets.get(key) ?? 0) + 1);
    }
    const originSchoolChart = Array.from(schoolBuckets.entries())
      .map(([name, total]) => ({ name, total }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 25);

    const districtBuckets = new Map<string, number>();
    for (const a of yearApplicants) {
      const key = a.district.trim() || 'Lainnya';
      districtBuckets.set(key, (districtBuckets.get(key) ?? 0) + 1);
    }
    const districtChart = Array.from(districtBuckets.entries())
      .map(([name, total]) => ({ name, total }))
      .sort((a, b) => b.total - a.total);

    const allYears = await db
      .select()
      .from(academicYears)
      .orderBy(asc(academicYears.code));

    const allApplicantsBasic = await db
      .select({
        academicYearId: applicants.academicYearId,
        gender: applicants.gender,
        currentStatus: applicants.currentStatus,
        registrationWave: applicants.registrationWave,
      })
      .from(applicants);

    const crossYearChart = allYears.map((yr) => {
      const list = allApplicantsBasic.filter(
        (a) => a.academicYearId === yr.id && matchesSelectedWave(a.registrationWave),
      );
      return {
        yearCode: yr.code,
        total: list.length,
        accepted: list.filter((a) => a.currentStatus === 'Diterima').length,
        male: list.filter((a) => a.gender === 'Laki-laki').length,
        female: list.filter((a) => a.gender === 'Perempuan').length,
      };
    });

    const nisnCounts = new Map<string, number>();
    for (const a of yearApplicants) {
      nisnCounts.set(a.nisn, (nisnCounts.get(a.nisn) ?? 0) + 1);
    }
    const duplicateNisnCount = Array.from(nisnCounts.values()).filter(
      (c) => c > 1,
    ).length;

    const recentApplicants = [...yearApplicants]
      .sort((a, b) => b.id - a.id)
      .slice(0, 6)
      .map((a) => ({
        id: a.id,
        registrationNumber: a.registrationNumber,
        fullName: a.fullName,
        originSchoolName: a.originSchoolName,
        registrationDate: a.registrationDate,
        registrationMode: a.registrationMode,
        registrationWave: a.registrationWave,
        currentStatus: a.currentStatus,
        fileReturnStatus: a.fileReturnStatus,
        interviewStatus: a.interviewStatus,
        initialPaymentStatus: a.initialPaymentStatus,
        gender: a.gender,
      }));

    const [settingsRow, allPaymentRows, allTxRows] = await Promise.all([
      ensureSchoolSettings(),
      db.select().from(applicantPayments),
      db.select().from(applicantPaymentTransactions),
    ]);
    const feeConfig = resolveFeeConfig(settingsRow.feeConfig);
    const paymentMap = new Map(allPaymentRows.map((p) => [p.applicantId, p]));
    const txMap = new Map<number, typeof allTxRows>();
    for (const tx of allTxRows) {
      const list = txMap.get(tx.applicantId) || [];
      list.push(tx);
      txMap.set(tx.applicantId, list);
    }

    const applicantFinances = yearApplicants.map((a) => {
      const finance = computeApplicantFinance(
        a,
        paymentMap.get(a.id) || null,
        txMap.get(a.id) || [],
        feeConfig,
      );
      return {
        id: a.id,
        registrationNumber: a.registrationNumber,
        fullName: a.fullName,
        originSchoolName: a.originSchoolName,
        currentStatus: a.currentStatus,
        finance,
      };
    });

    const financeSummary = buildFinanceRecap(
      applicantFinances.map((x) => x.finance),
      feeConfig,
    );

    return {
      selectedYear: targetYear || null,
      selectedWave,
      waveCounts,
      kpi: {
        totalApplicants,
        totalMale,
        totalFemale,
        totalAccepted,
        totalNotAccepted,
        totalUnverified,
        totalIncompleteDocs,
        onlineCount,
        offlineCount,
        onlinePct,
        offlinePct,
        filesReturnedCount,
        filesNotReturnedCount,
        filesIncompleteCount,
        interviewDoneCount,
        interviewPendingCount,
        interviewScheduledCount,
        paymentDoneCount,
        paymentNotDoneCount,
        paymentUnconfirmedCount,
        paymentUndeterminedCount,
        duplicateNisnCount,
        quota: targetYear?.quota ?? 250,
      },
      monthlyChart,
      genderChart,
      registrationModeChart,
      originSchoolChart,
      districtChart,
      crossYearChart,
      recentApplicants,
      financeSummary,
      applicantFinances,
      feeConfig,
    };
  } catch (error) {
    throw sanitizeDbError('menghitung statistik dashboard', error);
  }
}

export async function getReportSummary(
  academicYearId?: number,
  startDate?: string,
  endDate?: string,
) {
  try {
    const years = await ensureInitialAcademicYear();
    const targetYear =
      years.find((y) => y.id === academicYearId) ||
      years.find((y) => y.isActive) ||
      years[0];

    const conditions = [];
    if (targetYear) {
      conditions.push(eq(applicants.academicYearId, targetYear.id));
    }
    if (startDate && startDate.trim()) {
      conditions.push(gte(applicants.registrationDate, startDate.trim()));
    }
    if (endDate && endDate.trim()) {
      conditions.push(lte(applicants.registrationDate, endDate.trim()));
    }

    const whereCond = conditions.length > 0 ? and(...conditions) : undefined;

    const fullList = await db
      .select({
        applicant: applicants,
        parent: parents,
      })
      .from(applicants)
      .leftJoin(parents, eq(parents.applicantId, applicants.id))
      .where(whereCond)
      .orderBy(asc(applicants.registrationNumber));

    const items = fullList.map((row) => ({
      ...row.applicant,
      religion: normalizeReligion(row.applicant.religion),
      fatherName: row.parent?.fatherName || '-',
      fatherPhone: row.parent?.fatherPhone || '-',
      fatherIncome: row.parent?.fatherIncome || '-',
      motherName: row.parent?.motherName || '-',
      motherPhone: row.parent?.motherPhone || '-',
      motherIncome: row.parent?.motherIncome || '-',
      guardianName: row.parent?.guardianName || '-',
      guardianPhone: row.parent?.guardianPhone || '-',
      parentAddress: row.parent?.parentAddress || row.applicant.address,
    }));

    const groupBy = (keyFn: (item: (typeof items)[number]) => string) => {
      const map = new Map<
        string,
        { label: string; total: number; male: number; female: number; accepted: number }
      >();
      for (const item of items) {
        const key = keyFn(item) || 'Tidak Diisi';
        const prev = map.get(key) || {
          label: key,
          total: 0,
          male: 0,
          female: 0,
          accepted: 0,
        };
        prev.total += 1;
        if (item.gender === 'Laki-laki') prev.male += 1;
        else prev.female += 1;
        if (item.currentStatus === 'Diterima') prev.accepted += 1;
        map.set(key, prev);
      }
      return Array.from(map.values()).sort((a, b) => b.total - a.total);
    };

    const allYears = await db
      .select()
      .from(academicYears)
      .orderBy(asc(academicYears.code));

    const allApplicantsRows = await db
      .select({
        academicYearId: applicants.academicYearId,
        gender: applicants.gender,
        currentStatus: applicants.currentStatus,
      })
      .from(applicants);

    const crossYearSummary = allYears.map((yr) => {
      const list = allApplicantsRows.filter((a) => a.academicYearId === yr.id);
      return {
        yearId: yr.id,
        yearCode: yr.code,
        yearName: yr.name,
        status: yr.status,
        quota: yr.quota,
        total: list.length,
        male: list.filter((a) => a.gender === 'Laki-laki').length,
        female: list.filter((a) => a.gender === 'Perempuan').length,
        accepted: list.filter((a) => a.currentStatus === 'Diterima').length,
        pending: list.filter(
          (a) =>
            a.currentStatus === 'Menunggu Verifikasi' ||
            a.currentStatus === 'Berkas Belum Lengkap',
        ).length,
      };
    });

    const monthlySummary = groupBy((i) => {
      const ym = (i.registrationDate || '').slice(0, 7);
      const [y, m] = ym.split('-');
      return m ? `${MONTH_LABELS_ID[m] || m} ${y}` : 'Tidak Diketahui';
    });

    const [settingsRow, allPaymentRows, allTxRows] = await Promise.all([
      ensureSchoolSettings(),
      db.select().from(applicantPayments),
      db.select().from(applicantPaymentTransactions),
    ]);
    const feeConfig = resolveFeeConfig(settingsRow.feeConfig);
    const paymentMap = new Map(allPaymentRows.map((p) => [p.applicantId, p]));
    const txMap = new Map<number, typeof allTxRows>();
    for (const tx of allTxRows) {
      const list = txMap.get(tx.applicantId) || [];
      list.push(tx);
      txMap.set(tx.applicantId, list);
    }

    const itemsWithFinance = items.map((item) => ({
      ...item,
      finance: computeApplicantFinance(
        item,
        paymentMap.get(item.id) || null,
        txMap.get(item.id) || [],
        feeConfig,
      ),
    }));

    const financeSummary = buildFinanceRecap(
      itemsWithFinance.map((i) => i.finance),
      feeConfig,
    );

    return {
      selectedYear: targetYear || null,
      items: itemsWithFinance,
      breakdowns: {
        byGender: groupBy((i) => i.gender),
        byOriginSchool: groupBy((i) => i.originSchoolName),
        byDistrict: groupBy((i) => i.district),
        byReligion: groupBy((i) => normalizeReligion(i.religion)),
        byPath: groupBy((i) => i.registrationPath),
        byStatus: groupBy((i) => i.currentStatus),
        byMonth: monthlySummary,
        byRegistrationMode: groupBy((i) => i.registrationMode),
        byFileReturnStatus: groupBy((i) => i.fileReturnStatus),
        byInterviewStatus: groupBy((i) => i.interviewStatus),
        byInitialPaymentStatus: groupBy((i) =>
          !i.initialPaymentStatus || i.initialPaymentStatus === '-'
            ? '- (Belum Ditentukan)'
            : i.initialPaymentStatus,
        ),
      },
      crossYearSummary,
      financeSummary,
      feeConfig,
    };
  } catch (error) {
    throw sanitizeDbError('menyusun data laporan dan rekapitulasi', error);
  }
}

export async function listUsers() {
  try {
    const rows = await db
      .select({
        id: users.id,
        uid: users.uid,
        username: users.username,
        email: users.email,
        role: users.role,
        isActive: users.isActive,
        permissions: users.permissions,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
        fullName: profiles.fullName,
        phone: profiles.phone,
        position: profiles.position,
      })
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .orderBy(asc(users.id));

    return rows.map((r) => ({
      ...r,
      permissions: resolveEffectivePermissions(r.role, r.permissions),
    }));
  } catch (error) {
    throw sanitizeDbError('memuat daftar pengguna', error);
  }
}

export async function createManagedUser(input: {
  username: string;
  email: string;
  password: string;
  role: string;
  fullName: string;
  phone?: string;
  position?: string;
  permissions?: UserPermissions;
}) {
  try {
    const cleanUsername = input.username.trim().toLowerCase();
    const cleanEmail = input.email.trim().toLowerCase();
    const uid = `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const perms = resolveEffectivePermissions(input.role, input.permissions);

    return await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(users)
        .values({
          uid,
          username: cleanUsername,
          email: cleanEmail,
          passwordHash: hashPassword(input.password),
          role: input.role,
          isActive: true,
          permissions: perms,
        })
        .returning();

      await tx.insert(profiles).values({
        userId: created.id,
        fullName: input.fullName.trim(),
        phone: input.phone?.trim() || null,
        position: input.position?.trim() || null,
        themePreference: 'light',
      });

      return created;
    });
  } catch (error) {
    throw sanitizeDbError('membuat akun pengguna baru', error);
  }
}

export async function updateManagedUser(
  id: number,
  input: {
    email?: string;
    role?: string;
    isActive?: boolean;
    password?: string;
    fullName?: string;
    phone?: string | null;
    position?: string | null;
    permissions?: UserPermissions;
  },
) {
  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(users)
        .where(eq(users.id, id))
        .limit(1);
      if (!existing) return null;

      const nextRole = input.role ?? existing.role;
      const nextPerms =
        input.permissions !== undefined
          ? resolveEffectivePermissions(nextRole, input.permissions)
          : input.role !== undefined
            ? getDefaultPermissions(nextRole)
            : existing.permissions;

      const [updated] = await tx
        .update(users)
        .set({
          ...(input.email !== undefined
            ? { email: input.email.trim().toLowerCase() }
            : {}),
          ...(input.role !== undefined ? { role: nextRole } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          ...(input.password && input.password.length >= 6
            ? { passwordHash: hashPassword(input.password) }
            : {}),
          permissions: nextPerms,
          updatedAt: new Date(),
        })
        .where(eq(users.id, id))
        .returning();

      if (
        input.fullName !== undefined ||
        input.phone !== undefined ||
        input.position !== undefined
      ) {
        await tx
          .insert(profiles)
          .values({
            userId: id,
            fullName: input.fullName?.trim() || existing.username,
            phone: input.phone ?? null,
            position: input.position ?? null,
          })
          .onConflictDoUpdate({
            target: profiles.userId,
            set: {
              ...(input.fullName !== undefined
                ? { fullName: input.fullName.trim() }
                : {}),
              ...(input.phone !== undefined ? { phone: input.phone } : {}),
              ...(input.position !== undefined ? { position: input.position } : {}),
              updatedAt: new Date(),
            },
          });
      }

      return updated;
    });
  } catch (error) {
    throw sanitizeDbError('memperbarui data pengguna', error);
  }
}

export { BackupValidationError, type RestoreValidationReport };

export async function exportFullBackup(options?: ExportBackupOptions) {
  try {
    return await runExportFullBackup(db, options);
  } catch (error) {
    throw sanitizeDbError('mengekspor backup database', error);
  }
}

export async function restoreFullBackup(
  backup: {
    schemaVersion?: string;
    integrity?: Record<string, unknown>;
    metadata?: {
      userProfiles?: Array<Record<string, unknown>>;
    };
    data?: {
      schoolSettings?: Array<Record<string, unknown>>;
      academicYears?: Array<Record<string, unknown>>;
      applicants?: Array<Record<string, unknown>>;
      parents?: Array<Record<string, unknown>>;
      applicantDocuments?: Array<Record<string, unknown>>;
      registrationStatus?: Array<Record<string, unknown>>;
      applicantPayments?: Array<Record<string, unknown>>;
      applicantPaymentTransactions?: Array<Record<string, unknown>>;
      tpaSettings?: Array<Record<string, unknown>>;
      applicantTpaScores?: Array<Record<string, unknown>>;
      tpaHistory?: Array<Record<string, unknown>>;
      tpaAnnouncements?: Array<Record<string, unknown>>;
      activityLogs?: Array<Record<string, unknown>>;
      users?: Array<Record<string, unknown>>;
    };
  } | Record<string, unknown>,
  userId: number,
  userName: string,
  options?: RestoreBackupOptions,
): Promise<RestoreValidationReport> {
  try {
    return await runRestoreFullBackup(db, backup, userId, userName, options);
  } catch (error) {
    if (error instanceof BackupValidationError) {
      throw error;
    }
    throw sanitizeDbError('memulihkan database dari backup', error);
  }
}

// ---------------------------------------------------------------------------
// TPA (Tes Potensi Akademik) Module Operations
// ---------------------------------------------------------------------------

async function ensureTpaSettingForYear(academicYearId: number) {
  const [existing] = await db
    .select()
    .from(tpaSettings)
    .where(eq(tpaSettings.academicYearId, academicYearId))
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(tpaSettings)
    .values({
      academicYearId,
      passingScore: DEFAULT_TPA_PASSING_SCORE,
      googleFormUrl: DEFAULT_TPA_GOOGLE_FORM_URL,
      googleSheetUrl: DEFAULT_TPA_GOOGLE_SHEET_URL,
      updatedByName: 'Sistem',
    })
    .onConflictDoNothing({ target: tpaSettings.academicYearId })
    .returning();

  if (created) return created;

  const [retry] = await db
    .select()
    .from(tpaSettings)
    .where(eq(tpaSettings.academicYearId, academicYearId))
    .limit(1);
  return (
    retry || {
      id: 0,
      academicYearId,
      passingScore: DEFAULT_TPA_PASSING_SCORE,
      googleFormUrl: DEFAULT_TPA_GOOGLE_FORM_URL,
      googleSheetUrl: DEFAULT_TPA_GOOGLE_SHEET_URL,
      gasWebhookUrl: null,
      tpaScheduleInfo: null,
      lastSyncedAt: null,
      lastSyncSummary: null,
      updatedByName: 'Sistem',
      updatedAt: new Date(),
    }
  );
}

function resolvePublicWebhookEndpointUrl(): string {
  const rawAppUrl = (process.env.APP_URL || '').trim();
  if (rawAppUrl) {
    try {
      const parsed = new URL(rawAppUrl);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return `${parsed.origin}/api/tpa/gas-webhook`;
      }
    } catch {
      // Ignore invalid APP_URL fallback
    }
  }
  return '/api/tpa/gas-webhook';
}

function buildIntegrationConfig(
  setting: Awaited<ReturnType<typeof ensureTpaSettingForYear>> | null,
): TpaIntegrationConfig {
  return {
    googleFormUrl: setting?.googleFormUrl?.trim() || DEFAULT_TPA_GOOGLE_FORM_URL,
    googleSheetUrl: setting?.googleSheetUrl?.trim() || DEFAULT_TPA_GOOGLE_SHEET_URL,
    gasWebhookUrl: setting?.gasWebhookUrl?.trim() || '',
    tpaScheduleInfo: setting?.tpaScheduleInfo?.trim() || '',
    lastSyncedAt: setting?.lastSyncedAt ? setting.lastSyncedAt.toISOString() : null,
    lastSyncSummary: setting?.lastSyncSummary ?? null,
    webhookConfigured: Boolean(process.env.TPA_SYNC_SECRET && process.env.TPA_SYNC_SECRET.trim()),
    publicWebhookUrl: resolvePublicWebhookEndpointUrl(),
  };
}

export async function getTpaWorkspace(academicYearId?: number) {
  try {
    const years = await ensureInitialAcademicYear();
    const targetYear =
      years.find((y) => y.id === academicYearId) ||
      years.find((y) => y.isActive) ||
      years[0] ||
      null;

    if (!targetYear) {
      return {
        selectedYear: null,
        passingScore: DEFAULT_TPA_PASSING_SCORE,
        thresholdUpdatedByName: null,
        thresholdUpdatedAt: null,
        integration: buildIntegrationConfig(null),
        participants: [],
        summary: {
          totalApplicants: 0,
          attendedCount: 0,
          notAttendedCount: 0,
          scoredCount: 0,
          acceptedCount: 0,
          notAcceptedCount: 0,
          pendingScoreCount: 0,
          highestScore: null,
          lowestScore: null,
          averageScore: null,
        },
        history: [],
        announcements: [],
      };
    }

    const settingRow = await ensureTpaSettingForYear(targetYear.id);
    const passingScore = settingRow.passingScore;

    const [applicantRows, scoreRows, historyRows, announcementRows] = await Promise.all([
      db
        .select({
          id: applicants.id,
          academicYearId: applicants.academicYearId,
          registrationNumber: applicants.registrationNumber,
          fullName: applicants.fullName,
          originSchoolName: applicants.originSchoolName,
          gender: applicants.gender,
          nisn: applicants.nisn,
          birthPlace: applicants.birthPlace,
          birthDate: applicants.birthDate,
          address: applicants.address,
          registrationPath: applicants.registrationPath,
          registrationWave: applicants.registrationWave,
          currentStatus: applicants.currentStatus,
          interviewStatus: applicants.interviewStatus,
          interviewDate: applicants.interviewDate,
          interviewTime: applicants.interviewTime,
          interviewNotes: applicants.interviewNotes,
        })
        .from(applicants)
        .where(eq(applicants.academicYearId, targetYear.id))
        .orderBy(asc(applicants.registrationNumber)),
      db.select().from(applicantTpaScores),
      db
        .select({
          id: tpaHistory.id,
          academicYearId: tpaHistory.academicYearId,
          applicantId: tpaHistory.applicantId,
          actionType: tpaHistory.actionType,
          previousValue: tpaHistory.previousValue,
          newValue: tpaHistory.newValue,
          reason: tpaHistory.reason,
          changedByName: tpaHistory.changedByName,
          createdAt: tpaHistory.createdAt,
          applicantName: applicants.fullName,
          registrationNumber: applicants.registrationNumber,
        })
        .from(tpaHistory)
        .leftJoin(applicants, eq(applicants.id, tpaHistory.applicantId))
        .where(eq(tpaHistory.academicYearId, targetYear.id))
        .orderBy(desc(tpaHistory.createdAt), desc(tpaHistory.id))
        .limit(200),
      db
        .select()
        .from(tpaAnnouncements)
        .orderBy(desc(tpaAnnouncements.createdAt), desc(tpaAnnouncements.id))
        .limit(100),
    ]);

    const scoreMap = new Map(scoreRows.map((s) => [s.applicantId, s]));

    const participants: TpaParticipantRow[] = applicantRows.map((appRow) => {
      const s = scoreMap.get(appRow.id);
      const score = s?.score ?? null;
      const hasAttended = s ? Boolean(s.hasAttended || score !== null) : false;
      const manualOverrideStatus =
        s?.manualOverrideStatus === 'DITERIMA' || s?.manualOverrideStatus === 'BELUM DITERIMA'
          ? s.manualOverrideStatus
          : null;
      const computed = computeTpaResultStatus(score, passingScore, manualOverrideStatus);

      return {
        applicantId: appRow.id,
        academicYearId: appRow.academicYearId,
        academicYearCode: targetYear.code,
        registrationNumber: appRow.registrationNumber,
        fullName: appRow.fullName,
        originSchoolName: appRow.originSchoolName,
        gender: appRow.gender,
        nisn: appRow.nisn,
        birthPlace: appRow.birthPlace,
        birthDate: appRow.birthDate,
        address: appRow.address,
        registrationPath: appRow.registrationPath,
        registrationWave: normalizeRegistrationWave(appRow.registrationWave),
        currentStatus: appRow.currentStatus,
        hasAttended,
        score,
        passingScore,
        autoResultStatus: computed.autoResultStatus,
        manualOverrideStatus,
        manualOverrideReason: s?.manualOverrideReason ?? null,
        resultStatus: computed.resultStatus,
        isManualOverride: computed.isManualOverride,
        notes: s?.notes ?? null,
        testDate: s?.testDate ?? null,
        submittedAt: s?.submittedAt ?? null,
        syncSource: s?.syncSource ?? null,
        rawScoreText: s?.rawScoreText ?? null,
        inputByName: s?.inputByName ?? null,
        updatedAt: s?.updatedAt ? s.updatedAt.toISOString() : null,
        interviewStatus: appRow.interviewStatus ?? null,
        interviewDate: appRow.interviewDate ?? null,
        interviewTime: appRow.interviewTime ?? null,
        interviewNotes: appRow.interviewNotes ?? null,
      };
    });

    const scoredValues = participants
      .map((p) => p.score)
      .filter((v): v is number => v !== null && v !== undefined);

    const attendedCount = participants.filter((p) => p.hasAttended).length;
    const summary: TpaSummaryStats = {
      totalApplicants: participants.length,
      attendedCount,
      notAttendedCount: participants.length - attendedCount,
      scoredCount: scoredValues.length,
      acceptedCount: participants.filter((p) => p.resultStatus === 'DITERIMA').length,
      notAcceptedCount: participants.filter((p) => p.resultStatus === 'BELUM DITERIMA').length,
      pendingScoreCount: participants.filter((p) => p.resultStatus === 'BELUM DIINPUT').length,
      highestScore: scoredValues.length > 0 ? Math.max(...scoredValues) : null,
      lowestScore: scoredValues.length > 0 ? Math.min(...scoredValues) : null,
      averageScore:
        scoredValues.length > 0
          ? Number(
              (scoredValues.reduce((acc, v) => acc + v, 0) / scoredValues.length).toFixed(2),
            )
          : null,
    };

    const applicantById = new Map(applicantRows.map((row) => [row.id, row]));

    const history: TpaHistoryItem[] = historyRows.map((h) => ({
      id: h.id,
      academicYearId: h.academicYearId,
      applicantId: h.applicantId,
      applicantName: h.applicantName ?? null,
      registrationNumber: h.registrationNumber ?? null,
      registrationWave:
        h.applicantId != null
          ? normalizeRegistrationWave(applicantById.get(h.applicantId)?.registrationWave)
          : null,
      actionType: h.actionType,
      previousValue: h.previousValue ?? null,
      newValue: h.newValue,
      reason: h.reason ?? null,
      changedByName: h.changedByName,
      createdAt: h.createdAt.toISOString(),
    }));

    const announcements = announcementRows.map((a) => {
      const sortMode: TpaAnnouncementSortMode =
        a.sortMode === 'REG_ASC' || a.sortMode === 'NAME_ASC' ? a.sortMode : 'RANK_ASC';
      const documentType: TpaDocumentType =
        a.documentType === 'INDIVIDUAL'
          ? 'INDIVIDUAL'
          : a.documentType === 'BERITA_ACARA'
            ? 'BERITA_ACARA'
            : 'KOLEKTIF';
      const rawItems = (Array.isArray(a.snapshotItems) ? a.snapshotItems : []).map((item) => {
        const liveApp = applicantById.get(item.applicantId);
        return {
          ...item,
          registrationWave: liveApp
            ? normalizeRegistrationWave(liveApp.registrationWave)
            : normalizeRegistrationWave(item.registrationWave),
          interviewStatus: liveApp ? liveApp.interviewStatus : (item.interviewStatus ?? null),
          interviewDate: liveApp ? (liveApp.interviewDate ?? null) : (item.interviewDate ?? null),
          interviewTime: liveApp ? (liveApp.interviewTime ?? null) : (item.interviewTime ?? null),
          interviewNotes: liveApp ? (liveApp.interviewNotes ?? null) : (item.interviewNotes ?? null),
        };
      });
      const decoded = decodeBeritaAcaraNotes(a.notes);
      return {
        id: a.id,
        announcementNumber: a.announcementNumber,
        announcementDate: a.announcementDate,
        academicYearId: a.academicYearId,
        academicYearCode: a.academicYearCode,
        announcementType: a.announcementType as TpaAnnouncementType,
        documentType,
        selectionMode: (a.selectionMode === 'COUNT' ? 'COUNT' : 'MANUAL') as TpaSelectionMode,
        showScores: a.showScores !== false,
        sortMode,
        participantCount: a.participantCount,
        passingScoreSnapshot: a.passingScoreSnapshot,
        principalName: a.principalName,
        principalNip: a.principalNip ?? null,
        notes: decoded.notes,
        beritaAcaraMeta:
          documentType === 'BERITA_ACARA'
            ? normalizeBeritaAcaraMeta(
                decoded.meta,
                a.academicYearCode,
                rawItems.length > 0,
              )
            : decoded.meta,
        snapshotItems: computeAnnouncementSnapshotWithRanks(rawItems, sortMode),
        createdByName: a.createdByName,
        createdAt: a.createdAt.toISOString(),
      };
    });

    return {
      selectedYear: {
        id: targetYear.id,
        code: targetYear.code,
        name: targetYear.name,
        isActive: targetYear.isActive,
      },
      passingScore,
      thresholdUpdatedByName: settingRow.updatedByName ?? null,
      thresholdUpdatedAt: settingRow.updatedAt ? settingRow.updatedAt.toISOString() : null,
      integration: buildIntegrationConfig(settingRow),
      participants,
      summary,
      history,
      announcements,
    };
  } catch (error) {
    throw sanitizeDbError('memuat data Tes Potensi Akademik (TPA)', error);
  }
}

export async function updateTpaThreshold(
  academicYearId: number,
  passingScore: number,
  reason: string | undefined,
  userId: number,
  userName: string,
) {
  try {
    const numeric = Math.round(Number(passingScore));
    if (!Number.isFinite(numeric) || numeric < 0 || numeric > 100) {
      throw new Error('Batas nilai kelulusan TPA harus berupa angka antara 0 sampai 100.');
    }

    const [yearRow] = await db
      .select()
      .from(academicYears)
      .where(eq(academicYears.id, academicYearId))
      .limit(1);
    if (!yearRow) {
      throw new Error('Tahun ajaran tidak ditemukan.');
    }

    const prevSetting = await ensureTpaSettingForYear(academicYearId);
    const prevScore = prevSetting.passingScore;

    await db.transaction(async (tx) => {
      await tx
        .insert(tpaSettings)
        .values({
          academicYearId,
          passingScore: numeric,
          updatedByName: userName,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: tpaSettings.academicYearId,
          set: {
            passingScore: numeric,
            updatedByName: userName,
            updatedAt: new Date(),
          },
        });

      await tx.insert(tpaHistory).values({
        academicYearId,
        applicantId: null,
        actionType: 'THRESHOLD_CHANGE',
        previousValue: String(prevScore),
        newValue: String(numeric),
        reason: reason?.trim() || `Batas kelulusan TA ${yearRow.code} diubah menjadi ${numeric}`,
        changedByName: userName,
      });
    });

    await logActivity({
      userId,
      userName,
      action: 'UPDATE_TPA_THRESHOLD',
      entityType: 'TPA',
      entityId: academicYearId,
      description: `${userName} mengubah batas nilai kelulusan TPA TA ${yearRow.code} dari ${prevScore} menjadi ${numeric}.`,
    });

    return await getTpaWorkspace(academicYearId);
  } catch (error) {
    if (error instanceof Error && (error.message.includes('Batas nilai') || error.message.includes('Tahun ajaran'))) {
      throw error;
    }
    throw sanitizeDbError('memperbarui batas kelulusan TPA', error);
  }
}

export async function upsertTpaScoresBulk(
  entries: Array<{
    applicantId: number;
    score: number | null;
    hasAttended?: boolean;
    notes?: string | null;
    testDate?: string | null;
  }>,
  userId: number,
  userName: string,
  academicYearId?: number,
) {
  try {
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new Error('Tidak ada data nilai TPA yang dikirimkan.');
    }

    const normalizedEntries = entries.map((entry) => {
      const applicantId = Number(entry.applicantId);
      if (!Number.isInteger(applicantId) || applicantId <= 0) {
        throw new Error('ID peserta TPA tidak valid.');
      }

      let score: number | null = null;
      if (entry.score !== null && entry.score !== undefined && String(entry.score).trim() !== '') {
        const parsed = Number(entry.score);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
          throw new Error('Nilai TPA harus berada dalam rentang 0 sampai 100.');
        }
        score = Math.round(parsed);
      }

      const hasAttended = score !== null ? true : Boolean(entry.hasAttended);
      return {
        applicantId,
        score,
        hasAttended,
        notes: entry.notes?.trim() || null,
        testDate: entry.testDate?.trim() || null,
      };
    });

    const ids = normalizedEntries.map((e) => e.applicantId);
    const appRows = await db
      .select({
        id: applicants.id,
        academicYearId: applicants.academicYearId,
        fullName: applicants.fullName,
        registrationNumber: applicants.registrationNumber,
      })
      .from(applicants)
      .where(inArray(applicants.id, ids));

    const appMap = new Map(appRows.map((a) => [a.id, a]));
    for (const entry of normalizedEntries) {
      if (!appMap.has(entry.applicantId)) {
        throw new Error(`Peserta dengan ID ${entry.applicantId} tidak ditemukan.`);
      }
    }

    const existingScoreRows = await db
      .select()
      .from(applicantTpaScores)
      .where(inArray(applicantTpaScores.applicantId, ids));
    const existingMap = new Map(existingScoreRows.map((s) => [s.applicantId, s]));

    let resolvedYearId = academicYearId;
    if (!resolvedYearId && appRows[0]) {
      resolvedYearId = appRows[0].academicYearId;
    }

    let updatedCount = 0;
    await db.transaction(async (tx) => {
      for (const entry of normalizedEntries) {
        const appRow = appMap.get(entry.applicantId)!;
        const prev = existingMap.get(entry.applicantId);

        const prevLabel = prev
          ? `${prev.score ?? 'Belum Diinput'} (${prev.hasAttended ? 'Mengikuti' : 'Belum'})`
          : 'Belum Diinput';
        const nextLabel = `${entry.score ?? 'Belum Diinput'} (${entry.hasAttended ? 'Mengikuti' : 'Belum'})`;

        const changed =
          !prev ||
          prev.score !== entry.score ||
          prev.hasAttended !== entry.hasAttended ||
          (prev.notes || null) !== entry.notes ||
          (prev.testDate || null) !== entry.testDate;

        if (!changed) continue;
        updatedCount += 1;

        await tx
          .insert(applicantTpaScores)
          .values({
            applicantId: entry.applicantId,
            score: entry.score,
            hasAttended: entry.hasAttended,
            notes: entry.notes,
            testDate: entry.testDate,
            inputByUserId: userId,
            inputByName: userName,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: applicantTpaScores.applicantId,
            set: {
              score: entry.score,
              hasAttended: entry.hasAttended,
              notes: entry.notes,
              testDate: entry.testDate,
              inputByUserId: userId,
              inputByName: userName,
              updatedAt: new Date(),
            },
          });

        if (prevLabel !== nextLabel) {
          await tx.insert(tpaHistory).values({
            academicYearId: appRow.academicYearId,
            applicantId: entry.applicantId,
            actionType: 'SCORE_UPDATE',
            previousValue: prevLabel,
            newValue: nextLabel,
            reason: entry.notes || `Input / pembaruan nilai TPA ${appRow.fullName}`,
            changedByName: userName,
          });
        }
      }
    });

    if (updatedCount > 0) {
      await logActivity({
        userId,
        userName,
        action: 'UPDATE_TPA_SCORES',
        entityType: 'TPA',
        entityId: resolvedYearId ?? null,
        description: `${userName} menyimpan/memperbarui nilai TPA untuk ${updatedCount} peserta.`,
      });
    }

    return await getTpaWorkspace(resolvedYearId);
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Nilai TPA') ||
        error.message.includes('Peserta') ||
        error.message.includes('Tidak ada data'))
    ) {
      throw error;
    }
    throw sanitizeDbError('menyimpan nilai TPA peserta', error);
  }
}

export async function overrideTpaApplicantStatus(
  applicantId: number,
  manualOverrideStatus: 'DITERIMA' | 'BELUM DITERIMA' | null,
  reason: string | undefined,
  userId: number,
  userName: string,
) {
  try {
    const [appRow] = await db
      .select()
      .from(applicants)
      .where(eq(applicants.id, applicantId))
      .limit(1);
    if (!appRow) return null;

    if (
      manualOverrideStatus !== null &&
      manualOverrideStatus !== 'DITERIMA' &&
      manualOverrideStatus !== 'BELUM DITERIMA'
    ) {
      throw new Error('Status penetapan manual TPA tidak valid.');
    }

    const cleanReason = reason?.trim() || '';
    if (manualOverrideStatus !== null && cleanReason.length < 3) {
      throw new Error('Alasan penetapan status manual wajib diisi (min. 3 karakter).');
    }

    const setting = await ensureTpaSettingForYear(appRow.academicYearId);
    const [existing] = await db
      .select()
      .from(applicantTpaScores)
      .where(eq(applicantTpaScores.applicantId, applicantId))
      .limit(1);

    const prevComputed = computeTpaResultStatus(
      existing?.score ?? null,
      setting.passingScore,
      existing?.manualOverrideStatus ?? null,
    );
    const nextComputed = computeTpaResultStatus(
      existing?.score ?? null,
      setting.passingScore,
      manualOverrideStatus,
    );

    await db.transaction(async (tx) => {
      await tx
        .insert(applicantTpaScores)
        .values({
          applicantId,
          score: existing?.score ?? null,
          hasAttended: existing?.hasAttended ?? false,
          notes: existing?.notes ?? null,
          testDate: existing?.testDate ?? null,
          inputByUserId: existing?.inputByUserId ?? userId,
          inputByName: existing?.inputByName ?? userName,
          manualOverrideStatus,
          manualOverrideReason: manualOverrideStatus ? cleanReason : null,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: applicantTpaScores.applicantId,
          set: {
            manualOverrideStatus,
            manualOverrideReason: manualOverrideStatus ? cleanReason : null,
            updatedAt: new Date(),
          },
        });

      await tx.insert(tpaHistory).values({
        academicYearId: appRow.academicYearId,
        applicantId,
        actionType: 'MANUAL_STATUS',
        previousValue: prevComputed.resultStatus,
        newValue: manualOverrideStatus
          ? `${nextComputed.resultStatus} (Manual)`
          : `${nextComputed.resultStatus} (Otomatis)`,
        reason:
          cleanReason ||
          'Dikembalikan ke perhitungan otomatis berdasarkan batas nilai kelulusan.',
        changedByName: userName,
      });
    });

    await logActivity({
      userId,
      userName,
      action: 'OVERRIDE_TPA_STATUS',
      entityType: 'APPLICANT',
      entityId: applicantId,
      description: `${userName} menetapkan status hasil TPA ${appRow.fullName} (${appRow.registrationNumber}) menjadi ${manualOverrideStatus ? `${manualOverrideStatus} (Manual)` : 'Otomatis'}.`,
    });

    return await getTpaWorkspace(appRow.academicYearId);
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Alasan') || error.message.includes('Status penetapan'))
    ) {
      throw error;
    }
    throw sanitizeDbError('memperbarui penetapan status TPA', error);
  }
}

export async function createTpaAnnouncement(
  input: {
    academicYearId: number;
    academicYearCode?: string;
    announcementNumber?: string;
    announcementDate?: string;
    announcementType: TpaAnnouncementType;
    documentType?: TpaDocumentType;
    selectionMode: TpaSelectionMode;
    showScores?: boolean;
    sortMode?: TpaAnnouncementSortMode;
    applicantIds: number[];
    notes?: string | null;
    beritaAcaraMeta?: Partial<BeritaAcaraSavedMeta> | null;
  },
  userId: number,
  userName: string,
) {
  try {
    const isBeritaAcaraRequest = input.documentType === 'BERITA_ACARA';
    const cleanApplicantIds = Array.isArray(input.applicantIds)
      ? input.applicantIds.filter((id) => Number.isInteger(id) && id > 0)
      : [];

    if (!isBeritaAcaraRequest && cleanApplicantIds.length === 0) {
      throw new Error('Pilih minimal satu peserta sebelum membuat pengumuman TPA.');
    }
    if (!['DITERIMA', 'BELUM_DITERIMA', 'SEMUA'].includes(input.announcementType)) {
      throw new Error('Jenis pengumuman TPA tidak valid.');
    }

    const sortMode: TpaAnnouncementSortMode =
      input.sortMode === 'REG_ASC' || input.sortMode === 'NAME_ASC'
        ? input.sortMode
        : 'RANK_ASC';
    const showScores = input.showScores !== false;

    const [yearRow] = await db
      .select()
      .from(academicYears)
      .where(eq(academicYears.id, input.academicYearId))
      .limit(1);
    if (!yearRow) {
      throw new Error('Tahun ajaran tidak ditemukan.');
    }

    const resolvedYearCode =
      typeof input.academicYearCode === 'string' && input.academicYearCode.trim()
        ? input.academicYearCode.trim().slice(0, 32)
        : yearRow.code;

    const [settingsRow, tpaSetting, selectedApps, scoreRows, existingAnnouncements] =
      await Promise.all([
        ensureSchoolSettings(),
        ensureTpaSettingForYear(yearRow.id),
        cleanApplicantIds.length > 0
          ? db
              .select()
              .from(applicants)
              .where(inArray(applicants.id, cleanApplicantIds))
          : Promise.resolve([]),
        cleanApplicantIds.length > 0
          ? db
              .select()
              .from(applicantTpaScores)
              .where(inArray(applicantTpaScores.applicantId, cleanApplicantIds))
          : Promise.resolve([]),
        db
          .select({ announcementNumber: tpaAnnouncements.announcementNumber })
          .from(tpaAnnouncements),
      ]);

    const appMap = new Map(selectedApps.map((a) => [a.id, a]));
    const scoreMap = new Map(scoreRows.map((s) => [s.applicantId, s]));

    const rawSnapshotItems: TpaAnnouncementSnapshotItem[] = [];
    const seen = new Set<number>();
    for (const id of cleanApplicantIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      const appRow = appMap.get(id);
      if (!appRow) continue;
      const sc = scoreMap.get(id);
      const computed = computeTpaResultStatus(
        sc?.score ?? null,
        tpaSetting.passingScore,
        sc?.manualOverrideStatus ?? null,
      );
      const finalLabel =
        input.announcementType === 'DITERIMA'
          ? 'DITERIMA'
          : input.announcementType === 'BELUM_DITERIMA'
            ? 'BELUM DITERIMA'
            : computed.resultStatus;

      rawSnapshotItems.push({
        applicantId: appRow.id,
        registrationNumber: appRow.registrationNumber,
        fullName: appRow.fullName,
        originSchoolName: appRow.originSchoolName,
        gender: appRow.gender,
        nisn: appRow.nisn,
        birthPlace: appRow.birthPlace,
        birthDate: appRow.birthDate,
        address: appRow.address,
        registrationPath: appRow.registrationPath,
        registrationWave: normalizeRegistrationWave(appRow.registrationWave),
        score: sc?.score ?? null,
        passingScore: tpaSetting.passingScore,
        resultStatus: finalLabel,
        isManualOverride: computed.isManualOverride,
        interviewStatus: appRow.interviewStatus ?? null,
        interviewDate: appRow.interviewDate ?? null,
        interviewTime: appRow.interviewTime ?? null,
        interviewNotes: appRow.interviewNotes ?? null,
      });
    }

    if (!isBeritaAcaraRequest && rawSnapshotItems.length === 0) {
      throw new Error('Tidak ada peserta valid yang dipilih untuk pengumuman.');
    }

    const documentType: TpaDocumentType =
      input.documentType === 'INDIVIDUAL' ||
      input.documentType === 'KOLEKTIF' ||
      input.documentType === 'BERITA_ACARA'
        ? input.documentType
        : rawSnapshotItems.length === 1
          ? 'INDIVIDUAL'
          : 'KOLEKTIF';

    // Compute competition ranks ("1, 2, 2, 4") across the selected participants and sort by sortMode
    const snapshotItems = computeAnnouncementSnapshotWithRanks(rawSnapshotItems, sortMode);

    const existingNumSet = new Set(existingAnnouncements.map((a) => a.announcementNumber));
    const announcementDate = input.announcementDate?.trim() || new Date().toISOString().slice(0, 10);
    const yearDigit = announcementDate.slice(0, 4) || String(new Date().getFullYear());
    let announcementNumber = input.announcementNumber?.trim() || '';
    const numberPrefix =
      documentType === 'BERITA_ACARA' ? '421.2/BA-SPMB' : '421.2/SPMB-TPA';

    if (!announcementNumber) {
      let seq = existingAnnouncements.length + 1;
      announcementNumber = `${numberPrefix}/${yearDigit}/${String(seq).padStart(3, '0')}`;
      while (existingNumSet.has(announcementNumber)) {
        seq += 1;
        announcementNumber = `${numberPrefix}/${yearDigit}/${String(seq).padStart(3, '0')}`;
      }
    } else if (existingNumSet.has(announcementNumber)) {
      throw new Error(`Nomor pengumuman "${announcementNumber}" sudah pernah digunakan.`);
    }

    const rawNip = settingsRow.principalNip?.trim();
    const principalNip = rawNip && rawNip !== '-' ? rawNip : null;

    const normalizedBaMeta =
      documentType === 'BERITA_ACARA'
        ? normalizeBeritaAcaraMeta(
            input.beritaAcaraMeta,
            resolvedYearCode,
            snapshotItems.length > 0,
          )
        : null;
    const storedNotes =
      documentType === 'BERITA_ACARA'
        ? encodeBeritaAcaraNotes(input.notes, normalizedBaMeta)
        : input.notes?.trim() || null;

    const [created] = await db
      .insert(tpaAnnouncements)
      .values({
        announcementNumber,
        announcementDate,
        academicYearId: yearRow.id,
        academicYearCode: resolvedYearCode,
        announcementType: input.announcementType,
        documentType,
        selectionMode: input.selectionMode === 'COUNT' ? 'COUNT' : 'MANUAL',
        showScores,
        sortMode,
        participantCount: snapshotItems.length,
        passingScoreSnapshot: tpaSetting.passingScore,
        principalName: settingsRow.principalName?.trim() || 'Kepala SMP Xaverius Metro',
        principalNip,
        notes: storedNotes,
        snapshotItems,
        createdByName: userName,
      })
      .returning();

    await logActivity({
      userId,
      userName,
      action: 'CREATE_TPA_ANNOUNCEMENT',
      entityType: 'TPA_ANNOUNCEMENT',
      entityId: created.id,
      description: `${userName} menerbitkan ${
        documentType === 'INDIVIDUAL'
          ? 'Surat Pengumuman Individual TPA'
          : documentType === 'BERITA_ACARA'
            ? 'Berita Acara SPMB'
            : 'Pengumuman Kolektif TPA'
      } ${created.announcementNumber} (${created.participantCount} peserta, ${created.announcementType}, ${showScores ? 'Nilai Ditampilkan' : 'Nilai Disembunyikan'}, TA ${created.academicYearCode}).`,
    });

    const decodedCreated = decodeBeritaAcaraNotes(created.notes);

    return {
      announcement: {
        ...created,
        announcementType: created.announcementType as TpaAnnouncementType,
        documentType: (created.documentType === 'INDIVIDUAL'
          ? 'INDIVIDUAL'
          : created.documentType === 'BERITA_ACARA'
            ? 'BERITA_ACARA'
            : 'KOLEKTIF') as TpaDocumentType,
        selectionMode: created.selectionMode as TpaSelectionMode,
        showScores: created.showScores !== false,
        sortMode: (created.sortMode === 'REG_ASC' || created.sortMode === 'NAME_ASC'
          ? created.sortMode
          : 'RANK_ASC') as TpaAnnouncementSortMode,
        notes: decodedCreated.notes,
        beritaAcaraMeta: normalizedBaMeta ?? decodedCreated.meta,
        createdAt: created.createdAt.toISOString(),
      },
      workspace: await getTpaWorkspace(yearRow.id),
    };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Pilih minimal') ||
        error.message.includes('Nomor pengumuman') ||
        error.message.includes('Jenis pengumuman') ||
        error.message.includes('Tahun ajaran') ||
        error.message.includes('Tidak ada peserta'))
    ) {
      throw error;
    }
    throw sanitizeDbError('menyimpan pengumuman hasil TPA', error);
  }
}

export async function deleteTpaAnnouncement(id: number, userId: number, userName: string) {
  try {
    const [existing] = await db
      .select()
      .from(tpaAnnouncements)
      .where(eq(tpaAnnouncements.id, id))
      .limit(1);
    if (!existing) return null;

    await db.delete(tpaAnnouncements).where(eq(tpaAnnouncements.id, id));

    await logActivity({
      userId,
      userName,
      action: 'DELETE_TPA_ANNOUNCEMENT',
      entityType: 'TPA_ANNOUNCEMENT',
      entityId: id,
      description: `${userName} menghapus riwayat pengumuman TPA ${existing.announcementNumber}.`,
    });

    return existing;
  } catch (error) {
    throw sanitizeDbError('menghapus riwayat pengumuman TPA', error);
  }
}

// ---------------------------------------------------------------------------
// Google Form & Google Sheets TPA Integration Helpers
// ---------------------------------------------------------------------------

function normalizeMatchText(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeSchoolText(value: unknown): string {
  return normalizeMatchText(value)
    .replace(/\bsd negeri\b/g, 'sdn')
    .replace(/\bsd n\b/g, 'sdn')
    .replace(/\bsdk\b/g, 'sd katolik')
    .replace(/\bsekolah dasar\b/g, 'sd')
    .replace(/\s+/g, ' ')
    .trim();
}

export function validateSafeGoogleIntegrationUrl(
  rawUrl: string | null | undefined,
  allowedHosts: string[],
  fieldLabel: string,
): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${fieldLabel} tidak valid. Gunakan tautan https:// yang benar.`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`${fieldLabel} wajib menggunakan protokol https://.`);
  }
  const host = parsed.hostname.toLowerCase();
  if (!allowedHosts.includes(host)) {
    throw new Error(
      `${fieldLabel} harus mengarah ke domain resmi Google (${allowedHosts.join(' / ')}).`,
    );
  }
  return parsed.toString();
}

function buildCanonicalGoogleSheetCsvUrl(sheetUrl: string): string {
  const validated = validateSafeGoogleIntegrationUrl(
    sheetUrl,
    ['docs.google.com'],
    'URL Google Sheets TPA',
  );
  if (!validated) {
    throw new Error('URL Google Sheets TPA belum dikonfigurasi.');
  }
  const parsed = new URL(validated);
  const idMatch = parsed.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (!idMatch) {
    throw new Error('ID Google Spreadsheet tidak ditemukan pada URL tersebut.');
  }
  const sheetId = idMatch[1];
  const gidFromQuery = parsed.searchParams.get('gid');
  const gidFromHash = parsed.hash.match(/gid=(\d+)/)?.[1];
  const gid = gidFromQuery || gidFromHash;
  const csvUrl = new URL(`https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq`);
  csvUrl.searchParams.set('tqx', 'out:csv');
  if (gid && /^\d+$/.test(gid)) {
    csvUrl.searchParams.set('gid', gid);
  }
  return csvUrl.toString();
}

function buildPrefilledGoogleFormUrl(
  configuredUrl: string | null | undefined,
  fullName: string,
  originSchoolName: string,
): { baseUrl: string; launchUrl: string } {
  const raw = (configuredUrl || '').trim() || DEFAULT_TPA_GOOGLE_FORM_URL;
  let baseForPrefill = DEFAULT_TPA_GOOGLE_FORM_LONG_URL;
  try {
    const parsed = new URL(raw);
    if (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'docs.google.com' &&
      parsed.pathname.includes('/forms/')
    ) {
      baseForPrefill = raw;
    }
  } catch {
    baseForPrefill = DEFAULT_TPA_GOOGLE_FORM_LONG_URL;
  }

  const target = new URL(baseForPrefill);
  target.searchParams.set('usp', 'pp_url');
  target.searchParams.set('entry.1760335834', fullName);
  target.searchParams.set('entry.864292730', originSchoolName);
  return {
    baseUrl: raw,
    launchUrl: target.toString(),
  };
}

export function parseCsvMatrix(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  const cleanText = csvText.replace(/^\uFEFF/, '');
  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleanText[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (cleanText[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export function parseGoogleSheetScore(rawValue: unknown): number | null {
  const raw = String(rawValue ?? '').trim();
  if (!raw) return null;

  const ratioMatch = raw.match(/(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)/);
  if (ratioMatch) {
    const num = Number.parseFloat(ratioMatch[1].replace(',', '.'));
    const den = Number.parseFloat(ratioMatch[2].replace(',', '.'));
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      const scaled = Math.round((num / den) * 100);
      return Math.min(100, Math.max(0, scaled));
    }
  }

  const numMatch = raw.match(/^(\d+(?:[.,]\d+)?)$/);
  if (numMatch) {
    const val = Number.parseFloat(numMatch[1].replace(',', '.'));
    if (Number.isFinite(val)) {
      return Math.min(100, Math.max(0, Math.round(val)));
    }
  }
  return null;
}

function extractTestDateFromTimestamp(timestamp: string | null | undefined): string | null {
  const clean = (timestamp || '').trim();
  if (!clean) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(clean)) {
    return clean.slice(0, 10);
  }
  const slashMatch = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (slashMatch) {
    const a = Number.parseInt(slashMatch[1], 10);
    const b = Number.parseInt(slashMatch[2], 10);
    const year = slashMatch[3];
    // Google Forms ID locale typically M/D/YYYY or D/M/YYYY
    const month = a > 12 ? b : a;
    const day = a > 12 ? a : b;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  const parsed = new Date(clean);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return null;
}

export interface IncomingTpaSyncRecord {
  rowNumber?: number;
  timestamp?: string | null;
  registrationNumber?: string | null;
  fullName?: string | null;
  originSchoolName?: string | null;
  token?: string | null;
  rawScore?: string | number | null;
  email?: string | null;
}

export async function updateTpaIntegrationSettings(
  input: {
    academicYearId: number;
    googleFormUrl?: string | null;
    googleSheetUrl?: string | null;
    gasWebhookUrl?: string | null;
    tpaScheduleInfo?: string | null;
  },
  userId: number,
  userName: string,
) {
  try {
    const [yearRow] = await db
      .select()
      .from(academicYears)
      .where(eq(academicYears.id, input.academicYearId))
      .limit(1);
    if (!yearRow) {
      throw new Error('Tahun ajaran tidak ditemukan.');
    }

    const googleFormUrl =
      validateSafeGoogleIntegrationUrl(
        input.googleFormUrl,
        ['forms.gle', 'docs.google.com'],
        'URL Google Form TPA',
      ) || DEFAULT_TPA_GOOGLE_FORM_URL;
    const googleSheetUrl =
      validateSafeGoogleIntegrationUrl(
        input.googleSheetUrl,
        ['docs.google.com'],
        'URL Google Sheets TPA',
      ) || DEFAULT_TPA_GOOGLE_SHEET_URL;
    const gasWebhookUrl = validateSafeGoogleIntegrationUrl(
      input.gasWebhookUrl,
      ['script.google.com', 'script.googleusercontent.com'],
      'URL Webhook Google Apps Script',
    );
    const tpaScheduleInfo = input.tpaScheduleInfo?.trim().slice(0, 500) || null;

    await ensureTpaSettingForYear(yearRow.id);

    await db
      .update(tpaSettings)
      .set({
        googleFormUrl,
        googleSheetUrl,
        gasWebhookUrl,
        tpaScheduleInfo,
        updatedByName: userName,
        updatedAt: new Date(),
      })
      .where(eq(tpaSettings.academicYearId, yearRow.id));

    await logActivity({
      userId,
      userName,
      action: 'UPDATE_TPA_INTEGRATION',
      entityType: 'TPA',
      entityId: yearRow.id,
      description: `${userName} memperbarui konfigurasi integrasi Google Form & Google Sheets TPA (TA ${yearRow.code}).`,
    });

    return await getTpaWorkspace(yearRow.id);
  } catch (error) {
    if (error instanceof Error && (error.message.includes('URL') || error.message.includes('Tahun ajaran'))) {
      throw error;
    }
    throw sanitizeDbError('menyimpan konfigurasi integrasi TPA', error);
  }
}

export async function lookupPublicTpaApplicant(
  registrationNumberInput: string,
): Promise<PublicTpaLookupResponse | null> {
  try {
    const cleanReg = registrationNumberInput.trim().toUpperCase();
    if (!cleanReg || cleanReg.length > 64) return null;

    const [row] = await db
      .select({
        applicant: applicants,
        year: academicYears,
      })
      .from(applicants)
      .innerJoin(academicYears, eq(academicYears.id, applicants.academicYearId))
      .where(ilike(applicants.registrationNumber, cleanReg))
      .limit(1);

    if (!row) return null;

    const [settingRow, scoreRows] = await Promise.all([
      ensureTpaSettingForYear(row.applicant.academicYearId),
      db
        .select()
        .from(applicantTpaScores)
        .where(eq(applicantTpaScores.applicantId, row.applicant.id))
        .limit(1),
    ]);

    const scoreRow = scoreRows[0];
    const hasScore = scoreRow?.score !== null && scoreRow?.score !== undefined;
    const hasAttended = Boolean(scoreRow?.hasAttended || hasScore);

    const formUrls = buildPrefilledGoogleFormUrl(
      settingRow.googleFormUrl,
      row.applicant.fullName,
      row.applicant.originSchoolName,
    );

    return {
      applicant: {
        registrationNumber: row.applicant.registrationNumber,
        fullName: row.applicant.fullName,
        originSchoolName: row.applicant.originSchoolName,
        academicYearCode: row.year.code,
        academicYearName: row.year.name,
        registrationPath: row.applicant.registrationPath,
      },
      tpaStatus: {
        hasAttended,
        hasScore,
        testDate: scoreRow?.testDate ?? null,
        submittedAt: scoreRow?.submittedAt ?? null,
        scheduleInfo: settingRow.tpaScheduleInfo ?? null,
      },
      examLaunchUrl: formUrls.launchUrl,
      googleFormBaseUrl: formUrls.baseUrl,
    };
  } catch (error) {
    throw sanitizeDbError('memeriksa nomor pendaftaran peserta TPA', error);
  }
}

function normalizeNisnValue(value: string | null | undefined): string {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return '';
  const digitsOnly = trimmed.replace(/\D/g, '');
  return digitsOnly.length > 0 ? digitsOnly : trimmed.replace(/\s+/g, '').toLowerCase();
}

function verifyNisnMatch(storedNisn: string | null | undefined, inputNisn: string): boolean {
  const storedNorm = normalizeNisnValue(storedNisn);
  const inputNorm = normalizeNisnValue(inputNisn);
  if (!storedNorm || !inputNorm) return false;
  const storedDigest = crypto.createHash('sha256').update(storedNorm, 'utf8').digest();
  const inputDigest = crypto.createHash('sha256').update(inputNorm, 'utf8').digest();
  return crypto.timingSafeEqual(storedDigest, inputDigest);
}

interface VerifiedPublicApplicantRow {
  applicant: {
    id: number;
    academicYearId: number;
    registrationNumber: string;
    fullName: string;
    originSchoolName: string;
    gender: string | null;
    nisn: string | null;
    birthPlace: string | null;
    birthDate: string | null;
    registrationPath: string;
    registrationWave: string | null;
    currentStatus: string;
    fileReturnStatus: string;
    interviewStatus: string;
    interviewDate: string | null;
    interviewTime: string | null;
    interviewNotes: string | null;
  };
  year: {
    id: number;
    code: string;
    name: string;
  };
}

async function findVerifiedPublicApplicant(
  registrationNumberInput: string,
): Promise<
  | { status: 'NOT_FOUND' }
  | { status: 'OK'; row: VerifiedPublicApplicantRow }
> {
  const cleanReg = registrationNumberInput.trim().toUpperCase();
  if (!cleanReg || cleanReg.length > 64) {
    return { status: 'NOT_FOUND' };
  }

  const [row] = await db
    .select({
      applicant: {
        id: applicants.id,
        academicYearId: applicants.academicYearId,
        registrationNumber: applicants.registrationNumber,
        fullName: applicants.fullName,
        originSchoolName: applicants.originSchoolName,
        gender: applicants.gender,
        nisn: applicants.nisn,
        birthPlace: applicants.birthPlace,
        birthDate: applicants.birthDate,
        registrationPath: applicants.registrationPath,
        registrationWave: applicants.registrationWave,
        currentStatus: applicants.currentStatus,
        fileReturnStatus: applicants.fileReturnStatus,
        interviewStatus: applicants.interviewStatus,
        interviewDate: applicants.interviewDate,
        interviewTime: applicants.interviewTime,
        interviewNotes: applicants.interviewNotes,
      },
      year: {
        id: academicYears.id,
        code: academicYears.code,
        name: academicYears.name,
      },
    })
    .from(applicants)
    .innerJoin(academicYears, eq(academicYears.id, applicants.academicYearId))
    .where(ilike(applicants.registrationNumber, cleanReg))
    .limit(1);

  if (!row) {
    return { status: 'NOT_FOUND' };
  }

  return { status: 'OK', row };
}

async function findLatestPublishedAnnouncementForApplicant(
  academicYearId: number,
  applicantId: number,
): Promise<{
  announcement: typeof tpaAnnouncements.$inferSelect;
  rankedItem: TpaAnnouncementSnapshotItem;
} | null> {
  const announcements = await db
    .select()
    .from(tpaAnnouncements)
    .where(
      and(
        eq(tpaAnnouncements.academicYearId, academicYearId),
        ne(tpaAnnouncements.documentType, 'BERITA_ACARA'),
      ),
    )
    .orderBy(desc(tpaAnnouncements.createdAt), desc(tpaAnnouncements.id))
    .limit(200);

  for (const ann of announcements) {
    const rawItems = Array.isArray(ann.snapshotItems) ? ann.snapshotItems : [];
    if (!rawItems.some((item) => item && item.applicantId === applicantId)) {
      continue;
    }
    const ranked = computeAnnouncementSnapshotWithRanks(
      rawItems,
      (ann.sortMode as TpaAnnouncementSortMode) || 'RANK_ASC',
    );
    const matched = ranked.find((item) => item.applicantId === applicantId);
    if (matched) {
      return { announcement: ann, rankedItem: matched };
    }
  }

  return null;
}

function sanitizeSingleStudentSnapshotItem(
  item: TpaAnnouncementSnapshotItem,
  applicant: VerifiedPublicApplicantRow['applicant'],
  showScores: boolean,
): TpaAnnouncementSnapshotItem {
  return {
    applicantId: applicant.id,
    registrationNumber: applicant.registrationNumber,
    fullName: item.fullName || applicant.fullName,
    originSchoolName: item.originSchoolName || applicant.originSchoolName,
    gender: item.gender ?? applicant.gender ?? null,
    nisn: item.nisn ?? applicant.nisn ?? null,
    birthPlace: item.birthPlace ?? applicant.birthPlace ?? null,
    birthDate: item.birthDate ?? applicant.birthDate ?? null,
    address: null,
    registrationPath: item.registrationPath ?? applicant.registrationPath ?? null,
    score: showScores ? (item.score ?? null) : null,
    rank: showScores ? (item.rank ?? null) : null,
    passingScore: item.passingScore,
    resultStatus: item.resultStatus,
    isManualOverride: Boolean(item.isManualOverride),
    interviewStatus: applicant.interviewStatus ?? item.interviewStatus ?? null,
    interviewDate: applicant.interviewDate ?? item.interviewDate ?? null,
    interviewTime: applicant.interviewTime ?? item.interviewTime ?? null,
    interviewNotes: applicant.interviewNotes ?? item.interviewNotes ?? null,
  };
}

function buildPublicLetterSettings(
  settingsRow: typeof schoolSettings.$inferSelect,
  ann: typeof tpaAnnouncements.$inferSelect,
): PublicLetterSettings {
  const rawSig = extractSignatureAssetsFromFeeConfig(settingsRow.feeConfig);
  const principalSigActive = Boolean(
    rawSig.principalSignatureActive && rawSig.principalSignatureData,
  );
  const officialStampActive = Boolean(
    rawSig.officialStampActive && rawSig.officialStampData,
  );
  return {
    schoolName: settingsRow.schoolName,
    appName: settingsRow.appName,
    tagline: settingsRow.tagline,
    logoData: settingsRow.logoData ?? null,
    address: settingsRow.address,
    phone: settingsRow.phone,
    email: settingsRow.email,
    principalName: ann.principalName || settingsRow.principalName,
    principalNip: ann.principalNip ?? settingsRow.principalNip ?? null,
    signatureAssets: {
      principalSignatureData: principalSigActive ? rawSig.principalSignatureData : null,
      principalSignatureActive: principalSigActive,
      officialStampData: officialStampActive ? rawSig.officialStampData : null,
      officialStampActive,
      officialStampConfig: rawSig.officialStampConfig,
      secretarySignatureData: null,
      secretarySignatureActive: false,
      secretaryStampData: null,
      secretaryStampActive: false,
      treasurerSignatureData: null,
      treasurerSignatureActive: false,
      treasurerStampData: null,
      treasurerStampActive: false,
    },
  };
}

export async function lookupPublicAdmissionStatus(
  registrationNumberInput: string,
): Promise<
  | { status: 'NOT_FOUND' }
  | { status: 'OK'; data: PublicAdmissionStatusResponse }
> {
  try {
    const verified = await findVerifiedPublicApplicant(registrationNumberInput);
    if (verified.status !== 'OK') return verified;

    const { row } = verified;
    const [scoreRows, latestPublished] = await Promise.all([
      db
        .select({
          hasAttended: applicantTpaScores.hasAttended,
          score: applicantTpaScores.score,
          testDate: applicantTpaScores.testDate,
        })
        .from(applicantTpaScores)
        .where(eq(applicantTpaScores.applicantId, row.applicant.id))
        .limit(1),
      findLatestPublishedAnnouncementForApplicant(
        row.applicant.academicYearId,
        row.applicant.id,
      ),
    ]);

    const scoreRow = scoreRows[0];
    const hasAttendedTpa = Boolean(
      scoreRow?.hasAttended || (scoreRow?.score !== null && scoreRow?.score !== undefined),
    );

    let publishedTpaResult: PublicPublishedTpaResult | null = null;
    if (latestPublished) {
      const { announcement: ann, rankedItem } = latestPublished;
      const showScores = ann.showScores !== false;
      publishedTpaResult = {
        announcementId: ann.id,
        announcementNumber: ann.announcementNumber,
        announcementDate: ann.announcementDate,
        announcementType: ann.announcementType as TpaAnnouncementType,
        documentType: ann.documentType as TpaDocumentType,
        showScores,
        resultStatus: rankedItem.resultStatus,
        score: showScores ? (rankedItem.score ?? null) : null,
        passingScore: rankedItem.passingScore ?? ann.passingScoreSnapshot,
        rank: showScores ? (rankedItem.rank ?? null) : null,
      };
    }

    const normalizedWave = normalizeRegistrationWave(row.applicant.registrationWave);

    return {
      status: 'OK',
      data: {
        registrationNumber: row.applicant.registrationNumber,
        fullName: row.applicant.fullName,
        originSchoolName: row.applicant.originSchoolName,
        academicYearCode: row.year.code,
        academicYearName: row.year.name,
        registrationWave: normalizedWave,
        registrationWaveLabel: formatRegistrationWaveLabel(normalizedWave),
        registrationPath: row.applicant.registrationPath,
        currentStatus: row.applicant.currentStatus,
        fileReturnStatus: row.applicant.fileReturnStatus,
        interviewStatus: row.applicant.interviewStatus,
        interviewDate: row.applicant.interviewDate ?? null,
        interviewTime: row.applicant.interviewTime ?? null,
        interviewNotes: row.applicant.interviewNotes ?? null,
        tpaAttendanceStatus: hasAttendedTpa ? 'Sudah Mengikuti TPA' : 'Belum Mengikuti TPA',
        tpaTestDate: scoreRow?.testDate ?? null,
        publishedTpaResult,
      },
    };
  } catch (error) {
    throw sanitizeDbError('memeriksa status pendaftaran SPMB', error);
  }
}

export async function lookupPublicTpaAnnouncementLetter(
  registrationNumberInput: string,
): Promise<
  | { status: 'NOT_FOUND' }
  | { status: 'ANNOUNCEMENT_NOT_FOUND' }
  | { status: 'OK'; data: PublicTpaAnnouncementLetterResponse }
> {
  try {
    const verified = await findVerifiedPublicApplicant(registrationNumberInput);
    if (verified.status !== 'OK') return verified;

    const { row } = verified;
    const [latestPublished, settingsRow] = await Promise.all([
      findLatestPublishedAnnouncementForApplicant(
        row.applicant.academicYearId,
        row.applicant.id,
      ),
      ensureSchoolSettings(),
    ]);

    if (!latestPublished) {
      return { status: 'ANNOUNCEMENT_NOT_FOUND' };
    }

    const { announcement: ann, rankedItem } = latestPublished;
    const showScores = ann.showScores !== false;
    const singleItem = sanitizeSingleStudentSnapshotItem(
      rankedItem,
      row.applicant,
      showScores,
    );
    const normalizedWave = normalizeRegistrationWave(row.applicant.registrationWave);

    return {
      status: 'OK',
      data: {
        registrationNumber: row.applicant.registrationNumber,
        fullName: row.applicant.fullName,
        registrationWave: normalizedWave,
        registrationWaveLabel: formatRegistrationWaveLabel(normalizedWave),
        announcement: {
          id: ann.id,
          announcementNumber: ann.announcementNumber,
          announcementDate: ann.announcementDate,
          academicYearId: ann.academicYearId,
          academicYearCode: ann.academicYearCode,
          announcementType: ann.announcementType as TpaAnnouncementType,
          documentType: 'INDIVIDUAL',
          showScores,
          sortMode: (ann.sortMode as TpaAnnouncementSortMode) || 'RANK_ASC',
          participantCount: 1,
          passingScoreSnapshot: ann.passingScoreSnapshot,
          principalName: ann.principalName || settingsRow.principalName,
          principalNip: ann.principalNip ?? settingsRow.principalNip ?? null,
          notes: ann.notes ?? null,
          snapshotItems: [singleItem],
        },
        letterSettings: buildPublicLetterSettings(settingsRow, ann),
      },
    };
  } catch (error) {
    throw sanitizeDbError('memuat surat pengumuman resmi TPA', error);
  }
}

export async function syncTpaScoresFromRecords(params: {
  academicYearId?: number;
  records: IncomingTpaSyncRecord[];
  source: 'GOOGLE_SHEETS' | 'GAS_WEBHOOK';
  overwriteExisting?: boolean;
  userId?: number | null;
  userName: string;
}): Promise<TpaSyncResult> {
  try {
    const years = await ensureInitialAcademicYear();
    const targetYear =
      years.find((y) => y.id === params.academicYearId) ||
      years.find((y) => y.isActive) ||
      years[0];
    if (!targetYear) {
      throw new Error('Tahun ajaran belum tersedia untuk sinkronisasi TPA.');
    }

    const settingRow = await ensureTpaSettingForYear(targetYear.id);
    const applicantRows = await db
      .select({
        id: applicants.id,
        academicYearId: applicants.academicYearId,
        registrationNumber: applicants.registrationNumber,
        fullName: applicants.fullName,
        originSchoolName: applicants.originSchoolName,
      })
      .from(applicants)
      .where(eq(applicants.academicYearId, targetYear.id));

    const scoreRows =
      applicantRows.length > 0
        ? await db
            .select()
            .from(applicantTpaScores)
            .where(
              inArray(
                applicantTpaScores.applicantId,
                applicantRows.map((a) => a.id),
              ),
            )
        : [];
    const existingScoreMap = new Map(scoreRows.map((s) => [s.applicantId, s]));

    const byRegNumber = new Map<string, (typeof applicantRows)[number]>();
    const byName = new Map<string, Array<(typeof applicantRows)[number]>>();

    for (const app of applicantRows) {
      byRegNumber.set(app.registrationNumber.trim().toUpperCase(), app);
      const normName = normalizeMatchText(app.fullName);
      if (normName) {
        const list = byName.get(normName) || [];
        list.push(app);
        byName.set(normName, list);
      }
    }

    const reportRows: TpaSyncRowReport[] = [];
    const latestMatchPerApplicant = new Map<
      number,
      {
        applicant: (typeof applicantRows)[number];
        score: number | null;
        rawScoreText: string;
        timestamp: string | null;
        testDate: string | null;
        externalRowKey: string;
        reportIndex: number;
      }
    >();

    for (let idx = 0; idx < params.records.length; idx++) {
      const rec = params.records[idx];
      const rowNumber = rec.rowNumber ?? idx + 1;
      const rawName = (rec.fullName || rec.token || '').trim();
      const rawSchool = (rec.originSchoolName || '').trim();
      const rawScoreStr = rec.rawScore !== null && rec.rawScore !== undefined ? String(rec.rawScore).trim() : '';
      const parsedScore = parseGoogleSheetScore(rawScoreStr);
      const timestamp = (rec.timestamp || '').trim() || null;

      let matched: (typeof applicantRows)[number] | null = null;
      let matchFailureReason = '';
      let isAmbiguous = false;

      const regCandidate = (rec.registrationNumber || '').trim().toUpperCase();
      if (regCandidate && byRegNumber.has(regCandidate)) {
        matched = byRegNumber.get(regCandidate)!;
      }

      if (!matched && rawName) {
        const nameCandidates = [rawName, rec.token || '']
          .map((v) => v.trim())
          .filter(Boolean);

        for (const candidateName of nameCandidates) {
          if (byRegNumber.has(candidateName.toUpperCase())) {
            matched = byRegNumber.get(candidateName.toUpperCase())!;
            break;
          }
          const normName = normalizeMatchText(candidateName);
          const list = byName.get(normName) || [];
          if (list.length === 1) {
            // If Sheet also specifies originSchoolName and applicant's school is completely different?
            // Still unique name in this year, so match cleanly!
            matched = list[0];
            break;
          }
          if (list.length > 1) {
            const normSheetSchool = normalizeSchoolText(rawSchool);
            if (normSheetSchool) {
              const exactSchoolMatches = list.filter((a) => {
                const appSchool = normalizeSchoolText(a.originSchoolName);
                return (
                  appSchool === normSheetSchool ||
                  appSchool.includes(normSheetSchool) ||
                  normSheetSchool.includes(appSchool)
                );
              });
              if (exactSchoolMatches.length === 1) {
                matched = exactSchoolMatches[0];
                break;
              }
            }
            isAmbiguous = true;
            matchFailureReason = `Terdapat ${list.length} peserta dengan nama "${rawName}" sehingga memerlukan verifikasi asal sekolah.`;
          }
        }
      }

      if (!matched) {
        reportRows.push({
          rowNumber,
          timestamp,
          rawName: rawName || '-',
          rawSchool: rawSchool || '-',
          rawScore: rawScoreStr || '-',
          parsedScore,
          status: isAmbiguous ? 'AMBIGUOUS' : 'UNMATCHED',
          reason:
            matchFailureReason ||
            'Nama / nomor pendaftaran belum cocok dengan data pendaftar SPMB pada tahun ajaran ini.',
        });
        continue;
      }

      const externalRowKey = `${params.source}:${timestamp || rowNumber}:${normalizeMatchText(matched.fullName)}:${rawScoreStr}`;
      const reportIndex = reportRows.length;
      reportRows.push({
        rowNumber,
        timestamp,
        rawName: rawName || matched.fullName,
        rawSchool: rawSchool || matched.originSchoolName,
        rawScore: rawScoreStr || '-',
        parsedScore,
        status: 'UNCHANGED',
        matchedRegistrationNumber: matched.registrationNumber,
        matchedApplicantName: matched.fullName,
      });

      // Deduplicate keeping latest row in the sheet for the same applicant
      latestMatchPerApplicant.set(matched.id, {
        applicant: matched,
        score: parsedScore,
        rawScoreText: rawScoreStr,
        timestamp,
        testDate: extractTestDateFromTimestamp(timestamp),
        externalRowKey,
        reportIndex,
      });
    }

    let updatedCount = 0;
    let skippedCount = 0;

    await db.transaction(async (tx) => {
      for (const [, item] of latestMatchPerApplicant.entries()) {
        const prev = existingScoreMap.get(item.applicant.id);
        const isSheetOriginated =
          prev?.syncSource === 'GOOGLE_SHEETS' || prev?.syncSource === 'GAS_WEBHOOK';
        const hasManualScore =
          prev && prev.score !== null && prev.score !== undefined && !isSheetOriginated;

        if (hasManualScore && !params.overwriteExisting) {
          skippedCount += 1;
          reportRows[item.reportIndex].status = 'SKIPPED_EXISTING';
          reportRows[item.reportIndex].reason =
            `Nilai manual (${prev.score}) dipertahankan. Centang opsi timpa jika ingin memperbarui.`;
          continue;
        }

        const nextScore = item.score !== null ? item.score : (prev?.score ?? null);
        const nextSubmittedAt = item.timestamp || prev?.submittedAt || null;
        const nextTestDate = item.testDate || prev?.testDate || new Date().toISOString().slice(0, 10);

        const changed =
          !prev ||
          prev.score !== nextScore ||
          !prev.hasAttended ||
          (prev.submittedAt || null) !== nextSubmittedAt ||
          (prev.rawScoreText || null) !== (item.rawScoreText || null) ||
          prev.syncSource !== params.source;

        if (!changed) {
          reportRows[item.reportIndex].status = 'UNCHANGED';
          reportRows[item.reportIndex].reason = 'Nilai dan status kehadiran sudah sama.';
          continue;
        }

        updatedCount += 1;
        reportRows[item.reportIndex].status = 'UPDATED';

        await tx
          .insert(applicantTpaScores)
          .values({
            applicantId: item.applicant.id,
            score: nextScore,
            hasAttended: true,
            testDate: nextTestDate,
            submittedAt: nextSubmittedAt,
            syncSource: params.source,
            externalRowKey: item.externalRowKey,
            rawScoreText: item.rawScoreText || null,
            notes: prev?.notes || `Disinkronkan dari ${params.source === 'GAS_WEBHOOK' ? 'Webhook Google Form' : 'Google Sheets TPA'}`,
            inputByUserId: params.userId ?? null,
            inputByName: params.userName,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: applicantTpaScores.applicantId,
            set: {
              score: nextScore,
              hasAttended: true,
              testDate: nextTestDate,
              submittedAt: nextSubmittedAt,
              syncSource: params.source,
              externalRowKey: item.externalRowKey,
              rawScoreText: item.rawScoreText || null,
              notes: prev?.notes || `Disinkronkan dari ${params.source === 'GAS_WEBHOOK' ? 'Webhook Google Form' : 'Google Sheets TPA'}`,
              inputByUserId: params.userId ?? null,
              inputByName: params.userName,
              updatedAt: new Date(),
            },
          });

        const prevLabel = prev
          ? `${prev.score ?? 'Belum Diinput'} (${prev.hasAttended ? 'Mengikuti' : 'Belum'})`
          : 'Belum Diinput';
        const nextLabel = `${nextScore ?? 'Belum Diinput'} (Mengikuti · ${params.source})`;
        await tx.insert(tpaHistory).values({
          academicYearId: targetYear.id,
          applicantId: item.applicant.id,
          actionType: 'SCORE_SYNC_SHEETS',
          previousValue: prevLabel,
          newValue: nextLabel,
          reason: `Sinkronisasi Google Form/Sheets (${item.rawScoreText || 'tanpa skor'})`,
          changedByName: params.userName,
        });
      }
    });

    const unmatchedCount = reportRows.filter(
      (r) => r.status === 'UNMATCHED' || r.status === 'AMBIGUOUS',
    ).length;
    const matchedCount = reportRows.length - unmatchedCount;
    const syncedAt = new Date().toISOString();

    const summary: TpaSyncSummary = {
      syncedAt,
      source: params.source,
      totalRows: reportRows.length,
      matchedCount,
      updatedCount,
      skippedCount,
      unmatchedCount,
    };

    await db
      .update(tpaSettings)
      .set({
        lastSyncedAt: new Date(syncedAt),
        lastSyncSummary: summary,
        updatedAt: new Date(),
      })
      .where(eq(tpaSettings.id, settingRow.id));

    await logActivity({
      userId: params.userId ?? null,
      userName: params.userName,
      action: 'SYNC_TPA_SHEETS',
      entityType: 'TPA',
      entityId: targetYear.id,
      description: `${params.userName} menyinkronkan ${reportRows.length} baris dari ${params.source} (Cocok: ${matchedCount}, Diperbarui: ${updatedCount}, Dilewati: ${skippedCount}, Belum Cocok: ${unmatchedCount}).`,
    });

    const workspace = await getTpaWorkspace(targetYear.id);
    return {
      ...summary,
      rows: reportRows,
      workspace,
    };
  } catch (error) {
    if (error instanceof Error && error.message.includes('Tahun ajaran')) {
      throw error;
    }
    throw sanitizeDbError('menyinkronkan nilai TPA dari Google Sheets', error);
  }
}

export async function syncTpaFromGoogleSheets(params: {
  academicYearId?: number;
  sheetUrl?: string | null;
  overwriteExisting?: boolean;
  userId: number;
  userName: string;
}): Promise<TpaSyncResult> {
  const years = await ensureInitialAcademicYear();
  const targetYear =
    years.find((y) => y.id === params.academicYearId) ||
    years.find((y) => y.isActive) ||
    years[0];
  if (!targetYear) {
    throw new Error('Tahun ajaran belum tersedia.');
  }

  const settingRow = await ensureTpaSettingForYear(targetYear.id);
  const rawSheetUrl =
    (params.sheetUrl || '').trim() ||
    settingRow.googleSheetUrl?.trim() ||
    DEFAULT_TPA_GOOGLE_SHEET_URL;
  const csvUrl = buildCanonicalGoogleSheetCsvUrl(rawSheetUrl);

  const response = await fetch(csvUrl, {
    method: 'GET',
    headers: {
      Accept: 'text/csv,text/plain;q=0.9,*/*;q=0.8',
    },
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    throw new Error(
      `Gagal mengunduh Google Sheets TPA (HTTP ${response.status}). Pastikan akses spreadsheet disetel "Anyone with the link - Viewer" atau menggunakan Webhook Google Apps Script.`,
    );
  }

  const contentType = response.headers.get('content-type') || '';
  const bodyText = await response.text();
  if (contentType.includes('text/html') && bodyText.toLowerCase().includes('accounts.google.com')) {
    throw new Error(
      'Google Sheets TPA masih bersifat privat (memerlukan login Google). Ubah akses berbagi menjadi "Siapa saja yang memiliki link dapat melihat" atau aktifkan Webhook Apps Script.',
    );
  }

  const matrix = parseCsvMatrix(bodyText);
  if (matrix.length === 0) {
    throw new Error('Spreadsheet TPA kosong atau format CSV tidak terbaca.');
  }

  const headers = matrix[0].map((h) => normalizeMatchText(h));
  const findCol = (matchers: Array<(h: string) => boolean>): number => {
    for (const fn of matchers) {
      const idx = headers.findIndex(fn);
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const tsIdx = findCol([
    (h) => h === 'timestamp',
    (h) => h.includes('timestamp') || h.includes('waktu'),
  ]);
  const emailIdx = findCol([(h) => h.includes('email')]);
  const scoreIdx = findCol([
    (h) => h === 'score' || h === 'skor' || h === 'nilai',
    (h) => h.includes('score') || h.includes('skor') || h.includes('nilai tpa'),
  ]);
  const regIdx = findCol([
    (h) => h.includes('nomor pendaftaran') || h.includes('no pendaftaran') || h.includes('registration'),
  ]);
  const nameIdx = findCol([
    (h) => h.includes('nama lengkap'),
    (h) => h.includes('nama siswa') || h.includes('nama peserta') || h === 'nama',
  ]);
  const schoolIdx = findCol([
    (h) => h.includes('asal sekolah'),
    (h) => h.includes('sekolah asal') || h === 'sekolah',
  ]);
  const tokenIdx = findCol([
    (h) => h.includes('token'),
  ]);

  const dataRows = matrix.slice(1);
  const records: IncomingTpaSyncRecord[] = dataRows.map((cols, idx) => ({
    rowNumber: idx + 2,
    timestamp: tsIdx >= 0 ? cols[tsIdx] : null,
    email: emailIdx >= 0 ? cols[emailIdx] : null,
    rawScore: scoreIdx >= 0 ? cols[scoreIdx] : null,
    registrationNumber: regIdx >= 0 ? cols[regIdx] : null,
    fullName: nameIdx >= 0 ? cols[nameIdx] : null,
    originSchoolName: schoolIdx >= 0 ? cols[schoolIdx] : null,
    token: tokenIdx >= 0 ? cols[tokenIdx] : null,
  }));

  return await syncTpaScoresFromRecords({
    academicYearId: targetYear.id,
    records,
    source: 'GOOGLE_SHEETS',
    overwriteExisting: Boolean(params.overwriteExisting),
    userId: params.userId,
    userName: params.userName,
  });
}

export async function diagnoseTpaIntegrationConnection(params: {
  academicYearId?: number;
  port: number;
  requestOrigin?: string;
}): Promise<TpaIntegrationDiagnosticResponse> {
  const years = await ensureInitialAcademicYear();
  const targetYear =
    years.find((y) => y.id === params.academicYearId) ||
    years.find((y) => y.isActive) ||
    years[0];

  const settingRow = targetYear ? await ensureTpaSettingForYear(targetYear.id) : null;
  const googleFormUrl = settingRow?.googleFormUrl?.trim() || DEFAULT_TPA_GOOGLE_FORM_URL;
  const googleSheetUrl = settingRow?.googleSheetUrl?.trim() || DEFAULT_TPA_GOOGLE_SHEET_URL;

  const envWebhookUrl = resolvePublicWebhookEndpointUrl();
  const webhookEndpointUrl =
    envWebhookUrl.startsWith('http')
      ? envWebhookUrl
      : params.requestOrigin
        ? `${params.requestOrigin.replace(/\/+$/, '')}/api/tpa/gas-webhook`
        : envWebhookUrl;

  const configuredSecret = (process.env.TPA_SYNC_SECRET || '').trim();
  const secretConfigured = Boolean(configuredSecret);

  const secretCheck: TpaIntegrationCheckItem = secretConfigured
    ? {
        status: 'OK',
        label: 'TPA_SYNC_SECRET Terkonfigurasi',
        detail:
          'Environment variable process.env.TPA_SYNC_SECRET tersedia di backend (nilai secret dirahasiakan dan tidak dikirim ke browser).',
      }
    : {
        status: 'WARNING',
        label: 'TPA_SYNC_SECRET Belum Diset di Environment Server',
        detail:
          'Backend belum menemukan process.env.TPA_SYNC_SECRET. Tambahkan TPA_SYNC_SECRET pada environment/Secrets server dan nilai yang sama pada Script Properties Google Apps Script.',
      };

  let webhookCheck: TpaIntegrationCheckItem;
  if (!secretConfigured) {
    webhookCheck = {
      status: 'WARNING',
      label: 'Webhook Otomatis Menunggu Konfigurasi Secret',
      detail:
        'Endpoint POST /api/tpa/gas-webhook siap menerima request, namun menolak webhook otomatis (HTTP 503) sampai TPA_SYNC_SECRET diset pada server.',
    };
  } else {
    try {
      const loopbackUrl = `http://127.0.0.1:${params.port}/api/tpa/gas-webhook`;
      const pingRes = await fetch(loopbackUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-tpa-sync-secret': configuredSecret,
        },
        body: JSON.stringify({ ping: true }),
        signal: AbortSignal.timeout(5000),
      });
      const pingBody = (await pingRes.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (pingRes.ok && pingBody.ok) {
        webhookCheck = {
          status: 'OK',
          label: 'Koneksi & Autentikasi Webhook Backend Valid',
          detail:
            pingBody.message ||
            'Pengujian backend ke /api/tpa/gas-webhook berhasil memverifikasi TPA_SYNC_SECRET tanpa membocorkan secret.',
        };
      } else {
        webhookCheck = {
          status: 'ERROR',
          label: 'Pengujian Webhook Backend Gagal',
          detail:
            pingBody.error ||
            `Backend mengembalikan HTTP ${pingRes.status} saat menguji autentikasi webhook.`,
        };
      }
    } catch (err) {
      webhookCheck = {
        status: 'ERROR',
        label: 'Endpoint Webhook Backend Tidak Merespons',
        detail:
          err instanceof Error
            ? `Gagal menghubungi /api/tpa/gas-webhook: ${err.message}`
            : 'Gagal menghubungi endpoint webhook backend.',
      };
    }
  }

  let sheetsCheck: TpaIntegrationCheckItem;
  try {
    const csvUrl = buildCanonicalGoogleSheetCsvUrl(googleSheetUrl);
    const sheetRes = await fetch(csvUrl, {
      method: 'GET',
      headers: {
        Accept: 'text/csv,text/plain;q=0.9,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(12000),
    });

    if (!sheetRes.ok) {
      sheetsCheck = {
        status: 'ERROR',
        label: 'Google Sheets Tidak Dapat Diakses',
        detail: `Google Sheets mengembalikan HTTP ${sheetRes.status}. Pastikan akses spreadsheet disetel "Siapa saja yang memiliki link dapat melihat" atau aktifkan trigger webhook Google Apps Script.`,
      };
    } else {
      const contentType = sheetRes.headers.get('content-type') || '';
      const bodyText = await sheetRes.text();
      if (
        contentType.includes('text/html') &&
        bodyText.toLowerCase().includes('accounts.google.com')
      ) {
        sheetsCheck = {
          status: 'ERROR',
          label: 'Google Sheets Masih Privat',
          detail:
            'Spreadsheet meminta login Google. Ubah berbagi akses menjadi Viewer publik atau gunakan webhook Google Apps Script.',
        };
      } else {
        const matrix = parseCsvMatrix(bodyText);
        if (matrix.length === 0) {
          sheetsCheck = {
            status: 'ERROR',
            label: 'Google Sheets Kosong / Header Tidak Ditemukan',
            detail: 'CSV spreadsheet kosong atau belum memiliki baris header.',
          };
        } else {
          const rawHeaders = matrix[0].map((h) => h.trim()).filter(Boolean);
          const normHeaders = rawHeaders.map((h) => normalizeMatchText(h));
          const hasScore = normHeaders.some(
            (h) => h === 'score' || h === 'skor' || h === 'nilai' || h.includes('score'),
          );
          const hasName = normHeaders.some(
            (h) => h.includes('nama') || h.includes('peserta') || h.includes('siswa'),
          );
          const dataRowCount = Math.max(0, matrix.length - 1);

          if (!hasScore || !hasName) {
            sheetsCheck = {
              status: 'WARNING',
              label: 'Koneksi Google Sheets Terbuka, Kolom Belum Lengkap',
              detail: `Ditemukan ${dataRowCount} baris data, tetapi kolom wajib (${!hasScore ? 'Score' : ''}${!hasScore && !hasName ? ' & ' : ''}${!hasName ? 'Nama Lengkap' : ''}) belum terdeteksi di header.`,
              meta: {
                rowCount: dataRowCount,
                detectedHeaders: rawHeaders.slice(0, 6),
              },
            };
          } else {
            sheetsCheck = {
              status: 'OK',
              label: 'Koneksi Google Sheets TPA Aktif',
              detail: `Terhubung ke spreadsheet TPA (${dataRowCount} baris respons terdeteksi dengan kolom Timestamp, Score, Nama Siswa, dan Asal Sekolah).`,
              meta: {
                rowCount: dataRowCount,
                detectedHeaders: rawHeaders.slice(0, 6),
              },
            };
          }
        }
      }
    }
  } catch (err) {
    sheetsCheck = {
      status: 'ERROR',
      label: 'Koneksi Google Sheets Gagal',
      detail:
        err instanceof Error
          ? err.message
          : 'Gagal membaca Google Sheets TPA.',
    };
  }

  let formCheck: TpaIntegrationCheckItem;
  try {
    const prefill = buildPrefilledGoogleFormUrl(
      googleFormUrl,
      'UJI KONEKSI PESERTA',
      'SMP Xaverius Metro',
    );
    formCheck = {
      status: 'OK',
      label: 'Tautan Google Form TPA Valid',
      detail: `Tautan ujian aktif (${prefill.baseUrl}) dengan prefill otomatis Nama & Asal Sekolah siap dipakai peserta.`,
    };
  } catch (err) {
    formCheck = {
      status: 'ERROR',
      label: 'Tautan Google Form Tidak Valid',
      detail: err instanceof Error ? err.message : 'URL Google Form TPA tidak valid.',
    };
  }

  const allChecks = [secretCheck, webhookCheck, sheetsCheck, formCheck];
  const hasError = allChecks.some((c) => c.status === 'ERROR');
  const hasWarning = allChecks.some((c) => c.status === 'WARNING');

  const overallStatus: TpaIntegrationDiagnosticResponse['overallStatus'] = hasError
    ? 'ERROR'
    : !secretConfigured
      ? 'NEEDS_SECRET'
      : hasWarning
        ? 'WARNING'
        : 'READY';

  const firstFailure =
    allChecks.find((c) => c.status === 'ERROR') ||
    allChecks.find((c) => c.status === 'WARNING') ||
    null;

  return {
    testedAt: new Date().toISOString(),
    overallStatus,
    secretConfigured,
    webhookEndpointUrl,
    checks: {
      secret: secretCheck,
      webhook: webhookCheck,
      googleSheets: sheetsCheck,
      googleForm: formCheck,
    },
    failureReason: overallStatus === 'READY' ? null : (firstFailure?.detail ?? null),
  };
}

