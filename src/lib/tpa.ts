import type { BeritaAcaraSavedMeta } from './beritaAcara.ts';

export const DEFAULT_TPA_PASSING_SCORE = 70;
export const DEFAULT_TPA_GOOGLE_FORM_URL = 'https://forms.gle/vcGkCRpUNf4Xn92H8';
export const DEFAULT_TPA_GOOGLE_FORM_LONG_URL =
  'https://docs.google.com/forms/d/e/1FAIpQLScDHBqSwst3TYcu5qx6XCdCjh_QhereZGb2vbKt7HLZPh2p1A/viewform';
export const DEFAULT_TPA_GOOGLE_SHEET_URL =
  'https://docs.google.com/spreadsheets/d/1VOyVZmi-C1uPRbFgEZ3k37yJAwmsr2MZWLZ-CzZyaiA/edit?usp=drivesdk';

export type TpaResultStatus = 'DITERIMA' | 'BELUM DITERIMA' | 'BELUM DIINPUT';
export type TpaManualOverride = 'DITERIMA' | 'BELUM DITERIMA' | null;
export type TpaAnnouncementType = 'DITERIMA' | 'BELUM_DITERIMA' | 'SEMUA';
export type TpaSelectionMode = 'COUNT' | 'MANUAL';
export type TpaAnnouncementSortMode = 'RANK_ASC' | 'REG_ASC' | 'NAME_ASC';
export type TpaDocumentType = 'INDIVIDUAL' | 'KOLEKTIF' | 'BERITA_ACARA';
export type TpaDocumentTypeSetting = 'AUTO' | TpaDocumentType;

export interface TpaSyncSummary {
  syncedAt: string;
  source: string;
  totalRows: number;
  matchedCount: number;
  updatedCount: number;
  skippedCount: number;
  unmatchedCount: number;
}

export interface TpaIntegrationConfig {
  googleFormUrl: string;
  googleSheetUrl: string;
  gasWebhookUrl: string;
  tpaScheduleInfo: string;
  lastSyncedAt: string | null;
  lastSyncSummary: TpaSyncSummary | null;
  webhookConfigured: boolean;
  publicWebhookUrl?: string;
}

export interface TpaIntegrationCheckItem {
  status: 'OK' | 'WARNING' | 'ERROR';
  label: string;
  detail: string;
  meta?: Record<string, string | number | boolean | string[]>;
}

export interface TpaIntegrationDiagnosticResponse {
  testedAt: string;
  overallStatus: 'READY' | 'NEEDS_SECRET' | 'WARNING' | 'ERROR';
  secretConfigured: boolean;
  webhookEndpointUrl: string;
  checks: {
    secret: TpaIntegrationCheckItem;
    webhook: TpaIntegrationCheckItem;
    googleSheets: TpaIntegrationCheckItem;
    googleForm: TpaIntegrationCheckItem;
  };
  failureReason: string | null;
}

export interface TpaSyncRowReport {
  rowNumber: number;
  timestamp: string | null;
  rawName: string;
  rawSchool: string;
  rawScore: string;
  parsedScore: number | null;
  status: 'UPDATED' | 'UNCHANGED' | 'SKIPPED_EXISTING' | 'UNMATCHED' | 'AMBIGUOUS';
  matchedRegistrationNumber?: string | null;
  matchedApplicantName?: string | null;
  reason?: string;
}

export interface TpaSyncResult {
  syncedAt: string;
  source: string;
  totalRows: number;
  matchedCount: number;
  updatedCount: number;
  skippedCount: number;
  unmatchedCount: number;
  rows: TpaSyncRowReport[];
  workspace: TpaWorkspaceResponse;
}

export interface PublicTpaLookupResponse {
  applicant: {
    registrationNumber: string;
    fullName: string;
    originSchoolName: string;
    academicYearCode: string;
    academicYearName: string;
    registrationPath: string;
  };
  tpaStatus: {
    hasAttended: boolean;
    hasScore: boolean;
    testDate: string | null;
    submittedAt: string | null;
    scheduleInfo: string | null;
  };
  examLaunchUrl: string;
  googleFormBaseUrl: string;
}

