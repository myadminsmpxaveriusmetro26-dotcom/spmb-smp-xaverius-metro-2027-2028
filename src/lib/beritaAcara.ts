export type BeritaAcaraTemplateType = 'RAPAT_TES_ONLINE' | 'PENETAPAN_TPA';

export interface BeritaAcaraSavedMeta {
  templateType: BeritaAcaraTemplateType;
  waveName: string;
  agendaItems: string[];
  attendeesList: string[];
  includeTreasurerSignature: boolean;
  showParticipantTable: boolean;
}

export interface IndonesianDateWords {
  dayName: string;
  dayNumber: number;
  dayWords: string;
  monthName: string;
  yearNumber: number;
  yearWords: string;
  formattedShortDate: string;
}

const INDONESIAN_DAYS = [
  'Minggu',
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
  'Sabtu',
];

const INDONESIAN_MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

const BASE_WORDS = [
  '',
  'Satu',
  'Dua',
  'Tiga',
  'Empat',
  'Lima',
  'Enam',
  'Tujuh',
  'Delapan',
  'Sembilan',
  'Sepuluh',
  'Sebelas',
];

function terbilangPositive(n: number): string {
  const num = Math.floor(n);
  if (num <= 0) return '';
  if (num < 12) return BASE_WORDS[num];
  if (num < 20) return `${terbilangPositive(num - 10)} Belas`;
  if (num < 100) {
    const tens = Math.floor(num / 10);
    const rem = num % 10;
    return `${BASE_WORDS[tens]} Puluh${rem > 0 ? ` ${terbilangPositive(rem)}` : ''}`;
  }
  if (num < 200) {
    const rem = num - 100;
    return `Seratus${rem > 0 ? ` ${terbilangPositive(rem)}` : ''}`;
  }
  if (num < 1000) {
    const hundreds = Math.floor(num / 100);
    const rem = num % 100;
    return `${BASE_WORDS[hundreds]} Ratus${rem > 0 ? ` ${terbilangPositive(rem)}` : ''}`;
  }
  if (num < 2000) {
    const rem = num - 1000;
    return `Seribu${rem > 0 ? ` ${terbilangPositive(rem)}` : ''}`;
  }
  if (num < 1_000_000) {
    const thousands = Math.floor(num / 1000);
    const rem = num % 1000;
    return `${terbilangPositive(thousands)} Ribu${rem > 0 ? ` ${terbilangPositive(rem)}` : ''}`;
  }
  const millions = Math.floor(num / 1_000_000);
  const rem = num % 1_000_000;
  return `${terbilangPositive(millions)} Juta${rem > 0 ? ` ${terbilangPositive(rem)}` : ''}`;
}

export function numberToIndonesianWords(n: number): string {
  if (!Number.isFinite(n)) return '';
  const rounded = Math.trunc(n);
  if (rounded === 0) return 'Nol';
  if (rounded < 0) return `Minus ${terbilangPositive(Math.abs(rounded))}`;
  return terbilangPositive(rounded);
}

