export interface UniformPricesConfig {
  kaosOlahraga: number;
  seragamNasional: number;
  seragamPramuka: number;
  seragamYayasan: number;
  seragamBatik: number;
  seragamKhusus: number;
}

export interface FeeConfig {
  praktikKomputer: number;
  uangKegiatan: number;
  uangOsis: number;
  uangPramuka: number;
  uangPerpustakaan: number;
  tesPsikologi: number;
  bukuHk3p: number;
  fotoKartuAsuransi: number;
  sampulRapor: number;
  uniformPrices: UniformPricesConfig;
}

export const DEFAULT_FEE_CONFIG: FeeConfig = {
  praktikKomputer: 25000,
  uangKegiatan: 600000,
  uangOsis: 100000,
  uangPramuka: 125000,
  uangPerpustakaan: 125000,
  tesPsikologi: 145000,
  bukuHk3p: 50000,
  fotoKartuAsuransi: 45000,
  sampulRapor: 60000,
  uniformPrices: {
    kaosOlahraga: 130000,
    seragamNasional: 190000,
    seragamPramuka: 215000,
    seragamYayasan: 190000,
    seragamBatik: 190000,
    seragamKhusus: 200000,
  },
};

export type UniformKey = keyof UniformPricesConfig;

export type PaymentComponentKey =
  | 'SPP'
  | 'UPP'
  | 'PRAKTIK_KOMPUTER'
  | 'UANG_KEGIATAN'
  | 'UANG_OSIS'
  | 'UANG_PRAMUKA'
  | 'UANG_PERPUSTAKAAN'
  | 'TES_PSIKOLOGI'
  | 'BUKU_HK3P'
  | 'FOTO_KARTU_ASURANSI'
  | 'SAMPUL_RAPOR'
  | 'SERAGAM_KAOS_OLAHRAGA'
  | 'SERAGAM_NASIONAL'
  | 'SERAGAM_PRAMUKA'
  | 'SERAGAM_YAYASAN'
  | 'SERAGAM_BATIK'
  | 'SERAGAM_KHUSUS';

export interface PaymentComponentCatalogItem {
  key: PaymentComponentKey;
  no: number;
  section: 'A' | 'B' | 'C';
  sectionLabel: string;
  category: 'SPP' | 'KOMPUTER' | 'UPP' | 'OTHER_FEES' | 'UNIFORM';
  name: string;
  uniformKey?: UniformKey;
}