export interface TpaParticipantRow {
  applicantId: number;
  academicYearId: number;
  academicYearCode: string;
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
  currentStatus: string;
  hasAttended: boolean;
  score: number | null;
  passingScore: number;
  autoResultStatus: TpaResultStatus;
  manualOverrideStatus: TpaManualOverride;
  manualOverrideReason: string | null;
  resultStatus: TpaResultStatus;
  isManualOverride: boolean;
  notes: string | null;
  testDate: string | null;
  submittedAt: string | null;
  syncSource: string | null;
  rawScoreText: string | null;
  inputByName: string | null;
  updatedAt: string | null;
  interviewStatus?: string | null;
  interviewDate?: string | null;
  interviewTime?: string | null;
  interviewNotes?: string | null;
}

export interface TpaSummaryStats {
  totalApplicants: number;
  attendedCount: number;
  notAttendedCount: number;
  scoredCount: number;
  acceptedCount: number;
  notAcceptedCount: number;
  pendingScoreCount: number;
  highestScore: number | null;
  lowestScore: number | null;
  averageScore: number | null;
}

export interface TpaHistoryItem {
  id: number;
  academicYearId: number | null;
  applicantId: number | null;
  applicantName?: string | null;
  registrationNumber?: string | null;
  registrationWave?: string | null;
  actionType: 'THRESHOLD_CHANGE' | 'SCORE_UPDATE' | 'MANUAL_STATUS' | 'SCORE_SYNC_SHEETS' | string;
  previousValue: string | null;
  newValue: string;
  reason: string | null;
  changedByName: string;
  createdAt: string;
}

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

export interface TpaAnnouncementItem {
  id: number;
  announcementNumber: string;
  announcementDate: string;
  academicYearId: number | null;
  academicYearCode: string;
  announcementType: TpaAnnouncementType;
  documentType: TpaDocumentType;
  selectionMode: TpaSelectionMode;
  showScores: boolean;
  sortMode: TpaAnnouncementSortMode;
  participantCount: number;
  passingScoreSnapshot: number;
  principalName: string;
  principalNip: string | null;
  notes: string | null;
  beritaAcaraMeta?: BeritaAcaraSavedMeta | null;
  snapshotItems: TpaAnnouncementSnapshotItem[];
  createdByName: string;
  createdAt: string;
}

export interface TpaWorkspaceResponse {
  selectedYear: {
    id: number;
    code: string;
    name: string;
    isActive: boolean;
  } | null;
  passingScore: number;
  thresholdUpdatedByName: string | null;
  thresholdUpdatedAt: string | null;
  integration: TpaIntegrationConfig;
  participants: TpaParticipantRow[];
  summary: TpaSummaryStats;
  history: TpaHistoryItem[];
  announcements: TpaAnnouncementItem[];
}

export function computeTpaResultStatus(
  score: number | null | undefined,
  passingScore: number,
  manualOverrideStatus?: string | null,
): {
  autoResultStatus: TpaResultStatus;
  resultStatus: TpaResultStatus;
  isManualOverride: boolean;
} {
  const autoResultStatus: TpaResultStatus =
    score === null || score === undefined
      ? 'BELUM DIINPUT'
      : score >= passingScore
        ? 'DITERIMA'
        : 'BELUM DITERIMA';

  if (manualOverrideStatus === 'DITERIMA' || manualOverrideStatus === 'BELUM DITERIMA') {
    return {
      autoResultStatus,
      resultStatus: manualOverrideStatus,
      isManualOverride: true,
    };
  }

  return {
    autoResultStatus,
    resultStatus: autoResultStatus,
    isManualOverride: false,
  };
}

/**
 * Standard competition ranking ("1, 2, 2, 4") computed strictly across the selected items.
 * Unscored participants (`score === null`) receive `rank: null`.
 * Returns items sorted according to `sortMode` (`RANK_ASC` | `REG_ASC` | `NAME_ASC`).
 */
