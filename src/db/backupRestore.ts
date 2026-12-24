import fs from 'fs';
import path from 'path';
import { asc, eq, gt, sql } from 'drizzle-orm';
import type { db as defaultDb } from './index.ts';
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
import type { FeeConfig, PaymentAllocationItem } from '../lib/finance.ts';
import type { TpaSyncSummary } from '../lib/tpa.ts';
import { normalizeRegistrationWave } from '../lib/constants.ts';
import { getDefaultPermissions, resolveEffectivePermissions } from '../lib/security.ts';
import {
  computeCanonicalSha256,
  decryptBackupEnvelope,
  decryptPasswordHashFromBackup,
  isEncryptedBackupEnvelope,
  protectBackupUsersInPlace,
} from '../lib/backupCrypto.ts';
import { adminAuth } from '../lib/firebase-admin.ts';

export const CURRENT_BACKUP_SCHEMA_VERSION = '1.4';
export const SUPPORTED_BACKUP_SCHEMA_VERSIONS = new Set(['1.0', '1.1', '1.2', '1.3', '1.4']);

export const BACKUP_TABLE_NAMES = [
  'schoolSettings',
  'academicYears',
  'applicants',
  'parents',
  'applicantDocuments',
  'registrationStatus',
  'applicantPayments',
  'applicantPaymentTransactions',
  'tpaSettings',
  'applicantTpaScores',
  'tpaHistory',
  'tpaAnnouncements',
  'activityLogs',
  'users',
] as const;

export type BackupTableName = (typeof BACKUP_TABLE_NAMES)[number];
export type TableCountsMap = Record<BackupTableName, number>;

export interface BackupDataPayload {
  schoolSettings: Array<Record<string, unknown>>;
  academicYears: Array<Record<string, unknown>>;
  applicants: Array<Record<string, unknown>>;
  parents: Array<Record<string, unknown>>;
  applicantDocuments: Array<Record<string, unknown>>;
  registrationStatus: Array<Record<string, unknown>>;
  applicantPayments: Array<Record<string, unknown>>;
  applicantPaymentTransactions: Array<Record<string, unknown>>;
  tpaSettings: Array<Record<string, unknown>>;
  applicantTpaScores: Array<Record<string, unknown>>;
  tpaHistory: Array<Record<string, unknown>>;
  tpaAnnouncements: Array<Record<string, unknown>>;
  activityLogs: Array<Record<string, unknown>>;
  users: Array<Record<string, unknown>>;
}

export interface FullBackupSnapshot {
  schemaVersion: string;
  exportedAt: string;
  schoolName: string;
  integrity: {
    schemaVersion: string;
    tableCounts: TableCountsMap;
    totalRecords: number;
    checksumSha256: string;
    verifiedComplete: boolean;
  };
  metadata?: {
    userProfiles?: Array<Record<string, unknown>>;
  };
  data: BackupDataPayload;
}

export interface BackupValidationIssue {
  table: string;
  index?: number;
  recordId?: string | number | null;
  field?: string;
  missingTargetId?: string | number | null;
  reason: string;
}

export interface FirebaseAuthVerificationReport {
  status: 'VERIFIED' | 'PARTIAL_MISSING' | 'UNAVAILABLE_STARTER_TIER' | 'SKIPPED';
  checkedCount: number;
  verifiedUids: string[];
  missingUids: string[];
  localOnlyUids: string[];
  message: string;
}

export interface RestoreValidationReport {
  success: boolean;
  schemaVersion: string;
  safetyBackupPath: string | null;
  beforeCounts: TableCountsMap;
  afterCounts: TableCountsMap;
  restoredCounts: TableCountsMap;
  failedCounts: TableCountsMap;
  invalidRecords: BackupValidationIssue[];
  missingRelations: BackupValidationIssue[];
  integrityChecks: {
    foreignKeysValid: boolean;
    uniqueConstraintsValid: boolean;
    documentsIntact: boolean;
    paymentsTotalMatched: boolean;
    announcementSnapshotsMatched: boolean;
    userUidsAndPermissionsPreserved: boolean;
    activeAdminProtected: boolean;
  };
  idMapsSummary: {
    yearsMapped: number;
    applicantsMapped: number;
    usersMapped: number;
  };
  usersSummary: {
    totalInBackup: number;
    updatedCount: number;
    insertedCount: number;
    preservedExistingActiveCount: number;
    protectedAdminUserId: number;
  };
  firebaseAuthStatus: FirebaseAuthVerificationReport;
  restoredYears: number;
  restoredApplicants: number;
  warnings: string[];
}

export class BackupValidationError extends Error {
  report: Partial<RestoreValidationReport>;
  constructor(message: string, report: Partial<RestoreValidationReport>) {
    super(message);
    this.name = 'BackupValidationError';
    this.report = report;
  }
}

type DbLike = typeof defaultDb;
type TxLike = Parameters<Parameters<DbLike['transaction']>[0]>[0];

function zeroCountsMap(): TableCountsMap {
  return {
    schoolSettings: 0,
    academicYears: 0,
    applicants: 0,
    parents: 0,
    applicantDocuments: 0,
    registrationStatus: 0,
    applicantPayments: 0,
    applicantPaymentTransactions: 0,
    tpaSettings: 0,
    applicantTpaScores: 0,
    tpaHistory: 0,
    tpaAnnouncements: 0,
    activityLogs: 0,
    users: 0,
  };
}

async function fetchTablePaginated<T extends { id: number }>(
  tx: TxLike,
  table: Parameters<TxLike['select']>[0] extends never ? never : any,
  idCol: any,
  batchSize: number,
): Promise<T[]> {
  const rows: T[] = [];
  let lastId = 0;
  while (true) {
    const batch = (await tx
      .select()
      .from(table)
      .where(gt(idCol, lastId))
      .orderBy(asc(idCol))
      .limit(batchSize)) as T[];
    if (batch.length === 0) break;
    rows.push(...batch);
    lastId = batch[batch.length - 1].id;
    if (batch.length < batchSize) break;
  }
  return rows;
}

async function countAllBackupTables(tx: TxLike | DbLike): Promise<TableCountsMap> {
  const [
    settingsC,
    yearsC,
    applicantsC,
    parentsC,
    docsC,
    statusC,
    paymentsC,
    paymentTxsC,
    tpaSettingsC,
    tpaScoresC,
    tpaHistoryC,
    tpaAnnouncementsC,
    logsC,
    usersC,
  ] = await Promise.all([
    tx.select({ c: sql<number>`count(*)::int` }).from(schoolSettings),
    tx.select({ c: sql<number>`count(*)::int` }).from(academicYears),
    tx.select({ c: sql<number>`count(*)::int` }).from(applicants),
    tx.select({ c: sql<number>`count(*)::int` }).from(parents),
    tx.select({ c: sql<number>`count(*)::int` }).from(applicantDocuments),
    tx.select({ c: sql<number>`count(*)::int` }).from(registrationStatus),
    tx.select({ c: sql<number>`count(*)::int` }).from(applicantPayments),
    tx.select({ c: sql<number>`count(*)::int` }).from(applicantPaymentTransactions),
    tx.select({ c: sql<number>`count(*)::int` }).from(tpaSettings),
    tx.select({ c: sql<number>`count(*)::int` }).from(applicantTpaScores),
    tx.select({ c: sql<number>`count(*)::int` }).from(tpaHistory),
    tx.select({ c: sql<number>`count(*)::int` }).from(tpaAnnouncements),
    tx.select({ c: sql<number>`count(*)::int` }).from(activityLogs),
    tx.select({ c: sql<number>`count(*)::int` }).from(users),
  ]);

  return {
    schoolSettings: Number(settingsC[0]?.c ?? 0),
    academicYears: Number(yearsC[0]?.c ?? 0),
    applicants: Number(applicantsC[0]?.c ?? 0),
    parents: Number(parentsC[0]?.c ?? 0),
    applicantDocuments: Number(docsC[0]?.c ?? 0),
    registrationStatus: Number(statusC[0]?.c ?? 0),
    applicantPayments: Number(paymentsC[0]?.c ?? 0),
    applicantPaymentTransactions: Number(paymentTxsC[0]?.c ?? 0),
    tpaSettings: Number(tpaSettingsC[0]?.c ?? 0),
    applicantTpaScores: Number(tpaScoresC[0]?.c ?? 0),
    tpaHistory: Number(tpaHistoryC[0]?.c ?? 0),
    tpaAnnouncements: Number(tpaAnnouncementsC[0]?.c ?? 0),
    activityLogs: Number(logsC[0]?.c ?? 0),
    users: Number(usersC[0]?.c ?? 0),
  };
}

export interface ExportBackupOptions {
  dbClient?: DbLike;
  pageSize?: number;
  heavyPageSize?: number;
}