export const PAYMENT_COMPONENT_CATALOG: PaymentComponentCatalogItem[] = [
  // A. RINCIAN BIAYA PENDIDIKAN (SPP, KOMPUTER & UPP)
  {
    key: 'SPP',
    no: 1,
    section: 'A',
    sectionLabel: 'A. RINCIAN BIAYA PENDIDIKAN (SPP, KOMPUTER & UPP)',
    category: 'SPP',
    name: 'Uang Sekolah (SPP)',
  },
  {
    key: 'PRAKTIK_KOMPUTER',
    no: 2,
    section: 'A',
    sectionLabel: 'A. RINCIAN BIAYA PENDIDIKAN (SPP, KOMPUTER & UPP)',
    category: 'KOMPUTER',
    name: 'Uang Komputer / Praktik Komputer',
  },
  {
    key: 'UPP',
    no: 3,
    section: 'A',
    sectionLabel: 'A. RINCIAN BIAYA PENDIDIKAN (SPP, KOMPUTER & UPP)',
    category: 'UPP',
    name: 'Uang Penyelenggara Pendidikan (UPP)',
  },
  // B. DANA SISWA
  {
    key: 'UANG_KEGIATAN',
    no: 4,
    section: 'B',
    sectionLabel: 'B. DANA SISWA',
    category: 'OTHER_FEES',
    name: 'Kegiatan Tahunan',
  },
  {
    key: 'UANG_OSIS',
    no: 5,
    section: 'B',
    sectionLabel: 'B. DANA SISWA',
    category: 'OTHER_FEES',
    name: 'OSIS',
  },
  {
    key: 'UANG_PRAMUKA',
    no: 6,
    section: 'B',
    sectionLabel: 'B. DANA SISWA',
    category: 'OTHER_FEES',
    name: 'Pramuka',
  },
  {
    key: 'UANG_PERPUSTAKAAN',
    no: 7,
    section: 'B',
    sectionLabel: 'B. DANA SISWA',
    category: 'OTHER_FEES',
    name: 'Perpustakaan',
  },
  {
    key: 'TES_PSIKOLOGI',
    no: 8,
    section: 'B',
    sectionLabel: 'B. DANA SISWA',
    category: 'OTHER_FEES',
    name: 'Tes Psikologi',
  },
  {
    key: 'BUKU_HK3P',
    no: 9,
    section: 'B',
    sectionLabel: 'B. DANA SISWA',
    category: 'OTHER_FEES',
    name: 'Buku HK3P Kelas 7',
  },
  {
    key: 'FOTO_KARTU_ASURANSI',
    no: 10,
    section: 'B',
    sectionLabel: 'B. DANA SISWA',
    category: 'OTHER_FEES',
    name: 'Foto + Kartu Identitas + Asuransi',
  },
  {
    key: 'SAMPUL_RAPOR',
    no: 11,
    section: 'B',
    sectionLabel: 'B. DANA SISWA',
    category: 'OTHER_FEES',
    name: 'Sampul Rapor',
  },
  // C. PEMBELIAN SERAGAM SEKOLAH
  {
    key: 'SERAGAM_KAOS_OLAHRAGA',
    no: 12,
    section: 'C',
    sectionLabel: 'C. PEMBELIAN SERAGAM SEKOLAH',
    category: 'UNIFORM',
    name: 'Kaos Olahraga',
    uniformKey: 'kaosOlahraga',
  },
  {
    key: 'SERAGAM_NASIONAL',
    no: 13,
    section: 'C',
    sectionLabel: 'C. PEMBELIAN SERAGAM SEKOLAH',
    category: 'UNIFORM',
    name: 'Setel Seragam Nasional Pa/Pi',
    uniformKey: 'seragamNasional',
  },
  {
    key: 'SERAGAM_PRAMUKA',
    no: 14,
    section: 'C',
    sectionLabel: 'C. PEMBELIAN SERAGAM SEKOLAH',
    category: 'UNIFORM',
    name: 'Setel Seragam Pramuka Pa/Pi',
    uniformKey: 'seragamPramuka',
  },
  {
    key: 'SERAGAM_YAYASAN',
    no: 15,
    section: 'C',
    sectionLabel: 'C. PEMBELIAN SERAGAM SEKOLAH',
    category: 'UNIFORM',
    name: 'Setel Seragam Yayasan Pa/Pi',
    uniformKey: 'seragamYayasan',
  },
  {
    key: 'SERAGAM_BATIK',
    no: 16,
    section: 'C',
    sectionLabel: 'C. PEMBELIAN SERAGAM SEKOLAH',
    category: 'UNIFORM',
    name: 'Setel Seragam Batik Pa/Pi',
    uniformKey: 'seragamBatik',
  },
  {
    key: 'SERAGAM_KHUSUS',
    no: 17,
    section: 'C',
    sectionLabel: 'C. PEMBELIAN SERAGAM SEKOLAH',
    category: 'UNIFORM',
    name: 'Setel Seragam Khusus Pa/Pi',
    uniformKey: 'seragamKhusus',
  },
];

export const PAYMENT_COMPONENT_MAP = new Map<PaymentComponentKey, PaymentComponentCatalogItem>(
  PAYMENT_COMPONENT_CATALOG.map((c) => [c.key, c]),
);

export function isPaymentComponentKey(val: unknown): val is PaymentComponentKey {
  return typeof val === 'string' && PAYMENT_COMPONENT_MAP.has(val as PaymentComponentKey);
}