export function computeAnnouncementSnapshotWithRanks(
  items: TpaAnnouncementSnapshotItem[],
  sortMode: TpaAnnouncementSortMode = 'RANK_ASC',
): TpaAnnouncementSnapshotItem[] {
  const scoredSorted = items
    .filter((item) => item.score !== null && item.score !== undefined)
    .sort((a, b) => {
      const diff = (b.score ?? 0) - (a.score ?? 0);
      if (diff !== 0) return diff;
      return a.registrationNumber.localeCompare(b.registrationNumber);
    });

  const rankByApplicantId = new Map<number, number>();
  let currentRank = 1;
  for (let i = 0; i < scoredSorted.length; i++) {
    if (i > 0 && scoredSorted[i].score !== scoredSorted[i - 1].score) {
      currentRank = i + 1;
    }
    rankByApplicantId.set(scoredSorted[i].applicantId, currentRank);
  }

  const withRanks = items.map((item) => {
    const computedRank =
      item.score !== null && item.score !== undefined
        ? (rankByApplicantId.get(item.applicantId) ?? null)
        : null;
    return {
      ...item,
      rank: item.rank !== undefined ? item.rank : computedRank,
    };
  });

  // Always re-rank if any item lacks a precomputed rank
  const needsRankCompute = items.some(
    (item) => item.rank === undefined && item.score !== null && item.score !== undefined,
  );
  const normalized = needsRankCompute
    ? items.map((item) => ({
        ...item,
        rank:
          item.score !== null && item.score !== undefined
            ? (rankByApplicantId.get(item.applicantId) ?? null)
            : null,
      }))
    : withRanks;

  return [...normalized].sort((a, b) => {
    if (sortMode === 'REG_ASC') {
      return a.registrationNumber.localeCompare(b.registrationNumber);
    }
    if (sortMode === 'NAME_ASC') {
      const nameCmp = a.fullName.localeCompare(b.fullName, 'id-ID');
      if (nameCmp !== 0) return nameCmp;
      return a.registrationNumber.localeCompare(b.registrationNumber);
    }
    // RANK_ASC
    if (a.rank != null && b.rank == null) return -1;
    if (a.rank == null && b.rank != null) return 1;
    if (a.rank != null && b.rank != null && a.rank !== b.rank) {
      return a.rank - b.rank;
    }
    return a.registrationNumber.localeCompare(b.registrationNumber);
  });
}

export function formatTpaResultLabel(status: string | null | undefined): string {
  if (status === 'DITERIMA') return 'DITERIMA';
  if (status === 'BELUM DITERIMA') return 'BELUM DITERIMA';
  return 'Belum Diinput';
}

export function formatTpaAnnouncementTypeLabel(type: TpaAnnouncementType | string): string {
  if (type === 'DITERIMA') return 'Peserta DITERIMA';
  if (type === 'BELUM_DITERIMA') return 'Peserta BELUM DITERIMA';
  return 'Semua Peserta Dipilih';
}

export function formatTpaSortModeLabel(mode: TpaAnnouncementSortMode | string | undefined): string {
  if (mode === 'REG_ASC') return 'Nomor Pendaftaran';
  if (mode === 'NAME_ASC') return 'Urutan Nama Peserta';
  return 'Peringkat Tertinggi';
}

export function resolveEffectiveTpaDocumentType(
  setting: TpaDocumentTypeSetting,
  participantCount: number,
): TpaDocumentType {
  if (setting === 'AUTO') {
    return participantCount === 1 ? 'INDIVIDUAL' : 'KOLEKTIF';
  }
  return setting;
}

export function formatTpaDocumentTypeLabel(docType: TpaDocumentType | string | undefined): string {
  if (docType === 'INDIVIDUAL') return 'Surat Pengumuman Individual';
  if (docType === 'BERITA_ACARA') return 'Berita Acara SPMB';
  return 'Pengumuman Kolektif';
}
