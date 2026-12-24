import type {
  ApplicantPaymentRecordLike,
  ComputedApplicantFinance,
  FeeConfig,
  FinanceLineItem,
  LineItemPaymentStatus,
  PaymentAllocationItem,
  PaymentComponentKey,
  PaymentTransactionLike,
  UniformItemSummary,
  UniformKey,
  UniformPricesConfig,
} from './finance.ts';
import type {
  SchoolSignatureAssets,
  StampPlacementConfig,
  StampPositionPreset,
} from './signatureAssets.ts';
import type { BeritaAcaraSavedMeta, BeritaAcaraTemplateType } from './beritaAcara.ts';

import type {
  PublicTpaLookupResponse,
  TpaAnnouncementItem,
  TpaAnnouncementSnapshotItem,
  TpaAnnouncementSortMode,
  TpaAnnouncementType,
  TpaDocumentType,
  TpaDocumentTypeSetting,
  TpaHistoryItem,
  TpaIntegrationConfig,
  TpaManualOverride,
  TpaParticipantRow,
  TpaResultStatus,
  TpaSelectionMode,
  TpaSummaryStats,
  TpaSyncResult,
  TpaSyncRowReport,
  TpaSyncSummary,
  TpaWorkspaceResponse,
} from './tpa.ts';

export type {
  ApplicantPaymentRecordLike,
  BeritaAcaraSavedMeta,
  BeritaAcaraTemplateType,
  ComputedApplicantFinance,
  FeeConfig,
  FinanceLineItem,
  LineItemPaymentStatus,
  PaymentAllocationItem,
  PaymentComponentKey,
  PaymentTransactionLike,
  PublicTpaLookupResponse,
  SchoolSignatureAssets,
  StampPlacementConfig,
  StampPositionPreset,
  TpaAnnouncementItem,
  TpaAnnouncementSnapshotItem,
  TpaAnnouncementSortMode,
  TpaAnnouncementType,
  TpaDocumentType,
  TpaDocumentTypeSetting,
  TpaHistoryItem,
  TpaIntegrationConfig,
  TpaManualOverride,
  TpaParticipantRow,
  TpaResultStatus,
  TpaSelectionMode,
  TpaSummaryStats,
  TpaSyncResult,
  TpaSyncRowReport,
  TpaSyncSummary,
  TpaWorkspaceResponse,
  UniformItemSummary,
  UniformKey,
  UniformPricesConfig,
};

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

export interface AuthUser {
  id: number;
  uid: string;
  username: string;
  email: string;
  role:
    | 'ADMINISTRATOR'
    | 'OPERATOR'
    | 'KEPALA_SEKOLAH'
    | 'BENDAHARA'
    | 'WAWANCARA'
    | 'PROMOSI'
    | 'PANITIA'
    | string;
  isActive: boolean;
  permissions: UserPermissions;
  fullName: string;
  position: string | null;
  phone: string | null;
  avatarUrl: string | null;
  themePreference: 'light' | 'dark' | string;
}

export interface PublicBranding {
  schoolName: string;
  appName: string;
  tagline: string;
  logoData: string | null;
  address: string;
  phone: string;
  email: string;
}

export interface SchoolSettingsData extends PublicBranding {
  id: number;
  website: string | null;
  principalName: string;
  principalNip: string | null;
  committeeHeadName: string;
  secretaryNiy: string | null;
  treasurerName: string;
  treasurerNiy: string | null;
  regNumberFormat: string;
  defaultInitialPaymentAmount: number;
  notifyOnNewApplicant: boolean;
  notifyOnIncompleteDocs: boolean;
  notifyOnDuplicateNisn: boolean;
  incomeOptions?: string[] | null;
  feeConfig?: FeeConfig;
  signatureAssets?: SchoolSignatureAssets;
}

export interface AcademicYear {
  id: number;
  code: string;
  name: string;
  registrationPrefix: string;
  status: 'ACTIVE' | 'CLOSED' | 'ARCHIVED' | 'DRAFT' | string;
  isActive: boolean;
  startDate: string | null;
  endDate: string | null;
  quota: number;
  initialPaymentNominal: number;
  notes: string | null;
  applicantCount?: number;
  acceptedCount?: number;
}

