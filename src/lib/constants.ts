export const RELIGIONS: string[] = [
  'Katolik',
  'Kristen',
  'Islam',
  'Hindu',
  'Budha',
  'Konghucu',
  'Lainnya',
];

export function normalizeReligion(value?: string | null): string {
  const trimmed = (value || '').trim();
  if (!trimmed) return 'Katolik';
  if (trimmed.toLowerCase() === 'buddha' || trimmed.toLowerCase() === 'budha') {
    return 'Budha';
  }
  return trimmed;
}

export const DEFAULT_INCOME_OPTIONS: string[] = [
  'Kurang dari Rp500.000',
  'Rp500.000 – Rp1.000.000',
  'Rp1.000.001 – Rp2.000.000',
  'Rp2.000.001 – Rp3.000.000',
  'Rp3.000.001 – Rp5.000.000',
  'Rp5.000.001 – Rp10.000.000',
  'Lebih dari Rp10.000.000',
  'Tidak berpenghasilan',
];

export function resolveIncomeOptions(custom?: string[] | null): string[] {
  if (!Array.isArray(custom)) return [...DEFAULT_INCOME_OPTIONS];
  const cleaned = custom
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item.length > 0);
  return cleaned.length > 0 ? cleaned : [...DEFAULT_INCOME_OPTIONS];
}

export const DOC_SLOTS: Array<{
  type:
    | 'AKTA'
    | 'KK'
    | 'IJAZAH'
    | 'LAINNYA'
    | 'PIAGAM_1'
    | 'PIAGAM_2'
    | 'PIAGAM_3';
  label: string;
}> = [
  { type: 'AKTA', label: 'Akta Kelahiran' },
  { type: 'KK', label: 'Kartu Keluarga (KK)' },
  { type: 'IJAZAH', label: 'Ijazah / SKL SD/MI' },
  { type: 'LAINNYA', label: 'Biodata Diri / Rapor' },
  { type: 'PIAGAM_1', label: 'Piagam Juara 1' },
  { type: 'PIAGAM_2', label: 'Piagam Juara 2' },
  { type: 'PIAGAM_3', label: 'Piagam Juara 3' },
];

export const DOC_TYPE_LABELS: Record<string, string> = {
  ...Object.fromEntries(DOC_SLOTS.map((slot) => [slot.type, slot.label])),
  // Label kompatibilitas untuk arsip lama yang sudah tersimpan di database
  FOTO: 'Foto Calon Murid (Arsip Lama)',
};

export function getDocumentTypeLabel(documentType: string): string {
  return DOC_TYPE_LABELS[documentType] || documentType;
}

export const INITIAL_PAYMENT_STATUS_VALUES = [
  '-',
  'Belum melakukan pembayaran awal',
  'Sudah melakukan pembayaran awal',
  'Pembayaran belum terkonfirmasi',
] as const;

export const INITIAL_PAYMENT_STATUS_OPTIONS: Array<{
  value: string;
  label: string;
}> = [
  { value: '-', label: '- (Belum Ditentukan)' },
  { value: 'Belum melakukan pembayaran awal', label: 'Belum melakukan pembayaran awal' },
  { value: 'Sudah melakukan pembayaran awal', label: 'Sudah melakukan pembayaran awal' },
  { value: 'Pembayaran belum terkonfirmasi', label: 'Pembayaran belum terkonfirmasi' },
];

export function formatInitialPaymentStatusLabel(status?: string | null): string {
  if (!status || status === '-') return '- (Belum Ditentukan)';
  return status;
}

export const REGISTRATION_WAVES = [
  'Gelombang 1',
  'Gelombang 2',
  'Gelombang 3',
] as const;

export type RegistrationWave = (typeof REGISTRATION_WAVES)[number];

export const REGISTRATION_WAVE_UNASSIGNED_KEY = 'unassigned';
export const REGISTRATION_WAVE_UNASSIGNED_LABEL = 'Belum Ditetapkan';

export function isValidRegistrationWave(value: unknown): value is RegistrationWave {
  return (
    typeof value === 'string' &&
    (REGISTRATION_WAVES as readonly string[]).includes(value.trim())
  );
}

export function normalizeRegistrationWave(value?: unknown): RegistrationWave | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === 'gelombang 1' || lower === '1' || lower === 'gel 1' || lower === 'g1') {
    return 'Gelombang 1';
  }
  if (lower === 'gelombang 2' || lower === '2' || lower === 'gel 2' || lower === 'g2') {
    return 'Gelombang 2';
  }
  if (lower === 'gelombang 3' || lower === '3' || lower === 'gel 3' || lower === 'g3') {
    return 'Gelombang 3';
  }
  return null;
}

export function formatRegistrationWaveLabel(value?: string | null): string {
  return normalizeRegistrationWave(value) || REGISTRATION_WAVE_UNASSIGNED_LABEL;
}