export function getComponentDisplayName(key: string): string {
  const item = PAYMENT_COMPONENT_MAP.get(key as PaymentComponentKey);
  if (item) return item.name;
  switch (key.toUpperCase()) {
    case 'AUTO':
      return 'Otomatis (Berurutan)';
    case 'MULTI':
      return 'Multi Alokasi Komponen';
    case 'OTHER_FEES':
      return 'Dana Siswa (Berurutan)';
    case 'UNIFORM':
      return 'Pembelian Seragam (Berurutan)';
    default:
      return key;
  }
}

export interface UniformCatalogItem {
  key: UniformKey;
  componentKey: PaymentComponentKey;
  qtyField:
    | 'qtyKaosOlahraga'
    | 'qtySeragamNasional'
    | 'qtySeragamPramuka'
    | 'qtySeragamYayasan'
    | 'qtySeragamBatik'
    | 'qtySeragamKhusus';
  priceField:
    | 'priceKaosOlahraga'
    | 'priceSeragamNasional'
    | 'priceSeragamPramuka'
    | 'priceSeragamYayasan'
    | 'priceSeragamBatik'
    | 'priceSeragamKhusus';
  shortName: string;
  fullName: string;
  unit: 'pcs' | 'set';
  defaultPrice: number;
}

export const UNIFORM_CATALOG: UniformCatalogItem[] = [
  {
    key: 'kaosOlahraga',
    componentKey: 'SERAGAM_KAOS_OLAHRAGA',
    qtyField: 'qtyKaosOlahraga',
    priceField: 'priceKaosOlahraga',
    shortName: 'Kaos Olahraga',
    fullName: 'Kaos Olahraga',
    unit: 'pcs',
    defaultPrice: 130000,
  },
  {
    key: 'seragamNasional',
    componentKey: 'SERAGAM_NASIONAL',
    qtyField: 'qtySeragamNasional',
    priceField: 'priceSeragamNasional',
    shortName: 'Seragam Nasional',
    fullName: 'Setel Seragam Nasional Pa/Pi',
    unit: 'set',
    defaultPrice: 190000,
  },
  {
    key: 'seragamPramuka',
    componentKey: 'SERAGAM_PRAMUKA',
    qtyField: 'qtySeragamPramuka',
    priceField: 'priceSeragamPramuka',
    shortName: 'Seragam Pramuka',
    fullName: 'Setel Seragam Pramuka Pa/Pi',
    unit: 'set',
    defaultPrice: 215000,
  },
  {
    key: 'seragamYayasan',
    componentKey: 'SERAGAM_YAYASAN',
    qtyField: 'qtySeragamYayasan',
    priceField: 'priceSeragamYayasan',
    shortName: 'Seragam Yayasan',
    fullName: 'Setel Seragam Yayasan Pa/Pi',
    unit: 'set',
    defaultPrice: 190000,
  },
  {
    key: 'seragamBatik',
    componentKey: 'SERAGAM_BATIK',
    qtyField: 'qtySeragamBatik',
    priceField: 'priceSeragamBatik',
    shortName: 'Seragam Batik',
    fullName: 'Setel Seragam Batik Pa/Pi',
    unit: 'set',
    defaultPrice: 190000,
  },
  {
    key: 'seragamKhusus',
    componentKey: 'SERAGAM_KHUSUS',
    qtyField: 'qtySeragamKhusus',
    priceField: 'priceSeragamKhusus',
    shortName: 'Seragam Khusus',
    fullName: 'Setel Seragam Khusus Pa/Pi',
    unit: 'set',
    defaultPrice: 200000,
  },
];

export function sanitizeNonNegInt(value: unknown, fallback = 0): number {
  if (value === null || value === undefined || value === '') return fallback;
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.round(num));
}

