import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  CheckSquare,
  ClipboardCheck,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  History,
  Link2,
  Loader2,
  Megaphone,
  Printer,
  RefreshCw,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Trash2,
  TrendingUp,
  Users,
  Webhook,
  XCircle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  apiFetch,
  type AcademicYear,
  type AuthUser,
  type SchoolSettingsData,
  type TpaAnnouncementItem,
  type TpaAnnouncementSnapshotItem,
  type TpaAnnouncementSortMode,
  type TpaAnnouncementType,
  type TpaDocumentTypeSetting,
  type TpaParticipantRow,
  type TpaSelectionMode,
  type TpaWorkspaceResponse,
} from '../lib/api.ts';
import {
  DEFAULT_TPA_GOOGLE_FORM_URL,
  DEFAULT_TPA_GOOGLE_SHEET_URL,
  computeAnnouncementSnapshotWithRanks,
  formatTpaAnnouncementTypeLabel,
  formatTpaDocumentTypeLabel,
  formatTpaResultLabel,
  formatTpaSortModeLabel,
  resolveEffectiveTpaDocumentType,
  type TpaIntegrationDiagnosticResponse,
  type TpaSummaryStats,
  type TpaSyncResult,
} from '../lib/tpa.ts';
import {
  REGISTRATION_WAVES,
  REGISTRATION_WAVE_UNASSIGNED_KEY,
  REGISTRATION_WAVE_UNASSIGNED_LABEL,
  formatRegistrationWaveLabel,
  normalizeRegistrationWave,
} from '../lib/constants.ts';
import {
  buildTpaAnnouncementPrintHtml,
  buildTpaRecapPrintHtml,
  downloadTpaAnnouncementPdf,
  downloadTpaRecapExcel,
  downloadTpaRecapPdf,
  type PrintableAnnouncementData,
} from '../lib/tpaPrintPdf.ts';
import { PrintPreviewModal } from './PrintPreviewModal.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { GoogleDocsGeneratorModal } from './WorkspaceActionModals.tsx';

type TpaSubTab =
  | 'PESERTA'
  | 'INPUT_NILAI'
  | 'REKAP'
  | 'BATAS_NILAI'
  | 'PENGUMUMAN'
  | 'RIWAYAT'
  | 'SINKRONISASI';

type ParticipantFilter =
  | 'SEMUA'
  | 'DITERIMA'
  | 'BELUM DITERIMA'
  | 'BELUM DIINPUT'
  | 'SUDAH_IKUT'
  | 'BELUM_IKUT';

type RecapSortMode = 'SCORE_DESC' | 'SCORE_ASC' | 'REG_ASC' | 'NAME_ASC';
type AnnouncementParticipantFilter = 'SEMUA' | 'DITERIMA' | 'BELUM_DITERIMA' | 'SUDAH_DINILAI';

interface ScoreDraft {
  score: string;
  hasAttended: boolean;
  testDate: string;
  notes: string;
}

interface TpaViewProps {
  user: AuthUser;
  years: AcademicYear[];
  selectedYearId: number | null;
  onSelectYear: (id: number) => void;
  settings: SchoolSettingsData | null;
  refreshTrigger?: number;
  onToast: (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    description?: string,
  ) => void;
}

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function resultBadgeClasses(status: string): string {
  if (status === 'DITERIMA') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800';
  }
  if (status === 'BELUM DITERIMA') {
    return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800';
  }
  return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
}

function sortParticipantsList(
  list: TpaParticipantRow[],
  sortMode: RecapSortMode,
): TpaParticipantRow[] {
  return [...list].sort((a, b) => {
    if (sortMode === 'SCORE_DESC') {
      if (a.score === null && b.score !== null) return 1;
      if (a.score !== null && b.score === null) return -1;
      if (a.score !== null && b.score !== null && b.score !== a.score) {
        return b.score - a.score;
      }
      return a.registrationNumber.localeCompare(b.registrationNumber);
    }
    if (sortMode === 'SCORE_ASC') {
      if (a.score === null && b.score !== null) return 1;
      if (a.score !== null && b.score === null) return -1;
      if (a.score !== null && b.score !== null && b.score !== a.score) {
        return a.score - b.score;
      }
      return a.registrationNumber.localeCompare(b.registrationNumber);
    }
    if (sortMode === 'NAME_ASC') {
      return a.fullName.localeCompare(b.fullName, 'id-ID');
    }
    return a.registrationNumber.localeCompare(b.registrationNumber);
  });
}

function waveBadgeClasses(wave?: string | null): string {
  const normalized = normalizeRegistrationWave(wave);
  if (normalized === 'Gelombang 1') {
    return 'border-blue-200 bg-blue-50 text-[#102A56] dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-200';
  }
  if (normalized === 'Gelombang 2') {
    return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300';
  }
  if (normalized === 'Gelombang 3') {
    return 'border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-800 dark:bg-violet-950/60 dark:text-violet-300';
  }
  return 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300';
}

function matchesSelectedWave(
  rawWave: string | null | undefined,
  selectedWave: string,
): boolean {
  if (selectedWave === 'all') return true;
  const normalized = normalizeRegistrationWave(rawWave);
  if (selectedWave === REGISTRATION_WAVE_UNASSIGNED_KEY) {
    return normalized === null;
  }
  return normalized === selectedWave;
}

function getWaveFilterLabel(selectedWave: string): string {
  if (selectedWave === 'all') return 'Semua Gelombang';
  if (selectedWave === REGISTRATION_WAVE_UNASSIGNED_KEY) {
    return REGISTRATION_WAVE_UNASSIGNED_LABEL;
  }
  return normalizeRegistrationWave(selectedWave) || 'Semua Gelombang';
}

function computeTpaSummaryStats(list: TpaParticipantRow[]): TpaSummaryStats {
  const scoredValues = list
    .map((p) => p.score)
    .filter((v): v is number => v !== null && v !== undefined);
  const attendedCount = list.filter((p) => p.hasAttended).length;
  return {
    totalApplicants: list.length,
    attendedCount,
    notAttendedCount: list.length - attendedCount,
    scoredCount: scoredValues.length,
    acceptedCount: list.filter((p) => p.resultStatus === 'DITERIMA').length,
    notAcceptedCount: list.filter((p) => p.resultStatus === 'BELUM DITERIMA').length,
    pendingScoreCount: list.filter((p) => p.resultStatus === 'BELUM DIINPUT').length,
    highestScore: scoredValues.length > 0 ? Math.max(...scoredValues) : null,
    lowestScore: scoredValues.length > 0 ? Math.min(...scoredValues) : null,
    averageScore:
      scoredValues.length > 0
        ? Number(
            (scoredValues.reduce((acc, v) => acc + v, 0) / scoredValues.length).toFixed(2),
          )
        : null,
  };
}

function summarizeAnnouncementWaves(ann: TpaAnnouncementItem): {
  label: string;
  keys: Set<string>;
} {
  const keys = new Set<string>();
  for (const item of ann.snapshotItems || []) {
    const w = normalizeRegistrationWave(item.registrationWave);
    keys.add(w ?? REGISTRATION_WAVE_UNASSIGNED_KEY);
  }
  if (keys.size === 0) {
    return { label: REGISTRATION_WAVE_UNASSIGNED_LABEL, keys };
  }
  if (keys.size === 1) {
    const [only] = Array.from(keys);
    return {
      label: only === REGISTRATION_WAVE_UNASSIGNED_KEY ? REGISTRATION_WAVE_UNASSIGNED_LABEL : only,
      keys,
    };
  }
  const ordered = ['Gelombang 1', 'Gelombang 2', 'Gelombang 3', REGISTRATION_WAVE_UNASSIGNED_KEY]
    .filter((k) => keys.has(k))
    .map((k) => (k === REGISTRATION_WAVE_UNASSIGNED_KEY ? REGISTRATION_WAVE_UNASSIGNED_LABEL : k));
  return {
    label: ordered.length <= 2 ? ordered.join(' & ') : 'Lintas Gelombang',
    keys,
  };
}