export interface ApplicantListItem {
  id: number;
  academicYearId: number;
  academicYearCode: string | null;
  registrationNumber: string;
  registrationDate: string;
  registrationMode: string;
  registrationWave?: string | null;
  fullName: string;
  gender: string;
  religion?: string;
  nisn: string;
  originSchoolName: string;
  district: string;
  whatsappNumber: string;
  registrationPath: string;
  currentStatus: string;
  fileReturnStatus: string;
  interviewStatus: string;
  initialPaymentStatus: string;
  initialPaymentAmount: number;
  isDuplicateNisn: boolean;
  documentCount: number;
  totalBill?: number;
  totalPaid?: number;
  remainingDue?: number;
  billingStatus?: string;
  uniformTotalQty?: number;
}

export interface ApplicantDocument {
  id?: number;
  documentType:
    | 'FOTO'
    | 'KK'
    | 'AKTA'
    | 'IJAZAH'
    | 'LAINNYA'
    | 'PIAGAM_1'
    | 'PIAGAM_2'
    | 'PIAGAM_3'
    | string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  fileData: string;
  uploadedAt?: string;
}

export interface ApplicantDetail {
  id: number;
  academicYearId: number;
  academicYear: AcademicYear | null;
  registrationNumber: string;
  registrationDate: string;
  registrationMode: string;
  registrationWave?: string | null;
  fullName: string;
  gender: string;
  nisn: string;
  nik: string | null;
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
  originSchoolNpsn: string | null;
  originSchoolAddress: string | null;
  graduationYear: string;
  registrationPath: string;
  academicAchievement: string | null;
  nonAcademicAchievement: string | null;
  scholarshipInfo: string | null;
  residenceChoice: string;
  additionalNotes: string | null;
  currentStatus: string;
  fileReturnStatus: string;
  fileSubmittedDate: string | null;
  fileReturnedDate: string | null;
  fileNotes: string | null;
  fileReceiverName: string | null;
  interviewStatus: string;
  interviewDate: string | null;
  interviewTime: string | null;
  interviewerName: string | null;
  interviewNotes: string | null;
  initialPaymentStatus: string;
  initialPaymentAmount: number;
  initialPaymentDate: string | null;
  initialPaymentMethod: string | null;
  initialPaymentReceiptNumber: string | null;
  initialPaymentProofData: string | null;
  initialPaymentProofName: string | null;
  initialPaymentVerifierName: string | null;
  createdAt: string;
  updatedAt: string;
  createdByName: string | null;
  updatedByName: string | null;
  parent: {
    fatherName: string;
    fatherJob: string | null;
    fatherEducation: string | null;
    fatherPhone: string | null;
    fatherIncome: string | null;
    motherName: string;
    motherJob: string | null;
    motherEducation: string | null;
    motherPhone: string | null;
    motherIncome: string | null;
    guardianName: string | null;
    guardianPhone: string | null;
    parentAddress: string | null;
  } | null;
  documents: ApplicantDocument[];
  statusHistory: Array<{
    id: number;
    status: string;
    notes: string | null;
    changedAt: string;
    changedByName: string | null;
  }>;
  duplicateMatches: Array<{
    id: number;
    fullName: string;
    registrationNumber: string;
    currentStatus: string;
  }>;
  paymentRecord?: ApplicantPaymentRecordLike | null;
  paymentTransactions?: PaymentTransactionLike[];
  finance?: ComputedApplicantFinance;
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

export interface PaymentsOverviewItem {
  id: number;
  academicYearId: number;
  academicYearCode: string | null;
  registrationNumber: string;
  registrationDate: string;
  registrationMode: string;
  fullName: string;
  gender: string;
  nisn: string;
  originSchoolName: string;
  currentStatus: string;
  initialPaymentStatus: string;
  initialPaymentAmount: number;
  initialPaymentDate: string | null;
  initialPaymentMethod: string | null;
  initialPaymentReceiptNumber: string | null;
  initialPaymentVerifierName: string | null;
  transactionCount: number;
  finance: ComputedApplicantFinance;
}

export interface PaymentsOverviewResponse {
  selectedYear: AcademicYear | null;
  feeConfig: FeeConfig;
  items: PaymentsOverviewItem[];
  financeSummary: FinanceRecapSummary;
}

export interface WaveCounts {
  total: number;
  wave1: number;
  wave2: number;
  wave3: number;
  unassigned: number;
}

export interface DashboardStats {
  selectedYear: AcademicYear | null;
  selectedWave?: string;
  waveCounts?: WaveCounts;
  kpi: {
    totalApplicants: number;
    totalMale: number;
    totalFemale: number;
    totalAccepted: number;
    totalNotAccepted: number;
    totalUnverified: number;
    totalIncompleteDocs: number;
    onlineCount: number;
    offlineCount: number;
    onlinePct: number;
    offlinePct: number;
    filesReturnedCount: number;
    filesNotReturnedCount: number;
    filesIncompleteCount: number;
    interviewDoneCount: number;
    interviewPendingCount: number;
    interviewScheduledCount: number;
    paymentDoneCount: number;
    paymentNotDoneCount: number;
    paymentUnconfirmedCount: number;
    paymentUndeterminedCount?: number;
    duplicateNisnCount: number;
    quota: number;
  };
  monthlyChart: Array<{ monthKey: string; label: string; total: number }>;
  genderChart: Array<{ name: string; value: number }>;
  registrationModeChart: Array<{ name: string; value: number }>;
  originSchoolChart: Array<{ name: string; total: number }>;
  districtChart: Array<{ name: string; total: number }>;
  crossYearChart: Array<{
    yearCode: string;
    total: number;
    accepted: number;
    male: number;
    female: number;
  }>;
  recentApplicants: Array<{
    id: number;
    registrationNumber: string;
    fullName: string;
    originSchoolName: string;
    registrationDate: string;
    registrationMode: string;
    registrationWave?: string | null;
    currentStatus: string;
    fileReturnStatus: string;
    interviewStatus: string;
    initialPaymentStatus: string;
    gender: string;
  }>;
  financeSummary?: FinanceRecapSummary;
  applicantFinances?: Array<{
    id: number;
    registrationNumber: string;
    fullName: string;
    originSchoolName: string;
    currentStatus: string;
    finance: ComputedApplicantFinance;
  }>;
  feeConfig?: FeeConfig;
}

export interface ReportBreakdownRow {
  label: string;
  total: number;
  male: number;
  female: number;
  accepted: number;
}

export interface ReportSummary {
  selectedYear: AcademicYear | null;
  items: Array<
    Omit<
      ApplicantDetail,
      | 'academicYear'
      | 'parent'
      | 'documents'
      | 'statusHistory'
      | 'duplicateMatches'
      | 'createdByName'
      | 'updatedByName'
    > & {
      fatherName: string;
      fatherPhone: string;
      fatherIncome: string;
      motherName: string;
      motherPhone: string;
      motherIncome: string;
      guardianName: string;
      guardianPhone: string;
      parentAddress: string;
      finance: ComputedApplicantFinance;
    }
  >;
  breakdowns: {
    byGender: ReportBreakdownRow[];
    byOriginSchool: ReportBreakdownRow[];
    byDistrict: ReportBreakdownRow[];
    byReligion: ReportBreakdownRow[];
    byPath: ReportBreakdownRow[];
    byStatus: ReportBreakdownRow[];
    byMonth: ReportBreakdownRow[];
    byRegistrationMode: ReportBreakdownRow[];
    byFileReturnStatus: ReportBreakdownRow[];
    byInterviewStatus: ReportBreakdownRow[];
    byInitialPaymentStatus: ReportBreakdownRow[];
  };
  crossYearSummary: Array<{
    yearId: number;
    yearCode: string;
    yearName: string;
    status: string;
    quota: number;
    total: number;
    male: number;
    female: number;
    accepted: number;
    pending: number;
  }>;
  financeSummary?: FinanceRecapSummary;
  feeConfig?: FeeConfig;
}

export interface ManagedUser {
  id: number;
  uid: string;
  username: string;
  email: string;
  role: string;
  isActive: boolean;
  permissions: UserPermissions;
  lastLoginAt: string | null;
  createdAt: string;
  fullName: string | null;
  phone: string | null;
  position: string | null;
}

export interface NotificationItem {
  id: number;
  title: string;
  message: string;
  category: string;
  isRead: boolean;
  relatedApplicantId: number | null;
  createdAt: string;
}

export interface ActivityLogItem {
  id: number;
  userId: number | null;
  userName: string;
  action: string;
  entityType: string;
  entityId: string | null;
  description: string;
  createdAt: string;
}

export function formatRupiah(amount: number | null | undefined): string {
  const num = Number(amount) || 0;
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(num);
}

// Keep auth token strictly in JS memory (never in localStorage or sessionStorage)
let inMemoryToken: string | null = null;
let tokenRefresher: (() => Promise<string | null>) | null = null;

export function setAuthToken(token: string | null) {
  inMemoryToken = token && token !== 'null' && token !== 'undefined' ? token.trim() : null;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export function setTokenRefresher(refresher: (() => Promise<string | null>) | null) {
  tokenRefresher = refresher;
}

export type WorkspaceTokenErrorCode =
  | 'WORKSPACE_TOKEN_MISSING'
  | 'WORKSPACE_TOKEN_INVALID'
  | 'WORKSPACE_TOKEN_EXPIRED';

export type WorkspaceAssetErrorCode =
  | 'WORKSPACE_LEGACY_ASSET_INACCESSIBLE'
  | 'WORKSPACE_ASSET_ACCESS_DENIED'
  | 'WORKSPACE_ASSET_NOT_FOUND';

const WORKSPACE_TOKEN_ERROR_CODES = new Set<string>([
  'WORKSPACE_TOKEN_MISSING',
  'WORKSPACE_TOKEN_INVALID',
  'WORKSPACE_TOKEN_EXPIRED',
]);

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function isWorkspaceTokenErrorCode(code: unknown): code is WorkspaceTokenErrorCode {
  return typeof code === 'string' && WORKSPACE_TOKEN_ERROR_CODES.has(code);
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const isMutation = method !== 'GET' && method !== 'HEAD';

  if (isMutation && typeof navigator !== 'undefined' && navigator.onLine === false) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('spmb:offline-save-blocked'));
    }
    throw new Error(
      'Koneksi internet terputus. Data belum tersimpan ke server database — pastikan jaringan aktif lalu coba simpan kembali.',
    );
  }

  // Snapshot initial headers once so both the initial attempt and any 401 retry preserve all custom headers
  const preservedHeaders = new Headers(options.headers || {});

  const executeFetch = async (tokenOverride?: string | null): Promise<Response> => {
    const headers = new Headers(preservedHeaders);
    if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
      headers.set('Content-Type', 'application/json');
    }
    const activeToken = tokenOverride !== undefined ? tokenOverride : inMemoryToken;
    if (activeToken) {
      headers.set('Authorization', `Bearer ${activeToken}`);
    } else {
      headers.delete('Authorization');
    }
    return fetch(path, {
      ...options,
      credentials: options.credentials ?? 'same-origin',
      headers,
    });
  };

  let res: Response;
  try {
    res = await executeFetch();
  } catch {
    if (isMutation && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('spmb:offline-save-blocked'));
    }
    throw new Error(
      isMutation
        ? 'Tidak dapat terhubung ke server. Data belum tersimpan — periksa koneksi internet dan coba lagi.'
        : 'Gagal menghubungi server. Periksa koneksi internet Anda.',
    );
  }

  const isAuthEndpoint =
    path.startsWith('/api/auth/login') || path.startsWith('/api/auth/bootstrap-admin');

  if (res.status === 401 && !isAuthEndpoint && inMemoryToken) {
    let isWorkspaceError401 = false;
    try {
      const peek = (await res.clone().json()) as { code?: unknown };
      isWorkspaceError401 = isWorkspaceTokenErrorCode(peek?.code);
    } catch {
      // ignore non-json 401 response
    }

    if (!isWorkspaceError401) {
      let refreshed = false;
      if (!inMemoryToken.startsWith('spmb.') && tokenRefresher) {
        try {
          const nextToken = await tokenRefresher();
          if (nextToken && nextToken !== inMemoryToken) {
            setAuthToken(nextToken);
            res = await executeFetch(nextToken);
            refreshed = res.ok;
          }
        } catch {
          // fallback to session expiration handling below
        }
      }

      if (res.status === 401 && !refreshed) {
        setAuthToken(null);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('spmb:auth-expired'));
        }
      }
    }
  }

  if (!res.ok) {
    let errorMsg = `Permintaan gagal (${res.status})`;
    let errorCode: string | undefined;
    try {
      const data = (await res.json()) as { error?: string; code?: string };
      if (data?.error) errorMsg = data.error;
      if (typeof data?.code === 'string') errorCode = data.code;
    } catch {
      // ignore non-json error body
    }
    throw new ApiError(errorMsg, res.status, errorCode);
  }

  return (await res.json()) as T;
}