export function resolveFeeConfig(raw?: Partial<FeeConfig> | null): FeeConfig {
  const r = raw || {};
  const u = (r.uniformPrices || {}) as Partial<UniformPricesConfig>;
  return {
    praktikKomputer: sanitizeNonNegInt(r.praktikKomputer, DEFAULT_FEE_CONFIG.praktikKomputer),
    uangKegiatan: sanitizeNonNegInt(r.uangKegiatan, DEFAULT_FEE_CONFIG.uangKegiatan),
    uangOsis: sanitizeNonNegInt(r.uangOsis, DEFAULT_FEE_CONFIG.uangOsis),
    uangPramuka: sanitizeNonNegInt(r.uangPramuka, DEFAULT_FEE_CONFIG.uangPramuka),
    uangPerpustakaan: sanitizeNonNegInt(
      r.uangPerpustakaan,
      DEFAULT_FEE_CONFIG.uangPerpustakaan,
    ),
    tesPsikologi: sanitizeNonNegInt(r.tesPsikologi, DEFAULT_FEE_CONFIG.tesPsikologi),
    bukuHk3p: sanitizeNonNegInt(r.bukuHk3p, DEFAULT_FEE_CONFIG.bukuHk3p),
    fotoKartuAsuransi: sanitizeNonNegInt(
      r.fotoKartuAsuransi,
      DEFAULT_FEE_CONFIG.fotoKartuAsuransi,
    ),
    sampulRapor: sanitizeNonNegInt(r.sampulRapor, DEFAULT_FEE_CONFIG.sampulRapor),
    uniformPrices: {
      kaosOlahraga: sanitizeNonNegInt(
        u.kaosOlahraga,
        DEFAULT_FEE_CONFIG.uniformPrices.kaosOlahraga,
      ),
      seragamNasional: sanitizeNonNegInt(
        u.seragamNasional,
        DEFAULT_FEE_CONFIG.uniformPrices.seragamNasional,
      ),
      seragamPramuka: sanitizeNonNegInt(
        u.seragamPramuka,
        DEFAULT_FEE_CONFIG.uniformPrices.seragamPramuka,
      ),
      seragamYayasan: sanitizeNonNegInt(
        u.seragamYayasan,
        DEFAULT_FEE_CONFIG.uniformPrices.seragamYayasan,
      ),
      seragamBatik: sanitizeNonNegInt(
        u.seragamBatik,
        DEFAULT_FEE_CONFIG.uniformPrices.seragamBatik,
      ),
      seragamKhusus: sanitizeNonNegInt(
        u.seragamKhusus,
        DEFAULT_FEE_CONFIG.uniformPrices.seragamKhusus,
      ),
    },
  };
}

export interface ApplicantPaymentRecordLike {
  sppMonthly?: number | null;
  sppMonths?: number | null;
  uppAmount?: number | null;
  praktikKomputer?: number | null;
  uangKegiatan?: number | null;
  uangOsis?: number | null;
  uangPramuka?: number | null;
  uangPerpustakaan?: number | null;
  tesPsikologi?: number | null;
  bukuHk3p?: number | null;
  fotoKartuAsuransi?: number | null;
  sampulRapor?: number | null;
  qtyKaosOlahraga?: number | null;
  priceKaosOlahraga?: number | null;
  qtySeragamNasional?: number | null;
  priceSeragamNasional?: number | null;
  qtySeragamPramuka?: number | null;
  priceSeragamPramuka?: number | null;
  qtySeragamYayasan?: number | null;
  priceSeragamYayasan?: number | null;
  qtySeragamBatik?: number | null;
  priceSeragamBatik?: number | null;
  qtySeragamKhusus?: number | null;
  priceSeragamKhusus?: number | null;
  notes?: string | null;
}

export type PaymentAllocationCategory =
  | 'AUTO'
  | 'MULTI'
  | 'OTHER_FEES'
  | 'UNIFORM'
  | PaymentComponentKey;

export interface PaymentAllocationItem {
  componentKey: PaymentComponentKey;
  componentName: string;
  amount: number;
}

export interface PaymentTransactionLike {
  id?: number;
  transactionNumber?: string | null;
  amount: number;
  paymentDate: string;
  paymentMethod: string;
  receiptNumber?: string | null;
  verifierName?: string | null;
  verifierNiy?: string | null;
  allocationMode?: 'AUTO' | 'MANUAL' | string | null;
  allocationCategory?: PaymentAllocationCategory | string | null;
  allocations?: PaymentAllocationItem[] | null;
  notes?: string | null;
  proofData?: string | null;
  proofName?: string | null;
  status: string;
  isSimulation?: boolean;
  createdAt?: string | Date;
}