export const TpaView: React.FC<TpaViewProps> = ({
  user,
  years,
  selectedYearId,
  onSelectYear,
  settings,
  refreshTrigger = 0,
  onToast,
}) => {
  const canEdit = Boolean(user.permissions.canVerifyApplicant);
  const canManageWave = Boolean(
    user.role === 'ADMINISTRATOR' ||
      user.permissions.canEditApplicant ||
      user.permissions.canVerifyApplicant,
  );
  const isAdmin = user.role === 'ADMINISTRATOR';

  const [activeTab, setActiveTab] = useState<TpaSubTab>('PESERTA');
  const [selectedWave, setSelectedWave] = useState<string>('all');
  const [updatingWaveId, setUpdatingWaveId] = useState<number | null>(null);
  const [workspace, setWorkspace] = useState<TpaWorkspaceResponse | null>(null);
  const [loading, setLoading] = useState(true);

  // Tab 1: Peserta filters
  const [searchPeserta, setSearchPeserta] = useState('');
  const [filterPeserta, setFilterPeserta] = useState<ParticipantFilter>('SEMUA');

  // Tab 2: Input Nilai drafts
  const [searchInput, setSearchInput] = useState('');
  const [filterInputOnlyPending, setFilterInputOnlyPending] = useState(false);
  const [defaultTestDate, setDefaultTestDate] = useState(getTodayIso());
  const [scoreDrafts, setScoreDrafts] = useState<Record<number, ScoreDraft>>({});
  const [savingBulkScores, setSavingBulkScores] = useState(false);
  const [savingRowId, setSavingRowId] = useState<number | null>(null);

  // Tab 3: Rekap
  const [searchRecap, setSearchRecap] = useState('');
  const [recapSort, setRecapSort] = useState<RecapSortMode>('SCORE_DESC');
  const [recapResultFilter, setRecapResultFilter] = useState<
    'SEMUA' | 'DITERIMA' | 'BELUM DITERIMA' | 'BELUM DIINPUT'
  >('SEMUA');

  // Tab 4: Batas Kelulusan & Manual Override
  const [thresholdInput, setThresholdInput] = useState('70');
  const [thresholdReason, setThresholdReason] = useState('');
  const [savingThreshold, setSavingThreshold] = useState(false);

  const [overrideApplicantId, setOverrideApplicantId] = useState<string>('');
  const [overrideStatus, setOverrideStatus] = useState<'DITERIMA' | 'BELUM DITERIMA' | 'AUTO'>(
    'DITERIMA',
  );
  const [overrideReason, setOverrideReason] = useState('');
  const [savingOverride, setSavingOverride] = useState(false);

  // Tab 5: Pengumuman Hasil TPA
  const [announceFilter, setAnnounceFilter] =
    useState<AnnouncementParticipantFilter>('DITERIMA');
  const [announceSearch, setAnnounceSearch] = useState('');
  const [announceSort, setAnnounceSort] = useState<RecapSortMode>('SCORE_DESC');
  const [selectionMode, setSelectionMode] = useState<TpaSelectionMode>('MANUAL');
  const [customCountInput, setCustomCountInput] = useState('10');
  const [selectedApplicantIds, setSelectedApplicantIds] = useState<number[]>([]);
  const [announcementType, setAnnouncementType] = useState<TpaAnnouncementType>('DITERIMA');
  const [documentTypeSetting, setDocumentTypeSetting] =
    useState<TpaDocumentTypeSetting>('AUTO');
  const [showScoresInAnnouncement, setShowScoresInAnnouncement] = useState(true);
  const [announcementSortMode, setAnnouncementSortMode] =
    useState<TpaAnnouncementSortMode>('RANK_ASC');
  const [announcementNumber, setAnnouncementNumber] = useState('');
  const [announcementDate, setAnnouncementDate] = useState(getTodayIso());
  const [announcementNotes, setAnnouncementNotes] = useState('');
  const [savingAnnouncement, setSavingAnnouncement] = useState(false);

  // Tab 6: Riwayat Pengumuman delete confirm
  const [deleteTarget, setDeleteTarget] = useState<TpaAnnouncementItem | null>(null);
  const [deletingAnnouncement, setDeletingAnnouncement] = useState(false);

  // Tab 7: Integrasi Google Form & Google Sheets
  const [googleFormUrl, setGoogleFormUrl] = useState(DEFAULT_TPA_GOOGLE_FORM_URL);
  const [googleSheetUrl, setGoogleSheetUrl] = useState(DEFAULT_TPA_GOOGLE_SHEET_URL);
  const [gasWebhookUrl, setGasWebhookUrl] = useState('');
  const [tpaScheduleInfo, setTpaScheduleInfo] = useState('');
  const [savingIntegration, setSavingIntegration] = useState(false);
  const [syncingSheets, setSyncingSheets] = useState(false);
  const [overwriteManualScores, setOverwriteManualScores] = useState(false);
  const [lastSyncReport, setLastSyncReport] = useState<TpaSyncResult | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [testingIntegration, setTestingIntegration] = useState(false);
  const [integrationDiagnostic, setIntegrationDiagnostic] =
    useState<TpaIntegrationDiagnosticResponse | null>(null);
  const [integrationDiagnosticError, setIntegrationDiagnosticError] = useState<string | null>(
    null,
  );
  const [copiedScript, setCopiedScript] = useState(false);
  const [copiedEndpoint, setCopiedEndpoint] = useState(false);

  // Print preview modal
  const [previewState, setPreviewState] = useState<{
    open: boolean;
    title: string;
    subtitle?: string;
    html: string;
    onDownloadPdf?: () => Promise<void> | void;
  }>({ open: false, title: '', html: '' });

  // Google Workspace modals
  const [workspaceDocsOpen, setWorkspaceDocsOpen] = useState(false);

  const syncDraftsFromWorkspace = useCallback((data: TpaWorkspaceResponse) => {
    setThresholdInput(String(data.passingScore));
    if (data.integration) {
      setGoogleFormUrl(data.integration.googleFormUrl || DEFAULT_TPA_GOOGLE_FORM_URL);
      setGoogleSheetUrl(data.integration.googleSheetUrl || DEFAULT_TPA_GOOGLE_SHEET_URL);
      setGasWebhookUrl(data.integration.gasWebhookUrl || '');
      setTpaScheduleInfo(data.integration.tpaScheduleInfo || '');
    }
    const nextDrafts: Record<number, ScoreDraft> = {};
    for (const p of data.participants) {
      nextDrafts[p.applicantId] = {
        score: p.score !== null && p.score !== undefined ? String(p.score) : '',
        hasAttended: p.hasAttended,
        testDate: p.testDate || '',
        notes: p.notes || '',
      };
    }
    setScoreDrafts(nextDrafts);
  }, []);

  const fetchWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      const qs = selectedYearId ? `?academicYearId=${selectedYearId}` : '';
      const res = await apiFetch<TpaWorkspaceResponse>(`/api/tpa/overview${qs}`);
      setWorkspace(res);
      syncDraftsFromWorkspace(res);
      setSelectedApplicantIds((prev) => {
        const validSet = new Set(res.participants.map((p) => p.applicantId));
        return prev.filter((id) => validSet.has(id));
      });
    } catch (err) {
      onToast(
        'error',
        'Gagal Memuat Data TPA',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setLoading(false);
    }
  }, [selectedYearId, onToast, syncDraftsFromWorkspace]);

  useEffect(() => {
    void fetchWorkspace();
  }, [fetchWorkspace, refreshTrigger]);

  const participants = workspace?.participants || [];
  const activeYearCode =
    workspace?.selectedYear?.code ||
    years.find((y) => y.id === selectedYearId)?.code ||
    '-';

  const waveCounts = useMemo(() => {
    let wave1 = 0;
    let wave2 = 0;
    let wave3 = 0;
    let unassigned = 0;
    for (const p of participants) {
      const w = normalizeRegistrationWave(p.registrationWave);
      if (w === 'Gelombang 1') wave1 += 1;
      else if (w === 'Gelombang 2') wave2 += 1;
      else if (w === 'Gelombang 3') wave3 += 1;
      else unassigned += 1;
    }
    return { total: participants.length, wave1, wave2, wave3, unassigned };
  }, [participants]);

  const selectedWaveLabel = useMemo(() => getWaveFilterLabel(selectedWave), [selectedWave]);

  const waveParticipants = useMemo(
    () => participants.filter((p) => matchesSelectedWave(p.registrationWave, selectedWave)),
    [participants, selectedWave],
  );

  const waveSummary = useMemo(
    () => computeTpaSummaryStats(waveParticipants),
    [waveParticipants],
  );

  // Keep announcement selection strictly scoped to the currently active wave so waves never mix
  useEffect(() => {
    if (selectedWave === 'all') return;
    const validWaveIds = new Set(waveParticipants.map((p) => p.applicantId));
    setSelectedApplicantIds((prev) => {
      const next = prev.filter((id) => validWaveIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [selectedWave, waveParticipants]);

  // Dirty row tracking for Tab 2 (tracked across all waves so switching waves never loses drafts)
  const dirtyEntries = useMemo(() => {
    const dirty: Array<{
      applicantId: number;
      score: number | null;
      hasAttended: boolean;
      testDate: string | null;
      notes: string | null;
    }> = [];

    for (const p of participants) {
      const draft = scoreDrafts[p.applicantId];
      if (!draft) continue;
      const trimmedScore = draft.score.trim();
      const origScore = p.score !== null && p.score !== undefined ? String(p.score) : '';
      const origNotes = p.notes || '';
      const origDate = p.testDate || '';
      const changed =
        trimmedScore !== origScore ||
        draft.hasAttended !== p.hasAttended ||
        draft.notes.trim() !== origNotes ||
        draft.testDate.trim() !== origDate;

      if (changed) {
        dirty.push({
          applicantId: p.applicantId,
          score: trimmedScore === '' ? null : Number(trimmedScore),
          hasAttended: trimmedScore !== '' ? true : draft.hasAttended,
          testDate: draft.testDate.trim() || null,
          notes: draft.notes.trim() || null,
        });
      }
    }
    return dirty;
  }, [participants, scoreDrafts]);

  const dirtyEntriesInWaveCount = useMemo(() => {
    const waveSet = new Set(waveParticipants.map((p) => p.applicantId));
    return dirtyEntries.filter((e) => waveSet.has(e.applicantId)).length;
  }, [dirtyEntries, waveParticipants]);

  // Tab 1 filtered participants (scoped to selected wave)
  const filteredPeserta = useMemo(() => {
    const q = searchPeserta.trim().toLowerCase();
    return waveParticipants.filter((p) => {
      if (q) {
        const hay =
          `${p.registrationNumber} ${p.fullName} ${p.originSchoolName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filterPeserta === 'DITERIMA') return p.resultStatus === 'DITERIMA';
      if (filterPeserta === 'BELUM DITERIMA') return p.resultStatus === 'BELUM DITERIMA';
      if (filterPeserta === 'BELUM DIINPUT') return p.resultStatus === 'BELUM DIINPUT';
      if (filterPeserta === 'SUDAH_IKUT') return p.hasAttended;
      if (filterPeserta === 'BELUM_IKUT') return !p.hasAttended;
      return true;
    });
  }, [waveParticipants, searchPeserta, filterPeserta]);

  // Tab 2 filtered participants (scoped to selected wave)
  const filteredInputRows = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    return waveParticipants.filter((p) => {
      if (filterInputOnlyPending && p.score !== null) return false;
      if (q) {
        const hay =
          `${p.registrationNumber} ${p.fullName} ${p.originSchoolName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [waveParticipants, searchInput, filterInputOnlyPending]);

  // Tab 3 Recap filtered & sorted (scoped to selected wave)
  const filteredRecapRows = useMemo(() => {
    const q = searchRecap.trim().toLowerCase();
    const list = waveParticipants.filter((p) => {
      if (recapResultFilter !== 'SEMUA' && p.resultStatus !== recapResultFilter) {
        return false;
      }
      if (q) {
        const hay =
          `${p.registrationNumber} ${p.fullName} ${p.originSchoolName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return sortParticipantsList(list, recapSort);
  }, [waveParticipants, searchRecap, recapSort, recapResultFilter]);

  // Tab 4 history filtered to selected wave (always keeps global threshold changes)
  const filteredHistory = useMemo(() => {
    const all = workspace?.history || [];
    if (selectedWave === 'all') return all;
    return all.filter(
      (h) =>
        h.actionType === 'THRESHOLD_CHANGE' ||
        h.applicantId === null ||
        matchesSelectedWave(h.registrationWave, selectedWave),
    );
  }, [workspace?.history, selectedWave]);

  // Tab 5 Announcement candidate pool (scoped to selected wave)
  const announcementPool = useMemo(() => {
    const q = announceSearch.trim().toLowerCase();
    const list = waveParticipants.filter((p) => {
      if (announceFilter === 'DITERIMA' && p.resultStatus !== 'DITERIMA') return false;
      if (announceFilter === 'BELUM_DITERIMA' && p.resultStatus !== 'BELUM DITERIMA') {
        return false;
      }
      if (announceFilter === 'SUDAH_DINILAI' && p.score === null) return false;
      if (q) {
        const hay =
          `${p.registrationNumber} ${p.fullName} ${p.originSchoolName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return sortParticipantsList(list, announceSort);
  }, [waveParticipants, announceFilter, announceSearch, announceSort]);

  // Tab 6 Announcements filtered to selected wave (Semua Gelombang shows every legacy & new record)
  const filteredAnnouncements = useMemo(() => {
    const list = workspace?.announcements || [];
    if (selectedWave === 'all') return list;
    return list.filter((ann) => summarizeAnnouncementWaves(ann).keys.has(selectedWave));
  }, [workspace?.announcements, selectedWave]);

  const participantMap = useMemo(
    () => new Map(participants.map((p) => [p.applicantId, p])),
    [participants],
  );

  // Build selected participant snapshot preview with automatic competition ranking & selected sort mode
  const selectedAnnouncementItems: TpaAnnouncementSnapshotItem[] = useMemo(() => {
    const passing = workspace?.passingScore ?? 70;
    const items: TpaAnnouncementSnapshotItem[] = [];
    for (const id of selectedApplicantIds) {
      const p = participantMap.get(id);
      if (!p) continue;
      const label =
        announcementType === 'DITERIMA'
          ? 'DITERIMA'
          : announcementType === 'BELUM_DITERIMA'
            ? 'BELUM DITERIMA'
            : p.resultStatus;
      items.push({
        applicantId: p.applicantId,
        registrationNumber: p.registrationNumber,
        fullName: p.fullName,
        originSchoolName: p.originSchoolName,
        gender: p.gender ?? null,
        nisn: p.nisn ?? null,
        birthPlace: p.birthPlace ?? null,
        birthDate: p.birthDate ?? null,
        address: p.address ?? null,
        registrationPath: p.registrationPath ?? null,
        registrationWave: normalizeRegistrationWave(p.registrationWave),
        score: p.score,
        passingScore: passing,
        resultStatus: label,
        isManualOverride: p.isManualOverride,
        interviewStatus: p.interviewStatus ?? null,
        interviewDate: p.interviewDate ?? null,
        interviewTime: p.interviewTime ?? null,
        interviewNotes: p.interviewNotes ?? null,
      });
    }
    return computeAnnouncementSnapshotWithRanks(items, announcementSortMode);
  }, [
    selectedApplicantIds,
    participantMap,
    announcementType,
    workspace?.passingScore,
    announcementSortMode,
  ]);

  const effectiveDocumentType = useMemo(
    () => resolveEffectiveTpaDocumentType(documentTypeSetting, selectedAnnouncementItems.length),
    [documentTypeSetting, selectedAnnouncementItems.length],
  );

  const draftAnnouncementData: PrintableAnnouncementData = useMemo(() => {
    const prefix = '421.2/SPMB-TPA';
    return {
      announcementNumber:
        announcementNumber.trim() ||
        `${prefix}/${(announcementDate || getTodayIso()).slice(0, 4)}/DRAFT`,
      announcementDate: announcementDate || getTodayIso(),
      academicYearCode: activeYearCode,
      announcementType,
      documentType: effectiveDocumentType,
      showScores: showScoresInAnnouncement,
      sortMode: announcementSortMode,
      passingScoreSnapshot: workspace?.passingScore ?? 70,
      principalName: settings?.principalName || null,
      principalNip: settings?.principalNip || null,
      notes: announcementNotes.trim() || null,
      snapshotItems: selectedAnnouncementItems,
    };
  }, [
    announcementNumber,
    announcementDate,
    activeYearCode,
    announcementType,
    effectiveDocumentType,
    showScoresInAnnouncement,
    announcementSortMode,
    workspace?.passingScore,
    settings?.principalName,
    settings?.principalNip,
    announcementNotes,
    selectedAnnouncementItems,
  ]);

  const handleDraftChange = (
    applicantId: number,
    patch: Partial<ScoreDraft>,
  ) => {
    setScoreDrafts((prev) => {
      const current = prev[applicantId] || {
        score: '',
        hasAttended: false,
        testDate: '',
        notes: '',
      };
      const updated = { ...current, ...patch };
      if (patch.score !== undefined && patch.score.trim() !== '') {
        updated.hasAttended = true;
        if (!updated.testDate) {
          updated.testDate = defaultTestDate;
        }
      }
      return { ...prev, [applicantId]: updated };
    });
  };

  const validateScoreEntry = (entry: { score: number | null }): string | null => {
    if (entry.score === null) return null;
    if (!Number.isFinite(entry.score) || entry.score < 0 || entry.score > 100) {
      return 'Nilai TPA harus berupa angka bulat antara 0 sampai 100.';
    }
    return null;
  };

  const handleSaveSingleScore = async (applicantId: number) => {
    if (!canEdit) return;
    const draft = scoreDrafts[applicantId];
    if (!draft) return;

    const trimmed = draft.score.trim();
    const numericScore = trimmed === '' ? null : Number(trimmed);
    const errMsg = validateScoreEntry({ score: numericScore });
    if (errMsg) {
      onToast('warning', 'Nilai Tidak Valid', errMsg);
      return;
    }

    setSavingRowId(applicantId);
    try {
      const res = await apiFetch<TpaWorkspaceResponse>('/api/tpa/scores', {
        method: 'POST',
        body: JSON.stringify({
          academicYearId: workspace?.selectedYear?.id ?? selectedYearId,
          entries: [
            {
              applicantId,
              score: numericScore === null ? null : Math.round(numericScore),
              hasAttended: numericScore !== null ? true : draft.hasAttended,
              testDate: draft.testDate.trim() || null,
              notes: draft.notes.trim() || null,
            },
          ],
        }),
      });
      setWorkspace(res);
      syncDraftsFromWorkspace(res);
      onToast('success', 'Nilai TPA Disimpan', 'Data nilai peserta berhasil diperbarui.');
    } catch (err) {
      onToast(
        'error',
        'Gagal Menyimpan Nilai',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSavingRowId(null);
    }
  };

  const handleUpdateApplicantWave = async (applicantId: number, rawWave: string) => {
    if (!canManageWave) return;
    const nextWave =
      rawWave === '' || rawWave === REGISTRATION_WAVE_UNASSIGNED_KEY
        ? null
        : normalizeRegistrationWave(rawWave);

    setUpdatingWaveId(applicantId);
    try {
      await apiFetch(`/api/applicants/${applicantId}/wave`, {
        method: 'PATCH',
        body: JSON.stringify({ registrationWave: nextWave }),
      });
      setWorkspace((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          participants: prev.participants.map((p) =>
            p.applicantId === applicantId ? { ...p, registrationWave: nextWave } : p,
          ),
          history: prev.history.map((h) =>
            h.applicantId === applicantId ? { ...h, registrationWave: nextWave } : h,
          ),
          announcements: prev.announcements.map((ann) => ({
            ...ann,
            snapshotItems: ann.snapshotItems.map((item) =>
              item.applicantId === applicantId
                ? { ...item, registrationWave: nextWave }
                : item,
            ),
          })),
        };
      });
      onToast(
        'success',
        'Gelombang Peserta Diperbarui',
        `Peserta ditetapkan ke ${nextWave || REGISTRATION_WAVE_UNASSIGNED_LABEL}.`,
      );
    } catch (err) {
      onToast(
        'error',
        'Gagal Memperbarui Gelombang',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setUpdatingWaveId(null);
    }
  };

  const handleSaveBulkScores = async () => {
    if (!canEdit || dirtyEntries.length === 0) return;

    for (const entry of dirtyEntries) {
      const errMsg = validateScoreEntry(entry);
      if (errMsg) {
        const p = participantMap.get(entry.applicantId);
        onToast(
          'warning',
          'Nilai Tidak Valid',
          `${p ? `${p.fullName}: ` : ''}${errMsg}`,
        );
        return;
      }
    }

    setSavingBulkScores(true);
    try {
      const res = await apiFetch<TpaWorkspaceResponse>('/api/tpa/scores', {
        method: 'POST',
        body: JSON.stringify({
          academicYearId: workspace?.selectedYear?.id ?? selectedYearId,
          entries: dirtyEntries.map((e) => ({
            ...e,
            score: e.score === null ? null : Math.round(e.score),
          })),
        }),
      });
      setWorkspace(res);
      syncDraftsFromWorkspace(res);
      onToast(
        'success',
        'Semua Nilai TPA Disimpan',
        `${dirtyEntries.length} perubahan nilai peserta telah disimpan.`,
      );
    } catch (err) {
      onToast(
        'error',
        'Gagal Menyimpan Nilai TPA',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSavingBulkScores(false);
    }
  };

  const handleSaveThreshold = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !workspace?.selectedYear) return;

    const parsed = Number(thresholdInput);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      onToast(
        'warning',
        'Batas Nilai Tidak Valid',
        'Masukkan batas kelulusan antara 0 sampai 100.',
      );
      return;
    }

    setSavingThreshold(true);
    try {
      const res = await apiFetch<TpaWorkspaceResponse>('/api/tpa/threshold', {
        method: 'PUT',
        body: JSON.stringify({
          academicYearId: workspace.selectedYear.id,
          passingScore: Math.round(parsed),
          reason: thresholdReason.trim() || undefined,
        }),
      });
      setWorkspace(res);
      syncDraftsFromWorkspace(res);
      setThresholdReason('');
      onToast(
        'success',
        'Batas Kelulusan Diperbarui',
        `Batas nilai TPA TA ${res.selectedYear?.code || activeYearCode} ditetapkan ke ${res.passingScore}.`,
      );
    } catch (err) {
      onToast(
        'error',
        'Gagal Memperbarui Batas Kelulusan',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSavingThreshold(false);
    }
  };

  const handleSaveManualOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const id = Number.parseInt(overrideApplicantId, 10);
    if (Number.isNaN(id)) {
      onToast('warning', 'Pilih Peserta', 'Silakan pilih peserta yang ingin ditetapkan statusnya.');
      return;
    }
    if (overrideStatus !== 'AUTO' && overrideReason.trim().length < 3) {
      onToast(
        'warning',
        'Alasan Wajib Diisi',
        'Masukkan alasan penetapan manual minimal 3 karakter.',
      );
      return;
    }

    setSavingOverride(true);
    try {
      const res = await apiFetch<TpaWorkspaceResponse>(`/api/tpa/applicants/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          manualOverrideStatus: overrideStatus === 'AUTO' ? null : overrideStatus,
          reason: overrideReason.trim() || undefined,
        }),
      });
      setWorkspace(res);
      syncDraftsFromWorkspace(res);
      setOverrideReason('');
      onToast(
        'success',
        'Status Peserta Diperbarui',
        overrideStatus === 'AUTO'
          ? 'Status peserta dikembalikan ke perhitungan otomatis.'
          : `Status peserta ditetapkan secara manual menjadi ${overrideStatus}.`,
      );
    } catch (err) {
      onToast(
        'error',
        'Gagal Mengubah Status Manual',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSavingOverride(false);
    }
  };

  const handleSelectByCount = (count: number) => {
    const safeCount = Math.max(1, Math.min(count, announcementPool.length));
    if (announcementPool.length === 0) {
      onToast(
        'warning',
        'Tidak Ada Peserta pada Filter',
        'Ubah filter peserta terlebih dahulu agar tersedia kandidat yang dipilih.',
      );
      return;
    }
    const picked = announcementPool.slice(0, safeCount).map((p) => p.applicantId);
    setSelectionMode('COUNT');
    setCustomCountInput(String(count));
    setSelectedApplicantIds(picked);
    onToast(
      'info',
      `${picked.length} Peserta Dipilih Otomatis`,
      `Mengambil ${picked.length} peserta teratas dari daftar terfilter.`,
    );
  };

  const toggleManualApplicant = (applicantId: number) => {
    setSelectionMode('MANUAL');
    setSelectedApplicantIds((prev) =>
      prev.includes(applicantId) ? prev.filter((id) => id !== applicantId) : [...prev, applicantId],
    );
  };

  const handleSelectAllFiltered = () => {
    setSelectionMode('MANUAL');
    const poolIds = announcementPool.map((p) => p.applicantId);
    setSelectedApplicantIds((prev) => {
      const next = new Set(prev);
      for (const id of poolIds) next.add(id);
      return Array.from(next);
    });
  };

  const handleClearSelection = () => {
    setSelectionMode('MANUAL');
    setSelectedApplicantIds([]);
  };

  const handleOpenRecapPreview = () => {
    if (!workspace) return;
    const html = buildTpaRecapPrintHtml(
      filteredRecapRows,
      waveSummary,
      workspace.passingScore,
      activeYearCode,
      settings,
      selectedWaveLabel,
    );
    setPreviewState({
      open: true,
      title: `Pratinjau Cetak Rekapitulasi Nilai TPA — TA ${activeYearCode} (${selectedWaveLabel})`,
      subtitle: `${filteredRecapRows.length} peserta · Batas kelulusan ${workspace.passingScore}`,
      html,
      onDownloadPdf: () =>
        downloadTpaRecapPdf(
          filteredRecapRows,
          waveSummary,
          workspace.passingScore,
          activeYearCode,
          settings,
          selectedWaveLabel,
        ),
    });
  };

  const handleOpenDraftAnnouncementPreview = () => {
    if (selectedAnnouncementItems.length === 0) {
      onToast(
        'warning',
        'Belum Ada Peserta Dipilih',
        'Pilih minimal 1 peserta untuk melihat pratinjau surat pengumuman.',
      );
      return;
    }
    const html = buildTpaAnnouncementPrintHtml(draftAnnouncementData, settings);
    setPreviewState({
      open: true,
      title: 'Pratinjau Surat Pengumuman Hasil TPA',
      subtitle: `${selectedAnnouncementItems.length} peserta · ${formatTpaAnnouncementTypeLabel(announcementType)}`,
      html,
      onDownloadPdf: () => downloadTpaAnnouncementPdf(draftAnnouncementData, settings),
    });
  };

  const handlePublishAnnouncement = async () => {
    if (!canEdit || !workspace?.selectedYear) return;
    if (selectedApplicantIds.length === 0) {
      onToast(
        'warning',
        'Pilih Peserta Terlebih Dahulu',
        'Pilih minimal satu peserta menggunakan pilihan jumlah atau checkbox manual.',
      );
      return;
    }

    setSavingAnnouncement(true);
    try {
      const res = await apiFetch<{
        announcement: TpaAnnouncementItem;
        workspace: TpaWorkspaceResponse;
      }>('/api/tpa/announcements', {
        method: 'POST',
        body: JSON.stringify({
          academicYearId: workspace.selectedYear.id,
          announcementNumber: announcementNumber.trim() || undefined,
          announcementDate: announcementDate || getTodayIso(),
          announcementType,
          documentType: effectiveDocumentType,
          selectionMode,
          showScores: showScoresInAnnouncement,
          sortMode: announcementSortMode,
          applicantIds: selectedApplicantIds,
          notes: announcementNotes.trim() || null,
        }),
      });
      setWorkspace(res.workspace);
      setAnnouncementNumber('');
      onToast(
        'success',
        `${formatTpaDocumentTypeLabel(res.announcement.documentType)} Diterbitkan`,
        `Nomor ${res.announcement.announcementNumber} (${res.announcement.participantCount} peserta) tersimpan permanen di riwayat.`,
      );
      setPreviewState({
        open: true,
        title: `${formatTpaDocumentTypeLabel(res.announcement.documentType)} — ${res.announcement.announcementNumber}`,
        subtitle: `${res.announcement.participantCount} peserta · TA ${res.announcement.academicYearCode}`,
        html: buildTpaAnnouncementPrintHtml(res.announcement, settings),
        onDownloadPdf: () => downloadTpaAnnouncementPdf(res.announcement, settings),
      });
      setActiveTab('RIWAYAT');
    } catch (err) {
      onToast(
        'error',
        'Gagal Menerbitkan Pengumuman',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSavingAnnouncement(false);
    }
  };

  const handleConfirmDeleteAnnouncement = async () => {
    if (!deleteTarget || !isAdmin) return;
    setDeletingAnnouncement(true);
    try {
      await apiFetch(`/api/tpa/announcements/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      onToast(
        'success',
        'Riwayat Dihapus',
        `Pengumuman ${deleteTarget.announcementNumber} telah dihapus dari riwayat.`,
      );
      setDeleteTarget(null);
      await fetchWorkspace();
    } catch (err) {
      onToast(
        'error',
        'Gagal Menghapus Riwayat',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setDeletingAnnouncement(false);
    }
  };

  const handleTestIntegration = useCallback(
    async (silent = false) => {
      if (!canEdit || !workspace?.selectedYear) return;
      setTestingIntegration(true);
      setIntegrationDiagnosticError(null);
      try {
        const res = await apiFetch<TpaIntegrationDiagnosticResponse>(
          '/api/tpa/test-integration',
          {
            method: 'POST',
            body: JSON.stringify({
              academicYearId: workspace.selectedYear.id,
            }),
          },
        );
        setIntegrationDiagnostic(res);
        if (!silent) {
          if (res.overallStatus === 'READY') {
            onToast(
              'success',
              'Koneksi Integrasi TPA Siap',
              'TPA_SYNC_SECRET, webhook backend, Google Sheets, dan Google Form telah terverifikasi.',
            );
          } else if (res.overallStatus === 'NEEDS_SECRET') {
            onToast(
              'warning',
              'TPA_SYNC_SECRET Belum Dikonfigurasi',
              'Sinkronisasi manual Google Sheets aktif, tetapi webhook otomatis membutuhkan TPA_SYNC_SECRET.',
            );
          } else {
            onToast(
              'error',
              'Pengujian Integrasi Menemukan Kendala',
              res.failureReason || 'Periksa rincian status masing-masing komponen.',
            );
          }
        }
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Gagal menguji koneksi integrasi TPA.';
        setIntegrationDiagnosticError(message);
        if (!silent) {
          onToast('error', 'Gagal Menguji Integrasi', message);
        }
      } finally {
        setTestingIntegration(false);
      }
    },
    [canEdit, workspace?.selectedYear, onToast],
  );

  useEffect(() => {
    if (activeTab === 'SINKRONISASI' && workspace?.selectedYear && canEdit) {
      void handleTestIntegration(true);
    }
  }, [activeTab, workspace?.selectedYear?.id, canEdit, handleTestIntegration]);

  const handleSaveIntegration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !workspace?.selectedYear) return;
    setSavingIntegration(true);
    try {
      const res = await apiFetch<TpaWorkspaceResponse>('/api/tpa/integration-settings', {
        method: 'PUT',
        body: JSON.stringify({
          academicYearId: workspace.selectedYear.id,
          googleFormUrl: googleFormUrl.trim(),
          googleSheetUrl: googleSheetUrl.trim(),
          gasWebhookUrl: gasWebhookUrl.trim(),
          tpaScheduleInfo: tpaScheduleInfo.trim(),
        }),
      });
      setWorkspace(res);
      syncDraftsFromWorkspace(res);
      onToast(
        'success',
        'Pengaturan Integrasi TPA Tersimpan',
        'Tautan Google Form, Google Sheets, dan jadwal TPA telah diperbarui.',
      );
      void handleTestIntegration(true);
    } catch (err) {
      onToast(
        'error',
        'Gagal Menyimpan Pengaturan Integrasi',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSavingIntegration(false);
    }
  };

  const handleSyncSheets = async () => {
    if (!canEdit || !workspace?.selectedYear) return;
    setSyncingSheets(true);
    setSyncError(null);
    try {
      const res = await apiFetch<TpaSyncResult>('/api/tpa/sync-sheets', {
        method: 'POST',
        body: JSON.stringify({
          academicYearId: workspace.selectedYear.id,
          sheetUrl: googleSheetUrl.trim() || undefined,
          overwriteExisting: overwriteManualScores,
        }),
      });
      setLastSyncReport(res);
      setWorkspace(res.workspace);
      syncDraftsFromWorkspace(res.workspace);
      onToast(
        res.updatedCount > 0 ? 'success' : 'info',
        'Sinkronisasi Google Sheets Selesai',
        `${res.totalRows} baris dibaca · ${res.matchedCount} cocok · ${res.updatedCount} nilai diperbarui · ${res.unmatchedCount} belum cocok.`,
      );
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Gagal menyinkronkan nilai TPA dari Google Sheets.';
      setSyncError(message);
      onToast('error', 'Gagal Sinkronisasi Google Sheets', message);
    } finally {
      setSyncingSheets(false);
    }
  };

  const gasWebhookEndpoint =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/tpa/gas-webhook`
      : workspace?.integration?.publicWebhookUrl || '/api/tpa/gas-webhook';

  const appsScriptSnippet = `var SPMB_WEBHOOK_ENDPOINT = '${gasWebhookEndpoint}';

function getTpaSyncSecret_() {
  var secret = PropertiesService.getScriptProperties().getProperty('TPA_SYNC_SECRET');
  if (!secret || !String(secret).trim()) {
    throw new Error('Set Script Property TPA_SYNC_SECRET terlebih dahulu di Project Settings > Script Properties.');
  }
  return String(secret).trim();
}

function findColumnIndex_(headers, patterns, fallbackIndex) {
  for (var p = 0; p < patterns.length; p++) {
    var needle = patterns[p];
    for (var i = 0; i < headers.length; i++) {
      var h = String(headers[i] || '').trim().toLowerCase();
      if (h && h.indexOf(needle) !== -1) {
        return i;
      }
    }
  }
  return fallbackIndex;
}

function buildRecordFromRow_(headers, rowValues, rowNumber) {
  var tsIdx = findColumnIndex_(headers, ['timestamp', 'waktu'], 0);
  var emailIdx = findColumnIndex_(headers, ['email'], 1);
  var scoreIdx = findColumnIndex_(headers, ['score', 'skor', 'nilai'], 2);
  var nameIdx = findColumnIndex_(headers, ['nama lengkap', 'nama siswa', 'nama peserta', 'nama'], 3);
  var schoolIdx = findColumnIndex_(headers, ['asal sekolah', 'sekolah asal', 'sekolah'], 4);
  var tokenIdx = findColumnIndex_(headers, ['token'], 5);
  var regIdx = findColumnIndex_(headers, ['nomor pendaftaran', 'no pendaftaran'], -1);

  return {
    rowNumber: rowNumber,
    timestamp: tsIdx >= 0 && rowValues[tsIdx] !== undefined ? String(rowValues[tsIdx]) : '',
    email: emailIdx >= 0 && rowValues[emailIdx] !== undefined ? String(rowValues[emailIdx]) : '',
    rawScore: scoreIdx >= 0 && rowValues[scoreIdx] !== undefined ? String(rowValues[scoreIdx]) : '',
    fullName: nameIdx >= 0 && rowValues[nameIdx] !== undefined ? String(rowValues[nameIdx]) : '',
    originSchoolName: schoolIdx >= 0 && rowValues[schoolIdx] !== undefined ? String(rowValues[schoolIdx]) : '',
    token: tokenIdx >= 0 && rowValues[tokenIdx] !== undefined ? String(rowValues[tokenIdx]) : '',
    registrationNumber: regIdx >= 0 && rowValues[regIdx] !== undefined ? String(rowValues[regIdx]) : ''
  };
}

function postToSpmbWebhook_(bodyObject) {
  var secret = getTpaSyncSecret_();
  var res = UrlFetchApp.fetch(SPMB_WEBHOOK_ENDPOINT, {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-tpa-sync-secret': secret },
    payload: JSON.stringify(bodyObject),
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  var text = res.getContentText();
  Logger.log('HTTP ' + code + ' ' + text);
  if (code === 401) {
    throw new Error('TPA_SYNC_SECRET di Script Properties tidak sama dengan server backend (HTTP 401).');
  }
  if (code === 503) {
    throw new Error('TPA_SYNC_SECRET belum aktif di environment server backend (HTTP 503).');
  }
  if (code < 200 || code >= 300) {
    throw new Error('Webhook SPMB mengembalikan HTTP ' + code + ': ' + text);
  }
  return JSON.parse(text);
}

// 1. Jalankan fungsi ini dari editor Apps Script untuk menguji koneksi & kesesuaian TPA_SYNC_SECRET
function testKoneksiWebhookSpmb() {
  var result = postToSpmbWebhook_({ ping: true });
  Logger.log('Uji koneksi berhasil: ' + JSON.stringify(result));
}

// 2. Pasang Trigger: From spreadsheet -> On form submit -> onFormSubmit
function onFormSubmit(e) {
  var record = null;
  if (e && e.range) {
    var sheet = e.range.getSheet();
    var rowIdx = e.range.getRow();
    var lastCol = sheet.getLastColumn();
    var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
    var rowValues = sheet.getRange(rowIdx, 1, 1, lastCol).getValues()[0];
    record = buildRecordFromRow_(headers, rowValues, rowIdx);
  } else if (e && e.values) {
    var activeSheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
    var fallbackHeaders = activeSheet.getRange(1, 1, 1, activeSheet.getLastColumn()).getValues()[0];
    record = buildRecordFromRow_(fallbackHeaders, e.values, e.values.length);
  }
  if (!record) return;
  postToSpmbWebhook_({ records: [record] });
}

// 3. Sinkronisasi massal seluruh baris Google Sheets ke SPMB
function syncAllSheetRowsToSpmb() {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
  var rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) return;
  var headers = rows[0];
  var records = [];
  for (var i = 1; i < rows.length; i++) {
    var rec = buildRecordFromRow_(headers, rows[i], i + 1);
    if (!rec.fullName && !rec.rawScore && !rec.token) continue;
    records.push(rec);
  }
  if (records.length === 0) return;
  postToSpmbWebhook_({ records: records });
}`;

  const handleCopyAppsScript = async () => {
    try {
      await navigator.clipboard.writeText(appsScriptSnippet);
      setCopiedScript(true);
      setTimeout(() => setCopiedScript(false), 2500);
      onToast(
        'success',
        'Skrip Google Apps Script Disalin',
        'Tempel ke Extensions -> Apps Script pada Google Sheets TPA lalu isi Script Property TPA_SYNC_SECRET.',
      );
    } catch {
      onToast(
        'error',
        'Gagal Menyalin Otomatis',
        'Silakan blok dan salin skrip secara manual dari kotak kode.',
      );
    }
  };

  const handleCopyWebhookEndpoint = async () => {
    try {
      await navigator.clipboard.writeText(gasWebhookEndpoint);
      setCopiedEndpoint(true);
      setTimeout(() => setCopiedEndpoint(false), 2500);
      onToast('success', 'URL Endpoint Webhook Disalin', gasWebhookEndpoint);
    } catch {
      onToast('error', 'Gagal Menyalin URL', 'Silakan salin alamat endpoint secara manual.');
    }
  };

  const subTabs: Array<{ id: TpaSubTab; label: string; icon: React.ReactNode }> = [
    { id: 'PESERTA', label: 'Data Peserta TPA', icon: <Users className="h-4 w-4" /> },
    {
      id: 'INPUT_NILAI',
      label: 'Input Nilai TPA',
      icon: <ClipboardCheck className="h-4 w-4" />,
    },
    { id: 'REKAP', label: 'Rekapitulasi Nilai', icon: <TrendingUp className="h-4 w-4" /> },
    {
      id: 'BATAS_NILAI',
      label: 'Pengaturan Batas Kelulusan',
      icon: <Settings2 className="h-4 w-4" />,
    },
    {
      id: 'PENGUMUMAN',
      label: 'Pengumuman Hasil TPA',
      icon: <Megaphone className="h-4 w-4" />,
    },
    {
      id: 'RIWAYAT',
      label: 'Cetak & Riwayat Pengumuman',
      icon: <History className="h-4 w-4" />,
    },
    {
      id: 'SINKRONISASI',
      label: 'Integrasi Google Form & Sheets',
      icon: <Link2 className="h-4 w-4" />,
    },
  ];

  const summary = waveSummary;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="rounded-2xl border border-[#E2E8F0] bg-gradient-to-r from-[#102A56] via-[#173B7A] to-[#2563EB] p-5 text-white shadow-sm dark:border-slate-800">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex items-start gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/15 border border-white/20">
              <Award className="h-6 w-6 text-white" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-bold tracking-tight">
                Tes Potensi Akademik (TPA) & Pengumuman Resmi
              </h2>
              <p className="mt-0.5 text-xs sm:text-sm text-[#DBEAFE]">
                Terintegrasi otomatis dengan data pendaftar SPMB TA{' '}
                <span className="font-mono font-bold text-white">{activeYearCode}</span> · Batas
                Kelulusan Saat Ini:{' '}
                <span className="font-mono font-bold text-white">
                  {workspace?.passingScore ?? 70}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={selectedYearId ?? ''}
              onChange={(e) => onSelectYear(Number(e.target.value))}
              className="rounded-xl border border-white/25 bg-white/15 px-3 py-2 text-xs font-bold text-white focus:outline-none [&>option]:text-slate-900"
              aria-label="Pilih Tahun Ajaran TPA"
            >
              {years.map((y) => (
                <option key={y.id} value={y.id}>
                  TA {y.code} {y.isActive ? '(Aktif)' : ''}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void fetchWorkspace()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/15 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/25 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Segarkan</span>
            </button>
            {(user.role === 'ADMINISTRATOR' ||
              user.permissions.canVerifyApplicant ||
              user.permissions.canExportReports ||
              user.permissions.canManageSettings) && (
              <button
                type="button"
                onClick={() => setWorkspaceDocsOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/15 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/25"
              >
                <FileText className="h-3.5 w-3.5" />
                <span>Google Docs</span>
              </button>
            )}
          </div>
        </div>

        {/* Pilihan Gelombang Pendaftaran (tepat di bawah pilihan Tahun Ajaran) */}
        <div className="mt-4 flex flex-col gap-2.5 border-t border-white/15 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="hidden sm:flex flex-wrap items-center gap-2" role="tablist" aria-label="Pilih Gelombang TPA">
            <span className="mr-1 text-[11px] font-semibold text-[#DBEAFE]">
              Gelombang:
            </span>
            {[
              { key: 'all', label: 'Semua Gelombang', count: waveCounts.total },
              { key: 'Gelombang 1', label: 'Gelombang 1', count: waveCounts.wave1 },
              { key: 'Gelombang 2', label: 'Gelombang 2', count: waveCounts.wave2 },
              { key: 'Gelombang 3', label: 'Gelombang 3', count: waveCounts.wave3 },
              ...(waveCounts.unassigned > 0 || selectedWave === REGISTRATION_WAVE_UNASSIGNED_KEY
                ? [
                    {
                      key: REGISTRATION_WAVE_UNASSIGNED_KEY,
                      label: REGISTRATION_WAVE_UNASSIGNED_LABEL,
                      count: waveCounts.unassigned,
                    },
                  ]
                : []),
            ].map((item) => {
              const active = selectedWave === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedWave(item.key)}
                  className={`inline-flex min-h-[36px] items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? 'border-white bg-white text-[#102A56] shadow-xs'
                      : 'border-white/25 bg-white/10 text-white hover:bg-white/20'
                  }`}
                >
                  <span>{item.label}</span>
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums ${
                      active ? 'bg-[#DBEAFE] text-[#102A56]' : 'bg-white/20 text-white'
                    }`}
                  >
                    {item.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col gap-1 sm:hidden">
            <label
              htmlFor="tpa-wave-mobile-select"
              className="text-[11px] font-semibold text-[#DBEAFE]"
            >
              Filter Gelombang
            </label>
            <select
              id="tpa-wave-mobile-select"
              value={selectedWave}
              onChange={(e) => setSelectedWave(e.target.value)}
              aria-label="Dropdown Pilih Gelombang TPA"
              className="w-full rounded-xl border border-white/25 bg-white/15 px-3 py-2 text-xs font-bold text-white focus:outline-none [&>option]:text-slate-900"
            >
            <option value="all">Semua Gelombang ({waveCounts.total})</option>
            <option value="Gelombang 1">Gelombang 1 ({waveCounts.wave1})</option>
            <option value="Gelombang 2">Gelombang 2 ({waveCounts.wave2})</option>
            <option value="Gelombang 3">Gelombang 3 ({waveCounts.wave3})</option>
            {(waveCounts.unassigned > 0 || selectedWave === REGISTRATION_WAVE_UNASSIGNED_KEY) && (
              <option value={REGISTRATION_WAVE_UNASSIGNED_KEY}>
                {REGISTRATION_WAVE_UNASSIGNED_LABEL} ({waveCounts.unassigned})
              </option>
            )}
          </select>
          </div>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {subTabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex shrink-0 items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs sm:text-sm font-semibold transition-all whitespace-nowrap ${
                active
                  ? 'border-[#102A56] bg-[#102A56] text-white shadow-xs dark:border-blue-500 dark:bg-blue-600'
                  : 'border-[#E2E8F0] bg-white text-slate-600 hover:bg-[#EFF6FF] hover:text-[#102A56] dark:border-slate-800 dark:bg-[#0F1E3A] dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.id === 'INPUT_NILAI' && dirtyEntries.length > 0 && (
                <span className="rounded-md bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-slate-950">
                  {dirtyEntries.length}
                </span>
              )}
              {tab.id === 'RIWAYAT' && filteredAnnouncements.length > 0 && (
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                    active
                      ? 'bg-white/20 text-white'
                      : 'bg-blue-50 text-[#2563EB] dark:bg-blue-950 dark:text-blue-300'
                  }`}
                >
                  {filteredAnnouncements.length}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {loading && !workspace ? (
        <div className="flex items-center justify-center rounded-2xl border border-[#E2E8F0] bg-white p-14 dark:border-slate-800 dark:bg-[#0F1E3A]">
          <Loader2 className="h-6 w-6 animate-spin text-[#2563EB]" />
          <span className="ml-3 text-sm font-medium text-slate-600 dark:text-slate-300">
            Memuat data Tes Potensi Akademik...
          </span>
        </div>
      ) : null}

      {/* =================================================================== */}
      {/* TAB 1: DATA PESERTA TPA                                             */}
      {/* =================================================================== */}
      {workspace && activeTab === 'PESERTA' && (
        <div className="space-y-4">
          {/* Quick summary strip */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 dark:border-slate-800 dark:bg-[#0F1E3A]">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Total Peserta TPA
              </p>
              <p className="mt-1 font-mono text-2xl font-bold text-[#102A56] dark:text-white">
                {summary?.totalApplicants ?? 0}
              </p>
            </div>
            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 dark:border-slate-800 dark:bg-[#0F1E3A]">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Sudah Mengikuti TPA
              </p>
              <p className="mt-1 font-mono text-2xl font-bold text-[#2563EB] dark:text-blue-300">
                {summary?.attendedCount ?? 0}
              </p>
            </div>
            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 dark:border-slate-800 dark:bg-[#0F1E3A]">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Status DITERIMA
              </p>
              <p className="mt-1 font-mono text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                {summary?.acceptedCount ?? 0}
              </p>
            </div>
            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 dark:border-slate-800 dark:bg-[#0F1E3A]">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Belum Diinput Nilai
              </p>
              <p className="mt-1 font-mono text-2xl font-bold text-amber-600 dark:text-amber-400">
                {summary?.pendingScoreCount ?? 0}
              </p>
            </div>
          </div>

          {/* Filter & Search Bar */}
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 dark:border-slate-800 dark:bg-[#0F1E3A]">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="relative md:col-span-6">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchPeserta}
                  onChange={(e) => setSearchPeserta(e.target.value)}
                  placeholder="Cari nama peserta, nomor pendaftaran, atau asal sekolah..."
                  className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] py-2 pl-9 pr-3 text-sm focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div className="md:col-span-3">
                <select
                  value={filterPeserta}
                  onChange={(e) => setFilterPeserta(e.target.value as ParticipantFilter)}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-sm font-medium text-slate-700 focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="SEMUA">Semua Status Hasil</option>
                  <option value="DITERIMA">DITERIMA</option>
                  <option value="BELUM DITERIMA">BELUM DITERIMA</option>
                  <option value="BELUM DIINPUT">Nilai Belum Diinput</option>
                  <option value="SUDAH_IKUT">Sudah Mengikuti TPA</option>
                  <option value="BELUM_IKUT">Belum Mengikuti TPA</option>
                </select>
              </div>
              <div className="flex items-center justify-end md:col-span-3">
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('INPUT_NILAI')}
                    className="inline-flex w-full md:w-auto items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:opacity-95"
                  >
                    <ClipboardCheck className="h-4 w-4" />
                    <span>Input / Edit Nilai TPA</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-xs dark:border-slate-800 dark:bg-[#0F1E3A]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-bold uppercase tracking-wider text-[#102A56] dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
                  <tr>
                    <th className="px-4 py-3 text-center w-12">No.</th>
                    <th className="px-4 py-3">Nomor Pendaftaran</th>
                    <th className="px-4 py-3">Nama Lengkap</th>
                    <th className="px-4 py-3">Asal Sekolah</th>
                    <th className="px-4 py-3 text-center">Gelombang</th>
                    <th className="px-4 py-3 text-center">Status Pendaftaran</th>
                    <th className="px-4 py-3 text-center">Status TPA</th>
                    <th className="px-4 py-3 text-center">Nilai TPA</th>
                    <th className="px-4 py-3 text-center">Hasil Seleksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredPeserta.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-12 text-center text-sm text-slate-400">
                        <p>
                          Belum ada peserta TPA pada <strong>{selectedWaveLabel}</strong> sesuai
                          filter pencarian.
                        </p>
                        {selectedWave !== 'all' && waveCounts.total > 0 && (
                          <button
                            type="button"
                            onClick={() => setSelectedWave('all')}
                            className="mt-2.5 inline-flex items-center rounded-xl border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#102A56] hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-800 dark:text-blue-300"
                          >
                            Tampilkan Semua Gelombang ({waveCounts.total})
                          </button>
                        )}
                      </td>
                    </tr>
                  ) : (
                    filteredPeserta.map((p, idx) => (
                      <tr
                        key={p.applicantId}
                        className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/50"
                      >
                        <td className="px-4 py-3 text-center font-mono text-xs text-slate-500">
                          {idx + 1}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs font-bold text-[#102A56] dark:text-blue-300">
                          {p.registrationNumber}
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                          {p.fullName}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                          {p.originSchoolName}
                        </td>
                        <td className="px-4 py-3 text-center">
                          {canManageWave ? (
                            <select
                              value={normalizeRegistrationWave(p.registrationWave) || REGISTRATION_WAVE_UNASSIGNED_KEY}
                              disabled={updatingWaveId === p.applicantId}
                              onChange={(e) =>
                                void handleUpdateApplicantWave(p.applicantId, e.target.value)
                              }
                              aria-label={`Atur gelombang ${p.fullName}`}
                              className={`rounded-lg border px-2 py-1 text-[11px] font-semibold focus:outline-none disabled:opacity-60 ${waveBadgeClasses(
                                p.registrationWave,
                              )}`}
                            >
                              <option value={REGISTRATION_WAVE_UNASSIGNED_KEY}>
                                {REGISTRATION_WAVE_UNASSIGNED_LABEL}
                              </option>
                              {REGISTRATION_WAVES.map((w) => (
                                <option key={w} value={w}>
                                  {w}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span
                              className={`inline-block rounded-lg border px-2 py-1 text-[11px] font-semibold whitespace-nowrap ${waveBadgeClasses(
                                p.registrationWave,
                              )}`}
                            >
                              {formatRegistrationWaveLabel(p.registrationWave)}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center text-xs font-medium text-slate-700 dark:text-slate-300">
                          {p.currentStatus}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span
                            className={`inline-block rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                              p.hasAttended
                                ? 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                                : 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {p.hasAttended ? 'Sudah Mengikuti' : 'Belum Mengikuti'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center font-mono font-bold text-slate-900 dark:text-white">
                          {p.score !== null ? (
                            p.score
                          ) : (
                            <span className="text-xs font-medium text-slate-400">
                              Belum Diinput
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span
                            className={`inline-block rounded-lg border px-2.5 py-1 text-[11px] font-bold ${resultBadgeClasses(
                              p.resultStatus,
                            )}`}
                          >
                            {formatTpaResultLabel(p.resultStatus)}
                            {p.isManualOverride ? ' (Manual)' : ''}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Cards */}
          <div className="space-y-3 md:hidden">
            {filteredPeserta.length === 0 ? (
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-8 text-center text-xs text-slate-400 dark:border-slate-800 dark:bg-[#0F1E3A]">
                <p>
                  Belum ada peserta TPA pada <strong>{selectedWaveLabel}</strong> sesuai filter
                  pencarian.
                </p>
                {selectedWave !== 'all' && waveCounts.total > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedWave('all')}
                    className="mt-2.5 inline-flex items-center rounded-xl border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#102A56] hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-800 dark:text-blue-300"
                  >
                    Tampilkan Semua Gelombang ({waveCounts.total})
                  </button>
                )}
              </div>
            ) : (
              filteredPeserta.map((p, idx) => (
                <div
                  key={p.applicantId}
                  className="rounded-2xl border border-[#E2E8F0] bg-white p-4 space-y-2.5 dark:border-slate-800 dark:bg-[#0F1E3A]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-mono text-xs font-bold text-[#2563EB] dark:text-blue-300">
                        #{idx + 1} · {p.registrationNumber}
                      </p>
                      <p className="text-sm font-bold text-[#102A56] dark:text-white">
                        {p.fullName}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {p.originSchoolName}
                      </p>
                    </div>
                    <span
                      className={`rounded-lg border px-2 py-1 text-[11px] font-bold ${resultBadgeClasses(
                        p.resultStatus,
                      )}`}
                    >
                      {formatTpaResultLabel(p.resultStatus)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-xs dark:border-slate-800">
                    {canManageWave ? (
                      <select
                        value={normalizeRegistrationWave(p.registrationWave) || REGISTRATION_WAVE_UNASSIGNED_KEY}
                        disabled={updatingWaveId === p.applicantId}
                        onChange={(e) =>
                          void handleUpdateApplicantWave(p.applicantId, e.target.value)
                        }
                        aria-label={`Atur gelombang ${p.fullName}`}
                        className={`rounded-lg border px-2 py-1 text-[11px] font-semibold focus:outline-none disabled:opacity-60 ${waveBadgeClasses(
                          p.registrationWave,
                        )}`}
                      >
                        <option value={REGISTRATION_WAVE_UNASSIGNED_KEY}>
                          {REGISTRATION_WAVE_UNASSIGNED_LABEL}
                        </option>
                        {REGISTRATION_WAVES.map((w) => (
                          <option key={w} value={w}>
                            {w}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span
                        className={`rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${waveBadgeClasses(
                          p.registrationWave,
                        )}`}
                      >
                        {formatRegistrationWaveLabel(p.registrationWave)}
                      </span>
                    )}
                    <span className="text-slate-500">
                      {p.hasAttended ? 'Sudah Mengikuti TPA' : 'Belum Mengikuti TPA'}
                    </span>
                    <span className="font-mono font-bold text-[#102A56] dark:text-white">
                      Nilai: {p.score !== null ? p.score : 'Belum Diinput'}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: INPUT NILAI TPA                                              */}
      {/* =================================================================== */}
      {workspace && activeTab === 'INPUT_NILAI' && (
        <div className="space-y-4">
          {/* Toolbar */}
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 dark:border-slate-800 dark:bg-[#0F1E3A]">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-1 flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Cari nama / nomor pendaftaran..."
                    className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] py-2 pl-9 pr-3 text-sm focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={filterInputOnlyPending}
                    onChange={(e) => setFilterInputOnlyPending(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#2563EB]"
                  />
                  <span>Hanya yang belum dinilai</span>
                </label>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-slate-500">Tanggal Tes Default:</span>
                  <input
                    type="date"
                    value={defaultTestDate}
                    onChange={(e) => setDefaultTestDate(e.target.value)}
                    className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <span
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${waveBadgeClasses(
                    selectedWave === 'all' ? null : selectedWave,
                  )}`}
                >
                  {selectedWaveLabel}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Petugas: <strong className="text-[#102A56] dark:text-white">{user.fullName}</strong>
                </span>
                {canEdit && (
                  <button
                    type="button"
                    disabled={savingBulkScores || dirtyEntries.length === 0}
                    onClick={handleSaveBulkScores}
                    className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:opacity-95 disabled:opacity-50"
                  >
                    {savingBulkScores ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}
                    <span>
                      Simpan Semua Perubahan ({dirtyEntries.length})
                    </span>
                  </button>
                )}
              </div>
            </div>
            {dirtyEntries.length > dirtyEntriesInWaveCount && (
              <p className="mt-2.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                Catatan: Terdapat {dirtyEntries.length - dirtyEntriesInWaveCount} perubahan nilai
                yang belum disimpan pada gelombang lain; tombol simpan menyimpan semua perubahan
                tepat ke peserta masing-masing.
              </p>
            )}
          </div>

          {!canEdit && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              Akun Anda hanya memiliki akses melihat data. Perubahan nilai TPA memerlukan hak akses verifikasi/admin.
            </div>
          )}

          {/* Desktop Input Table */}
          <div className="hidden md:block overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-xs dark:border-slate-800 dark:bg-[#0F1E3A]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-bold uppercase tracking-wider text-[#102A56] dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
                  <tr>
                    <th className="px-4 py-3 w-12 text-center">No.</th>
                    <th className="px-4 py-3">Peserta</th>
                    <th className="px-4 py-3 text-center w-32">Ikut TPA</th>
                    <th className="px-4 py-3 text-center w-36">Nilai (0–100)</th>
                    <th className="px-4 py-3 w-40">Tanggal Tes</th>
                    <th className="px-4 py-3">Catatan</th>
                    <th className="px-4 py-3 text-center w-36">Pratinjau Status</th>
                    {canEdit && <th className="px-4 py-3 text-center w-28">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredInputRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canEdit ? 8 : 7}
                        className="px-4 py-10 text-center text-sm text-slate-400"
                      >
                        Belum ada peserta TPA pada <strong>{selectedWaveLabel}</strong> sesuai
                        filter.
                      </td>
                    </tr>
                  ) : filteredInputRows.map((p, idx) => {
                    const draft = scoreDrafts[p.applicantId] || {
                      score: '',
                      hasAttended: false,
                      testDate: '',
                      notes: '',
                    };
                    const numericDraft =
                      draft.score.trim() === '' ? null : Number(draft.score.trim());
                    const previewResult =
                      p.isManualOverride && p.manualOverrideStatus
                        ? p.manualOverrideStatus
                        : numericDraft === null || !Number.isFinite(numericDraft)
                          ? 'BELUM DIINPUT'
                          : numericDraft >= workspace.passingScore
                            ? 'DITERIMA'
                            : 'BELUM DITERIMA';

                    return (
                      <tr
                        key={p.applicantId}
                        className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40"
                      >
                        <td className="px-4 py-3 text-center font-mono text-xs text-slate-500">
                          {idx + 1}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="font-mono text-[11px] font-bold text-[#2563EB] dark:text-blue-300">
                              {p.registrationNumber}
                            </p>
                            <span
                              className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${waveBadgeClasses(
                                p.registrationWave,
                              )}`}
                            >
                              {formatRegistrationWaveLabel(p.registrationWave)}
                            </span>
                          </div>
                          <p className="font-semibold text-slate-900 dark:text-white">
                            {p.fullName}
                          </p>
                          {p.inputByName && (
                            <p className="text-[11px] text-slate-400">
                              Terakhir oleh: {p.inputByName}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <label className="inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer">
                            <input
                              type="checkbox"
                              disabled={!canEdit}
                              checked={draft.hasAttended}
                              onChange={(e) =>
                                handleDraftChange(p.applicantId, {
                                  hasAttended: e.target.checked,
                                })
                              }
                              className="h-4 w-4 rounded border-slate-300 text-[#2563EB]"
                            />
                            <span>{draft.hasAttended ? 'Sudah' : 'Belum'}</span>
                          </label>
                        </td>
                        <td className="px-4 py-3 text-center">
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step={1}
                            disabled={!canEdit}
                            value={draft.score}
                            placeholder="Belum Diinput"
                            onChange={(e) =>
                              handleDraftChange(p.applicantId, { score: e.target.value })
                            }
                            className="w-28 rounded-xl border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-center font-mono text-sm font-bold text-[#102A56] focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                          />
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="date"
                            disabled={!canEdit}
                            value={draft.testDate}
                            onChange={(e) =>
                              handleDraftChange(p.applicantId, { testDate: e.target.value })
                            }
                            className="w-full rounded-xl border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                          />
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="text"
                            disabled={!canEdit}
                            value={draft.notes}
                            placeholder="Catatan opsional..."
                            onChange={(e) =>
                              handleDraftChange(p.applicantId, { notes: e.target.value })
                            }
                            className="w-full min-w-[160px] rounded-xl border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                          />
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span
                            className={`inline-block rounded-lg border px-2 py-1 text-[11px] font-bold ${resultBadgeClasses(
                              previewResult,
                            )}`}
                          >
                            {formatTpaResultLabel(previewResult)}
                          </span>
                        </td>
                        {canEdit && (
                          <td className="px-4 py-3 text-center">
                            <button
                              type="button"
                              disabled={savingRowId === p.applicantId}
                              onClick={() => void handleSaveSingleScore(p.applicantId)}
                              className="inline-flex items-center gap-1 rounded-xl border border-[#2563EB]/30 bg-[#EFF6FF] px-3 py-1.5 text-xs font-bold text-[#102A56] hover:bg-[#DBEAFE] disabled:opacity-50 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-200"
                            >
                              {savingRowId === p.applicantId ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Save className="h-3.5 w-3.5" />
                              )}
                              <span>Simpan</span>
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Input Cards */}
          <div className="space-y-3 md:hidden">
            {filteredInputRows.length === 0 ? (
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-8 text-center text-xs text-slate-400 dark:border-slate-800 dark:bg-[#0F1E3A]">
                Belum ada peserta TPA pada <strong>{selectedWaveLabel}</strong> sesuai filter.
              </div>
            ) : filteredInputRows.map((p) => {
              const draft = scoreDrafts[p.applicantId] || {
                score: '',
                hasAttended: false,
                testDate: '',
                notes: '',
              };
              return (
                <div
                  key={p.applicantId}
                  className="rounded-2xl border border-[#E2E8F0] bg-white p-4 space-y-3 dark:border-slate-800 dark:bg-[#0F1E3A]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="font-mono text-xs font-bold text-[#2563EB] dark:text-blue-300">
                          {p.registrationNumber}
                        </p>
                        <span
                          className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${waveBadgeClasses(
                            p.registrationWave,
                          )}`}
                        >
                          {formatRegistrationWaveLabel(p.registrationWave)}
                        </span>
                      </div>
                      <p className="text-sm font-bold text-[#102A56] dark:text-white">
                        {p.fullName}
                      </p>
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-xs font-medium">
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={draft.hasAttended}
                        onChange={(e) =>
                          handleDraftChange(p.applicantId, { hasAttended: e.target.checked })
                        }
                        className="h-4 w-4 rounded border-slate-300"
                      />
                      <span>Ikut TPA</span>
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                        Nilai (0–100)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        disabled={!canEdit}
                        value={draft.score}
                        placeholder="Belum Diinput"
                        onChange={(e) =>
                          handleDraftChange(p.applicantId, { score: e.target.value })
                        }
                        className="w-full rounded-xl border border-[#CBD5E1] bg-slate-50 px-3 py-2 font-mono text-sm font-bold text-[#102A56] dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                        Tanggal Tes
                      </label>
                      <input
                        type="date"
                        disabled={!canEdit}
                        value={draft.testDate}
                        onChange={(e) =>
                          handleDraftChange(p.applicantId, { testDate: e.target.value })
                        }
                        className="w-full rounded-xl border border-[#CBD5E1] bg-slate-50 px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
                    </div>
                  </div>
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={draft.notes}
                    placeholder="Catatan opsional..."
                    onChange={(e) =>
                      handleDraftChange(p.applicantId, { notes: e.target.value })
                    }
                    className="w-full rounded-xl border border-[#CBD5E1] bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                  {canEdit && (
                    <button
                      type="button"
                      disabled={savingRowId === p.applicantId}
                      onClick={() => void handleSaveSingleScore(p.applicantId)}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#102A56] py-2 text-xs font-bold text-white"
                    >
                      {savingRowId === p.applicantId ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Save className="h-3.5 w-3.5" />
                      )}
                      <span>Simpan Nilai Peserta</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 3: REKAPITULASI NILAI                                           */}
      {/* =================================================================== */}
      {workspace && activeTab === 'REKAP' && (
        <div className="space-y-5">
          {/* 9 KPI Metrics */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {[
              {
                label: 'Jumlah Seluruh Pendaftar',
                value: summary?.totalApplicants ?? 0,
                icon: <Users className="h-4 w-4 text-[#2563EB]" />,
              },
              {
                label: 'Mengikuti TPA',
                value: summary?.attendedCount ?? 0,
                icon: <CheckCircle2 className="h-4 w-4 text-blue-600" />,
              },
              {
                label: 'Belum Mengikuti TPA',
                value: summary?.notAttendedCount ?? 0,
                icon: <Clock className="h-4 w-4 text-slate-500" />,
              },
              {
                label: 'Sudah Memiliki Nilai',
                value: summary?.scoredCount ?? 0,
                icon: <ClipboardCheck className="h-4 w-4 text-indigo-600" />,
              },
              {
                label: 'Jumlah DITERIMA',
                value: summary?.acceptedCount ?? 0,
                icon: <CheckCircle2 className="h-4 w-4 text-emerald-600" />,
              },
              {
                label: 'Jumlah BELUM DITERIMA',
                value: summary?.notAcceptedCount ?? 0,
                icon: <XCircle className="h-4 w-4 text-rose-600" />,
              },
              {
                label: 'Nilai Tertinggi',
                value: summary?.highestScore ?? '-',
                icon: <TrendingUp className="h-4 w-4 text-emerald-600" />,
              },
              {
                label: 'Nilai Terendah',
                value: summary?.lowestScore ?? '-',
                icon: <SlidersHorizontal className="h-4 w-4 text-amber-600" />,
              },
              {
                label: 'Nilai Rata-Rata',
                value: summary?.averageScore ?? '-',
                icon: <Award className="h-4 w-4 text-[#2563EB]" />,
              },
            ].map((kpi) => (
              <div
                key={kpi.label}
                className="rounded-2xl border border-[#E2E8F0] bg-white p-4 dark:border-slate-800 dark:bg-[#0F1E3A]"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    {kpi.label}
                  </span>
                  {kpi.icon}
                </div>
                <p className="mt-2 font-mono text-2xl font-bold text-[#102A56] dark:text-white">
                  {kpi.value}
                </p>
              </div>
            ))}
          </div>

          {/* Participation & Selection Chart */}
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 dark:border-slate-800 dark:bg-[#0F1E3A]">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-sm font-bold text-[#102A56] dark:text-white">
                  Distribusi Keikutsertaan & Hasil Seleksi TPA
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Ringkasan partisipasi dan kelulusan peserta ({selectedWaveLabel}) berdasarkan data
                  nilai terkini TA {activeYearCode}.
                </p>
              </div>
              <span className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400">
                Total Peserta ({selectedWaveLabel}): {summary?.totalApplicants ?? 0}
              </span>
            </div>
            <div className="mt-4 h-64 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={[
                    {
                      name: 'Mengikuti TPA',
                      total: summary?.attendedCount ?? 0,
                      color: '#2563EB',
                    },
                    {
                      name: 'Belum Mengikuti',
                      total: summary?.notAttendedCount ?? 0,
                      color: '#64748B',
                    },
                    {
                      name: 'DITERIMA',
                      total: summary?.acceptedCount ?? 0,
                      color: '#059669',
                    },
                    {
                      name: 'BELUM DITERIMA',
                      total: summary?.notAcceptedCount ?? 0,
                      color: '#E11D48',
                    },
                  ]}
                  margin={{ top: 10, right: 16, left: -12, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 12, fill: '#475569' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 12, fill: '#64748B' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(value) => [`${value ?? 0} peserta`, 'Jumlah']}
                    contentStyle={{
                      borderRadius: '12px',
                      border: '1px solid #E2E8F0',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="total" radius={[8, 8, 0, 0]} maxBarSize={58}>
                    {['#2563EB', '#64748B', '#059669', '#E11D48'].map((fillColor, idx) => (
                      <Cell key={idx} fill={fillColor} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Filter + Export Actions */}
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 dark:border-slate-800 dark:bg-[#0F1E3A]">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-1 flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchRecap}
                    onChange={(e) => setSearchRecap(e.target.value)}
                    placeholder="Cari peserta..."
                    className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] py-2 pl-9 pr-3 text-sm focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <select
                  value={recapResultFilter}
                  onChange={(e) =>
                    setRecapResultFilter(
                      e.target.value as 'SEMUA' | 'DITERIMA' | 'BELUM DITERIMA' | 'BELUM DIINPUT',
                    )
                  }
                  className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="SEMUA">Semua Hasil</option>
                  <option value="DITERIMA">Hanya DITERIMA</option>
                  <option value="BELUM DITERIMA">Hanya BELUM DITERIMA</option>
                  <option value="BELUM DIINPUT">Nilai Belum Diinput</option>
                </select>
                <select
                  value={recapSort}
                  onChange={(e) => setRecapSort(e.target.value as RecapSortMode)}
                  className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="SCORE_DESC">Urutkan: Nilai Tertinggi</option>
                  <option value="SCORE_ASC">Urutkan: Nilai Terendah</option>
                  <option value="REG_ASC">Urutkan: Nomor Pendaftaran</option>
                  <option value="NAME_ASC">Urutkan: Nama Peserta (A–Z)</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleOpenRecapPreview}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#102A56] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-95"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>Cetak A4</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void downloadTpaRecapPdf(
                      filteredRecapRows,
                      waveSummary,
                      workspace.passingScore,
                      activeYearCode,
                      settings,
                      selectedWaveLabel,
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-[#102A56] hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <Download className="h-3.5 w-3.5 text-[#2563EB]" />
                  <span>Unduh PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadTpaRecapExcel(
                      filteredRecapRows,
                      workspace.passingScore,
                      activeYearCode,
                      selectedWaveLabel,
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  <span>Ekspor Excel</span>
                </button>
              </div>
            </div>
          </div>

          {/* Recap Table */}
          <div className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-xs dark:border-slate-800 dark:bg-[#0F1E3A]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-bold uppercase tracking-wider text-[#102A56] dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
                  <tr>
                    <th className="px-4 py-3 text-center w-12">No.</th>
                    <th className="px-4 py-3">Nomor Pendaftaran</th>
                    <th className="px-4 py-3">Nama Peserta</th>
                    <th className="px-4 py-3 text-center">Nilai TPA</th>
                    <th className="px-4 py-3 text-center">Batas Nilai</th>
                    <th className="px-4 py-3 text-center">Hasil Seleksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredRecapRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-400">
                        Belum ada data rekapitulasi TPA pada <strong>{selectedWaveLabel}</strong>.
                      </td>
                    </tr>
                  ) : filteredRecapRows.map((p, idx) => (
                    <tr
                      key={p.applicantId}
                      className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40"
                    >
                      <td className="px-4 py-3 text-center font-mono text-xs text-slate-500">
                        {idx + 1}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs font-bold text-[#102A56] dark:text-blue-300">
                        {p.registrationNumber}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {p.fullName}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {p.originSchoolName} · {formatRegistrationWaveLabel(p.registrationWave)}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-center font-mono text-base font-bold text-[#102A56] dark:text-white">
                        {p.score !== null ? (
                          p.score
                        ) : (
                          <span className="text-xs font-medium text-slate-400">
                            Belum Diinput
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-center font-mono text-xs font-semibold text-slate-500">
                        {workspace.passingScore}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={`inline-block rounded-lg border px-2.5 py-1 text-[11px] font-bold ${resultBadgeClasses(
                            p.resultStatus,
                          )}`}
                        >
                          {formatTpaResultLabel(p.resultStatus)}
                          {p.isManualOverride ? ' (Manual)' : ''}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 4: PENGATURAN BATAS KELULUSAN & PENETAPAN MANUAL                */}
      {/* =================================================================== */}
      {workspace && activeTab === 'BATAS_NILAI' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Threshold Setting Card */}
            <form
              onSubmit={handleSaveThreshold}
              className="rounded-2xl border border-[#E2E8F0] bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-[#0F1E3A]"
            >
              <div>
                <h3 className="text-base font-bold text-[#102A56] dark:text-white">
                  Batas Nilai Kelulusan (Passing Grade)
                </h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Peserta dengan Nilai TPA ≥ batas kelulusan otomatis berstatus{' '}
                  <strong className="text-emerald-600">DITERIMA</strong>, sedangkan nilai di
                  bawah batas otomatis berstatus{' '}
                  <strong className="text-rose-600">BELUM DITERIMA</strong> (kecuali ditetapkan
                  manual).
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Nilai Minimal Kelulusan (0–100)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    disabled={!canEdit}
                    value={thresholdInput}
                    onChange={(e) => setThresholdInput(e.target.value)}
                    className="w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2.5 font-mono text-lg font-bold text-[#102A56] focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Alasan Perubahan (Opsional)
                  </label>
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={thresholdReason}
                    onChange={(e) => setThresholdReason(e.target.value)}
                    placeholder="Contoh: Rapat panitia SPMB"
                    className="w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2.5 text-sm focus:border-[#2563EB] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
              </div>

              {workspace.thresholdUpdatedByName && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Terakhir diperbarui oleh{' '}
                  <strong>{workspace.thresholdUpdatedByName}</strong>
                  {workspace.thresholdUpdatedAt
                    ? ` pada ${new Date(workspace.thresholdUpdatedAt).toLocaleString('id-ID')}`
                    : ''}
                  .
                </p>
              )}

              {canEdit && (
                <button
                  type="submit"
                  disabled={savingThreshold}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2.5 text-xs font-bold text-white hover:opacity-95 disabled:opacity-50"
                >
                  {savingThreshold ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  <span>Simpan Batas Kelulusan & Hitung Ulang</span>
                </button>
              )}
            </form>

            {/* Manual Override Card */}
            <form
              onSubmit={handleSaveManualOverride}
              className="rounded-2xl border border-[#E2E8F0] bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-[#0F1E3A]"
            >
              <div>
                <h3 className="text-base font-bold text-[#102A56] dark:text-white">
                  Penetapan Status Manual Peserta
                </h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Digunakan apabila panitia/kepala sekolah menetapkan keputusan khusus untuk
                  peserta tertentu dengan alasan yang tercatat di audit log.
                </p>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Pilih Peserta TPA
                  </label>
                  <select
                    disabled={!canEdit}
                    value={overrideApplicantId}
                    onChange={(e) => setOverrideApplicantId(e.target.value)}
                    className="w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    <option value="">-- Pilih Calon Murid ({selectedWaveLabel}) --</option>
                    {waveParticipants.map((p) => (
                      <option key={p.applicantId} value={p.applicantId}>
                        {p.registrationNumber} — {p.fullName} ({formatRegistrationWaveLabel(p.registrationWave)} · Nilai:{' '}
                        {p.score !== null ? p.score : 'Belum Diinput'} ·{' '}
                        {formatTpaResultLabel(p.resultStatus)})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Penetapan Status
                    </label>
                    <select
                      disabled={!canEdit}
                      value={overrideStatus}
                      onChange={(e) =>
                        setOverrideStatus(
                          e.target.value as 'DITERIMA' | 'BELUM DITERIMA' | 'AUTO',
                        )
                      }
                      className="w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 text-sm font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    >
                      <option value="DITERIMA">Tetapkan DITERIMA</option>
                      <option value="BELUM DITERIMA">Tetapkan BELUM DITERIMA</option>
                      <option value="AUTO">Kembalikan ke Perhitungan Otomatis</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Alasan Penetapan {overrideStatus !== 'AUTO' ? '(Wajib)' : '(Opsional)'}
                    </label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                      placeholder="Contoh: Prestasi akademik / keputusan rapat"
                      className="w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                </div>
              </div>

              {canEdit && (
                <button
                  type="submit"
                  disabled={savingOverride}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#102A56] px-4 py-2.5 text-xs font-bold text-white hover:opacity-95 disabled:opacity-50"
                >
                  {savingOverride ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  <span>Simpan Penetapan Status</span>
                </button>
              )}
            </form>
          </div>

          {/* Audit History Table */}
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-[#0F1E3A]">
            <h3 className="text-base font-bold text-[#102A56] dark:text-white">
              Riwayat Perubahan Batas Kelulusan, Nilai & Status TPA
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] font-bold uppercase text-[#102A56] dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
                  <tr>
                    <th className="px-3 py-2.5">Waktu</th>
                    <th className="px-3 py-2.5">Jenis</th>
                    <th className="px-3 py-2.5">Peserta / Target</th>
                    <th className="px-3 py-2.5">Perubahan</th>
                    <th className="px-3 py-2.5">Alasan / Keterangan</th>
                    <th className="px-3 py-2.5">Petugas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredHistory.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-8 text-center text-slate-400">
                        Belum ada riwayat perubahan TPA pada {selectedWaveLabel} di tahun ajaran ini.
                      </td>
                    </tr>
                  ) : (
                    filteredHistory.map((h) => (
                      <tr key={h.id}>
                        <td className="px-3 py-2.5 whitespace-nowrap font-mono text-[11px] text-slate-500">
                          {new Date(h.createdAt).toLocaleString('id-ID')}
                        </td>
                        <td className="px-3 py-2.5 font-semibold text-[#102A56] dark:text-blue-300">
                          {h.actionType === 'THRESHOLD_CHANGE'
                            ? 'Batas Nilai'
                            : h.actionType === 'MANUAL_STATUS'
                              ? 'Status Manual'
                              : 'Input Nilai'}
                        </td>
                        <td className="px-3 py-2.5">
                          {h.applicantName ? (
                            <>
                              <span className="font-semibold text-slate-800 dark:text-white">
                                {h.applicantName}
                              </span>{' '}
                              <span className="font-mono text-[11px] text-slate-400">
                                ({h.registrationNumber})
                              </span>
                            </>
                          ) : (
                            <span className="text-slate-500">TA {activeYearCode}</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 font-mono">
                          <span className="text-slate-400">{h.previousValue || '-'}</span> →{' '}
                          <strong className="text-[#102A56] dark:text-white">
                            {h.newValue}
                          </strong>
                        </td>
                        <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                          {h.reason || '-'}
                        </td>
                        <td className="px-3 py-2.5 font-medium text-slate-700 dark:text-slate-200">
                          {h.changedByName}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 5: PENGUMUMAN HASIL TPA                                         */}
      {/* =================================================================== */}
      {workspace && activeTab === 'PENGUMUMAN' && (
        <div className="space-y-5">
          {/* Selection Controls */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="lg:col-span-7 rounded-2xl border border-[#E2E8F0] bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-[#0F1E3A]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-bold text-[#102A56] dark:text-white">
                  1. Pilih Peserta Pengumuman ({selectedWaveLabel})
                </h3>
                <span className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-bold text-[#102A56] dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-200">
                  Peserta dipilih: {selectedApplicantIds.length} orang
                </span>
              </div>

              {/* Filters for Candidate Pool */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <select
                  value={announceFilter}
                  onChange={(e) =>
                    setAnnounceFilter(e.target.value as AnnouncementParticipantFilter)
                  }
                  className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="DITERIMA">Filter: Status DITERIMA</option>
                  <option value="BELUM_DITERIMA">Filter: Status BELUM DITERIMA</option>
                  <option value="SUDAH_DINILAI">Filter: Semua Sudah Dinilai</option>
                  <option value="SEMUA">Filter: Semua Peserta</option>
                </select>
                <select
                  value={announceSort}
                  onChange={(e) => setAnnounceSort(e.target.value as RecapSortMode)}
                  className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="SCORE_DESC">Urut: Nilai Tertinggi</option>
                  <option value="SCORE_ASC">Urut: Nilai Terendah</option>
                  <option value="REG_ASC">Urut: Nomor Pendaftaran</option>
                  <option value="NAME_ASC">Urut: Nama Peserta</option>
                </select>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={announceSearch}
                    onChange={(e) => setAnnounceSearch(e.target.value)}
                    placeholder="Cari kandidat..."
                    className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] py-2 pl-8 pr-3 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
              </div>

              {/* Mode A: Pilih Berdasarkan Jumlah */}
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-2.5 dark:border-slate-700 dark:bg-slate-900/50">
                <p className="text-xs font-bold text-[#102A56] dark:text-blue-300">
                  Metode A — Pilih Cepat Berdasarkan Jumlah ({announcementPool.length} kandidat
                  tersedia pada filter)
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {[10, 15, 20, 25].map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => handleSelectByCount(cnt)}
                      className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 font-mono text-xs font-bold text-[#102A56] hover:border-[#2563EB] hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      {cnt} Peserta
                    </button>
                  ))}
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={Math.max(1, announcementPool.length)}
                      value={customCountInput}
                      onChange={(e) => setCustomCountInput(e.target.value)}
                      className="w-20 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-center font-mono text-xs font-bold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        handleSelectByCount(Number.parseInt(customCountInput, 10) || 1)
                      }
                      className="rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#1D4ED8]"
                    >
                      Pilih Jumlah
                    </button>
                  </div>
                </div>
              </div>

              {/* Mode B: Manual Checkboxes */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  Metode B — Pilih Manual / Sesuaikan Centang ({announcementPool.length} peserta)
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSelectAllFiltered}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] px-2.5 py-1 text-[11px] font-semibold text-[#102A56] hover:bg-[#EFF6FF] dark:border-slate-700 dark:text-blue-300"
                  >
                    <CheckSquare className="h-3.5 w-3.5" />
                    <span>Pilih Semua</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleClearSelection}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
                  >
                    <Square className="h-3.5 w-3.5" />
                    <span>Kosongkan</span>
                  </button>
                </div>
              </div>

              <div className="max-h-[340px] overflow-y-auto rounded-xl border border-[#E2E8F0] divide-y divide-slate-100 dark:border-slate-700 dark:divide-slate-800">
                {announcementPool.length === 0 ? (
                  <p className="p-8 text-center text-xs text-slate-400">
                    Tidak ada peserta pada filter ini.
                  </p>
                ) : (
                  announcementPool.map((p) => {
                    const checked = selectedApplicantIds.includes(p.applicantId);
                    return (
                      <label
                        key={p.applicantId}
                        className={`flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer hover:bg-[#F8FAFC] dark:hover:bg-slate-800/50 ${
                          checked ? 'bg-[#EFF6FF]/70 dark:bg-blue-950/30' : ''
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleManualApplicant(p.applicantId)}
                            className="h-4 w-4 rounded border-slate-300 text-[#2563EB]"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-bold text-[#102A56] dark:text-white">
                              {p.fullName}
                            </p>
                            <p className="truncate font-mono text-[11px] text-slate-500">
                              {p.registrationNumber} · {p.originSchoolName} ·{' '}
                              {formatRegistrationWaveLabel(p.registrationWave)}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-xs font-bold text-[#102A56] dark:text-blue-300">
                            {p.score !== null ? p.score : 'Belum Diinput'}
                          </span>
                          <span
                            className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${resultBadgeClasses(
                              p.resultStatus,
                            )}`}
                          >
                            {formatTpaResultLabel(p.resultStatus)}
                          </span>
                        </div>
                      </label>
                    );
                  })
                )}
              </div>
            </div>

            {/* Announcement Metadata & Actions */}
            <div className="lg:col-span-5 rounded-2xl border border-[#E2E8F0] bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-[#0F1E3A]">
              <h3 className="text-base font-bold text-[#102A56] dark:text-white">
                2. Pengaturan Dokumen & Pengumuman Resmi
              </h3>

              <div className="space-y-3">
                {/* Jenis Dokumen (Otomatis & Manual) */}
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2 dark:border-slate-700 dark:bg-slate-900/50">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-bold text-[#102A56] dark:text-blue-300">
                      Jenis Dokumen Pengumuman
                    </label>
                    <span className="rounded-md bg-blue-100 px-2 py-0.5 text-[10px] font-bold text-[#102A56] dark:bg-blue-950 dark:text-blue-200">
                      Aktif: {formatTpaDocumentTypeLabel(effectiveDocumentType)}
                    </span>
                  </div>
                  <select
                    value={documentTypeSetting}
                    onChange={(e) =>
                      setDocumentTypeSetting(e.target.value as TpaDocumentTypeSetting)
                    }
                    className="w-full rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-semibold text-[#102A56] dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    <option value="AUTO">
                      Otomatis Berdasarkan Jumlah Peserta (
                      {selectedAnnouncementItems.length === 1
                        ? '1 peserta → Surat Individual'
                        : '≥2 peserta → Pengumuman Kolektif'}
                      )
                    </option>
                    <option value="INDIVIDUAL">Manual: Surat Pengumuman Individual</option>
                    <option value="KOLEKTIF">Manual: Pengumuman Kolektif</option>
                  </select>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {documentTypeSetting === 'AUTO'
                      ? selectedAnnouncementItems.length <= 1
                        ? 'Mode otomatis: 1 peserta menghasilkan Surat Pengumuman Individual lengkap.'
                        : `Mode otomatis: ${selectedAnnouncementItems.length} peserta digabung dalam format Pengumuman Hasil TPA Kolektif resmi.`
                      : documentTypeSetting === 'INDIVIDUAL' &&
                          selectedAnnouncementItems.length > 1
                        ? `Pilihan manual Surat Individual: setiap dari ${selectedAnnouncementItems.length} peserta akan dicetak pada lembar individual masing-masing.`
                        : `Menggunakan format manual: ${formatTpaDocumentTypeLabel(effectiveDocumentType)}.`}
                  </p>
                </div>

                {/* Pengaturan Tampilkan / Sembunyikan Nilai TPA */}
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2 dark:border-slate-700 dark:bg-slate-900/50">
                  <label className="block text-xs font-bold text-[#102A56] dark:text-blue-300">
                    Tampilan Nilai TPA pada Dokumen
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setShowScoresInAnnouncement(true)}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-bold transition-all ${
                        showScoresInAnnouncement
                          ? 'border-[#102A56] bg-[#102A56] text-white dark:border-blue-500 dark:bg-blue-600'
                          : 'border-[#CBD5E1] bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>Tampilkan Nilai</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowScoresInAnnouncement(false)}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-bold transition-all ${
                        !showScoresInAnnouncement
                          ? 'border-[#102A56] bg-[#102A56] text-white dark:border-blue-500 dark:bg-blue-600'
                          : 'border-[#CBD5E1] bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      <EyeOff className="h-3.5 w-3.5" />
                      <span>Sembunyikan Nilai</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {showScoresInAnnouncement
                      ? 'Nilai TPA peserta ditampilkan pada pratinjau, hasil cetak, dan PDF.'
                      : 'Kolom Nilai TPA disembunyikan sepenuhnya pada dokumen; nilai asli di database tetap aman dan Peringkat tetap dihitung.'}
                  </p>
                </div>

                {/* Urutan Peserta & Jenis Pengumuman */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Jenis Keputusan Pengumuman
                    </label>
                    <select
                      value={announcementType}
                      onChange={(e) =>
                        setAnnouncementType(e.target.value as TpaAnnouncementType)
                      }
                      className="w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    >
                      <option value="DITERIMA">Hanya Peserta DITERIMA</option>
                      <option value="BELUM_DITERIMA">Hanya Peserta BELUM DITERIMA</option>
                      <option value="SEMUA">Semua Peserta yang Dipilih</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Pengaturan Urutan Peserta
                    </label>
                    <select
                      value={announcementSortMode}
                      onChange={(e) =>
                        setAnnouncementSortMode(e.target.value as TpaAnnouncementSortMode)
                      }
                      className="w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    >
                      <option value="RANK_ASC">Berdasarkan Peringkat Tertinggi</option>
                      <option value="REG_ASC">Berdasarkan Nomor Pendaftaran</option>
                      <option value="NAME_ASC">Berdasarkan Urutan Nama Peserta</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Tanggal Dokumen
                    </label>
                    <input
                      type="date"
                      value={announcementDate}
                      onChange={(e) => setAnnouncementDate(e.target.value)}
                      className="w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Nomor Surat Pengumuman
                    </label>
                    <input
                      type="text"
                      value={announcementNumber}
                      onChange={(e) => setAnnouncementNumber(e.target.value)}
                      placeholder="Otomatis jika dikosongkan"
                      className="w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Catatan / Informasi Daftar Ulang (Opsional)
                  </label>
                  <textarea
                    rows={3}
                    value={announcementNotes}
                    onChange={(e) => setAnnouncementNotes(e.target.value)}
                    placeholder="Contoh: Bagi peserta yang dinyatakan DITERIMA harap melakukan daftar ulang pada..."
                    className="w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>

                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs space-y-1 dark:border-slate-700 dark:bg-slate-900/50">
                  <p className="font-bold text-[#102A56] dark:text-blue-300">
                    Penandatangan Dokumen Resmi
                  </p>
                  <p className="text-slate-700 dark:text-slate-200">
                    Kepala Sekolah:{' '}
                    <strong>{settings?.principalName || 'Kepala SMP Xaverius Metro'}</strong>
                  </p>
                  <p className="font-mono text-[11px] text-slate-500">
                    NIY.{' '}
                    {settings?.principalNip && settings.principalNip !== '-'
                      ? settings.principalNip
                      : '-'}
                  </p>
                </div>
              </div>

              <div className="space-y-2.5 pt-2">
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={handleOpenDraftAnnouncementPreview}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3 py-2.5 text-xs font-bold text-[#102A56] hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    <Eye className="h-3.5 w-3.5 text-[#2563EB]" />
                    <span>Pratinjau & Cetak</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedAnnouncementItems.length === 0) {
                        onToast(
                          'warning',
                          'Belum Ada Peserta Dipilih',
                          'Pilih minimal 1 peserta untuk mengunduh PDF.',
                        );
                        return;
                      }
                      void downloadTpaAnnouncementPdf(draftAnnouncementData, settings);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3 py-2.5 text-xs font-bold text-[#102A56] hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    <Download className="h-3.5 w-3.5 text-[#2563EB]" />
                    <span>Unduh PDF Draft</span>
                  </button>
                </div>

                {canEdit && (
                  <button
                    type="button"
                    disabled={savingAnnouncement || selectedApplicantIds.length === 0}
                    onClick={handlePublishAnnouncement}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] py-3 text-xs font-bold text-white shadow-sm hover:opacity-95 disabled:opacity-50"
                  >
                    {savingAnnouncement ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <FileText className="h-4 w-4" />
                    )}
                    <span>
                      Simpan & Terbitkan ({selectedApplicantIds.length} Peserta)
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Live Preview Panel of Selected Participants */}
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-[#0F1E3A]">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-base font-bold text-[#102A56] dark:text-white">
                  3. Pratinjau Langsung Daftar Peserta & Format Dokumen
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Peringkat otomatis dihitung dari peserta terpilih · Asal sekolah diambil otomatis
                  dari data pendaftaran.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-lg bg-[#EFF6FF] px-2.5 py-1 text-[11px] font-bold text-[#102A56] dark:bg-blue-950 dark:text-blue-200">
                  {formatTpaDocumentTypeLabel(effectiveDocumentType)}
                </span>
                <span className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:border-slate-700 dark:text-slate-300">
                  Urutan: {formatTpaSortModeLabel(announcementSortMode)}
                </span>
                <span className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:border-slate-700 dark:text-slate-300">
                  {showScoresInAnnouncement ? 'Nilai Ditampilkan' : 'Nilai Disembunyikan'}
                </span>
              </div>
            </div>

            {selectedAnnouncementItems.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-8 text-center text-xs text-slate-400 dark:border-slate-700 dark:bg-slate-900/40">
                Belum ada peserta yang dipilih. Centang peserta atau pilih jumlah di atas untuk
                melihat pratinjau langsung.
              </div>
            ) : effectiveDocumentType === 'INDIVIDUAL' && selectedAnnouncementItems.length === 1 ? (
              <div className="rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-4 space-y-3 dark:border-slate-700 dark:bg-slate-900/50">
                {(() => {
                  const single = selectedAnnouncementItems[0];
                  return (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5 dark:border-slate-700">
                        <div>
                          <p className="text-xs font-bold uppercase tracking-wide text-[#102A56] dark:text-blue-300">
                            Pratinjau Surat Pengumuman Individual
                          </p>
                          <p className="font-mono text-[11px] text-slate-500">
                            {draftAnnouncementData.announcementNumber}
                          </p>
                        </div>
                        <span
                          className={`rounded-lg border px-3 py-1 text-xs font-bold ${resultBadgeClasses(
                            single.resultStatus,
                          )}`}
                        >
                          {formatTpaResultLabel(single.resultStatus)}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2 lg:grid-cols-3">
                        <div>
                          <span className="block text-[11px] text-slate-500">Nomor Pendaftaran</span>
                          <strong className="font-mono text-[#102A56] dark:text-white">
                            {single.registrationNumber}
                          </strong>
                        </div>
                        <div>
                          <span className="block text-[11px] text-slate-500">Nama Peserta</span>
                          <strong className="text-slate-900 dark:text-white">
                            {single.fullName}
                          </strong>
                        </div>
                        <div>
                          <span className="block text-[11px] text-slate-500">Asal Sekolah</span>
                          <strong className="text-slate-800 dark:text-slate-200">
                            {single.originSchoolName || '-'}
                          </strong>
                        </div>
                        {single.nisn && (
                          <div>
                            <span className="block text-[11px] text-slate-500">NISN</span>
                            <strong className="font-mono text-slate-800 dark:text-slate-200">
                              {single.nisn}
                            </strong>
                          </div>
                        )}
                        <div>
                          <span className="block text-[11px] text-slate-500">Peringkat</span>
                          <strong className="font-mono text-[#102A56] dark:text-blue-300">
                            {single.rank != null ? `Peringkat ${single.rank}` : '-'}
                          </strong>
                        </div>
                        {showScoresInAnnouncement && (
                          <div>
                            <span className="block text-[11px] text-slate-500">Nilai TPA</span>
                            <strong className="font-mono text-[#102A56] dark:text-blue-300">
                              {single.score !== null && single.score !== undefined
                                ? single.score
                                : 'Belum Diinput'}
                            </strong>
                          </div>
                        )}
                      </div>
                    </>
                  );
                })()}
              </div>
            ) : (
              <>
                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto rounded-xl border border-[#E2E8F0] dark:border-slate-700">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#102A56] text-white">
                      <tr>
                        <th className="px-3 py-2.5 text-center w-12">No.</th>
                        <th className="px-3 py-2.5 text-center w-24">Peringkat</th>
                        <th className="px-3 py-2.5 w-40">Nomor Pendaftaran</th>
                        <th className="px-3 py-2.5">Nama Peserta</th>
                        <th className="px-3 py-2.5">Asal Sekolah</th>
                        {showScoresInAnnouncement && (
                          <th className="px-3 py-2.5 text-center w-24">Nilai TPA</th>
                        )}
                        <th className="px-3 py-2.5 text-center w-36">Keterangan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {selectedAnnouncementItems.map((item, idx) => (
                        <tr
                          key={item.applicantId}
                          className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40"
                        >
                          <td className="px-3 py-2.5 text-center font-mono text-slate-500">
                            {idx + 1}
                          </td>
                          <td className="px-3 py-2.5 text-center font-mono font-bold text-[#102A56] dark:text-blue-300">
                            {item.rank != null ? item.rank : '-'}
                          </td>
                          <td className="px-3 py-2.5 font-mono font-semibold text-[#102A56] dark:text-blue-300">
                            {item.registrationNumber}
                          </td>
                          <td className="px-3 py-2.5 font-semibold text-slate-900 dark:text-white">
                            {item.fullName}
                          </td>
                          <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                            {item.originSchoolName || '-'}
                          </td>
                          {showScoresInAnnouncement && (
                            <td className="px-3 py-2.5 text-center font-mono font-bold text-[#102A56] dark:text-white">
                              {item.score !== null && item.score !== undefined
                                ? item.score
                                : 'Belum Diinput'}
                            </td>
                          )}
                          <td className="px-3 py-2.5 text-center">
                            <span
                              className={`inline-block rounded-md border px-2 py-0.5 text-[10px] font-bold ${resultBadgeClasses(
                                item.resultStatus,
                              )}`}
                            >
                              {formatTpaResultLabel(item.resultStatus)}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Cards */}
                <div className="space-y-2.5 md:hidden">
                  {selectedAnnouncementItems.map((item, idx) => (
                    <div
                      key={item.applicantId}
                      className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs space-y-1.5 dark:border-slate-700 dark:bg-slate-900/50"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-bold text-[#102A56] dark:text-blue-300">
                          #{idx + 1} · Peringkat {item.rank != null ? item.rank : '-'}
                        </span>
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${resultBadgeClasses(
                            item.resultStatus,
                          )}`}
                        >
                          {formatTpaResultLabel(item.resultStatus)}
                        </span>
                      </div>
                      <p className="font-bold text-slate-900 dark:text-white">{item.fullName}</p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {item.registrationNumber}
                      </p>
                      <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
                        <span>{item.originSchoolName || '-'}</span>
                        {showScoresInAnnouncement && (
                          <strong className="font-mono text-[#102A56] dark:text-blue-300">
                            Nilai:{' '}
                            {item.score !== null && item.score !== undefined ? item.score : '-'}
                          </strong>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 6: CETAK & RIWAYAT PENGUMUMAN                                   */}
      {/* =================================================================== */}
      {workspace && activeTab === 'RIWAYAT' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 dark:border-slate-800 dark:bg-[#0F1E3A]">
            <div>
              <h3 className="text-base font-bold text-[#102A56] dark:text-white">
                Riwayat Pengumuman Hasil TPA (Snapshot Permanen)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Setiap pengumuman yang diterbitkan menyimpan snapshot daftar peserta, nilai, dan
                tanda tangan saat itu sehingga aman dicetak ulang kapan saja.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('PENGUMUMAN')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2 text-xs font-bold text-white"
            >
              <Megaphone className="h-3.5 w-3.5" />
              <span>Buat Pengumuman Baru</span>
            </button>
          </div>

          {filteredAnnouncements.length === 0 ? (
            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-12 text-center text-sm text-slate-400 dark:border-slate-800 dark:bg-[#0F1E3A]">
              <p>
                Belum ada pengumuman TPA yang diterbitkan untuk{' '}
                <strong>{selectedWaveLabel}</strong>. Gunakan tab{' '}
                <strong>Pengumuman Hasil TPA</strong> untuk menerbitkan surat pengumuman resmi.
              </p>
              {selectedWave !== 'all' && workspace.announcements.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedWave('all')}
                  className="mt-3 inline-flex items-center rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#102A56] hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-800 dark:text-blue-300"
                >
                  Lihat Semua Pengumuman ({workspace.announcements.length})
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {filteredAnnouncements.map((ann) => {
                const annWaveInfo = summarizeAnnouncementWaves(ann);
                return (
                <div
                  key={ann.id}
                  className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#0F1E3A]"
                >
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-lg bg-[#EFF6FF] px-2.5 py-1 font-mono text-xs font-bold text-[#102A56] dark:bg-blue-950 dark:text-blue-200">
                          {ann.announcementNumber}
                        </span>
                        <span className="rounded-lg bg-[#102A56] px-2.5 py-1 text-[11px] font-bold text-white dark:bg-blue-600">
                          {formatTpaDocumentTypeLabel(ann.documentType)}
                        </span>
                        <span
                          className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold ${waveBadgeClasses(
                            annWaveInfo.keys.size === 1
                              ? Array.from(annWaveInfo.keys)[0]
                              : null,
                          )}`}
                        >
                          {annWaveInfo.label}
                        </span>
                        <span className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200">
                          {formatTpaAnnouncementTypeLabel(ann.announcementType)}
                        </span>
                        <span className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:border-slate-700 dark:text-slate-300">
                          {ann.showScores ? 'Nilai Ditampilkan' : 'Nilai Disembunyikan'}
                        </span>
                        <span className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:border-slate-700 dark:text-slate-300">
                          Urutan: {formatTpaSortModeLabel(ann.sortMode)}
                        </span>
                        <span className="text-xs font-mono text-slate-500">
                          TA {ann.academicYearCode}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        Tanggal Pengumuman:{' '}
                        <strong className="font-mono">{ann.announcementDate}</strong> · Jumlah
                        Peserta: <strong>{ann.participantCount} orang</strong> · Batas Nilai:{' '}
                        <strong className="font-mono">{ann.passingScoreSnapshot}</strong>
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Dibuat oleh {ann.createdByName} pada{' '}
                        {new Date(ann.createdAt).toLocaleString('id-ID')} · Penandatangan:{' '}
                        {ann.principalName}
                        {ann.principalNip ? ` (NIY. ${ann.principalNip})` : ''}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewState({
                            open: true,
                            title: `Pengumuman TPA ${ann.announcementNumber}`,
                            subtitle: `${ann.participantCount} peserta · TA ${ann.academicYearCode}`,
                            html: buildTpaAnnouncementPrintHtml(ann, settings),
                            onDownloadPdf: () => downloadTpaAnnouncementPdf(ann, settings),
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#102A56] px-3.5 py-2 text-xs font-semibold text-white hover:opacity-95"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        <span>Lihat & Cetak Ulang</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void downloadTpaAnnouncementPdf(ann, settings)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#102A56] hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      >
                        <Download className="h-3.5 w-3.5 text-[#2563EB]" />
                        <span>Unduh PDF</span>
                      </button>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(ann)}
                          className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Hapus</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 7: INTEGRASI GOOGLE FORM & GOOGLE SHEETS TPA                    */}
      {/* =================================================================== */}
      {workspace && activeTab === 'SINKRONISASI' && (
        <div className="space-y-5">
          {/* Status Integrasi & Pengujian Koneksi Backend */}
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#0F1E3A]">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                    integrationDiagnostic?.overallStatus === 'READY' ||
                    workspace.integration?.webhookConfigured
                      ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : integrationDiagnostic?.overallStatus === 'ERROR'
                        ? 'bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-300'
                        : 'bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-300'
                  }`}
                >
                  {integrationDiagnostic?.overallStatus === 'ERROR' ? (
                    <XCircle className="h-5 w-5" />
                  ) : workspace.integration?.webhookConfigured ? (
                    <ShieldCheck className="h-5 w-5" />
                  ) : (
                    <AlertTriangle className="h-5 w-5" />
                  )}
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#102A56] dark:text-white">
                    Pemeriksaan Status Integrasi Backend & Google Apps Script
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Memverifikasi ketersediaan <code className="font-mono">process.env.TPA_SYNC_SECRET</code>, kesiapan webhook <code className="font-mono">onFormSubmit</code>, Google Sheets, dan Google Form secara aman tanpa membocorkan nilai secret.
                  </p>
                </div>
              </div>

              {canEdit && (
                <button
                  type="button"
                  onClick={() => void handleTestIntegration(false)}
                  disabled={testingIntegration}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-bold text-[#102A56] shadow-xs transition hover:bg-[#EFF6FF] disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  {testingIntegration ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2563EB]" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5 text-[#2563EB]" />
                  )}
                  <span>
                    {testingIntegration ? 'Menguji Koneksi...' : 'Uji Koneksi Backend'}
                  </span>
                </button>
              )}
            </div>

            {integrationDiagnosticError && (
              <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
                <p className="font-bold">Pengujian Koneksi Gagal</p>
                <p className="mt-0.5">{integrationDiagnosticError}</p>
              </div>
            )}

            {integrationDiagnostic && (
              <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                {(
                  [
                    integrationDiagnostic.checks.secret,
                    integrationDiagnostic.checks.webhook,
                    integrationDiagnostic.checks.googleSheets,
                    integrationDiagnostic.checks.googleForm,
                  ] as const
                ).map((item, idx) => (
                  <div
                    key={idx}
                    className={`rounded-xl border p-3.5 text-xs ${
                      item.status === 'OK'
                        ? 'border-emerald-200 bg-emerald-50/60 dark:border-emerald-900/70 dark:bg-emerald-950/30'
                        : item.status === 'ERROR'
                          ? 'border-rose-200 bg-rose-50/70 dark:border-rose-900/70 dark:bg-rose-950/30'
                          : 'border-amber-200 bg-amber-50/70 dark:border-amber-900/70 dark:bg-amber-950/30'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[#102A56] dark:text-white">
                        {item.label}
                      </span>
                      <span
                        className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                          item.status === 'OK'
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300'
                            : item.status === 'ERROR'
                              ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/60 dark:text-rose-300'
                              : 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-300'
                        }`}
                      >
                        {item.status === 'OK'
                          ? 'Terhubung'
                          : item.status === 'ERROR'
                            ? 'Gagal'
                            : 'Perlu Setup'}
                      </span>
                    </div>
                    <p className="mt-1.5 leading-relaxed text-slate-700 dark:text-slate-300">
                      {item.detail}
                    </p>
                  </div>
                ))}
              </div>
            )}

            {!workspace.integration?.webhookConfigured && (
              <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200">
                <p className="font-bold">
                  Petunjuk Konfigurasi Webhook Otomatis (TPA_SYNC_SECRET):
                </p>
                <ol className="mt-2 list-decimal space-y-1 pl-4">
                  <li>
                    Buka menu <strong>Secrets / Environment Variables</strong> server aplikasi ini, lalu tambahkan variabel bernama <code className="font-mono font-bold">TPA_SYNC_SECRET</code> dengan nilai kunci rahasia yang kuat.
                  </li>
                  <li>
                    Buka Google Sheets TPA → <strong>Extensions → Apps Script → Project Settings → Script Properties</strong>, tambahkan properti bernama <code className="font-mono font-bold">TPA_SYNC_SECRET</code> dengan nilai yang <strong>persis sama</strong>.
                  </li>
                  <li>
                    Pasang Trigger <code className="font-mono font-bold">onFormSubmit</code> (<em>From spreadsheet → On form submit</em>), lalu jalankan fungsi <code className="font-mono font-bold">testKoneksiWebhookSpmb</code> dan klik <strong>Uji Koneksi Backend</strong> di atas.
                  </li>
                </ol>
              </div>
            )}
          </div>

          {/* Quick Sync Card */}
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#0F1E3A]">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#2563EB] dark:text-blue-300">
                  <FileSpreadsheet className="h-4 w-4" />
                  <span>Sinkronisasi Nilai TPA dari Google Sheets</span>
                </div>
                <h3 className="text-base font-bold text-[#102A56] dark:text-white">
                  Tarik Nilai Otomatis dari Respon Google Form TPA
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Sistem membaca spreadsheet hasil ujian TPA (Timestamp, Score, Nama Siswa, Asal
                  Sekolah) dan mencocokkannya dengan peserta terdaftar tanpa menghapus data manual
                  kecuali opsi timpa diaktifkan.
                </p>
              </div>

              <div className="flex flex-col items-stretch gap-2.5 sm:items-end shrink-0">
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => void handleSyncSheets()}
                    disabled={syncingSheets}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#102A56] px-4 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-[#173B7A] disabled:opacity-60"
                  >
                    {syncingSheets ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RefreshCw className="h-4 w-4" />
                    )}
                    <span>
                      {syncingSheets
                        ? 'Menyinkronkan Nilai...'
                        : 'Sinkronkan Nilai dari Google Sheets'}
                    </span>
                  </button>
                )}
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={overwriteManualScores}
                    onChange={(e) => setOverwriteManualScores(e.target.checked)}
                    disabled={!canEdit || syncingSheets}
                    className="h-4 w-4 rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
                  />
                  <span>Timpa nilai yang sudah diinput manual</span>
                </label>
              </div>
            </div>

            {syncError && (
              <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
                <p className="font-bold">Sinkronisasi Google Sheets Gagal</p>
                <p className="mt-0.5">{syncError}</p>
              </div>
            )}

            {lastSyncReport && !syncError && (
              <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <p className="font-bold">Sinkronisasi Nilai TPA Berhasil</p>
                  <p className="mt-0.5">
                    {lastSyncReport.totalRows} baris respons terbaca ({lastSyncReport.matchedCount} cocok, {lastSyncReport.updatedCount} nilai diperbarui, {lastSyncReport.skippedCount} dipertahankan, {lastSyncReport.unmatchedCount} belum cocok).
                  </p>
                </div>
              </div>
            )}

            {workspace.integration?.lastSyncSummary && (
              <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-[#F8FAFC] p-3.5 text-xs sm:grid-cols-5 dark:border-slate-700 dark:bg-slate-900/50">
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Sinkronisasi Terakhir</span>
                  <p className="mt-0.5 font-semibold text-[#102A56] dark:text-white">
                    {new Date(workspace.integration.lastSyncSummary.syncedAt).toLocaleString('id-ID')}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Baris Dibaca</span>
                  <p className="mt-0.5 font-mono text-sm font-bold text-[#102A56] dark:text-white">
                    {workspace.integration.lastSyncSummary.totalRows}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Peserta Cocok</span>
                  <p className="mt-0.5 font-mono text-sm font-bold text-[#2563EB] dark:text-blue-300">
                    {workspace.integration.lastSyncSummary.matchedCount}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Diperbarui</span>
                  <p className="mt-0.5 font-mono text-sm font-bold text-emerald-700 dark:text-emerald-300">
                    {workspace.integration.lastSyncSummary.updatedCount}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Belum Cocok</span>
                  <p className="mt-0.5 font-mono text-sm font-bold text-amber-700 dark:text-amber-300">
                    {workspace.integration.lastSyncSummary.unmatchedCount}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Live Sync Report Table */}
          {lastSyncReport && (
            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#0F1E3A]">
              <div className="mb-3 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h4 className="text-sm font-bold text-[#102A56] dark:text-white">
                    Laporan Hasil Pencocokan Baris Google Sheets
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Menampilkan {lastSyncReport.rows.length} baris respons dari Google Sheets.
                  </p>
                </div>
                <span className="font-mono text-xs text-slate-500">
                  {lastSyncReport.updatedCount} diperbarui · {lastSyncReport.skippedCount} dilewati ·{' '}
                  {lastSyncReport.unmatchedCount} belum cocok
                </span>
              </div>

              {lastSyncReport.rows.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                  Belum ada baris respons peserta pada Google Sheets TPA.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-[#F8FAFC] text-[11px] font-bold uppercase tracking-wider text-[#102A56] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                      <tr>
                        <th className="px-3 py-2.5 text-center">Baris</th>
                        <th className="px-3 py-2.5">Nama di Sheet</th>
                        <th className="px-3 py-2.5">Asal Sekolah</th>
                        <th className="px-3 py-2.5 text-center">Skor Mentah</th>
                        <th className="px-3 py-2.5 text-center">Skor Akhir</th>
                        <th className="px-3 py-2.5">Peserta SPMB Cocok</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5">Keterangan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {lastSyncReport.rows.map((row, idx) => (
                        <tr
                          key={`${row.rowNumber}-${idx}`}
                          className="hover:bg-[#F8FAFC] dark:hover:bg-slate-800/40"
                        >
                          <td className="px-3 py-2.5 text-center font-mono text-slate-500">
                            {row.rowNumber}
                          </td>
                          <td className="px-3 py-2.5 font-semibold text-slate-900 dark:text-white">
                            {row.rawName || '-'}
                          </td>
                          <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                            {row.rawSchool || '-'}
                          </td>
                          <td className="px-3 py-2.5 text-center font-mono text-slate-600 dark:text-slate-300">
                            {row.rawScore || '-'}
                          </td>
                          <td className="px-3 py-2.5 text-center font-mono font-bold text-[#102A56] dark:text-white">
                            {row.parsedScore !== null ? row.parsedScore : '-'}
                          </td>
                          <td className="px-3 py-2.5">
                            {row.matchedApplicantName ? (
                              <div>
                                <p className="font-semibold text-slate-900 dark:text-white">
                                  {row.matchedApplicantName}
                                </p>
                                <p className="font-mono text-[11px] text-[#2563EB] dark:text-blue-300">
                                  {row.matchedRegistrationNumber}
                                </p>
                              </div>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`inline-block rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                                row.status === 'UPDATED'
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : row.status === 'UNCHANGED'
                                    ? 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                                    : row.status === 'SKIPPED_EXISTING'
                                      ? 'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                      : 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                              }`}
                            >
                              {row.status}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                            {row.reason || '-'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Integration Links & Schedule Form */}
          <form
            onSubmit={handleSaveIntegration}
            className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#0F1E3A]"
          >
            <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h4 className="text-sm font-bold text-[#102A56] dark:text-white">
                  Tautan Ujian Google Form & Jadwal TPA
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Digunakan oleh portal peserta TPA pada halaman login dan proses sinkronisasi nilai.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={googleFormUrl || DEFAULT_TPA_GOOGLE_FORM_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#102A56] hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <ExternalLink className="h-3.5 w-3.5 text-[#2563EB]" />
                  <span>Buka Google Form</span>
                </a>
                <a
                  href={googleSheetUrl || DEFAULT_TPA_GOOGLE_SHEET_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#102A56] hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <ExternalLink className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Buka Google Sheets</span>
                </a>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  URL Google Form Soal TPA
                </label>
                <input
                  type="url"
                  value={googleFormUrl}
                  onChange={(e) => setGoogleFormUrl(e.target.value)}
                  disabled={!canEdit}
                  placeholder={DEFAULT_TPA_GOOGLE_FORM_URL}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-xs font-medium text-slate-900 focus:border-[#2563EB] focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  URL Google Sheets Hasil TPA
                </label>
                <input
                  type="url"
                  value={googleSheetUrl}
                  onChange={(e) => setGoogleSheetUrl(e.target.value)}
                  disabled={!canEdit}
                  placeholder={DEFAULT_TPA_GOOGLE_SHEET_URL}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-xs font-medium text-slate-900 focus:border-[#2563EB] focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  URL Google Apps Script Web App (Opsional)
                </label>
                <input
                  type="url"
                  value={gasWebhookUrl}
                  onChange={(e) => setGasWebhookUrl(e.target.value)}
                  disabled={!canEdit}
                  placeholder="https://script.google.com/macros/s/..."
                  className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-xs font-medium text-slate-900 focus:border-[#2563EB] focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Informasi / Jadwal Pelaksanaan TPA untuk Calon Siswa
                </label>
                <input
                  type="text"
                  value={tpaScheduleInfo}
                  onChange={(e) => setTpaScheduleInfo(e.target.value)}
                  disabled={!canEdit}
                  placeholder="Contoh: TPA dibuka pukul 08.00–12.00 WIB sesuai jadwal panitia."
                  className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-xs font-medium text-slate-900 focus:border-[#2563EB] focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
            </div>

            {canEdit && (
              <div className="mt-4 flex justify-end">
                <button
                  type="submit"
                  disabled={savingIntegration}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#2563EB] px-4 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-[#1D4ED8] disabled:opacity-60"
                >
                  {savingIntegration ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  <span>Simpan Pengaturan Integrasi</span>
                </button>
              </div>
            )}
          </form>

          {/* Apps Script Webhook Guide */}
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-[#0F1E3A]">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#2563EB] dark:bg-blue-950/60 dark:text-blue-300">
                  <Webhook className="h-4 w-4" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-[#102A56] dark:text-white">
                    Skrip Otomatis Google Apps Script (Trigger Saat Siswa Submit)
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Status env <code className="font-mono">TPA_SYNC_SECRET</code>:{' '}
                    <span
                      className={`font-semibold ${
                        workspace.integration?.webhookConfigured
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {workspace.integration?.webhookConfigured
                        ? 'Aktif & Terkonfigurasi'
                        : 'Belum diset di environment server'}
                    </span>
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleCopyAppsScript()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2 text-xs font-semibold text-[#102A56] hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <Copy className="h-3.5 w-3.5 text-[#2563EB]" />
                <span>{copiedScript ? 'Tersalin!' : 'Salin Skrip Apps Script'}</span>
              </button>
            </div>

            <div className="mt-3 flex flex-col gap-2 rounded-xl border border-slate-200 bg-[#F8FAFC] p-3 text-xs sm:flex-row sm:items-center sm:justify-between dark:border-slate-700 dark:bg-slate-900/50">
              <div className="min-w-0">
                <span className="font-semibold text-slate-600 dark:text-slate-400">
                  Endpoint Webhook Backend:{' '}
                </span>
                <code className="break-all font-mono text-[11px] font-bold text-[#102A56] dark:text-blue-300">
                  {gasWebhookEndpoint}
                </code>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyWebhookEndpoint()}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#102A56] hover:bg-[#EFF6FF] dark:border-slate-600 dark:bg-slate-800 dark:text-white"
              >
                <Copy className="h-3 w-3 text-[#2563EB]" />
                <span>{copiedEndpoint ? 'Disalin' : 'Salin URL'}</span>
              </button>
            </div>

            <pre className="mt-3 max-h-72 overflow-auto rounded-xl border border-slate-200 bg-slate-950 p-3.5 font-mono text-[11px] leading-relaxed text-slate-100 dark:border-slate-800">
              {appsScriptSnippet}
            </pre>
          </div>
        </div>
      )}

      {/* A4 WYSIWYG Print Modal */}
      <PrintPreviewModal
        open={previewState.open}
        title={previewState.title}
        subtitle={previewState.subtitle}
        html={previewState.html}
        onClose={() => setPreviewState((prev) => ({ ...prev, open: false }))}
        onDownloadPdf={previewState.onDownloadPdf}
        onPrintError={(msg) => onToast('error', 'Gagal Mencetak', msg)}
      />

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Hapus Riwayat Pengumuman TPA?"
        message={
          deleteTarget
            ? `Pengumuman nomor ${deleteTarget.announcementNumber} (${deleteTarget.participantCount} peserta) akan dihapus dari riwayat. Data nilai peserta tidak akan berubah.`
            : ''
        }
        confirmLabel="Ya, Hapus"
        loading={deletingAnnouncement}
        onConfirm={() => void handleConfirmDeleteAnnouncement()}
        onCancel={() => setDeleteTarget(null)}
      />

      <GoogleDocsGeneratorModal
        open={workspaceDocsOpen}
        onClose={() => setWorkspaceDocsOpen(false)}
        defaultTemplateType="BERITA_ACARA_TPA"
        academicYearId={workspace?.selectedYear?.id ?? selectedYearId}
        onToast={onToast}
      />
    </div>
  );
};