function parseLocalDateOnly(dateInput?: string | Date | null): Date {
  if (dateInput instanceof Date && !Number.isNaN(dateInput.getTime())) {
    return dateInput;
  }
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}/.test(dateInput.trim())) {
    const [y, m, d] = dateInput.trim().slice(0, 10).split('-').map(Number);
    const parsed = new Date(y, m - 1, d);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

export function formatIndonesianDateWords(
  dateInput?: string | Date | null,
): IndonesianDateWords {
  const d = parseLocalDateOnly(dateInput);
  const dayName = INDONESIAN_DAYS[d.getDay()] || 'Senin';
  const dayNumber = d.getDate();
  const monthName = INDONESIAN_MONTHS[d.getMonth()] || 'Januari';
  const yearNumber = d.getFullYear();

  return {
    dayName,
    dayNumber,
    dayWords: numberToIndonesianWords(dayNumber),
    monthName,
    yearNumber,
    yearWords: numberToIndonesianWords(yearNumber),
    formattedShortDate: `${dayNumber} ${monthName} ${yearNumber}`,
  };
}

export const DEFAULT_BERITA_ACARA_YEAR = '2027/2028';
export const DEFAULT_BERITA_ACARA_WAVE = 'Pertama';
export const DEFAULT_BERITA_ACARA_ATTENDEES: string[] = [
  'Kepala Sekolah.',
  'Bapak/Ibu Guru dan Karyawan SMP Xaverius Metro.',
];

export const BERITA_ACARA_ATTENDEES_INTRO =
  'Dalam pembahasan rapat sebagaimana tersebut di atas dihadiri oleh:';

export const BERITA_ACARA_CLOSING_TEXT =
  'Demikian berita acara ini dibuat berdasarkan hasil rapat dan kesepakatan bersama untuk dipergunakan sebagaimana mestinya.';

export function buildDefaultBeritaAcaraAgenda(academicYear: string): string[] {
  const year = academicYear.trim() || DEFAULT_BERITA_ACARA_YEAR;
  return [
    `Penentuan hasil Tes Potensi Akademik (TPA) calon murid baru Tahun Ajaran ${year} yang dinyatakan diterima.`,
    `Penentuan jadwal wawancara orang tua calon peserta didik baru Tahun Ajaran ${year}.`,
  ];
}

export function buildBeritaAcaraOpeningParagraphs(params: {
  templateType: BeritaAcaraTemplateType;
  dateInput?: string | Date | null;
  waveName?: string | null;
  academicYear?: string | null;
}): {
  dateWords: IndonesianDateWords;
  openingParagraph: string;
  secondaryParagraph: string | null;
} {
  const dateWords = formatIndonesianDateWords(params.dateInput);
  const year = (params.academicYear || '').trim() || DEFAULT_BERITA_ACARA_YEAR;
  const rawWave = (params.waveName || '').trim() || DEFAULT_BERITA_ACARA_WAVE;
  const wave = rawWave.replace(/^gelombang\s+/i, '').trim() || DEFAULT_BERITA_ACARA_WAVE;

  if (params.templateType === 'PENETAPAN_TPA') {
    return {
      dateWords,
      openingParagraph: `Pada hari ini ${dateWords.dayName}, tanggal ${dateWords.dayWords} bulan ${dateWords.monthName} tahun ${dateWords.yearWords}, di Sekolah Menengah Pertama Xaverius Metro Kecamatan Metro Timur Kota Metro, telah dilaksanakan rapat penetapan hasil seleksi Tes Potensi Akademik (TPA) calon murid baru SMP Xaverius Metro Tahun Ajaran ${year}.`,
      secondaryParagraph: `Berdasarkan hasil penilaian dan pembahasan dalam rapat, telah ditetapkan hasil seleksi Tes Potensi Akademik (TPA) calon murid baru Tahun Ajaran ${year} dengan hasil sebagaimana tercantum dalam lampiran berita acara ini.`,
    };
  }

  return {
    dateWords,
    openingParagraph: `Pada hari ini ${dateWords.dayName}, tanggal ${dateWords.dayWords} bulan ${dateWords.monthName} tahun ${dateWords.yearWords}, di Sekolah Menengah Pertama Xaverius Metro Kecamatan Metro Timur Kota Metro, telah dilaksanakan rapat pembahasan tentang Tes Sistem Penerimaan Murid Baru (SPMB) Gelombang ${wave} secara Online Tahun Ajaran ${year}, dengan agenda rapat sebagai berikut:`,
    secondaryParagraph: null,
  };
}

export function normalizeBeritaAcaraMeta(
  raw: Partial<BeritaAcaraSavedMeta> | null | undefined,
  academicYearFallback: string,
  hasParticipants = false,
): BeritaAcaraSavedMeta {
  const templateType: BeritaAcaraTemplateType =
    raw?.templateType === 'RAPAT_TES_ONLINE' || raw?.templateType === 'PENETAPAN_TPA'
      ? raw.templateType
      : hasParticipants
        ? 'PENETAPAN_TPA'
        : 'RAPAT_TES_ONLINE';

  const waveName =
    typeof raw?.waveName === 'string' && raw.waveName.trim()
      ? raw.waveName.trim()
      : DEFAULT_BERITA_ACARA_WAVE;

  const agendaItems =
    Array.isArray(raw?.agendaItems) && raw.agendaItems.length > 0
      ? raw.agendaItems.map((item) => String(item || '').trim()).filter(Boolean)
      : buildDefaultBeritaAcaraAgenda(academicYearFallback);

  const attendeesList =
    Array.isArray(raw?.attendeesList) && raw.attendeesList.length > 0
      ? raw.attendeesList.map((item) => String(item || '').trim()).filter(Boolean)
      : [...DEFAULT_BERITA_ACARA_ATTENDEES];

  return {
    templateType,
    waveName,
    agendaItems:
      agendaItems.length > 0
        ? agendaItems
        : buildDefaultBeritaAcaraAgenda(academicYearFallback),
    attendeesList:
      attendeesList.length > 0 ? attendeesList : [...DEFAULT_BERITA_ACARA_ATTENDEES],
    includeTreasurerSignature: Boolean(raw?.includeTreasurerSignature),
    showParticipantTable:
      raw?.showParticipantTable !== undefined
        ? Boolean(raw.showParticipantTable)
        : hasParticipants,
  };
}

const BA_META_PREFIX = '<!--BA_META:';
const BA_META_REGEX = /\n?<!--BA_META:([\s\S]*?)-->\s*$/;

export function encodeBeritaAcaraNotes(
  plainNotes: string | null | undefined,
  meta?: BeritaAcaraSavedMeta | null,
): string | null {
  const cleanNotes = decodeBeritaAcaraNotes(plainNotes).notes;
  if (!meta) return cleanNotes;
  const serialized = `${BA_META_PREFIX}${JSON.stringify(meta)}-->`;
  return cleanNotes ? `${cleanNotes}\n${serialized}` : serialized;
}

export function decodeBeritaAcaraNotes(
  rawNotes: string | null | undefined,
): { notes: string | null; meta: BeritaAcaraSavedMeta | null } {
  const raw = typeof rawNotes === 'string' ? rawNotes : '';
  if (!raw.trim()) {
    return { notes: null, meta: null };
  }
  const match = raw.match(BA_META_REGEX);
  if (!match) {
    return { notes: raw.trim() || null, meta: null };
  }
  const cleanNotes = raw.slice(0, match.index).trim() || null;
  let parsedMeta: BeritaAcaraSavedMeta | null = null;
  try {
    const obj = JSON.parse(match[1]) as Partial<BeritaAcaraSavedMeta>;
    if (obj && typeof obj === 'object') {
      parsedMeta = normalizeBeritaAcaraMeta(obj, DEFAULT_BERITA_ACARA_YEAR, obj.showParticipantTable);
    }
  } catch {
    parsedMeta = null;
  }
  return { notes: cleanNotes, meta: parsedMeta };
}