export interface UniformItemSummary {
  key: UniformKey;
  componentKey: PaymentComponentKey;
  shortName: string;
  fullName: string;
  unit: 'pcs' | 'set';
  qty: number;
  unitPrice: number;
  total: number;
  paidAmount: number;
  unpaidAmount: number;
}

export type LineItemPaymentStatus =
  | 'LUNAS'
  | 'BELUM LUNAS'
  | 'BELUM BAYAR'
  | 'TIDAK ADA TAGIHAN';

export interface FinanceLineItem {
  no: number;
  componentKey: PaymentComponentKey;
  section: 'A' | 'B' | 'C';
  category: 'SPP' | 'KOMPUTER' | 'UPP' | 'OTHER_FEES' | 'UNIFORM';
  name: string;
  detail: string;
  totalBill: number;
  paidAmount: number;
  unpaidAmount: number;
  status: LineItemPaymentStatus;
}

export interface ComputedApplicantFinance {
  sppMonthly: number;
  sppMonths: number;
  sppTotal: number;
  uppAmount: number;
  praktikKomputer: number;
  uangKegiatan: number;
  uangOsis: number;
  uangPramuka: number;
  uangPerpustakaan: number;
  uangKegiatanTotal: number;
  tesPsikologi: number;
  bukuHk3p: number;
  fotoKartuAsuransi: number;
  sampulRapor: number;
  educationTotal: number;
  otherFeesTotal: number;
  uniforms: UniformItemSummary[];
  uniformTotalQty: number;
  uniformTotal: number;
  uniformPaid: number;
  uniformRemainingDue: number;
  lineItems: FinanceLineItem[];
  totalBill: number;
  initialPaidConfirmed: number;
  initialPendingConfirmation: number;
  transactionsPaidConfirmed: number;
  transactionsPendingConfirmation: number;
  totalPaid: number;
  totalPendingConfirmation: number;
  remainingDue: number;
  overpaid: number;
  billingStatus: 'Lunas' | 'Sebagian / Cicilan' | 'Menunggu Konfirmasi' | 'Belum Bayar';
  printPaymentStatus: 'LUNAS' | 'BELUM LUNAS' | 'BELUM ADA PEMBAYARAN';
  notes: string | null;
}

export function resolveTransactionAllocations(
  tx: PaymentTransactionLike,
): PaymentAllocationItem[] {
  if (Array.isArray(tx.allocations) && tx.allocations.length > 0) {
    return tx.allocations
      .filter((a) => isPaymentComponentKey(a.componentKey) && sanitizeNonNegInt(a.amount, 0) > 0)
      .map((a) => ({
        componentKey: a.componentKey,
        componentName: a.componentName || getComponentDisplayName(a.componentKey),
        amount: sanitizeNonNegInt(a.amount, 0),
      }));
  }
  const cat = String(tx.allocationCategory || 'AUTO').toUpperCase();
  if (isPaymentComponentKey(cat)) {
    const amt = sanitizeNonNegInt(tx.amount, 0);
    if (amt > 0) {
      return [
        {
          componentKey: cat,
          componentName: getComponentDisplayName(cat),
          amount: amt,
        },
      ];
    }
  }
  return [];
}

export function formatTransactionAllocationSummary(tx: PaymentTransactionLike): string {
  const items = resolveTransactionAllocations(tx);
  if (items.length > 0) {
    return items
      .map((a) => `${a.componentName}: Rp${a.amount.toLocaleString('id-ID')}`)
      .join('; ');
  }
  const cat = String(tx.allocationCategory || 'AUTO').toUpperCase();
  return getComponentDisplayName(cat);
}