export async function runExportFullBackup(
  defaultDbClient: DbLike,
  options?: ExportBackupOptions,
): Promise<FullBackupSnapshot> {
  const dbClient = options?.dbClient ?? defaultDbClient;
  const standardBatch = Math.max(10, Math.min(1000, options?.pageSize ?? 250));
  const heavyBatch = Math.max(5, Math.min(200, options?.heavyPageSize ?? 40));

  return await dbClient.transaction(
    async (tx) => {
      const settingsRows = await fetchTablePaginated<typeof schoolSettings.$inferSelect>(
        tx,
        schoolSettings,
        schoolSettings.id,
        standardBatch,
      );
      const yearRows = await fetchTablePaginated<typeof academicYears.$inferSelect>(
        tx,
        academicYears,
        academicYears.id,
        standardBatch,
      );
      const applicantRows = await fetchTablePaginated<typeof applicants.$inferSelect>(
        tx,
        applicants,
        applicants.id,
        heavyBatch,
      );
      const parentRows = await fetchTablePaginated<typeof parents.$inferSelect>(
        tx,
        parents,
        parents.id,
        standardBatch,
      );
      const docRows = await fetchTablePaginated<typeof applicantDocuments.$inferSelect>(
        tx,
        applicantDocuments,
        applicantDocuments.id,
        heavyBatch,
      );
      const statusRows = await fetchTablePaginated<typeof registrationStatus.$inferSelect>(
        tx,
        registrationStatus,
        registrationStatus.id,
        standardBatch,
      );
      const paymentRows = await fetchTablePaginated<typeof applicantPayments.$inferSelect>(
        tx,
        applicantPayments,
        applicantPayments.id,
        standardBatch,
      );
      const paymentTxRows = await fetchTablePaginated<
        typeof applicantPaymentTransactions.$inferSelect
      >(tx, applicantPaymentTransactions, applicantPaymentTransactions.id, heavyBatch);
      const tpaSettingsRows = await fetchTablePaginated<typeof tpaSettings.$inferSelect>(
        tx,
        tpaSettings,
        tpaSettings.id,
        standardBatch,
      );
      const tpaScoreRows = await fetchTablePaginated<typeof applicantTpaScores.$inferSelect>(
        tx,
        applicantTpaScores,
        applicantTpaScores.id,
        standardBatch,
      );
      const tpaHistoryRows = await fetchTablePaginated<typeof tpaHistory.$inferSelect>(
        tx,
        tpaHistory,
        tpaHistory.id,
        standardBatch,
      );
      const tpaAnnouncementRows = await fetchTablePaginated<typeof tpaAnnouncements.$inferSelect>(
        tx,
        tpaAnnouncements,
        tpaAnnouncements.id,
        standardBatch,
      );
      const logRows = await fetchTablePaginated<typeof activityLogs.$inferSelect>(
        tx,
        activityLogs,
        activityLogs.id,
        standardBatch,
      );
      const usersRows = await fetchTablePaginated<typeof users.$inferSelect>(
        tx,
        users,
        users.id,
        standardBatch,
      );
      const profileRows = await fetchTablePaginated<typeof profiles.$inferSelect>(
        tx,
        profiles,
        profiles.id,
        standardBatch,
      );

      // Verify completeness inside the exact same REPEATABLE READ snapshot transaction
      const snapshotCounts = await countAllBackupTables(tx);
      const data: BackupDataPayload = {
        schoolSettings: settingsRows as unknown as Array<Record<string, unknown>>,
        academicYears: yearRows as unknown as Array<Record<string, unknown>>,
        applicants: applicantRows as unknown as Array<Record<string, unknown>>,
        parents: parentRows as unknown as Array<Record<string, unknown>>,
        applicantDocuments: docRows as unknown as Array<Record<string, unknown>>,
        registrationStatus: statusRows as unknown as Array<Record<string, unknown>>,
        applicantPayments: paymentRows as unknown as Array<Record<string, unknown>>,
        applicantPaymentTransactions: paymentTxRows as unknown as Array<Record<string, unknown>>,
        tpaSettings: tpaSettingsRows as unknown as Array<Record<string, unknown>>,
        applicantTpaScores: tpaScoreRows as unknown as Array<Record<string, unknown>>,
        tpaHistory: tpaHistoryRows as unknown as Array<Record<string, unknown>>,
        tpaAnnouncements: tpaAnnouncementRows as unknown as Array<Record<string, unknown>>,
        activityLogs: logRows as unknown as Array<Record<string, unknown>>,
        users: usersRows as unknown as Array<Record<string, unknown>>,
      };

      const exportedCounts = zeroCountsMap();
      for (const tableName of BACKUP_TABLE_NAMES) {
        const exportedLen = data[tableName].length;
        exportedCounts[tableName] = exportedLen;
        if (exportedLen !== snapshotCounts[tableName]) {
          throw new Error(
            `Validasi kelengkapan ekspor gagal pada tabel "${tableName}": diekspor ${exportedLen} baris, tetapi snapshot database memiliki ${snapshotCounts[tableName]} baris.`,
          );
        }
      }

      // Cross-check relational consistency inside snapshot
      const yearIdSet = new Set(yearRows.map((y) => y.id));
      const applicantIdSet = new Set(applicantRows.map((a) => a.id));
      for (const a of applicantRows) {
        if (!yearIdSet.has(a.academicYearId)) {
          throw new Error(
            `Ekspor tidak konsisten: pendaftar id=${a.id} merujuk academicYearId=${a.academicYearId} yang tidak ada.`,
          );
        }
      }
      for (const d of docRows) {
        if (!applicantIdSet.has(d.applicantId) || !d.fileData) {
          throw new Error(
            `Ekspor tidak konsisten: dokumen id=${d.id} rusak atau kehilangan relasi pendaftar.`,
          );
        }
      }

      const totalRecords = BACKUP_TABLE_NAMES.reduce(
        (acc, name) => acc + exportedCounts[name],
        0,
      );
      const checksumSha256 = computeCanonicalSha256(data);

      return {
        schemaVersion: CURRENT_BACKUP_SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        schoolName: settingsRows[0]?.schoolName || 'SMP Xaverius Metro',
        integrity: {
          schemaVersion: CURRENT_BACKUP_SCHEMA_VERSION,
          tableCounts: exportedCounts,
          totalRecords,
          checksumSha256,
          verifiedComplete: true,
        },
        metadata: {
          userProfiles: profileRows as unknown as Array<Record<string, unknown>>,
        },
        data,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

// ---------------------------------------------------------------------------
// Strict Parsing & Validation Helpers (NO silent defaults for invalid values)
// ---------------------------------------------------------------------------

function requireNonEmptyString(
  val: unknown,
  field: string,
  table: string,
  index: number,
  recordId?: unknown,
  issues?: BackupValidationIssue[],
): string {
  if (typeof val !== 'string' || val.trim().length === 0) {
    issues?.push({
      table,
      index,
      recordId: recordId != null ? String(recordId) : null,
      field,
      reason: `Field wajib "${field}" kosong atau bukan string valid.`,
    });
    return '';
  }
  return val;
}

function requireStrictInt(
  val: unknown,
  field: string,
  table: string,
  index: number,
  recordId: unknown,
  issues: BackupValidationIssue[],
  min = 0,
): number {
  if (typeof val !== 'number' || !Number.isFinite(val) || !Number.isInteger(val) || val < min) {
    issues.push({
      table,
      index,
      recordId: recordId != null ? String(recordId) : null,
      field,
      reason: `Field numerik "${field}" tidak valid (${String(val)}). Harus bilangan bulat >= ${min}.`,
    });
    return 0;
  }
  return val;
}

function parseOptionalInt(
  val: unknown,
  field: string,
  table: string,
  index: number,
  recordId: unknown,
  issues: BackupValidationIssue[],
): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val !== 'number' || !Number.isFinite(val) || !Number.isInteger(val)) {
    issues.push({
      table,
      index,
      recordId: recordId != null ? String(recordId) : null,
      field,
      reason: `Field numerik "${field}" tidak valid (${String(val)}).`,
    });
    return null;
  }
  return val;
}

function parseDateValue(
  val: unknown,
  required: boolean,
  field: string,
  table: string,
  index: number,
  recordId: unknown,
  issues: BackupValidationIssue[],
): Date | null {
  if (val === null || val === undefined || val === '') {
    if (required) {
      issues.push({
        table,
        index,
        recordId: recordId != null ? String(recordId) : null,
        field,
        reason: `Timestamp wajib "${field}" kosong.`,
      });
    }
    return null;
  }
  const d = val instanceof Date ? val : new Date(String(val));
  if (Number.isNaN(d.getTime())) {
    issues.push({
      table,
      index,
      recordId: recordId != null ? String(recordId) : null,
      field,
      reason: `Format timestamp "${field}" tidak valid (${String(val)}).`,
    });
    return null;
  }
  return d;
}

function looksLikeValidPasswordHash(hash: string): boolean {
  // Valid local scrypt hash ("<salt>:<hex>") or standard hash formats ("$2b$...", "$argon2...", etc.)
  if (hash.startsWith('$') && hash.length >= 20) return true;
  const parts = hash.split(':');
  if (parts.length === 2 && parts[0].length >= 16 && parts[1].length >= 32) {
    return true;
  }
  return false;
}

export interface RestoreBackupOptions {
  dbClient?: DbLike;
  confirmed?: boolean;
  passphrase?: string;
  requireConfirmation?: boolean;
  saveSafetyBackup?: boolean;
  safetyBackupDir?: string;
  encryptionSecretOverride?: string;
  verifyFirebaseUsers?: (uids: string[]) => Promise<FirebaseAuthVerificationReport>;
}

async function defaultVerifyFirebaseUsers(
  uids: string[],
): Promise<FirebaseAuthVerificationReport> {
  const localOnlyUids = uids.filter((u) => u.startsWith('local-'));
  const firebaseUids = uids.filter((u) => !u.startsWith('local-'));

  if (firebaseUids.length === 0) {
    return {
      status: 'VERIFIED',
      checkedCount: 0,
      verifiedUids: [],
      missingUids: [],
      localOnlyUids,
      message: 'Semua akun menggunakan autentikasi lokal; tidak ada UID Firebase Auth eksternal.',
    };
  }

  const verifiedUids: string[] = [];
  const missingUids: string[] = [];

  try {
    for (const uid of firebaseUids) {
      try {
        await adminAuth.getUser(uid);
        verifiedUids.push(uid);
      } catch (err) {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code || '')
            : '';
        if (code === 'auth/user-not-found') {
          missingUids.push(uid);
        } else {
          throw err;
        }
      }
    }

    return {
      status: missingUids.length > 0 ? 'PARTIAL_MISSING' : 'VERIFIED',
      checkedCount: firebaseUids.length,
      verifiedUids,
      missingUids,
      localOnlyUids,
      message:
        missingUids.length > 0
          ? `${missingUids.length} UID Firebase Authentication tidak ditemukan di proyek Firebase saat ini.`
          : `Seluruh ${verifiedUids.length} UID Firebase Authentication terverifikasi ada.`,
    };
  } catch {
    return {
      status: 'UNAVAILABLE_STARTER_TIER',
      checkedCount: 0,
      verifiedUids: [],
      missingUids: [],
      localOnlyUids,
      message:
        'Verifikasi server Firebase Auth tidak tersedia pada mode Starter Tier (IAM terbatas). UID tetap dipertahankan di tabel users; verifikasi login Google dilakukan saat pengguna masuk.',
    };
  }
}

export async function runRestoreFullBackup(
  defaultDbClient: DbLike,
  rawBackupInput: unknown,
  executingUserId: number,
  executingUserName: string,
  options?: RestoreBackupOptions,
): Promise<RestoreValidationReport> {
  const dbClient = options?.dbClient ?? defaultDbClient;
  const requireConfirmation = options?.requireConfirmation ?? false;
  const saveSafetyBackup = options?.saveSafetyBackup ?? true;

  // 1. Decrypt encrypted envelope if applicable
  let backupObj: Record<string, unknown>;
  try {
    if (isEncryptedBackupEnvelope(rawBackupInput)) {
      backupObj = decryptBackupEnvelope<Record<string, unknown>>(
        rawBackupInput,
        options?.passphrase,
      );
    } else if (rawBackupInput && typeof rawBackupInput === 'object') {
      backupObj = structuredClone(rawBackupInput) as Record<string, unknown>;
    } else {
      throw new BackupValidationError('Format file backup tidak valid atau bukan objek JSON.', {});
    }
  } catch (err) {
    if (err instanceof BackupValidationError) throw err;
    throw new BackupValidationError(
      err instanceof Error ? err.message : 'Gagal membaca file backup.',
      {},
    );
  }

  // Confirmation gate
  const confirmed =
    options?.confirmed === true || (backupObj as { confirmed?: unknown }).confirmed === true;
  if (requireConfirmation && !confirmed) {
    throw new BackupValidationError(
      'Konfirmasi administrator diperlukan sebelum melakukan pemulihan penuh database.',
      {},
    );
  }

  // 2. Validate top-level schemaVersion & data shape
  const schemaVersion =
    typeof backupObj.schemaVersion === 'string' ? backupObj.schemaVersion.trim() : '';
  if (!schemaVersion || !SUPPORTED_BACKUP_SCHEMA_VERSIONS.has(schemaVersion)) {
    throw new BackupValidationError(
      `Versi schema backup "${schemaVersion || 'tidak diketahui'}" tidak didukung. Versi didukung: 1.0 - 1.4.`,
      { schemaVersion },
    );
  }

  if (!backupObj.data || typeof backupObj.data !== 'object' || Array.isArray(backupObj.data)) {
    throw new BackupValidationError('Struktur objek "data" pada file backup tidak valid.', {
      schemaVersion,
    });
  }

  const rawData = backupObj.data as Record<string, unknown>;

  // Ensure every defined backup table property is an Array
  for (const tableName of BACKUP_TABLE_NAMES) {
    const val = rawData[tableName];
    if (val !== undefined && !Array.isArray(val)) {
      throw new BackupValidationError(
        `Kelompok data "${tableName}" harus berupa array.`,
        { schemaVersion },
      );
    }
  }
  if (schemaVersion === '1.4') {
    for (const tableName of BACKUP_TABLE_NAMES) {
      if (!Array.isArray(rawData[tableName])) {
        throw new BackupValidationError(
          `Backup v1.4 wajib menyertakan kelompok data "${tableName}".`,
          { schemaVersion },
        );
      }
    }
  }
  if (!Array.isArray(rawData.academicYears)) {
    throw new BackupValidationError('Backup wajib menyertakan array "academicYears".', {
      schemaVersion,
    });
  }

  const hasUsersInBackup = Array.isArray(rawData.users);
  const schoolSettingsInput = (rawData.schoolSettings ?? []) as Array<Record<string, unknown>>;
  const yearsInput = (rawData.academicYears ?? []) as Array<Record<string, unknown>>;
  const applicantsInput = (rawData.applicants ?? []) as Array<Record<string, unknown>>;
  const parentsInput = (rawData.parents ?? []) as Array<Record<string, unknown>>;
  const docsInput = (rawData.applicantDocuments ?? []) as Array<Record<string, unknown>>;
  const statusInput = (rawData.registrationStatus ?? []) as Array<Record<string, unknown>>;
  const paymentsInput = (rawData.applicantPayments ?? []) as Array<Record<string, unknown>>;
  const paymentTxsInput = (rawData.applicantPaymentTransactions ?? []) as Array<
    Record<string, unknown>
  >;
  const tpaSettingsInput = (rawData.tpaSettings ?? []) as Array<Record<string, unknown>>;
  const tpaScoresInput = (rawData.applicantTpaScores ?? []) as Array<Record<string, unknown>>;
  const tpaHistoryInput = (rawData.tpaHistory ?? []) as Array<Record<string, unknown>>;
  const tpaAnnouncementsInput = (rawData.tpaAnnouncements ?? []) as Array<Record<string, unknown>>;
  const activityLogsInput = (rawData.activityLogs ?? []) as Array<Record<string, unknown>>;
  const usersInputRaw = (rawData.users ?? []) as Array<Record<string, unknown>>;

  // Unprotect encrypted passwordHash fields BEFORE checksum verification & DB validation
  const usersInput: Array<Record<string, unknown>> = [];
  for (let i = 0; i < usersInputRaw.length; i++) {
    const rawUser = usersInputRaw[i];
    const clonedUser = { ...rawUser };
    if (typeof rawUser.passwordHash === 'string' && rawUser.passwordHash.length > 0) {
      clonedUser.passwordHash = decryptPasswordHashFromBackup(
        rawUser.passwordHash,
        options?.encryptionSecretOverride,
      );
    }
    usersInput.push(clonedUser);
  }

  // Re-verify canonical integrity checksum if included in backup (v1.4+)
  const rawIntegrity = backupObj.integrity as { checksumSha256?: unknown } | undefined;
  if (rawIntegrity && typeof rawIntegrity.checksumSha256 === 'string') {
    const dataForHash: Record<string, unknown> = {
      ...rawData,
      ...(hasUsersInBackup ? { users: usersInput } : {}),
    };
    const actualChecksum = computeCanonicalSha256(dataForHash);
    if (actualChecksum !== rawIntegrity.checksumSha256) {
      throw new BackupValidationError(
        'Checksum integritas file backup tidak cocok. File backup mungkin rusak atau termodifikasi.',
        { schemaVersion },
      );
    }
  }

  const userProfilesMetadata = Array.isArray(
    (backupObj.metadata as { userProfiles?: unknown } | undefined)?.userProfiles,
  )
    ? ((backupObj.metadata as { userProfiles: Array<Record<string, unknown>> }).userProfiles ?? [])
    : [];

  const profileByBackupUserId = new Map<number, Record<string, unknown>>();
  for (const prof of userProfilesMetadata) {
    const uid = Number(prof.userId);
    if (Number.isInteger(uid) && uid > 0) {
      profileByBackupUserId.set(uid, prof);
    }
  }

  // 3. Exhaustive Pre-Validation (BEFORE touching DB)
  const invalidRecords: BackupValidationIssue[] = [];
  const missingRelations: BackupValidationIssue[] = [];
  const warnings: string[] = [];

  // Validate schoolSettings (if provided)
  for (let i = 0; i < schoolSettingsInput.length; i++) {
    const st = schoolSettingsInput[i];
    if (
      st.defaultInitialPaymentAmount !== undefined &&
      st.defaultInitialPaymentAmount !== null
    ) {
      requireStrictInt(
        st.defaultInitialPaymentAmount,
        'defaultInitialPaymentAmount',
        'schoolSettings',
        i,
        st.id,
        invalidRecords,
        0,
      );
    }
    parseDateValue(st.updatedAt, false, 'updatedAt', 'schoolSettings', i, st.id, invalidRecords);
  }

  // Validate users
  const backupUserIdSet = new Set<number>();
  const seenUserUids = new Set<string>();
  const seenUsernames = new Set<string>();
  for (let i = 0; i < usersInput.length; i++) {
    const u = usersInput[i];
    const oldId = requireStrictInt(u.id, 'id', 'users', i, u.id, invalidRecords, 1);
    if (backupUserIdSet.has(oldId)) {
      invalidRecords.push({
        table: 'users',
        index: i,
        recordId: oldId,
        field: 'id',
        reason: `ID pengguna duplikat (${oldId}).`,
      });
    }
    backupUserIdSet.add(oldId);

    const uid = requireNonEmptyString(u.uid, 'uid', 'users', i, oldId, invalidRecords).trim();
    const uname = requireNonEmptyString(
      u.username,
      'username',
      'users',
      i,
      oldId,
      invalidRecords,
    )
      .trim()
      .toLowerCase();
    requireNonEmptyString(u.email, 'email', 'users', i, oldId, invalidRecords);
    requireNonEmptyString(u.role, 'role', 'users', i, oldId, invalidRecords);

    if (typeof u.isActive !== 'boolean') {
      invalidRecords.push({
        table: 'users',
        index: i,
        recordId: oldId,
        field: 'isActive',
        reason: 'Field boolean "isActive" tidak valid.',
      });
    }

    if (uid) {
      if (seenUserUids.has(uid)) {
        invalidRecords.push({
          table: 'users',
          index: i,
          recordId: oldId,
          field: 'uid',
          reason: `UID pengguna duplikat (${uid}).`,
        });
      }
      seenUserUids.add(uid);
    }
    if (uname) {
      if (seenUsernames.has(uname)) {
        invalidRecords.push({
          table: 'users',
          index: i,
          recordId: oldId,
          field: 'username',
          reason: `Username pengguna duplikat (${uname}).`,
        });
      }
      seenUsernames.add(uname);
    }

    if (u.passwordHash !== null && u.passwordHash !== undefined) {
      if (typeof u.passwordHash !== 'string' || !looksLikeValidPasswordHash(u.passwordHash)) {
        invalidRecords.push({
          table: 'users',
          index: i,
          recordId: oldId,
          field: 'passwordHash',
          reason: 'passwordHash bukan format hash yang aman (plaintext tidak diizinkan).',
        });
      }
    }

    parseDateValue(u.lastLoginAt, false, 'lastLoginAt', 'users', i, oldId, invalidRecords);
    parseDateValue(u.createdAt, false, 'createdAt', 'users', i, oldId, invalidRecords);
    parseDateValue(u.updatedAt, false, 'updatedAt', 'users', i, oldId, invalidRecords);
  }

  // Helper to check user FK in backup before transaction
  const checkUserFk = (
    rawUserId: unknown,
    table: string,
    index: number,
    recordId: unknown,
    field: string,
  ) => {
    if (rawUserId === null || rawUserId === undefined) return;
    const uidNum = parseOptionalInt(rawUserId, field, table, index, recordId, invalidRecords);
    if (uidNum === null) return;
    if (hasUsersInBackup && !backupUserIdSet.has(uidNum)) {
      missingRelations.push({
        table,
        index,
        recordId: recordId != null ? String(recordId) : null,
        field,
        missingTargetId: uidNum,
        reason: `Relasi pengguna "${field}=${uidNum}" pada tabel "${table}" tidak ditemukan dalam data users backup.`,
      });
    }
  };

  // Validate academicYears
  const backupYearIdSet = new Set<number>();
  const seenYearCodes = new Set<string>();
  for (let i = 0; i < yearsInput.length; i++) {
    const y = yearsInput[i];
    const oldId = requireStrictInt(y.id, 'id', 'academicYears', i, y.id, invalidRecords, 1);
    if (backupYearIdSet.has(oldId)) {
      invalidRecords.push({
        table: 'academicYears',
        index: i,
        recordId: oldId,
        field: 'id',
        reason: `ID tahun ajaran duplikat (${oldId}).`,
      });
    }
    backupYearIdSet.add(oldId);

    const code = requireNonEmptyString(
      y.code,
      'code',
      'academicYears',
      i,
      oldId,
      invalidRecords,
    ).trim();
    if (code) {
      if (seenYearCodes.has(code)) {
        invalidRecords.push({
          table: 'academicYears',
          index: i,
          recordId: oldId,
          field: 'code',
          reason: `Kode tahun ajaran duplikat (${code}).`,
        });
      }
      seenYearCodes.add(code);
    }
    requireNonEmptyString(y.name, 'name', 'academicYears', i, oldId, invalidRecords);
    requireNonEmptyString(
      y.registrationPrefix,
      'registrationPrefix',
      'academicYears',
      i,
      oldId,
      invalidRecords,
    );
    requireStrictInt(y.quota, 'quota', 'academicYears', i, oldId, invalidRecords, 0);
    requireStrictInt(
      y.initialPaymentNominal,
      'initialPaymentNominal',
      'academicYears',
      i,
      oldId,
      invalidRecords,
      0,
    );
    checkUserFk(y.createdBy, 'academicYears', i, oldId, 'createdBy');
    parseDateValue(y.createdAt, false, 'createdAt', 'academicYears', i, oldId, invalidRecords);
    parseDateValue(y.updatedAt, false, 'updatedAt', 'academicYears', i, oldId, invalidRecords);
  }

  // Validate applicants
  const backupApplicantIdSet = new Set<number>();
  const seenRegNumbers = new Set<string>();
  for (let i = 0; i < applicantsInput.length; i++) {
    const a = applicantsInput[i];
    const oldId = requireStrictInt(a.id, 'id', 'applicants', i, a.id, invalidRecords, 1);
    if (backupApplicantIdSet.has(oldId)) {
      invalidRecords.push({
        table: 'applicants',
        index: i,
        recordId: oldId,
        field: 'id',
        reason: `ID pendaftar duplikat (${oldId}).`,
      });
    }
    backupApplicantIdSet.add(oldId);

    const oldYearId = requireStrictInt(
      a.academicYearId,
      'academicYearId',
      'applicants',
      i,
      oldId,
      invalidRecords,
      1,
    );
    if (!backupYearIdSet.has(oldYearId)) {
      missingRelations.push({
        table: 'applicants',
        index: i,
        recordId: oldId,
        field: 'academicYearId',
        missingTargetId: oldYearId,
        reason: `Pendaftar id=${oldId} merujuk academicYearId=${oldYearId} yang tidak ada dalam backup.`,
      });
    }

    const regNum = requireNonEmptyString(
      a.registrationNumber,
      'registrationNumber',
      'applicants',
      i,
      oldId,
      invalidRecords,
    ).trim();
    if (regNum) {
      if (seenRegNumbers.has(regNum)) {
        invalidRecords.push({
          table: 'applicants',
          index: i,
          recordId: oldId,
          field: 'registrationNumber',
          reason: `Nomor pendaftaran duplikat (${regNum}).`,
        });
      }
      seenRegNumbers.add(regNum);
    }

    for (const reqField of [
      'registrationDate',
      'fullName',
      'gender',
      'nisn',
      'birthPlace',
      'birthDate',
      'religion',
      'address',
      'village',
      'district',
      'city',
      'province',
      'whatsappNumber',
      'originSchoolName',
      'graduationYear',
      'registrationPath',
    ]) {
      requireNonEmptyString(a[reqField], reqField, 'applicants', i, oldId, invalidRecords);
    }

    requireStrictInt(
      a.initialPaymentAmount,
      'initialPaymentAmount',
      'applicants',
      i,
      oldId,
      invalidRecords,
      0,
    );

    if (
      a.initialPaymentProofData !== null &&
      a.initialPaymentProofData !== undefined &&
      (typeof a.initialPaymentProofData !== 'string' ||
        a.initialPaymentProofData.trim().length === 0)
    ) {
      invalidRecords.push({
        table: 'applicants',
        index: i,
        recordId: oldId,
        field: 'initialPaymentProofData',
        reason: 'Bukti pembayaran awal korup atau kosong.',
      });
    }

    checkUserFk(a.createdBy, 'applicants', i, oldId, 'createdBy');
    checkUserFk(a.updatedBy, 'applicants', i, oldId, 'updatedBy');
    parseDateValue(a.createdAt, false, 'createdAt', 'applicants', i, oldId, invalidRecords);
    parseDateValue(a.updatedAt, false, 'updatedAt', 'applicants', i, oldId, invalidRecords);
  }

  // Validate parents (1:1 per applicant)
  const seenParentAppIds = new Set<number>();
  for (let i = 0; i < parentsInput.length; i++) {
    const p = parentsInput[i];
    const oldAppId = requireStrictInt(
      p.applicantId,
      'applicantId',
      'parents',
      i,
      p.id,
      invalidRecords,
      1,
    );
    if (!backupApplicantIdSet.has(oldAppId)) {
      missingRelations.push({
        table: 'parents',
        index: i,
        recordId: p.id != null ? String(p.id) : null,
        field: 'applicantId',
        missingTargetId: oldAppId,
        reason: `Data orang tua index=${i} merujuk applicantId=${oldAppId} yang tidak ada dalam backup.`,
      });
    }
    if (seenParentAppIds.has(oldAppId)) {
      invalidRecords.push({
        table: 'parents',
        index: i,
        recordId: p.id != null ? String(p.id) : null,
        field: 'applicantId',
        reason: `Data orang tua duplikat untuk applicantId=${oldAppId}.`,
      });
    }
    seenParentAppIds.add(oldAppId);
    requireNonEmptyString(p.fatherName, 'fatherName', 'parents', i, p.id, invalidRecords);
    requireNonEmptyString(p.motherName, 'motherName', 'parents', i, p.id, invalidRecords);
    parseDateValue(p.updatedAt, false, 'updatedAt', 'parents', i, p.id, invalidRecords);
  }

  // Validate applicantDocuments
  for (let i = 0; i < docsInput.length; i++) {
    const d = docsInput[i];
    const oldAppId = requireStrictInt(
      d.applicantId,
      'applicantId',
      'applicantDocuments',
      i,
      d.id,
      invalidRecords,
      1,
    );
    if (!backupApplicantIdSet.has(oldAppId)) {
      missingRelations.push({
        table: 'applicantDocuments',
        index: i,
        recordId: d.id != null ? String(d.id) : null,
        field: 'applicantId',
        missingTargetId: oldAppId,
        reason: `Dokumen id=${String(d.id ?? i)} merujuk applicantId=${oldAppId} yang tidak ada.`,
      });
    }
    requireNonEmptyString(
      d.documentType,
      'documentType',
      'applicantDocuments',
      i,
      d.id,
      invalidRecords,
    );
    requireNonEmptyString(d.fileName, 'fileName', 'applicantDocuments', i, d.id, invalidRecords);
    requireNonEmptyString(d.mimeType, 'mimeType', 'applicantDocuments', i, d.id, invalidRecords);
    requireStrictInt(d.fileSize, 'fileSize', 'applicantDocuments', i, d.id, invalidRecords, 0);
    const fileData = requireNonEmptyString(
      d.fileData,
      'fileData',
      'applicantDocuments',
      i,
      d.id,
      invalidRecords,
    );
    if (fileData.startsWith('data:') && !fileData.includes(',')) {
      invalidRecords.push({
        table: 'applicantDocuments',
        index: i,
        recordId: d.id != null ? String(d.id) : null,
        field: 'fileData',
        reason: 'Format data URL pada fileData dokumen tidak lengkap/rusak.',
      });
    }
    checkUserFk(d.uploadedBy, 'applicantDocuments', i, d.id, 'uploadedBy');
    parseDateValue(d.uploadedAt, false, 'uploadedAt', 'applicantDocuments', i, d.id, invalidRecords);
  }

  // Validate registrationStatus
  for (let i = 0; i < statusInput.length; i++) {
    const s = statusInput[i];
    const oldAppId = requireStrictInt(
      s.applicantId,
      'applicantId',
      'registrationStatus',
      i,
      s.id,
      invalidRecords,
      1,
    );
    if (!backupApplicantIdSet.has(oldAppId)) {
      missingRelations.push({
        table: 'registrationStatus',
        index: i,
        recordId: s.id != null ? String(s.id) : null,
        field: 'applicantId',
        missingTargetId: oldAppId,
        reason: `Riwayat status id=${String(s.id ?? i)} merujuk applicantId=${oldAppId} yang tidak ada.`,
      });
    }
    requireNonEmptyString(s.status, 'status', 'registrationStatus', i, s.id, invalidRecords);
    checkUserFk(s.changedBy, 'registrationStatus', i, s.id, 'changedBy');
    parseDateValue(s.changedAt, false, 'changedAt', 'registrationStatus', i, s.id, invalidRecords);
  }

  // Validate applicantPayments (strict integer checks — NO silent default replacement)
  const PAYMENT_INT_FIELDS = [
    'sppMonthly',
    'sppMonths',
    'uppAmount',
    'praktikKomputer',
    'uangKegiatan',
    'uangOsis',
    'uangPramuka',
    'uangPerpustakaan',
    'tesPsikologi',
    'bukuHk3p',
    'fotoKartuAsuransi',
    'sampulRapor',
    'qtyKaosOlahraga',
    'priceKaosOlahraga',
    'qtySeragamNasional',
    'priceSeragamNasional',
    'qtySeragamPramuka',
    'priceSeragamPramuka',
    'qtySeragamYayasan',
    'priceSeragamYayasan',
    'qtySeragamBatik',
    'priceSeragamBatik',
    'qtySeragamKhusus',
    'priceSeragamKhusus',
  ] as const;

  const seenPaymentAppIds = new Set<number>();
  for (let i = 0; i < paymentsInput.length; i++) {
    const pm = paymentsInput[i];
    const oldAppId = requireStrictInt(
      pm.applicantId,
      'applicantId',
      'applicantPayments',
      i,
      pm.id,
      invalidRecords,
      1,
    );
    if (!backupApplicantIdSet.has(oldAppId)) {
      missingRelations.push({
        table: 'applicantPayments',
        index: i,
        recordId: pm.id != null ? String(pm.id) : null,
        field: 'applicantId',
        missingTargetId: oldAppId,
        reason: `Rincian pembayaran merujuk applicantId=${oldAppId} yang tidak ada.`,
      });
    }
    if (seenPaymentAppIds.has(oldAppId)) {
      invalidRecords.push({
        table: 'applicantPayments',
        index: i,
        recordId: pm.id != null ? String(pm.id) : null,
        field: 'applicantId',
        reason: `Rincian pembayaran duplikat untuk applicantId=${oldAppId}.`,
      });
    }
    seenPaymentAppIds.add(oldAppId);

    for (const f of PAYMENT_INT_FIELDS) {
      requireStrictInt(pm[f], f, 'applicantPayments', i, pm.id, invalidRecords, 0);
    }
    checkUserFk(pm.updatedBy, 'applicantPayments', i, pm.id, 'updatedBy');
    parseDateValue(pm.createdAt, false, 'createdAt', 'applicantPayments', i, pm.id, invalidRecords);
    parseDateValue(pm.updatedAt, false, 'updatedAt', 'applicantPayments', i, pm.id, invalidRecords);
  }

  // Validate applicantPaymentTransactions
  for (let i = 0; i < paymentTxsInput.length; i++) {
    const ptx = paymentTxsInput[i];
    const oldAppId = requireStrictInt(
      ptx.applicantId,
      'applicantId',
      'applicantPaymentTransactions',
      i,
      ptx.id,
      invalidRecords,
      1,
    );
    if (!backupApplicantIdSet.has(oldAppId)) {
      missingRelations.push({
        table: 'applicantPaymentTransactions',
        index: i,
        recordId: ptx.id != null ? String(ptx.id) : null,
        field: 'applicantId',
        missingTargetId: oldAppId,
        reason: `Transaksi pembayaran id=${String(ptx.id ?? i)} merujuk applicantId=${oldAppId} yang tidak ada.`,
      });
    }
    requireStrictInt(
      ptx.amount,
      'amount',
      'applicantPaymentTransactions',
      i,
      ptx.id,
      invalidRecords,
      0,
    );
    requireNonEmptyString(
      ptx.paymentDate,
      'paymentDate',
      'applicantPaymentTransactions',
      i,
      ptx.id,
      invalidRecords,
    );
    requireNonEmptyString(
      ptx.paymentMethod,
      'paymentMethod',
      'applicantPaymentTransactions',
      i,
      ptx.id,
      invalidRecords,
    );
    requireNonEmptyString(
      ptx.status,
      'status',
      'applicantPaymentTransactions',
      i,
      ptx.id,
      invalidRecords,
    );
    if (ptx.allocations !== null && ptx.allocations !== undefined && !Array.isArray(ptx.allocations)) {
      invalidRecords.push({
        table: 'applicantPaymentTransactions',
        index: i,
        recordId: ptx.id != null ? String(ptx.id) : null,
        field: 'allocations',
        reason: 'Field JSONB "allocations" harus berupa array atau null.',
      });
    }
    if (
      ptx.proofData !== null &&
      ptx.proofData !== undefined &&
      (typeof ptx.proofData !== 'string' || ptx.proofData.trim().length === 0)
    ) {
      invalidRecords.push({
        table: 'applicantPaymentTransactions',
        index: i,
        recordId: ptx.id != null ? String(ptx.id) : null,
        field: 'proofData',
        reason: 'Bukti pembayaran transaksi (proofData) korup atau kosong.',
      });
    }
    checkUserFk(ptx.createdBy, 'applicantPaymentTransactions', i, ptx.id, 'createdBy');
    parseDateValue(
      ptx.createdAt,
      false,
      'createdAt',
      'applicantPaymentTransactions',
      i,
      ptx.id,
      invalidRecords,
    );
  }

  // Validate tpaSettings (1 per academicYear)
  const seenTpaYearIds = new Set<number>();
  for (let i = 0; i < tpaSettingsInput.length; i++) {
    const ts = tpaSettingsInput[i];
    const oldYearId = requireStrictInt(
      ts.academicYearId,
      'academicYearId',
      'tpaSettings',
      i,
      ts.id,
      invalidRecords,
      1,
    );
    if (!backupYearIdSet.has(oldYearId)) {
      missingRelations.push({
        table: 'tpaSettings',
        index: i,
        recordId: ts.id != null ? String(ts.id) : null,
        field: 'academicYearId',
        missingTargetId: oldYearId,
        reason: `Pengaturan TPA merujuk academicYearId=${oldYearId} yang tidak ada.`,
      });
    }
    if (seenTpaYearIds.has(oldYearId)) {
      invalidRecords.push({
        table: 'tpaSettings',
        index: i,
        recordId: ts.id != null ? String(ts.id) : null,
        field: 'academicYearId',
        reason: `Pengaturan TPA duplikat untuk academicYearId=${oldYearId}.`,
      });
    }
    seenTpaYearIds.add(oldYearId);
    requireStrictInt(ts.passingScore, 'passingScore', 'tpaSettings', i, ts.id, invalidRecords, 0);
    parseDateValue(ts.lastSyncedAt, false, 'lastSyncedAt', 'tpaSettings', i, ts.id, invalidRecords);
    parseDateValue(ts.updatedAt, false, 'updatedAt', 'tpaSettings', i, ts.id, invalidRecords);
  }

  // Validate applicantTpaScores (1 per applicant)
  const seenTpaScoreAppIds = new Set<number>();
  for (let i = 0; i < tpaScoresInput.length; i++) {
    const sc = tpaScoresInput[i];
    const oldAppId = requireStrictInt(
      sc.applicantId,
      'applicantId',
      'applicantTpaScores',
      i,
      sc.id,
      invalidRecords,
      1,
    );
    if (!backupApplicantIdSet.has(oldAppId)) {
      missingRelations.push({
        table: 'applicantTpaScores',
        index: i,
        recordId: sc.id != null ? String(sc.id) : null,
        field: 'applicantId',
        missingTargetId: oldAppId,
        reason: `Nilai TPA merujuk applicantId=${oldAppId} yang tidak ada.`,
      });
    }
    if (seenTpaScoreAppIds.has(oldAppId)) {
      invalidRecords.push({
        table: 'applicantTpaScores',
        index: i,
        recordId: sc.id != null ? String(sc.id) : null,
        field: 'applicantId',
        reason: `Nilai TPA ganda terdeteksi untuk applicantId=${oldAppId}.`,
      });
    }
    seenTpaScoreAppIds.add(oldAppId);
    parseOptionalInt(sc.score, 'score', 'applicantTpaScores', i, sc.id, invalidRecords);
    checkUserFk(sc.inputByUserId, 'applicantTpaScores', i, sc.id, 'inputByUserId');
    parseDateValue(sc.createdAt, false, 'createdAt', 'applicantTpaScores', i, sc.id, invalidRecords);
    parseDateValue(sc.updatedAt, false, 'updatedAt', 'applicantTpaScores', i, sc.id, invalidRecords);
  }

  // Validate tpaHistory
  for (let i = 0; i < tpaHistoryInput.length; i++) {
    const th = tpaHistoryInput[i];
    const oldYearId = parseOptionalInt(
      th.academicYearId,
      'academicYearId',
      'tpaHistory',
      i,
      th.id,
      invalidRecords,
    );
    if (oldYearId !== null && !backupYearIdSet.has(oldYearId)) {
      missingRelations.push({
        table: 'tpaHistory',
        index: i,
        recordId: th.id != null ? String(th.id) : null,
        field: 'academicYearId',
        missingTargetId: oldYearId,
        reason: `Riwayat TPA merujuk academicYearId=${oldYearId} yang tidak ada.`,
      });
    }
    const oldAppId = parseOptionalInt(
      th.applicantId,
      'applicantId',
      'tpaHistory',
      i,
      th.id,
      invalidRecords,
    );
    if (oldAppId !== null && !backupApplicantIdSet.has(oldAppId)) {
      missingRelations.push({
        table: 'tpaHistory',
        index: i,
        recordId: th.id != null ? String(th.id) : null,
        field: 'applicantId',
        missingTargetId: oldAppId,
        reason: `Riwayat TPA merujuk applicantId=${oldAppId} yang tidak ada.`,
      });
    }
    requireNonEmptyString(th.actionType, 'actionType', 'tpaHistory', i, th.id, invalidRecords);
    requireNonEmptyString(th.newValue, 'newValue', 'tpaHistory', i, th.id, invalidRecords);
    requireNonEmptyString(
      th.changedByName,
      'changedByName',
      'tpaHistory',
      i,
      th.id,
      invalidRecords,
    );
    parseDateValue(th.createdAt, false, 'createdAt', 'tpaHistory', i, th.id, invalidRecords);
  }

  // Validate tpaAnnouncements
  const seenAnnouncementNumbers = new Set<string>();
  for (let i = 0; i < tpaAnnouncementsInput.length; i++) {
    const an = tpaAnnouncementsInput[i];
    const annNum = requireNonEmptyString(
      an.announcementNumber,
      'announcementNumber',
      'tpaAnnouncements',
      i,
      an.id,
      invalidRecords,
    ).trim();
    if (annNum) {
      if (seenAnnouncementNumbers.has(annNum)) {
        invalidRecords.push({
          table: 'tpaAnnouncements',
          index: i,
          recordId: an.id != null ? String(an.id) : null,
          field: 'announcementNumber',
          reason: `Nomor pengumuman TPA duplikat (${annNum}).`,
        });
      }
      seenAnnouncementNumbers.add(annNum);
    }
    const oldYearId = parseOptionalInt(
      an.academicYearId,
      'academicYearId',
      'tpaAnnouncements',
      i,
      an.id,
      invalidRecords,
    );
    if (oldYearId !== null && !backupYearIdSet.has(oldYearId)) {
      missingRelations.push({
        table: 'tpaAnnouncements',
        index: i,
        recordId: an.id != null ? String(an.id) : null,
        field: 'academicYearId',
        missingTargetId: oldYearId,
        reason: `Pengumuman TPA merujuk academicYearId=${oldYearId} yang tidak ada.`,
      });
    }
    requireNonEmptyString(
      an.announcementDate,
      'announcementDate',
      'tpaAnnouncements',
      i,
      an.id,
      invalidRecords,
    );
    requireNonEmptyString(
      an.academicYearCode,
      'academicYearCode',
      'tpaAnnouncements',
      i,
      an.id,
      invalidRecords,
    );
    requireNonEmptyString(
      an.announcementType,
      'announcementType',
      'tpaAnnouncements',
      i,
      an.id,
      invalidRecords,
    );
    requireNonEmptyString(
      an.principalName,
      'principalName',
      'tpaAnnouncements',
      i,
      an.id,
      invalidRecords,
    );
    requireNonEmptyString(
      an.createdByName,
      'createdByName',
      'tpaAnnouncements',
      i,
      an.id,
      invalidRecords,
    );
    requireStrictInt(
      an.participantCount,
      'participantCount',
      'tpaAnnouncements',
      i,
      an.id,
      invalidRecords,
      0,
    );
    requireStrictInt(
      an.passingScoreSnapshot,
      'passingScoreSnapshot',
      'tpaAnnouncements',
      i,
      an.id,
      invalidRecords,
      0,
    );
    if (!Array.isArray(an.snapshotItems)) {
      invalidRecords.push({
        table: 'tpaAnnouncements',
        index: i,
        recordId: an.id != null ? String(an.id) : null,
        field: 'snapshotItems',
        reason: 'Field arsip snapshotItems pada pengumuman TPA harus berupa array JSON.',
      });
    }
    parseDateValue(an.createdAt, false, 'createdAt', 'tpaAnnouncements', i, an.id, invalidRecords);
  }

  // Validate activityLogs
  for (let i = 0; i < activityLogsInput.length; i++) {
    const lg = activityLogsInput[i];
    checkUserFk(lg.userId, 'activityLogs', i, lg.id, 'userId');
    requireNonEmptyString(lg.userName, 'userName', 'activityLogs', i, lg.id, invalidRecords);
    requireNonEmptyString(lg.action, 'action', 'activityLogs', i, lg.id, invalidRecords);
    requireNonEmptyString(lg.entityType, 'entityType', 'activityLogs', i, lg.id, invalidRecords);
    requireNonEmptyString(lg.description, 'description', 'activityLogs', i, lg.id, invalidRecords);
    parseDateValue(lg.createdAt, false, 'createdAt', 'activityLogs', i, lg.id, invalidRecords);
  }

  if (invalidRecords.length > 0 || missingRelations.length > 0) {
    const firstMsg =
      missingRelations[0]?.reason ||
      invalidRecords[0]?.reason ||
      'Validasi data backup gagal.';
    throw new BackupValidationError(
      `Restore dibatalkan sebelum mengubah database: ${firstMsg} (${invalidRecords.length} data tidak valid, ${missingRelations.length} relasi tidak ditemukan).`,
      {
        success: false,
        schemaVersion,
        invalidRecords,
        missingRelations,
      },
    );
  }

  // 4. Create automatic safety backup BEFORE replacement (best-effort if container disk is writable)
  let safetyBackupPath: string | null = null;
  if (saveSafetyBackup) {
    try {
      const preSnapshot = await runExportFullBackup(dbClient);
      const protectedPreSnapshot = protectBackupUsersInPlace(
        preSnapshot,
        options?.encryptionSecretOverride,
      );
      const targetDir =
        options?.safetyBackupDir || path.resolve(process.cwd(), 'backups');
      await fs.promises.mkdir(targetDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const filePath = path.join(targetDir, `pre-restore-safety-${stamp}.json`);
      await fs.promises.writeFile(
        filePath,
        JSON.stringify(protectedPreSnapshot, null, 2),
        'utf8',
      );
      safetyBackupPath = filePath;
    } catch (fsErr) {
      const fsMsg = fsErr instanceof Error ? fsErr.message : String(fsErr);
      console.warn('Skipping local pre-restore safety file write:', fsMsg);
      warnings.push(
        'Cadangan pengaman file lokal tidak dapat ditulis pada filesystem container; pemulihan tetap dijalankan secara atomik dalam transaksi database Cloud SQL.',
      );
    }
  }

  // Compute expected aggregates for post-restore validation inside transaction
  const expectedDocumentBytes = docsInput.reduce(
    (sum, d) => sum + String(d.fileData || '').length,
    0,
  );
  const expectedPaymentTxTotal = paymentTxsInput.reduce(
    (sum, p) => sum + Number(ptxAmount(p)),
    0,
  );
  const expectedUppSum = paymentsInput.reduce((sum, p) => sum + Number(p.uppAmount), 0);
  const expectedAnnouncementSnapshots = tpaAnnouncementsInput.map((an) => ({
    announcementNumber: String(an.announcementNumber).trim(),
    snapshotSha256: computeCanonicalSha256(an.snapshotItems),
  }));

  // 5. Execute Atomic Database Transaction
  const txResult = await dbClient.transaction(async (tx) => {
    const beforeCounts = await countAllBackupTables(tx);

    // Snapshot notification applicant links before replacing applicants
    const existingNotifs = await tx
      .select({
        id: notifications.id,
        relatedApplicantId: notifications.relatedApplicantId,
      })
      .from(notifications);

    // Build userIdMap & safely reconcile users WITHOUT wiping active users or breaking current Admin
    const existingUsers = await tx
      .select()
      .from(users)
      .orderBy(asc(users.id));

    const executingAdmin = existingUsers.find((u) => u.id === executingUserId) || null;
    if (executingAdmin && (!executingAdmin.isActive || executingAdmin.role !== 'ADMINISTRATOR')) {
      throw new BackupValidationError(
        'Akun administrator yang menjalankan restore harus berstatus aktif.',
        { schemaVersion, beforeCounts },
      );
    }

    const userIdMap = new Map<number, number>();
    const existingById = new Map(existingUsers.map((u) => [u.id, u]));
    const existingByUid = new Map(existingUsers.map((u) => [u.uid, u]));
    const existingByUsername = new Map(
      existingUsers.map((u) => [u.username.trim().toLowerCase(), u]),
    );
    const existingByEmail = new Map<string, typeof users.$inferSelect>();
    for (const eu of existingUsers) {
      const em = eu.email.trim().toLowerCase();
      if (em && !existingByEmail.has(em)) {
        existingByEmail.set(em, eu);
      }
    }

    let usersUpdatedCount = 0;
    let usersInsertedCount = 0;
    const touchedDbUserIds = new Set<number>();

    if (hasUsersInBackup) {
      for (const bu of usersInput) {
        const oldUserId = Number(bu.id);
        const uid = String(bu.uid).trim();
        const username = String(bu.username).trim().toLowerCase();
        const email = String(bu.email).trim().toLowerCase();
        const role = String(bu.role).trim();
        const isActive = Boolean(bu.isActive);
        const permissions = bu.permissions
          ? (bu.permissions as UserPermissions)
          : getDefaultPermissions(role);
        const passwordHash =
          typeof bu.passwordHash === 'string' && bu.passwordHash.length > 0
            ? bu.passwordHash
            : null;
        const lastLoginAt = bu.lastLoginAt ? new Date(String(bu.lastLoginAt)) : null;
        const createdAt = bu.createdAt ? new Date(String(bu.createdAt)) : new Date();
        const updatedAt = bu.updatedAt ? new Date(String(bu.updatedAt)) : new Date();

        const matchUid = existingByUid.get(uid);
        const matchUsername = existingByUsername.get(username);
        const matchEmail = email ? existingByEmail.get(email) : undefined;

        if (matchUid && matchUsername && matchUid.id !== matchUsername.id) {
          throw new BackupValidationError(
            `Konflik akun pengguna: UID "${uid}" (userId=${matchUid.id}) dan username "${username}" (userId=${matchUsername.id}) merujuk dua akun berbeda di database.`,
            { schemaVersion, beforeCounts },
          );
        }

        const matched = matchUid || matchUsername || matchEmail;
        if (matched) {
          userIdMap.set(oldUserId, matched.id);
          touchedDbUserIds.add(matched.id);

          if (matched.id === executingUserId) {
            // Protect executing administrator account: never disable, downgrade, or overwrite UID/permissions destructively
            const protectedPerms = resolveEffectivePermissions('ADMINISTRATOR', null);
            await tx
              .update(users)
              .set({
                role: 'ADMINISTRATOR',
                isActive: true,
                permissions: protectedPerms,
                updatedAt: new Date(),
              })
              .where(eq(users.id, matched.id));
            if (uid !== matched.uid) {
              warnings.push(
                `Akun administrator aktif (id=${matched.id}) dilindungi: UID aktif dipertahankan.`,
              );
            }
            if (!isActive || role !== 'ADMINISTRATOR') {
              warnings.push(
                `Akun administrator aktif (id=${matched.id}) dicegah dari penonaktifan/penurunan hak akses oleh data backup.`,
              );
            }
          } else {
            // Update matched user preserving UID, username, email, exact passwordHash (no re-hash!), role, permissions, timestamps
            const [updatedUser] = await tx
              .update(users)
              .set({
                uid,
                username,
                email,
                passwordHash,
                role,
                isActive,
                permissions,
                lastLoginAt,
                createdAt,
                updatedAt,
              })
              .where(eq(users.id, matched.id))
              .returning();
            existingByUid.set(updatedUser.uid, updatedUser);
            existingByUsername.set(updatedUser.username.toLowerCase(), updatedUser);
            usersUpdatedCount += 1;
          }

          const prof = profileByBackupUserId.get(oldUserId);
          if (prof) {
            await tx
              .insert(profiles)
              .values({
                userId: matched.id,
                fullName: String(prof.fullName || username),
                phone: prof.phone ? String(prof.phone) : null,
                position: prof.position ? String(prof.position) : null,
                avatarUrl: prof.avatarUrl ? String(prof.avatarUrl) : null,
                themePreference: String(prof.themePreference || 'light'),
                updatedAt: prof.updatedAt ? new Date(String(prof.updatedAt)) : new Date(),
              })
              .onConflictDoUpdate({
                target: profiles.userId,
                set: {
                  fullName: String(prof.fullName || username),
                  phone: prof.phone ? String(prof.phone) : null,
                  position: prof.position ? String(prof.position) : null,
                  avatarUrl: prof.avatarUrl ? String(prof.avatarUrl) : null,
                  themePreference: String(prof.themePreference || 'light'),
                  updatedAt: prof.updatedAt ? new Date(String(prof.updatedAt)) : new Date(),
                },
              });
          }
        } else {
          // Insert new restored user with exact UID, username, email, passwordHash (no re-hash!), role, permissions, timestamps
          const [insertedUser] = await tx
            .insert(users)
            .values({
              uid,
              username,
              email,
              passwordHash,
              role,
              isActive,
              permissions,
              lastLoginAt,
              createdAt,
              updatedAt,
            })
            .returning();

          userIdMap.set(oldUserId, insertedUser.id);
          touchedDbUserIds.add(insertedUser.id);
          existingById.set(insertedUser.id, insertedUser);
          existingByUid.set(insertedUser.uid, insertedUser);
          existingByUsername.set(insertedUser.username.toLowerCase(), insertedUser);
          usersInsertedCount += 1;

          const prof = profileByBackupUserId.get(oldUserId);
          await tx.insert(profiles).values({
            userId: insertedUser.id,
            fullName: prof?.fullName ? String(prof.fullName) : username,
            phone: prof?.phone ? String(prof.phone) : null,
            position: prof?.position ? String(prof.position) : null,
            avatarUrl: prof?.avatarUrl ? String(prof.avatarUrl) : null,
            themePreference: prof?.themePreference ? String(prof.themePreference) : 'light',
            updatedAt: prof?.updatedAt ? new Date(String(prof.updatedAt)) : new Date(),
          });
        }
      }

      // Ensure at least one active administrator exists
      const postUserCheck = await tx.select().from(users);
      const activeAdmins = postUserCheck.filter(
        (u) => u.isActive && u.role === 'ADMINISTRATOR',
      );
      if (activeAdmins.length === 0) {
        throw new BackupValidationError(
          'Proses restore dibatalkan karena tidak ada akun Administrator aktif yang tersisa.',
          { schemaVersion, beforeCounts },
        );
      }
    } else {
      // Legacy v1.3 backup without users array: preserve existing DB users and map matching IDs where available
      for (const eu of existingUsers) {
        userIdMap.set(eu.id, eu.id);
      }
      warnings.push(
        `Backup versi ${schemaVersion} tidak menyertakan tabel users; akun pengguna database saat ini dipertahankan.`,
      );
    }

    const preservedExistingActiveCount = existingUsers.filter(
      (u) => u.isActive && !touchedDbUserIds.has(u.id),
    ).length;

    const resolveMappedUserId = (
      rawOldId: unknown,
      table: string,
      field: string,
      recordId: unknown,
    ): number | null => {
      if (rawOldId === null || rawOldId === undefined) return null;
      const num = Number(rawOldId);
      const mapped = userIdMap.get(num);
      if (mapped !== undefined) return mapped;
      if (!hasUsersInBackup) {
        // Legacy v1.3 backup lacked users export; do NOT falsely attribute to executing admin
        return null;
      }
      throw new BackupValidationError(
        `Relasi pengguna tidak ditemukan saat pemetaan userIdMap (${table}.${field}=${num}, record=${String(recordId)}).`,
        {
          schemaVersion,
          beforeCounts,
          missingRelations: [
            {
              table,
              recordId: recordId != null ? String(recordId) : null,
              field,
              missingTargetId: num,
              reason: `userId=${num} tidak ada di userIdMap.`,
            },
          ],
        },
      );
    };

    // Delete in strict child-to-parent FK order (NEVER delete users, profiles, notifications, or workspace tables!)
    await tx.delete(tpaHistory);
    await tx.delete(tpaAnnouncements);
    await tx.delete(applicantTpaScores);
    await tx.delete(tpaSettings);
    await tx.delete(applicantPaymentTransactions);
    await tx.delete(applicantPayments);
    await tx.delete(registrationStatus);
    await tx.delete(applicantDocuments);
    await tx.delete(parents);
    await tx.delete(applicants);
    await tx.delete(academicYears);
    await tx.delete(activityLogs);

    // 6. Restore schoolSettings (UPDATE if exists, INSERT if empty; leave untouched if absent in backup)
    if (schoolSettingsInput.length > 0 && schoolSettingsInput[0]) {
      const st = schoolSettingsInput[0];
      const existingSettings = await tx.select().from(schoolSettings).limit(1);
      const settingsValues = {
        schoolName: String(st.schoolName ?? 'SMP Xaverius Metro'),
        appName: String(st.appName ?? 'SPMB SMP XAVERIUS METRO'),
        tagline: String(st.tagline ?? 'Smart Admission Management System'),
        logoData: st.logoData !== undefined && st.logoData !== null ? String(st.logoData) : null,
        address: String(st.address ?? ''),
        phone: String(st.phone ?? ''),
        email: String(st.email ?? ''),
        website: st.website !== undefined && st.website !== null ? String(st.website) : null,
        principalName: String(st.principalName ?? ''),
        principalNip:
          st.principalNip !== undefined && st.principalNip !== null
            ? String(st.principalNip)
            : null,
        committeeHeadName: String(st.committeeHeadName ?? ''),
        secretaryNiy:
          st.secretaryNiy !== undefined && st.secretaryNiy !== null
            ? String(st.secretaryNiy)
            : null,
        treasurerName: String(st.treasurerName ?? 'Bendahara Sekolah'),
        treasurerNiy:
          st.treasurerNiy !== undefined && st.treasurerNiy !== null
            ? String(st.treasurerNiy)
            : null,
        regNumberFormat: String(st.regNumberFormat ?? 'SPMB-{TAHUN}-{URUT}'),
        defaultInitialPaymentAmount: Number(st.defaultInitialPaymentAmount ?? 0),
        notifyOnNewApplicant:
          st.notifyOnNewApplicant !== undefined ? Boolean(st.notifyOnNewApplicant) : true,
        notifyOnIncompleteDocs:
          st.notifyOnIncompleteDocs !== undefined ? Boolean(st.notifyOnIncompleteDocs) : true,
        notifyOnDuplicateNisn:
          st.notifyOnDuplicateNisn !== undefined ? Boolean(st.notifyOnDuplicateNisn) : true,
        incomeOptions: Array.isArray(st.incomeOptions)
          ? (st.incomeOptions as string[])
          : null,
        feeConfig:
          st.feeConfig && typeof st.feeConfig === 'object'
            ? (st.feeConfig as FeeConfig)
            : null,
        updatedAt: st.updatedAt ? new Date(String(st.updatedAt)) : new Date(),
      };

      if (existingSettings[0]) {
        await tx
          .update(schoolSettings)
          .set(settingsValues)
          .where(eq(schoolSettings.id, existingSettings[0].id));
      } else {
        await tx.insert(schoolSettings).values(settingsValues);
      }
    }

    // 7. Restore academicYears & build yearIdMap
    const yearIdMap = new Map<number, number>();
    for (const y of yearsInput) {
      const oldId = Number(y.id);
      const [inserted] = await tx
        .insert(academicYears)
        .values({
          code: String(y.code),
          name: String(y.name),
          registrationPrefix: String(y.registrationPrefix),
          status: String(y.status ?? 'ACTIVE'),
          isActive: Boolean(y.isActive),
          startDate: y.startDate !== undefined && y.startDate !== null ? String(y.startDate) : null,
          endDate: y.endDate !== undefined && y.endDate !== null ? String(y.endDate) : null,
          quota: Number(y.quota),
          initialPaymentNominal: Number(y.initialPaymentNominal),
          notes: y.notes !== undefined && y.notes !== null ? String(y.notes) : null,
          createdBy: resolveMappedUserId(y.createdBy, 'academicYears', 'createdBy', oldId),
          createdAt: y.createdAt ? new Date(String(y.createdAt)) : new Date(),
          updatedAt: y.updatedAt ? new Date(String(y.updatedAt)) : new Date(),
        })
        .returning();
      yearIdMap.set(oldId, inserted.id);
    }

    // 8. Restore applicants & build applicantIdMap
    const applicantIdMap = new Map<number, number>();
    for (const a of applicantsInput) {
      const oldId = Number(a.id);
      const mappedYearId = yearIdMap.get(Number(a.academicYearId));
      if (!mappedYearId) {
        throw new BackupValidationError(
          `Relasi academicYearId=${String(a.academicYearId)} tidak ditemukan saat memulihkan pendaftar id=${oldId}.`,
          { schemaVersion, beforeCounts },
        );
      }

      const [inserted] = await tx
        .insert(applicants)
        .values({
          academicYearId: mappedYearId,
          registrationNumber: String(a.registrationNumber),
          registrationDate: String(a.registrationDate),
          registrationMode: String(a.registrationMode ?? 'Pendaftaran Offline'),
          registrationWave: normalizeRegistrationWave(a.registrationWave),
          fullName: String(a.fullName),
          gender: String(a.gender),
          nisn: String(a.nisn),
          nik: a.nik !== undefined && a.nik !== null ? String(a.nik) : null,
          birthPlace: String(a.birthPlace),
          birthDate: String(a.birthDate),
          religion: String(a.religion),
          address: String(a.address),
          village: String(a.village),
          district: String(a.district),
          city: String(a.city),
          province: String(a.province),
          whatsappNumber: String(a.whatsappNumber),
          originSchoolName: String(a.originSchoolName),
          originSchoolNpsn:
            a.originSchoolNpsn !== undefined && a.originSchoolNpsn !== null
              ? String(a.originSchoolNpsn)
              : null,
          originSchoolAddress:
            a.originSchoolAddress !== undefined && a.originSchoolAddress !== null
              ? String(a.originSchoolAddress)
              : null,
          graduationYear: String(a.graduationYear),
          registrationPath: String(a.registrationPath),
          academicAchievement:
            a.academicAchievement !== undefined && a.academicAchievement !== null
              ? String(a.academicAchievement)
              : null,
          nonAcademicAchievement:
            a.nonAcademicAchievement !== undefined && a.nonAcademicAchievement !== null
              ? String(a.nonAcademicAchievement)
              : null,
          scholarshipInfo:
            a.scholarshipInfo !== undefined && a.scholarshipInfo !== null
              ? String(a.scholarshipInfo)
              : null,
          residenceChoice: String(a.residenceChoice ?? 'Orang Tua/Wali'),
          additionalNotes:
            a.additionalNotes !== undefined && a.additionalNotes !== null
              ? String(a.additionalNotes)
              : null,
          currentStatus: String(a.currentStatus ?? 'Menunggu Verifikasi'),
          fileReturnStatus: String(a.fileReturnStatus ?? 'Belum kembali'),
          fileSubmittedDate:
            a.fileSubmittedDate !== undefined && a.fileSubmittedDate !== null
              ? String(a.fileSubmittedDate)
              : null,
          fileReturnedDate:
            a.fileReturnedDate !== undefined && a.fileReturnedDate !== null
              ? String(a.fileReturnedDate)
              : null,
          fileNotes: a.fileNotes !== undefined && a.fileNotes !== null ? String(a.fileNotes) : null,
          fileReceiverName:
            a.fileReceiverName !== undefined && a.fileReceiverName !== null
              ? String(a.fileReceiverName)
              : null,
          interviewStatus: String(a.interviewStatus ?? 'Belum wawancara'),
          interviewDate:
            a.interviewDate !== undefined && a.interviewDate !== null
              ? String(a.interviewDate)
              : null,
          interviewTime:
            a.interviewTime !== undefined && a.interviewTime !== null
              ? String(a.interviewTime)
              : null,
          interviewerName:
            a.interviewerName !== undefined && a.interviewerName !== null
              ? String(a.interviewerName)
              : null,
          interviewNotes:
            a.interviewNotes !== undefined && a.interviewNotes !== null
              ? String(a.interviewNotes)
              : null,
          initialPaymentStatus: String(a.initialPaymentStatus ?? '-'),
          initialPaymentAmount: Number(a.initialPaymentAmount),
          initialPaymentDate:
            a.initialPaymentDate !== undefined && a.initialPaymentDate !== null
              ? String(a.initialPaymentDate)
              : null,
          initialPaymentMethod:
            a.initialPaymentMethod !== undefined && a.initialPaymentMethod !== null
              ? String(a.initialPaymentMethod)
              : null,
          initialPaymentReceiptNumber:
            a.initialPaymentReceiptNumber !== undefined &&
            a.initialPaymentReceiptNumber !== null
              ? String(a.initialPaymentReceiptNumber)
              : null,
          initialPaymentProofData:
            a.initialPaymentProofData !== undefined && a.initialPaymentProofData !== null
              ? String(a.initialPaymentProofData)
              : null,
          initialPaymentProofName:
            a.initialPaymentProofName !== undefined && a.initialPaymentProofName !== null
              ? String(a.initialPaymentProofName)
              : null,
          initialPaymentVerifierName:
            a.initialPaymentVerifierName !== undefined &&
            a.initialPaymentVerifierName !== null
              ? String(a.initialPaymentVerifierName)
              : null,
          createdBy: resolveMappedUserId(a.createdBy, 'applicants', 'createdBy', oldId),
          updatedBy: resolveMappedUserId(a.updatedBy, 'applicants', 'updatedBy', oldId),
          createdAt: a.createdAt ? new Date(String(a.createdAt)) : new Date(),
          updatedAt: a.updatedAt ? new Date(String(a.updatedAt)) : new Date(),
        })
        .returning();
      applicantIdMap.set(oldId, inserted.id);
    }

    // Re-link preserved notifications where possible
    for (const notif of existingNotifs) {
      if (notif.relatedApplicantId !== null) {
        const remapped = applicantIdMap.get(notif.relatedApplicantId);
        if (remapped !== undefined) {
          await tx
            .update(notifications)
            .set({ relatedApplicantId: remapped })
            .where(eq(notifications.id, notif.id));
        }
      }
    }

    // 9. Restore parents
    for (const p of parentsInput) {
      const mappedAppId = applicantIdMap.get(Number(p.applicantId));
      if (!mappedAppId) {
        throw new BackupValidationError(
          `Relasi applicantId=${String(p.applicantId)} tidak ditemukan saat memulihkan data orang tua.`,
          { schemaVersion, beforeCounts },
        );
      }
      await tx.insert(parents).values({
        applicantId: mappedAppId,
        fatherName: String(p.fatherName),
        fatherJob: p.fatherJob !== undefined && p.fatherJob !== null ? String(p.fatherJob) : null,
        fatherEducation:
          p.fatherEducation !== undefined && p.fatherEducation !== null
            ? String(p.fatherEducation)
            : null,
        fatherPhone:
          p.fatherPhone !== undefined && p.fatherPhone !== null ? String(p.fatherPhone) : null,
        fatherIncome:
          p.fatherIncome !== undefined && p.fatherIncome !== null ? String(p.fatherIncome) : null,
        motherName: String(p.motherName),
        motherJob: p.motherJob !== undefined && p.motherJob !== null ? String(p.motherJob) : null,
        motherEducation:
          p.motherEducation !== undefined && p.motherEducation !== null
            ? String(p.motherEducation)
            : null,
        motherPhone:
          p.motherPhone !== undefined && p.motherPhone !== null ? String(p.motherPhone) : null,
        motherIncome:
          p.motherIncome !== undefined && p.motherIncome !== null ? String(p.motherIncome) : null,
        guardianName:
          p.guardianName !== undefined && p.guardianName !== null ? String(p.guardianName) : null,
        guardianPhone:
          p.guardianPhone !== undefined && p.guardianPhone !== null
            ? String(p.guardianPhone)
            : null,
        parentAddress:
          p.parentAddress !== undefined && p.parentAddress !== null
            ? String(p.parentAddress)
            : null,
        updatedAt: p.updatedAt ? new Date(String(p.updatedAt)) : new Date(),
      });
    }

    // 10. Restore applicantDocuments (preserve fileData, fileName, mimeType, fileSize, uploadedBy, uploadedAt)
    for (const d of docsInput) {
      const mappedAppId = applicantIdMap.get(Number(d.applicantId));
      if (!mappedAppId) {
        throw new BackupValidationError(
          `Relasi applicantId=${String(d.applicantId)} tidak ditemukan saat memulihkan dokumen.`,
          { schemaVersion, beforeCounts },
        );
      }
      await tx.insert(applicantDocuments).values({
        applicantId: mappedAppId,
        documentType: String(d.documentType),
        fileName: String(d.fileName),
        mimeType: String(d.mimeType),
        fileSize: Number(d.fileSize),
        fileData: String(d.fileData),
        uploadedBy: resolveMappedUserId(d.uploadedBy, 'applicantDocuments', 'uploadedBy', d.id),
        uploadedAt: d.uploadedAt ? new Date(String(d.uploadedAt)) : new Date(),
      });
    }

    // 11. Restore registrationStatus
    for (const s of statusInput) {
      const mappedAppId = applicantIdMap.get(Number(s.applicantId));
      if (!mappedAppId) {
        throw new BackupValidationError(
          `Relasi applicantId=${String(s.applicantId)} tidak ditemukan saat memulihkan riwayat status.`,
          { schemaVersion, beforeCounts },
        );
      }
      await tx.insert(registrationStatus).values({
        applicantId: mappedAppId,
        status: String(s.status),
        notes: s.notes !== undefined && s.notes !== null ? String(s.notes) : null,
        changedBy: resolveMappedUserId(s.changedBy, 'registrationStatus', 'changedBy', s.id),
        changedAt: s.changedAt ? new Date(String(s.changedAt)) : new Date(),
      });
    }

    // 12. Restore applicantPayments (exact historical values — zero default replacement!)
    for (const pm of paymentsInput) {
      const mappedAppId = applicantIdMap.get(Number(pm.applicantId));
      if (!mappedAppId) {
        throw new BackupValidationError(
          `Relasi applicantId=${String(pm.applicantId)} tidak ditemukan saat memulihkan rincian pembayaran.`,
          { schemaVersion, beforeCounts },
        );
      }
      await tx.insert(applicantPayments).values({
        applicantId: mappedAppId,
        sppMonthly: Number(pm.sppMonthly),
        sppMonths: Number(pm.sppMonths),
        uppAmount: Number(pm.uppAmount),
        praktikKomputer: Number(pm.praktikKomputer),
        uangKegiatan: Number(pm.uangKegiatan),
        uangOsis: Number(pm.uangOsis),
        uangPramuka: Number(pm.uangPramuka),
        uangPerpustakaan: Number(pm.uangPerpustakaan),
        tesPsikologi: Number(pm.tesPsikologi),
        bukuHk3p: Number(pm.bukuHk3p),
        fotoKartuAsuransi: Number(pm.fotoKartuAsuransi),
        sampulRapor: Number(pm.sampulRapor),
        qtyKaosOlahraga: Number(pm.qtyKaosOlahraga),
        priceKaosOlahraga: Number(pm.priceKaosOlahraga),
        qtySeragamNasional: Number(pm.qtySeragamNasional),
        priceSeragamNasional: Number(pm.priceSeragamNasional),
        qtySeragamPramuka: Number(pm.qtySeragamPramuka),
        priceSeragamPramuka: Number(pm.priceSeragamPramuka),
        qtySeragamYayasan: Number(pm.qtySeragamYayasan),
        priceSeragamYayasan: Number(pm.priceSeragamYayasan),
        qtySeragamBatik: Number(pm.qtySeragamBatik),
        priceSeragamBatik: Number(pm.priceSeragamBatik),
        qtySeragamKhusus: Number(pm.qtySeragamKhusus),
        priceSeragamKhusus: Number(pm.priceSeragamKhusus),
        notes: pm.notes !== undefined && pm.notes !== null ? String(pm.notes) : null,
        updatedBy: resolveMappedUserId(pm.updatedBy, 'applicantPayments', 'updatedBy', pm.id),
        createdAt: pm.createdAt ? new Date(String(pm.createdAt)) : new Date(),
        updatedAt: pm.updatedAt ? new Date(String(pm.updatedAt)) : new Date(),
      });
    }

    // 13. Restore applicantPaymentTransactions (exact amounts, transactionNumber, receiptNumber, allocations, proofData, createdBy, createdAt)
    for (const ptx of paymentTxsInput) {
      const mappedAppId = applicantIdMap.get(Number(ptx.applicantId));
      if (!mappedAppId) {
        throw new BackupValidationError(
          `Relasi applicantId=${String(ptx.applicantId)} tidak ditemukan saat memulihkan transaksi pembayaran.`,
          { schemaVersion, beforeCounts },
        );
      }
      await tx.insert(applicantPaymentTransactions).values({
        applicantId: mappedAppId,
        transactionNumber:
          ptx.transactionNumber !== undefined && ptx.transactionNumber !== null
            ? String(ptx.transactionNumber)
            : null,
        amount: Number(ptx.amount),
        paymentDate: String(ptx.paymentDate),
        paymentMethod: String(ptx.paymentMethod),
        receiptNumber:
          ptx.receiptNumber !== undefined && ptx.receiptNumber !== null
            ? String(ptx.receiptNumber)
            : null,
        verifierName:
          ptx.verifierName !== undefined && ptx.verifierName !== null
            ? String(ptx.verifierName)
            : null,
        verifierNiy:
          ptx.verifierNiy !== undefined && ptx.verifierNiy !== null
            ? String(ptx.verifierNiy)
            : null,
        status: String(ptx.status),
        allocationMode: String(ptx.allocationMode ?? 'AUTO'),
        allocationCategory: String(ptx.allocationCategory ?? 'AUTO'),
        allocations: Array.isArray(ptx.allocations)
          ? (ptx.allocations as PaymentAllocationItem[])
          : null,
        notes: ptx.notes !== undefined && ptx.notes !== null ? String(ptx.notes) : null,
        proofData:
          ptx.proofData !== undefined && ptx.proofData !== null ? String(ptx.proofData) : null,
        proofName:
          ptx.proofName !== undefined && ptx.proofName !== null ? String(ptx.proofName) : null,
        createdBy: resolveMappedUserId(
          ptx.createdBy,
          'applicantPaymentTransactions',
          'createdBy',
          ptx.id,
        ),
        createdAt: ptx.createdAt ? new Date(String(ptx.createdAt)) : new Date(),
      });
    }

    // 14. Restore tpaSettings (using yearIdMap, 1 per academic year)
    for (const ts of tpaSettingsInput) {
      const mappedYearId = yearIdMap.get(Number(ts.academicYearId));
      if (!mappedYearId) {
        throw new BackupValidationError(
          `Relasi academicYearId=${String(ts.academicYearId)} tidak ditemukan saat memulihkan tpaSettings.`,
          { schemaVersion, beforeCounts },
        );
      }
      await tx.insert(tpaSettings).values({
        academicYearId: mappedYearId,
        passingScore: Number(ts.passingScore),
        googleFormUrl:
          ts.googleFormUrl !== undefined && ts.googleFormUrl !== null
            ? String(ts.googleFormUrl)
            : null,
        googleSheetUrl:
          ts.googleSheetUrl !== undefined && ts.googleSheetUrl !== null
            ? String(ts.googleSheetUrl)
            : null,
        gasWebhookUrl:
          ts.gasWebhookUrl !== undefined && ts.gasWebhookUrl !== null
            ? String(ts.gasWebhookUrl)
            : null,
        tpaScheduleInfo:
          ts.tpaScheduleInfo !== undefined && ts.tpaScheduleInfo !== null
            ? String(ts.tpaScheduleInfo)
            : null,
        lastSyncedAt: ts.lastSyncedAt ? new Date(String(ts.lastSyncedAt)) : null,
        lastSyncSummary:
          ts.lastSyncSummary && typeof ts.lastSyncSummary === 'object'
            ? (ts.lastSyncSummary as TpaSyncSummary)
            : null,
        updatedByName:
          ts.updatedByName !== undefined && ts.updatedByName !== null
            ? String(ts.updatedByName)
            : null,
        updatedAt: ts.updatedAt ? new Date(String(ts.updatedAt)) : new Date(),
      });
    }

    // 15. Restore applicantTpaScores (using applicantIdMap & userIdMap)
    for (const sc of tpaScoresInput) {
      const mappedAppId = applicantIdMap.get(Number(sc.applicantId));
      if (!mappedAppId) {
        throw new BackupValidationError(
          `Relasi applicantId=${String(sc.applicantId)} tidak ditemukan saat memulihkan nilai TPA.`,
          { schemaVersion, beforeCounts },
        );
      }
      await tx.insert(applicantTpaScores).values({
        applicantId: mappedAppId,
        score: sc.score !== undefined && sc.score !== null ? Number(sc.score) : null,
        hasAttended: Boolean(sc.hasAttended),
        notes: sc.notes !== undefined && sc.notes !== null ? String(sc.notes) : null,
        testDate: sc.testDate !== undefined && sc.testDate !== null ? String(sc.testDate) : null,
        submittedAt:
          sc.submittedAt !== undefined && sc.submittedAt !== null ? String(sc.submittedAt) : null,
        syncSource:
          sc.syncSource !== undefined && sc.syncSource !== null ? String(sc.syncSource) : null,
        externalRowKey:
          sc.externalRowKey !== undefined && sc.externalRowKey !== null
            ? String(sc.externalRowKey)
            : null,
        rawScoreText:
          sc.rawScoreText !== undefined && sc.rawScoreText !== null
            ? String(sc.rawScoreText)
            : null,
        inputByUserId: resolveMappedUserId(
          sc.inputByUserId,
          'applicantTpaScores',
          'inputByUserId',
          sc.id,
        ),
        inputByName:
          sc.inputByName !== undefined && sc.inputByName !== null ? String(sc.inputByName) : null,
        manualOverrideStatus:
          sc.manualOverrideStatus !== undefined && sc.manualOverrideStatus !== null
            ? String(sc.manualOverrideStatus)
            : null,
        manualOverrideReason:
          sc.manualOverrideReason !== undefined && sc.manualOverrideReason !== null
            ? String(sc.manualOverrideReason)
            : null,
        createdAt: sc.createdAt ? new Date(String(sc.createdAt)) : new Date(),
        updatedAt: sc.updatedAt ? new Date(String(sc.updatedAt)) : new Date(),
      });
    }

    // 16. Restore tpaHistory (using yearIdMap & applicantIdMap)
    for (const th of tpaHistoryInput) {
      let mappedYearId: number | null = null;
      if (th.academicYearId !== null && th.academicYearId !== undefined) {
        mappedYearId = yearIdMap.get(Number(th.academicYearId)) ?? null;
        if (!mappedYearId) {
          throw new BackupValidationError(
            `Relasi academicYearId=${String(th.academicYearId)} tidak ditemukan pada tpaHistory.`,
            { schemaVersion, beforeCounts },
          );
        }
      }
      let mappedAppId: number | null = null;
      if (th.applicantId !== null && th.applicantId !== undefined) {
        mappedAppId = applicantIdMap.get(Number(th.applicantId)) ?? null;
        if (!mappedAppId) {
          throw new BackupValidationError(
            `Relasi applicantId=${String(th.applicantId)} tidak ditemukan pada tpaHistory.`,
            { schemaVersion, beforeCounts },
          );
        }
      }
      await tx.insert(tpaHistory).values({
        academicYearId: mappedYearId,
        applicantId: mappedAppId,
        actionType: String(th.actionType),
        previousValue:
          th.previousValue !== undefined && th.previousValue !== null
            ? String(th.previousValue)
            : null,
        newValue: String(th.newValue),
        reason: th.reason !== undefined && th.reason !== null ? String(th.reason) : null,
        changedByName: String(th.changedByName),
        createdAt: th.createdAt ? new Date(String(th.createdAt)) : new Date(),
      });
    }

    // 17. Restore tpaAnnouncements (using yearIdMap, preserving exact snapshotItems JSON verbatim)
    for (const an of tpaAnnouncementsInput) {
      let mappedYearId: number | null = null;
      if (an.academicYearId !== null && an.academicYearId !== undefined) {
        mappedYearId = yearIdMap.get(Number(an.academicYearId)) ?? null;
        if (!mappedYearId) {
          throw new BackupValidationError(
            `Relasi academicYearId=${String(an.academicYearId)} tidak ditemukan pada tpaAnnouncements.`,
            { schemaVersion, beforeCounts },
          );
        }
      }
      await tx.insert(tpaAnnouncements).values({
        announcementNumber: String(an.announcementNumber),
        announcementDate: String(an.announcementDate),
        academicYearId: mappedYearId,
        academicYearCode: String(an.academicYearCode),
        announcementType: String(an.announcementType),
        documentType: String(an.documentType ?? 'KOLEKTIF'),
        selectionMode: String(an.selectionMode ?? 'MANUAL'),
        showScores: an.showScores !== undefined ? Boolean(an.showScores) : true,
        sortMode: String(an.sortMode ?? 'RANK_ASC'),
        participantCount: Number(an.participantCount),
        passingScoreSnapshot: Number(an.passingScoreSnapshot),
        principalName: String(an.principalName),
        principalNip:
          an.principalNip !== undefined && an.principalNip !== null
            ? String(an.principalNip)
            : null,
        notes: an.notes !== undefined && an.notes !== null ? String(an.notes) : null,
        snapshotItems: an.snapshotItems as TpaAnnouncementSnapshotItem[],
        createdByName: String(an.createdByName),
        createdAt: an.createdAt ? new Date(String(an.createdAt)) : new Date(),
      });
    }

    // 18. Restore historical activityLogs verbatim (using userIdMap, exact userName & createdAt)
    for (const lg of activityLogsInput) {
      await tx.insert(activityLogs).values({
        userId: resolveMappedUserId(lg.userId, 'activityLogs', 'userId', lg.id),
        userName: String(lg.userName),
        action: String(lg.action),
        entityType: String(lg.entityType),
        entityId: lg.entityId !== undefined && lg.entityId !== null ? String(lg.entityId) : null,
        description: String(lg.description),
        metadata:
          lg.metadata && typeof lg.metadata === 'object'
            ? (lg.metadata as Record<string, unknown>)
            : null,
        createdAt: lg.createdAt ? new Date(String(lg.createdAt)) : new Date(),
      });
    }

    // 19. Post-Restore Integrity Validation inside transaction (ROLLBACK on any discrepancy)
    const afterCounts = await countAllBackupTables(tx);
    const restoredCounts: TableCountsMap = {
      schoolSettings: schoolSettingsInput.length,
      academicYears: yearsInput.length,
      applicants: applicantsInput.length,
      parents: parentsInput.length,
      applicantDocuments: docsInput.length,
      registrationStatus: statusInput.length,
      applicantPayments: paymentsInput.length,
      applicantPaymentTransactions: paymentTxsInput.length,
      tpaSettings: tpaSettingsInput.length,
      applicantTpaScores: tpaScoresInput.length,
      tpaHistory: tpaHistoryInput.length,
      tpaAnnouncements: tpaAnnouncementsInput.length,
      activityLogs: activityLogsInput.length,
      users: usersInput.length,
    };

    const exactMatchTables: BackupTableName[] = [
      'academicYears',
      'applicants',
      'parents',
      'applicantDocuments',
      'registrationStatus',
      'applicantPayments',
      'applicantPaymentTransactions',
      'tpaSettings',
      'applicantTpaScores',
      'tpaHistory',
      'tpaAnnouncements',
      'activityLogs',
    ];
    for (const t of exactMatchTables) {
      if (afterCounts[t] !== restoredCounts[t]) {
        throw new BackupValidationError(
          `Validasi pasca-restore gagal pada tabel "${t}": diharapkan ${restoredCounts[t]}, tersimpan ${afterCounts[t]}.`,
          { schemaVersion, beforeCounts, afterCounts, restoredCounts },
        );
      }
    }
    if (schoolSettingsInput.length > 0 && afterCounts.schoolSettings < 1) {
      throw new BackupValidationError(
        'Validasi pasca-restore gagal: schoolSettings tidak tersimpan.',
        { schemaVersion, beforeCounts, afterCounts },
      );
    }
    if (hasUsersInBackup && afterCounts.users < usersInput.length) {
      throw new BackupValidationError(
        'Validasi pasca-restore gagal: jumlah akun users kurang dari backup.',
        { schemaVersion, beforeCounts, afterCounts },
      );
    }

    // Verify document byte lengths
    const docByteCheck = await tx
      .select({ totalBytes: sql<number>`coalesce(sum(char_length(${applicantDocuments.fileData})), 0)::int` })
      .from(applicantDocuments);
    const actualDocBytes = Number(docByteCheck[0]?.totalBytes ?? 0);
    if (actualDocBytes !== expectedDocumentBytes) {
      throw new BackupValidationError(
        `Validasi dokumen gagal: total byte fileData (${actualDocBytes}) tidak sama dengan backup (${expectedDocumentBytes}).`,
        { schemaVersion, beforeCounts, afterCounts },
      );
    }

    // Verify payment totals & UPP sum
    const [txSumRes, uppSumRes] = await Promise.all([
      tx
        .select({ total: sql<number>`coalesce(sum(${applicantPaymentTransactions.amount}), 0)::int` })
        .from(applicantPaymentTransactions),
      tx
        .select({ total: sql<number>`coalesce(sum(${applicantPayments.uppAmount}), 0)::int` })
        .from(applicantPayments),
    ]);
    if (
      Number(txSumRes[0]?.total ?? 0) !== expectedPaymentTxTotal ||
      Number(uppSumRes[0]?.total ?? 0) !== expectedUppSum
    ) {
      throw new BackupValidationError(
        'Validasi nominal pembayaran pasca-restore gagal: jumlah nominal tidak cocok dengan backup.',
        { schemaVersion, beforeCounts, afterCounts },
      );
    }

    // Verify TPA announcement snapshots verbatim
    const dbAnnouncements = await tx
      .select({
        announcementNumber: tpaAnnouncements.announcementNumber,
        snapshotItems: tpaAnnouncements.snapshotItems,
      })
      .from(tpaAnnouncements);
    const dbAnnMap = new Map(
      dbAnnouncements.map((a) => [a.announcementNumber, computeCanonicalSha256(a.snapshotItems)]),
    );
    for (const exp of expectedAnnouncementSnapshots) {
      if (dbAnnMap.get(exp.announcementNumber) !== exp.snapshotSha256) {
        throw new BackupValidationError(
          `Validasi arsip TPA gagal: snapshotItems untuk "${exp.announcementNumber}" berubah dari backup asli.`,
          { schemaVersion, beforeCounts, afterCounts },
        );
      }
    }

    // Verify user UIDs & permissions & active admin protection
    const allPostUsers = await tx.select().from(users);
    const postUserByUid = new Map(allPostUsers.map((u) => [u.uid, u]));
    for (const bu of usersInput) {
      const uid = String(bu.uid).trim();
      const restored = postUserByUid.get(uid);
      if (!restored && Number(userIdMap.get(Number(bu.id))) !== executingUserId) {
        throw new BackupValidationError(
          `Validasi pengguna gagal: UID "${uid}" tidak ditemukan setelah restore.`,
          { schemaVersion, beforeCounts, afterCounts },
        );
      }
      if (
        restored &&
        restored.id !== executingUserId &&
        bu.permissions &&
        computeCanonicalSha256(restored.permissions) !== computeCanonicalSha256(bu.permissions)
      ) {
        throw new BackupValidationError(
          `Validasi hak akses gagal untuk user UID "${uid}".`,
          { schemaVersion, beforeCounts, afterCounts },
        );
      }
    }

    const postAdmin = allPostUsers.find((u) => u.id === executingUserId);
    const activeAdminProtected = postAdmin
      ? postAdmin.isActive && postAdmin.role === 'ADMINISTRATOR'
      : allPostUsers.some((u) => u.isActive && u.role === 'ADMINISTRATOR');
    if (!activeAdminProtected) {
      throw new BackupValidationError(
        'Perlindungan akun administrator gagal: tidak ada administrator aktif setelah restore.',
        { schemaVersion, beforeCounts, afterCounts },
      );
    }

    const allUidsAfter = allPostUsers.map((u) => u.uid);
    const resolvedAuditUserId =
      postAdmin?.id ??
      allPostUsers.find((u) => u.isActive && u.role === 'ADMINISTRATOR')?.id ??
      null;

    return {
      beforeCounts,
      afterCounts,
      restoredCounts,
      yearIdMapSize: yearIdMap.size,
      applicantIdMapSize: applicantIdMap.size,
      userIdMapSize: userIdMap.size,
      usersUpdatedCount,
      usersInsertedCount,
      preservedExistingActiveCount,
      allUidsAfter,
      resolvedAuditUserId,
    };
  });

  // 20. Record ONE RESTORE_DB audit activity after commit (Section H)
  await dbClient.insert(activityLogs).values({
    userId: txResult.resolvedAuditUserId,
    userName: executingUserName,
    action: 'RESTORE_DB',
    entityType: 'SYSTEM',
    description: `${executingUserName} memulihkan database dari file backup v${schemaVersion} (${txResult.yearIdMapSize} tahun ajaran, ${txResult.applicantIdMapSize} pendaftar, ${txResult.restoredCounts.activityLogs} log historis).`,
    metadata: {
      schemaVersion,
      safetyBackupPath,
      restoredCounts: txResult.restoredCounts,
    },
  });

  const finalCounts: TableCountsMap = {
    ...txResult.afterCounts,
    activityLogs: txResult.afterCounts.activityLogs + 1,
  };

  // 21. Check Firebase Authentication linkage separately (Section D.12)
  const verifier = options?.verifyFirebaseUsers ?? defaultVerifyFirebaseUsers;
  const firebaseAuthStatus = await verifier(txResult.allUidsAfter);

  return {
    success: true,
    schemaVersion,
    safetyBackupPath,
    beforeCounts: txResult.beforeCounts,
    afterCounts: finalCounts,
    restoredCounts: txResult.restoredCounts,
    failedCounts: zeroCountsMap(),
    invalidRecords: [],
    missingRelations: [],
    integrityChecks: {
      foreignKeysValid: true,
      uniqueConstraintsValid: true,
      documentsIntact: true,
      paymentsTotalMatched: true,
      announcementSnapshotsMatched: true,
      userUidsAndPermissionsPreserved: true,
      activeAdminProtected: true,
    },
    idMapsSummary: {
      yearsMapped: txResult.yearIdMapSize,
      applicantsMapped: txResult.applicantIdMapSize,
      usersMapped: txResult.userIdMapSize,
    },
    usersSummary: {
      totalInBackup: usersInput.length,
      updatedCount: txResult.usersUpdatedCount,
      insertedCount: txResult.usersInsertedCount,
      preservedExistingActiveCount: txResult.preservedExistingActiveCount,
      protectedAdminUserId: executingUserId,
    },
    firebaseAuthStatus,
    restoredYears: txResult.yearIdMapSize,
    restoredApplicants: txResult.applicantIdMapSize,
    warnings,
  };
}

function ptxAmount(ptx: Record<string, unknown>): number {
  return typeof ptx.amount === 'number' ? ptx.amount : 0;
}
