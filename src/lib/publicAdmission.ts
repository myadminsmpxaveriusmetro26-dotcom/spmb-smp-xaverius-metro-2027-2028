import type { SchoolSettingsData } from './api.ts';
import type {
  TpaAnnouncementSnapshotItem,
  TpaAnnouncementSortMode,
  TpaAnnouncementType,
  TpaDocumentType,
} from './tpa.ts';

export interface PublicPublishedTpaResult {
  announcementId: number;
  announcementNumber: string;
  announcementDate: string;
  announcementType: TpaAnnouncementType;
  documentType: TpaDocumentType;
  showScores: boolean;
  resultStatus: string;
  score: number | null;
  passingScore: number;
  rank: number | null;
}

export interface PublicAdmissionStatusResponse {
  registrationNumber: string;
  fullName: string;
  originSchoolName: string;
  academicYearCode: string;
  academicYearName: string;
  registrationWave: string | null;
  registrationWaveLabel: string;
  registrationPath: string;
  currentStatus: string;
  fileReturnStatus: string;
  interviewStatus: string;
  interviewDate: string | null;
  interviewTime: string | null;
  interviewNotes: string | null;
  tpaAttendanceStatus: string;
  tpaTestDate: string | null;
  publishedTpaResult: PublicPublishedTpaResult | null;
}

export interface PublicOfficialAnnouncementPayload {
  id: number;
  announcementNumber: string;
  announcementDate: string;
  academicYearId: number | null;
  academicYearCode: string;
  announcementType: TpaAnnouncementType;
  documentType: 'INDIVIDUAL';
  showScores: boolean;
  sortMode: TpaAnnouncementSortMode;
  participantCount: 1;
  passingScoreSnapshot: number;
  principalName: string;
  principalNip: string | null;
  notes: string | null;
  snapshotItems: TpaAnnouncementSnapshotItem[];
}

export type PublicLetterSettings = Pick<
  SchoolSettingsData,
  | 'schoolName'
  | 'appName'
  | 'tagline'
  | 'logoData'
  | 'address'
  | 'phone'
  | 'email'
  | 'principalName'
  | 'principalNip'
  | 'signatureAssets'
>;

export interface PublicTpaAnnouncementLetterResponse {
  registrationNumber: string;
  fullName: string;
  registrationWave: string | null;
  registrationWaveLabel: string;
  announcement: PublicOfficialAnnouncementPayload;
  letterSettings: PublicLetterSettings;
}

function sanitizeFilenamePart(value: string): string {
  return value
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 60);
}

export function buildPublicTpaPdfFilename(
  registrationNumber: string,
  fullName: string,
): string {
  const regPart = sanitizeFilenamePart(registrationNumber) || 'SPMB';
  const namePart = sanitizeFilenamePart(fullName) || 'Peserta';
  return `Surat_Pengumuman_TPA_${regPart}_${namePart}.pdf`;
}