export function computeApplicantFinance(
  applicant: {
    initialPaymentStatus?: string | null;
    initialPaymentAmount?: number | null;
  },
  paymentRecord: ApplicantPaymentRecordLike | null | undefined,
  transactions: PaymentTransactionLike[] = [],
  feeConfig: FeeConfig = DEFAULT_FEE_CONFIG,
): ComputedApplicantFinance {
  const sppMonthly = sanitizeNonNegInt(paymentRecord?.sppMonthly, 0);
  const sppMonths = sanitizeNonNegInt(paymentRecord?.sppMonths, 1);
  const sppTotal = sppMonthly * sppMonths;
  const uppAmount = sanitizeNonNegInt(paymentRecord?.uppAmount, 0);

  const praktikKomputer = sanitizeNonNegInt(
    paymentRecord?.praktikKomputer,
    feeConfig.praktikKomputer,
  );
  const uangKegiatan = sanitizeNonNegInt(
    paymentRecord?.uangKegiatan,
    feeConfig.uangKegiatan,
  );
  const uangOsis = sanitizeNonNegInt(paymentRecord?.uangOsis, feeConfig.uangOsis);
  const uangPramuka = sanitizeNonNegInt(
    paymentRecord?.uangPramuka,
    feeConfig.uangPramuka,
  );
  const uangPerpustakaan = sanitizeNonNegInt(
    paymentRecord?.uangPerpustakaan,
    feeConfig.uangPerpustakaan,
  );
  const uangKegiatanTotal =
    uangKegiatan + uangOsis + uangPramuka + uangPerpustakaan;

  const tesPsikologi = sanitizeNonNegInt(
    paymentRecord?.tesPsikologi,
    feeConfig.tesPsikologi,
  );
  const bukuHk3p = sanitizeNonNegInt(paymentRecord?.bukuHk3p, feeConfig.bukuHk3p);
  const fotoKartuAsuransi = sanitizeNonNegInt(
    paymentRecord?.fotoKartuAsuransi,
    feeConfig.fotoKartuAsuransi,
  );
  const sampulRapor = sanitizeNonNegInt(
    paymentRecord?.sampulRapor,
    feeConfig.sampulRapor,
  );

  const educationTotal = sppTotal + praktikKomputer + uppAmount;
  const otherFeesTotal =
    uangKegiatanTotal +
    tesPsikologi +
    bukuHk3p +
    fotoKartuAsuransi +
    sampulRapor;

  const uniformsBase: UniformItemSummary[] = UNIFORM_CATALOG.map((item) => {
    const qty = sanitizeNonNegInt(paymentRecord?.[item.qtyField], 0);
    const unitPrice = sanitizeNonNegInt(
      paymentRecord?.[item.priceField],
      feeConfig.uniformPrices[item.key],
    );
    const total = qty * unitPrice;
    return {
      key: item.key,
      componentKey: item.componentKey,
      shortName: item.shortName,
      fullName: item.fullName,
      unit: item.unit,
      qty,
      unitPrice,
      total,
      paidAmount: 0,
      unpaidAmount: total,
    };
  });

  const uniformTotalQty = uniformsBase.reduce((s, u) => s + u.qty, 0);
  const uniformTotal = uniformsBase.reduce((s, u) => s + u.total, 0);
  const totalBill = educationTotal + otherFeesTotal + uniformTotal;

  const initialAmt = sanitizeNonNegInt(applicant.initialPaymentAmount, 0);
  const initialPaidConfirmed =
    applicant.initialPaymentStatus === 'Sudah melakukan pembayaran awal'
      ? initialAmt
      : 0;
  const initialPendingConfirmation =
    applicant.initialPaymentStatus === 'Pembayaran belum terkonfirmasi'
      ? initialAmt
      : 0;

  let transactionsPaidConfirmed = 0;
  let transactionsPendingConfirmation = 0;
  const exactComponentPools = new Map<PaymentComponentKey, number>();
  const legacyGroupPools: Record<'OTHER_FEES' | 'UNIFORM', number> = {
    OTHER_FEES: 0,
    UNIFORM: 0,
  };
  let autoPool = initialPaidConfirmed;

  for (const tx of transactions) {
    const amt = sanitizeNonNegInt(tx.amount, 0);
    if (tx.status === 'TERKONFIRMASI') {
      transactionsPaidConfirmed += amt;
      const resolvedAllocs = resolveTransactionAllocations(tx);
      if (resolvedAllocs.length > 0) {
        let allocatedSum = 0;
        for (const alloc of resolvedAllocs) {
          const cur = exactComponentPools.get(alloc.componentKey) ?? 0;
          exactComponentPools.set(alloc.componentKey, cur + alloc.amount);
          allocatedSum += alloc.amount;
        }
        if (amt > allocatedSum) {
          autoPool += amt - allocatedSum;
        }
      } else {
        const cat = String(tx.allocationCategory || 'AUTO').toUpperCase();
        if (cat === 'OTHER_FEES' || cat === 'UNIFORM') {
          legacyGroupPools[cat] += amt;
        } else {
          autoPool += amt;
        }
      }
    } else if (tx.status === 'MENUNGGU_KONFIRMASI') {
      transactionsPendingConfirmation += amt;
    }
  }

  const fmtRp = (val: number) => `Rp${val.toLocaleString('id-ID')}`;
  const makeLineItem = (
    key: PaymentComponentKey,
    detail: string,
    bill: number,
  ): FinanceLineItem => {
    const meta = PAYMENT_COMPONENT_MAP.get(key)!;
    return {
      no: meta.no,
      componentKey: key,
      section: meta.section,
      category: meta.category,
      name: meta.name,
      detail,
      totalBill: bill,
      paidAmount: 0,
      unpaidAmount: bill,
      status: bill > 0 ? 'BELUM BAYAR' : 'TIDAK ADA TAGIHAN',
    };
  };

  const lineItems: FinanceLineItem[] = [
    makeLineItem('SPP', `${fmtRp(sppMonthly)} × ${sppMonths} bulan`, sppTotal),
    makeLineItem('PRAKTIK_KOMPUTER', 'Tarif standar', praktikKomputer),
    makeLineItem('UPP', 'Tarif sesuai ketetapan', uppAmount),
    makeLineItem('UANG_KEGIATAN', 'Kegiatan tahunan siswa', uangKegiatan),
    makeLineItem('UANG_OSIS', 'Iuran OSIS tahunan', uangOsis),
    makeLineItem('UANG_PRAMUKA', 'Kegiatan kepramukaan', uangPramuka),
    makeLineItem('UANG_PERPUSTAKAAN', 'Pengembangan perpustakaan', uangPerpustakaan),
    makeLineItem('TES_PSIKOLOGI', 'Tarif standar', tesPsikologi),
    makeLineItem('BUKU_HK3P', 'Tarif standar', bukuHk3p),
    makeLineItem('FOTO_KARTU_ASURANSI', 'Tarif standar', fotoKartuAsuransi),
    makeLineItem('SAMPUL_RAPOR', 'Tarif standar', sampulRapor),
    ...uniformsBase.map((u) =>
      makeLineItem(
        u.componentKey,
        `${u.qty} ${u.unit} × ${fmtRp(u.unitPrice)}`,
        u.total,
      ),
    ),
  ];

  // Pass 1: Apply exact component-level payments strictly to their designated components.
  // Never spill explicit component payments into unrelated components.
  for (const item of lineItems) {
    const pool = exactComponentPools.get(item.componentKey) ?? 0;
    if (pool <= 0) continue;
    const take = Math.min(item.totalBill, pool);
    item.paidAmount += take;
    item.unpaidAmount = Math.max(0, item.totalBill - item.paidAmount);
  }

  // Pass 2: Apply legacy group category pools ('OTHER_FEES', 'UNIFORM') sequentially within their section
  for (const cat of ['OTHER_FEES', 'UNIFORM'] as const) {
    let pool = legacyGroupPools[cat];
    if (pool <= 0) continue;
    for (const item of lineItems) {
      if (item.category !== cat || pool <= 0) continue;
      const need = Math.max(0, item.totalBill - item.paidAmount);
      const take = Math.min(need, pool);
      item.paidAmount += take;
      item.unpaidAmount = Math.max(0, item.totalBill - item.paidAmount);
      pool -= take;
    }
    if (pool > 0) {
      autoPool += pool;
    }
  }

  // Pass 3: Sequential waterfall ('AUTO' / initial payments) across remaining unpaid components
  for (const item of lineItems) {
    if (autoPool <= 0) break;
    const need = Math.max(0, item.totalBill - item.paidAmount);
    if (need <= 0) continue;
    const take = Math.min(need, autoPool);
    item.paidAmount += take;
    item.unpaidAmount = Math.max(0, item.totalBill - item.paidAmount);
    autoPool -= take;
  }

  // Compute per-component status
  for (const item of lineItems) {
    item.unpaidAmount = Math.max(0, item.totalBill - item.paidAmount);
    if (item.totalBill <= 0 && item.paidAmount <= 0) {
      item.status = 'TIDAK ADA TAGIHAN';
    } else if (item.unpaidAmount === 0 && item.totalBill > 0) {
      item.status = 'LUNAS';
    } else if (item.paidAmount > 0) {
      item.status = 'BELUM LUNAS';
    } else {
      item.status = 'BELUM BAYAR';
    }
  }

  // Sync per-uniform paid/unpaid from lineItems section C
  const lineItemByKey = new Map(lineItems.map((li) => [li.componentKey, li]));
  const uniforms: UniformItemSummary[] = uniformsBase.map((u) => {
    const li = lineItemByKey.get(u.componentKey);
    return {
      ...u,
      paidAmount: li?.paidAmount ?? 0,
      unpaidAmount: li?.unpaidAmount ?? u.total,
    };
  });
  const uniformPaid = uniforms.reduce((s, u) => s + u.paidAmount, 0);
  const uniformRemainingDue = Math.max(0, uniformTotal - uniformPaid);

  const totalPaid = initialPaidConfirmed + transactionsPaidConfirmed;
  const totalPendingConfirmation =
    initialPendingConfirmation + transactionsPendingConfirmation;
  const remainingDue = Math.max(0, totalBill - totalPaid);
  const overpaid = Math.max(0, totalPaid - totalBill);

  let billingStatus: ComputedApplicantFinance['billingStatus'] = 'Belum Bayar';
  if (totalBill > 0 && totalPaid >= totalBill) {
    billingStatus = 'Lunas';
  } else if (totalPaid > 0) {
    billingStatus = 'Sebagian / Cicilan';
  } else if (totalPendingConfirmation > 0) {
    billingStatus = 'Menunggu Konfirmasi';
  }

  let printPaymentStatus: ComputedApplicantFinance['printPaymentStatus'] =
    'BELUM ADA PEMBAYARAN';
  if (totalBill > 0 && totalPaid >= totalBill) {
    printPaymentStatus = 'LUNAS';
  } else if (totalPaid > 0) {
    printPaymentStatus = 'BELUM LUNAS';
  }

  return {
    sppMonthly,
    sppMonths,
    sppTotal,
    uppAmount,
    praktikKomputer,
    uangKegiatan,
    uangOsis,
    uangPramuka,
    uangPerpustakaan,
    uangKegiatanTotal,
    tesPsikologi,
    bukuHk3p,
    fotoKartuAsuransi,
    sampulRapor,
    educationTotal,
    otherFeesTotal,
    uniforms,
    uniformTotalQty,
    uniformTotal,
    uniformPaid,
    uniformRemainingDue,
    lineItems,
    totalBill,
    initialPaidConfirmed,
    initialPendingConfirmation,
    transactionsPaidConfirmed,
    transactionsPendingConfirmation,
    totalPaid,
    totalPendingConfirmation,
    remainingDue,
    overpaid,
    billingStatus,
    printPaymentStatus,
    notes: paymentRecord?.notes ?? null,
  };
}
