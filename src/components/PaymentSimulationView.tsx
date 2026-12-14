import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  FlaskConical,
  Play,
  Printer,
  RotateCcw,
  Shirt,
  Trash2,
} from 'lucide-react';
import {
  formatRupiah,
  type ApplicantDetail,
  type ApplicantPaymentRecordLike,
  type AuthUser,
  type PaymentAllocationItem,
  type PaymentTransactionLike,
  type SchoolSettingsData,
} from '../lib/api.ts';
import {
  computeApplicantFinance,
  resolveFeeConfig,
  sanitizeNonNegInt,
  UNIFORM_CATALOG,
  type FeeConfig,
  type UniformKey,
} from '../lib/finance.ts';
import {
  downloadApplicantPaymentPdf,
  downloadApplicantUniformPdf,
  downloadPaymentReceiptPdf,
} from '../lib/paymentPdf.ts';
import {
  buildApplicantPaymentPrintHtml,
  buildApplicantUniformPrintHtml,
  buildPaymentReceiptPrintHtml,
} from '../lib/printDocument.ts';
import { PrintPreviewModal } from './PrintPreviewModal.tsx';
import {
  TransactionAllocationForm,
  type SubmitTransactionPayload,
} from './TransactionAllocationForm.tsx';

const SIMULATION_STORAGE_KEY = 'spmb_payment_simulation_sandbox_v1';

interface SimulationSandboxState {
  studentName: string;
  regNumber: string;
  initialPaymentAmount: number;
  billing: ApplicantPaymentRecordLike;
  transactions: PaymentTransactionLike[];
}

interface PaymentSimulationViewProps {
  user: AuthUser;
  settings: SchoolSettingsData | null;
  onToast: (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    description?: string,
  ) => void;
}

function createDefaultSandboxState(feeConfig: FeeConfig): SimulationSandboxState {
  return {
    studentName: 'Peserta Uji Coba Simulasi SPMB',
    regNumber: 'SIM-2728-9001',
    initialPaymentAmount: 0,
    billing: {
      sppMonthly: 350000,
      sppMonths: 1,
      uppAmount: 3500000,
      praktikKomputer: feeConfig.praktikKomputer,
      uangKegiatan: feeConfig.uangKegiatan,
      uangOsis: feeConfig.uangOsis,
      uangPramuka: feeConfig.uangPramuka,
      uangPerpustakaan: feeConfig.uangPerpustakaan,
      tesPsikologi: feeConfig.tesPsikologi,
      bukuHk3p: feeConfig.bukuHk3p,
      fotoKartuAsuransi: feeConfig.fotoKartuAsuransi,
      sampulRapor: feeConfig.sampulRapor,
      qtyKaosOlahraga: 1,
      priceKaosOlahraga: feeConfig.uniformPrices.kaosOlahraga,
      qtySeragamNasional: 1,
      priceSeragamNasional: feeConfig.uniformPrices.seragamNasional,
      qtySeragamPramuka: 0,
      priceSeragamPramuka: feeConfig.uniformPrices.seragamPramuka,
      qtySeragamYayasan: 0,
      priceSeragamYayasan: feeConfig.uniformPrices.seragamYayasan,
      qtySeragamBatik: 0,
      priceSeragamBatik: feeConfig.uniformPrices.seragamBatik,
      qtySeragamKhusus: 0,
      priceSeragamKhusus: feeConfig.uniformPrices.seragamKhusus,
      notes: 'Simulasi Sandbox — tidak memengaruhi data 15 peserta resmi.',
    },
    transactions: [],
  };
}

function loadSandboxState(feeConfig: FeeConfig): SimulationSandboxState {
  const fallback = createDefaultSandboxState(feeConfig);
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(SIMULATION_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<SimulationSandboxState>;
    return {
      studentName: parsed.studentName || fallback.studentName,
      regNumber: parsed.regNumber || fallback.regNumber,
      initialPaymentAmount: sanitizeNonNegInt(parsed.initialPaymentAmount, 0),
      billing: { ...fallback.billing, ...(parsed.billing || {}) },
      transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
    };
  } catch {
    return fallback;
  }
}

function nextSimTransactionNumber(existing: PaymentTransactionLike[]): string {
  const datePart = new Date().toISOString().slice(0, 10).replaceAll('-', '');
  const seq = existing.length + 1;
  return `SIM-${datePart}-${String(seq).padStart(3, '0')}`;
}

export const PaymentSimulationView: React.FC<PaymentSimulationViewProps> = ({
  user,
  settings,
  onToast,
}) => {
  const feeConfig = useMemo(() => resolveFeeConfig(settings?.feeConfig), [settings?.feeConfig]);
  const [sandbox, setSandbox] = useState<SimulationSandboxState>(() =>
    loadSandboxState(feeConfig),
  );
  const [printPreviewMode, setPrintPreviewMode] = useState<
    | { type: 'PAYMENT' }
    | { type: 'UNIFORM' }
    | { type: 'RECEIPT'; tx?: PaymentTransactionLike | null }
    | null
  >(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(SIMULATION_STORAGE_KEY, JSON.stringify(sandbox));
    } catch {
      // ignore storage quota errors
    }
  }, [sandbox]);

  const simFinance = useMemo(
    () =>
      computeApplicantFinance(
        {
          initialPaymentStatus:
            sandbox.initialPaymentAmount > 0
              ? 'Sudah melakukan pembayaran awal'
              : 'Belum melakukan pembayaran awal',
          initialPaymentAmount: sandbox.initialPaymentAmount,
        },
        sandbox.billing,
        sandbox.transactions,
        feeConfig,
      ),
    [sandbox, feeConfig],
  );

  const simApplicantDetail: ApplicantDetail = useMemo(() => {
    const nowIso = new Date().toISOString();
    return {
      id: -9001,
      academicYearId: 0,
      academicYear: {
        id: 0,
        code: '2027/2028 (SIMULASI)',
        name: 'Tahun Ajaran 2027/2028 (Simulasi)',
        registrationPrefix: 'SIM-2728',
        status: 'ACTIVE',
        isActive: true,
        startDate: null,
        endDate: null,
        quota: 0,
        initialPaymentNominal: 0,
        notes: null,
      },
      registrationNumber: sandbox.regNumber,
      registrationDate: nowIso.slice(0, 10),
      registrationMode: 'SIMULASI',
      fullName: sandbox.studentName,
      gender: 'Laki-laki',
      nisn: '9999999999',
      nik: null,
      birthPlace: 'Metro',
      birthDate: '2014-01-01',
      religion: 'Katolik',
      address: 'Mode Uji Coba Pembayaran (Data Sandbox)',
      village: '-',
      district: 'Metro Pusat',
      city: 'Kota Metro',
      province: 'Lampung',
      whatsappNumber: '-',
      originSchoolName: 'SD Simulasi Xaverius',
      originSchoolNpsn: null,
      originSchoolAddress: null,
      graduationYear: '2027',
      registrationPath: 'Reguler (Simulasi)',
      academicAchievement: null,
      nonAcademicAchievement: null,
      scholarshipInfo: null,
      residenceChoice: 'Orang Tua',
      additionalNotes: null,
      currentStatus: 'Simulasi Pembayaran',
      fileReturnStatus: 'Simulasi',
      fileSubmittedDate: null,
      fileReturnedDate: null,
      fileNotes: null,
      fileReceiverName: null,
      interviewStatus: 'Simulasi',
      interviewDate: null,
      interviewTime: null,
      interviewerName: null,
      interviewNotes: null,
      initialPaymentStatus:
        sandbox.initialPaymentAmount > 0
          ? 'Sudah melakukan pembayaran awal'
          : 'Belum melakukan pembayaran awal',
      initialPaymentAmount: sandbox.initialPaymentAmount,
      initialPaymentDate: sandbox.initialPaymentAmount > 0 ? nowIso.slice(0, 10) : null,
      initialPaymentMethod: 'Simulasi',
      initialPaymentReceiptNumber: 'SIM-AWAL',
      initialPaymentProofData: null,
      initialPaymentProofName: null,
      initialPaymentVerifierName: settings?.treasurerName?.trim() || 'Bendahara Sekolah',
      createdAt: nowIso,
      updatedAt: nowIso,
      createdByName: user.fullName,
      updatedByName: user.fullName,
      parent: {
        fatherName: 'Orang Tua Simulasi',
        fatherJob: null,
        fatherEducation: null,
        fatherPhone: null,
        fatherIncome: null,
        motherName: 'Ibu Simulasi',
        motherJob: null,
        motherEducation: null,
        motherPhone: null,
        motherIncome: null,
        guardianName: null,
        guardianPhone: null,
        parentAddress: null,
      },
      documents: [],
      statusHistory: [],
      duplicateMatches: [],
      paymentRecord: sandbox.billing,
      paymentTransactions: sandbox.transactions,
      finance: simFinance,
    };
  }, [sandbox, simFinance, user.fullName, settings?.treasurerName]);

  const updateBillingField = (
    field: keyof ApplicantPaymentRecordLike,
    rawValue: string,
  ) => {
    const val = sanitizeNonNegInt(rawValue, 0);
    setSandbox((prev) => ({
      ...prev,
      billing: {
        ...prev.billing,
        [field]: field === 'sppMonths' ? Math.max(0, Math.min(36, val)) : val,
      },
    }));
  };

  const updateUniformQty = (key: UniformKey, rawValue: string) => {
    const val = Math.min(20, sanitizeNonNegInt(rawValue, 0));
    const fieldMap: Record<UniformKey, keyof ApplicantPaymentRecordLike> = {
      kaosOlahraga: 'qtyKaosOlahraga',
      seragamNasional: 'qtySeragamNasional',
      seragamPramuka: 'qtySeragamPramuka',
      seragamYayasan: 'qtySeragamYayasan',
      seragamBatik: 'qtySeragamBatik',
      seragamKhusus: 'qtySeragamKhusus',
    };
    setSandbox((prev) => ({
      ...prev,
      billing: { ...prev.billing, [fieldMap[key]]: val },
    }));
  };

  const handleSubmitSimTransaction = async (payload: SubmitTransactionPayload) => {
    const trxNo = nextSimTransactionNumber(sandbox.transactions);
    const newTx: PaymentTransactionLike = {
      id: Date.now() + Math.floor(Math.random() * 1000),
      transactionNumber: trxNo,
      amount: payload.amount,
      paymentDate: payload.paymentDate,
      paymentMethod: payload.paymentMethod,
      receiptNumber: payload.receiptNumber || `KWT-${trxNo}`,
      verifierName: settings?.treasurerName?.trim() || 'Bendahara Sekolah',
      verifierNiy:
        settings?.treasurerNiy?.trim() && settings.treasurerNiy.trim() !== '-'
          ? settings.treasurerNiy.trim()
          : null,
      allocationMode: payload.allocationMode,
      allocationCategory: payload.allocationCategory,
      allocations: payload.allocations,
      status: payload.status,
      notes: payload.notes ? `[SIMULASI] ${payload.notes}` : '[SIMULASI] Uji coba transaksi',
      isSimulation: true,
      createdAt: new Date().toISOString(),
    };
    setSandbox((prev) => ({
      ...prev,
      transactions: [newTx, ...prev.transactions],
    }));
    onToast(
      'success',
      `Transaksi Simulasi Tersimpan (${trxNo})`,
      `Nominal ${formatRupiah(payload.amount)} diuji tanpa mengubah data 15 peserta resmi.`,
    );
  };

  const handleToggleSimTxStatus = (tx: PaymentTransactionLike) => {
    const nextStatus =
      tx.status === 'TERKONFIRMASI' ? 'MENUNGGU_KONFIRMASI' : 'TERKONFIRMASI';
    setSandbox((prev) => ({
      ...prev,
      transactions: prev.transactions.map((t) =>
        t.id === tx.id ? { ...t, status: nextStatus } : t,
      ),
    }));
    onToast('info', 'Status Simulasi Diubah', `Status menjadi ${nextStatus}.`);
  };

  const handleDeleteSimTx = (tx: PaymentTransactionLike) => {
    setSandbox((prev) => ({
      ...prev,
      transactions: prev.transactions.filter((t) => t.id !== tx.id),
    }));
    onToast('info', 'Transaksi Simulasi Dihapus', '1 transaksi simulasi dihapus dari sandbox.');
  };

  const handleClearSimulationData = () => {
    const fresh = createDefaultSandboxState(feeConfig);
    setSandbox(fresh);
    try {
      window.localStorage.removeItem(SIMULATION_STORAGE_KEY);
    } catch {
      // ignore
    }
    onToast(
      'success',
      'Data Simulasi Direset',
      'Seluruh transaksi simulasi telah dihapus. Data 15 peserta resmi tetap utuh.',
    );
  };

  const runQuickScenario = (
    scenario:
      | 'SINGLE_FULL'
      | 'MULTI_COMPONENT'
      | 'PARTIAL_STEP_1'
      | 'PARTIAL_STEP_2'
      | 'UNIFORM_INDIVIDUAL'
      | 'AUTO_WATERFALL',
  ) => {
    const lineByKey = new Map(simFinance.lineItems.map((li) => [li.componentKey, li]));
    const today = new Date().toISOString().slice(0, 10);

    const recordSimTx = (
      allocations: PaymentAllocationItem[],
      amount: number,
      mode: 'MANUAL' | 'AUTO',
      notes: string,
      overrideBilling?: ApplicantPaymentRecordLike,
    ) => {
      setSandbox((prev) => {
        const trxNo = nextSimTransactionNumber(prev.transactions);
        const newTx: PaymentTransactionLike = {
          id: Date.now() + Math.floor(Math.random() * 1000),
          transactionNumber: trxNo,
          amount,
          paymentDate: today,
          paymentMethod: 'Tunai di Sekolah',
          receiptNumber: `KWT-${trxNo}`,
          verifierName: settings?.treasurerName?.trim() || 'Bendahara Sekolah',
          verifierNiy:
            settings?.treasurerNiy?.trim() && settings.treasurerNiy.trim() !== '-'
              ? settings.treasurerNiy.trim()
              : null,
          allocationMode: mode,
          allocationCategory:
            mode === 'AUTO'
              ? 'AUTO'
              : allocations.length > 1
                ? 'MULTI'
                : allocations[0]?.componentKey || 'AUTO',
          allocations,
          status: 'TERKONFIRMASI',
          notes: `[SIMULASI] ${notes}`,
          isSimulation: true,
          createdAt: new Date().toISOString(),
        };
        return {
          ...prev,
          billing: overrideBilling || prev.billing,
          transactions: [newTx, ...prev.transactions],
        };
      });
    };

    if (scenario === 'SINGLE_FULL') {
      const target = lineByKey.get('PRAKTIK_KOMPUTER');
      if (!target || target.unpaidAmount <= 0) {
        onToast(
          'warning',
          'Komponen Sudah Lunas',
          'Uang Praktik Komputer pada simulasi sudah lunas. Klik Hapus Data Simulasi untuk mengulang skenario.',
        );
        return;
      }
      recordSimTx(
        [
          {
            componentKey: 'PRAKTIK_KOMPUTER',
            componentName: target.name,
            amount: target.unpaidAmount,
          },
        ],
        target.unpaidAmount,
        'MANUAL',
        'Skenario Uji 1 Komponen Penuh (Uang Praktik Komputer)',
      );
      onToast(
        'success',
        'Uji 1 Komponen Berhasil',
        `${target.name} dibayar ${formatRupiah(target.unpaidAmount)} -> Status LUNAS.`,
      );
      return;
    }

    if (scenario === 'MULTI_COMPONENT') {
      const wanted: Array<{ key: 'BUKU_HK3P' | 'TES_PSIKOLOGI' | 'SAMPUL_RAPOR' }> = [
        { key: 'BUKU_HK3P' },
        { key: 'TES_PSIKOLOGI' },
        { key: 'SAMPUL_RAPOR' },
      ];
      const allocs: PaymentAllocationItem[] = [];
      for (const w of wanted) {
        const li = lineByKey.get(w.key);
        if (li && li.unpaidAmount > 0) {
          allocs.push({
            componentKey: w.key,
            componentName: li.name,
            amount: li.unpaidAmount,
          });
        }
      }
      if (allocs.length === 0) {
        onToast(
          'warning',
          'Komponen Multi Sudah Lunas',
          'Buku HK3P, Tes Psikologi, dan Sampul Rapor sudah lunas. Reset simulasi untuk mengulang.',
        );
        return;
      }
      const total = allocs.reduce((s, a) => s + a.amount, 0);
      recordSimTx(
        allocs,
        total,
        'MANUAL',
        `Skenario Multi Alokasi (${allocs.length} komponen sekaligus)`,
      );
      onToast(
        'success',
        'Uji Multi Komponen Berhasil',
        `${allocs.length} komponen (${formatRupiah(total)}) dibayar dalam 1 transaksi tanpa mengubah komponen lain.`,
      );
      return;
    }

    if (scenario === 'PARTIAL_STEP_1') {
      const hk3p = lineByKey.get('BUKU_HK3P');
      if (!hk3p || hk3p.unpaidAmount <= 0) {
        onToast(
          'warning',
          'Buku HK3P Sudah Lunas',
          'Reset data simulasi terlebih dahulu untuk menguji cicilan Buku HK3P.',
        );
        return;
      }
      const partAmt = Math.min(25000, Math.max(1000, Math.floor(hk3p.unpaidAmount / 2)));
      recordSimTx(
        [{ componentKey: 'BUKU_HK3P', componentName: hk3p.name, amount: partAmt }],
        partAmt,
        'MANUAL',
        'Skenario Pembayaran Sebagian Tahap 1 (Buku HK3P)',
      );
      onToast(
        'success',
        'Uji Bayar Sebagian Berhasil',
        `Buku HK3P dibayar ${formatRupiah(partAmt)} -> Sisa ${formatRupiah(hk3p.unpaidAmount - partAmt)} (BELUM LUNAS).`,
      );
      return;
    }

    if (scenario === 'PARTIAL_STEP_2') {
      const hk3p = lineByKey.get('BUKU_HK3P');
      if (!hk3p || hk3p.unpaidAmount <= 0) {
        onToast(
          'warning',
          'Tidak Ada Sisa Tagihan Buku HK3P',
          'Jalankan Tahap 1 (Uji Bayar Sebagian) terlebih dahulu atau reset simulasi.',
        );
        return;
      }
      const payAmt = hk3p.unpaidAmount;
      recordSimTx(
        [{ componentKey: 'BUKU_HK3P', componentName: hk3p.name, amount: payAmt }],
        payAmt,
        'MANUAL',
        'Skenario Pelunasan Bertahap Tahap 2 (Buku HK3P)',
      );
      onToast(
        'success',
        'Uji Pembayaran Bertahap Lunas',
        `Pelunasan Buku HK3P ${formatRupiah(payAmt)} selesai -> Sisa Rp0 (LUNAS).`,
      );
      return;
    }

    if (scenario === 'UNIFORM_INDIVIDUAL') {
      const kaos = lineByKey.get('SERAGAM_KAOS_OLAHRAGA');
      const nas = lineByKey.get('SERAGAM_NASIONAL');
      const allocs: PaymentAllocationItem[] = [];
      let nextBilling = sandbox.billing;

      if (kaos && kaos.totalBill === 0 && nas && nas.totalBill === 0) {
        nextBilling = {
          ...sandbox.billing,
          qtyKaosOlahraga: 1,
          qtySeragamNasional: 1,
        };
        const kaosTotal = sanitizeNonNegInt(nextBilling.priceKaosOlahraga, feeConfig.uniformPrices.kaosOlahraga);
        const nasTotal = sanitizeNonNegInt(nextBilling.priceSeragamNasional, feeConfig.uniformPrices.seragamNasional);
        allocs.push(
          { componentKey: 'SERAGAM_KAOS_OLAHRAGA', componentName: 'Kaos Olahraga', amount: kaosTotal },
          { componentKey: 'SERAGAM_NASIONAL', componentName: 'Setel Seragam Nasional Pa/Pi', amount: nasTotal },
        );
      } else {
        for (const li of [kaos, nas]) {
          if (li && li.unpaidAmount > 0) {
            allocs.push({
              componentKey: li.componentKey,
              componentName: li.name,
              amount: li.unpaidAmount,
            });
          }
        }
      }

      if (allocs.length === 0) {
        onToast(
          'warning',
          'Seragam Sudah Lunas',
          'Seragam terpilih sudah lunas. Tambah qty seragam lain atau reset simulasi.',
        );
        return;
      }

      const total = allocs.reduce((s, a) => s + a.amount, 0);
      recordSimTx(
        allocs,
        total,
        'MANUAL',
        'Skenario Pembayaran Komponen Seragam Individual',
        nextBilling !== sandbox.billing ? nextBilling : undefined,
      );
      onToast(
        'success',
        'Uji Pembayaran Seragam Berhasil',
        `${allocs.map((a) => a.componentName).join(' + ')} sebesar ${formatRupiah(total)} tercatat.`,
      );
      return;
    }

    if (scenario === 'AUTO_WATERFALL') {
      if (simFinance.remainingDue <= 0) {
        onToast('warning', 'Semua Tagihan Simulasi Sudah Lunas', 'Reset simulasi untuk menguji lagi.');
        return;
      }
      const amt = Math.min(500000, simFinance.remainingDue);
      recordSimTx([], amt, 'AUTO', 'Skenario Uji Otomatis (Berurutan)');
      onToast(
        'success',
        'Uji Alokasi Otomatis Berhasil',
        `Pembayaran ${formatRupiah(amt)} dialokasikan berurutan otomatis.`,
      );
    }
  };

  return (
    <div className="space-y-6">
      {/* Sandbox Warning Banner */}
      <section className="rounded-2xl border-2 border-amber-300 bg-gradient-to-r from-amber-50 via-amber-50/90 to-[#EFF6FF] p-5 shadow-xs dark:border-amber-700/70 dark:from-amber-950/40 dark:to-slate-900">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-white shadow-xs">
              <FlaskConical className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base sm:text-lg font-extrabold text-[#102A56] dark:text-white">
                  Mode Uji Coba Pembayaran (Simulasi Sandbox)
                </h3>
                <span className="rounded-md border border-amber-400 bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-900">
                  SIMULASI · AMAN
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-700 dark:text-slate-300">
                Uji pembayaran 1 komponen, multi komponen sekaligus, pembayaran sebagian/bertahap, seragam individual, alokasi otomatis, sisa tagihan, dan cetak kuitansi{' '}
                <strong className="text-amber-900 dark:text-amber-300">[SIMULASI]</strong>.
                Seluruh aksi di halaman ini <strong>tidak mengubah data 15 peserta resmi maupun database utama</strong>.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                downloadApplicantPaymentPdf(simApplicantDetail, settings, { isSimulation: true })
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-white px-3 py-2 text-xs font-semibold text-[#102A56] hover:bg-[#EFF6FF]"
            >
              <Download className="h-3.5 w-3.5 text-[#2563EB]" />
              <span>PDF Rincian [SIM]</span>
            </button>
            <button
              type="button"
              onClick={() => setPrintPreviewMode({ type: 'PAYMENT' })}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#102A56] px-3 py-2 text-xs font-semibold text-white hover:bg-[#173B7A]"
            >
              <Printer className="h-3.5 w-3.5 text-[#DBEAFE]" />
              <span>Print Rincian [SIM]</span>
            </button>
            <button
              type="button"
              onClick={() => setPrintPreviewMode({ type: 'UNIFORM' })}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-white px-3 py-2 text-xs font-semibold text-[#102A56] hover:bg-[#EFF6FF]"
            >
              <Shirt className="h-3.5 w-3.5 text-[#2563EB]" />
              <span>Print Seragam [SIM]</span>
            </button>
            <button
              type="button"
              onClick={handleClearSimulationData}
              className="inline-flex items-center gap-1.5 rounded-xl border border-red-300 bg-red-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-red-700 shadow-xs"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Hapus Data Simulasi</span>
            </button>
          </div>
        </div>
      </section>

      {/* One-Click Test Scenarios */}
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-[#102A56] dark:text-white">
              Skenario Pengujian Cepat (1 Klik)
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Jalankan skenario uji otomatis di bawah atau gunakan form D di bagian bawah untuk menguji kombinasi kustom secara manual.
            </p>
          </div>
          <span className="text-[11px] font-mono font-semibold text-slate-500">
            Transaksi Simulasi Tersimpan: {sandbox.transactions.length}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          <button
            type="button"
            onClick={() => runQuickScenario('SINGLE_FULL')}
            className="flex items-start gap-2.5 rounded-xl border border-[#DBEAFE] bg-[#F4F7FC] p-3 text-left hover:border-[#2563EB] hover:bg-[#EFF6FF] transition-colors dark:border-slate-700 dark:bg-slate-800/50"
          >
            <Play className="h-4 w-4 shrink-0 text-[#2563EB] mt-0.5" />
            <div>
              <p className="text-xs font-bold text-[#102A56] dark:text-white">
                1. Uji 1 Komponen (Lunas)
              </p>
              <p className="text-[11px] text-slate-500">
                Bayar lunas Uang Praktik Komputer tanpa menyentuh komponen lain.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => runQuickScenario('MULTI_COMPONENT')}
            className="flex items-start gap-2.5 rounded-xl border border-[#DBEAFE] bg-[#F4F7FC] p-3 text-left hover:border-[#2563EB] hover:bg-[#EFF6FF] transition-colors dark:border-slate-700 dark:bg-slate-800/50"
          >
            <Play className="h-4 w-4 shrink-0 text-[#2563EB] mt-0.5" />
            <div>
              <p className="text-xs font-bold text-[#102A56] dark:text-white">
                2. Uji Multi Komponen (3 Item)
              </p>
              <p className="text-[11px] text-slate-500">
                Bayar Buku HK3P + Tes Psikologi + Sampul Rapor sekaligus dalam 1 transaksi.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => runQuickScenario('PARTIAL_STEP_1')}
            className="flex items-start gap-2.5 rounded-xl border border-[#DBEAFE] bg-[#F4F7FC] p-3 text-left hover:border-[#2563EB] hover:bg-[#EFF6FF] transition-colors dark:border-slate-700 dark:bg-slate-800/50"
          >
            <Play className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
            <div>
              <p className="text-xs font-bold text-[#102A56] dark:text-white">
                3. Uji Bayar Sebagian (Tahap 1)
              </p>
              <p className="text-[11px] text-slate-500">
                Bayar Buku HK3P Rp25.000 dari Rp50.000 → Sisa Rp25.000 (BELUM LUNAS).
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => runQuickScenario('PARTIAL_STEP_2')}
            className="flex items-start gap-2.5 rounded-xl border border-[#DBEAFE] bg-[#F4F7FC] p-3 text-left hover:border-[#2563EB] hover:bg-[#EFF6FF] transition-colors dark:border-slate-700 dark:bg-slate-800/50"
          >
            <Play className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
            <div>
              <p className="text-xs font-bold text-[#102A56] dark:text-white">
                4. Uji Bertahap (Tahap 2 Lunas)
              </p>
              <p className="text-[11px] text-slate-500">
                Lanjutkan bayar sisa Buku HK3P Rp25.000 → Total Rp50.000 (LUNAS).
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => runQuickScenario('UNIFORM_INDIVIDUAL')}
            className="flex items-start gap-2.5 rounded-xl border border-[#DBEAFE] bg-[#F4F7FC] p-3 text-left hover:border-[#2563EB] hover:bg-[#EFF6FF] transition-colors dark:border-slate-700 dark:bg-slate-800/50"
          >
            <Play className="h-4 w-4 shrink-0 text-[#2563EB] mt-0.5" />
            <div>
              <p className="text-xs font-bold text-[#102A56] dark:text-white">
                5. Uji Pembayaran Seragam
              </p>
              <p className="text-[11px] text-slate-500">
                Bayar Kaos Olahraga &amp; Setel Seragam Nasional secara spesifik.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => runQuickScenario('AUTO_WATERFALL')}
            className="flex items-start gap-2.5 rounded-xl border border-[#DBEAFE] bg-[#F4F7FC] p-3 text-left hover:border-[#2563EB] hover:bg-[#EFF6FF] transition-colors dark:border-slate-700 dark:bg-slate-800/50"
          >
            <Play className="h-4 w-4 shrink-0 text-[#102A56] mt-0.5" />
            <div>
              <p className="text-xs font-bold text-[#102A56] dark:text-white">
                6. Uji Otomatis (Berurutan)
              </p>
              <p className="text-[11px] text-slate-500">
                Alokasikan Rp500.000 otomatis ke tunggakan paling awal secara berurutan.
              </p>
            </div>
          </button>
        </div>
      </section>

      {/* Live KPI Summary */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-[11px] font-semibold text-slate-500">Total Tagihan Simulasi</p>
          <p className="mt-1 font-mono text-base sm:text-lg font-bold text-[#102A56] dark:text-white">
            {formatRupiah(simFinance.totalBill)}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">Didik + Lainnya + Seragam</p>
        </div>
        <div className="rounded-xl border border-[#E2E8F0] bg-emerald-50/70 p-4 dark:border-emerald-900 dark:bg-emerald-950/30">
          <p className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
            Sudah Dibayar (Simulasi)
          </p>
          <p className="mt-1 font-mono text-base sm:text-lg font-bold text-emerald-700 dark:text-emerald-400">
            {formatRupiah(simFinance.totalPaid)}
          </p>
          <p className="mt-0.5 text-[11px] text-emerald-700/80">
            Status: {simFinance.billingStatus}
          </p>
        </div>
        <div className="rounded-xl border border-[#E2E8F0] bg-red-50/70 p-4 dark:border-red-900 dark:bg-red-950/30">
          <p className="text-[11px] font-semibold text-red-800 dark:text-red-300">
            Sisa Tagihan Simulasi
          </p>
          <p className="mt-1 font-mono text-base sm:text-lg font-bold text-red-700 dark:text-red-400">
            {formatRupiah(simFinance.remainingDue)}
          </p>
          <p className="mt-0.5 text-[11px] text-red-700/80">
            Menunggu konf: {formatRupiah(simFinance.totalPendingConfirmation)}
          </p>
        </div>
        <div className="rounded-xl border border-[#E2E8F0] bg-[#EFF6FF] p-4 dark:border-blue-900 dark:bg-blue-950/30">
          <p className="text-[11px] font-semibold text-[#102A56] dark:text-blue-200">
            Seragam Simulasi
          </p>
          <p className="mt-1 font-mono text-base sm:text-lg font-bold text-[#2563EB] dark:text-[#60A5FA]">
            {formatRupiah(simFinance.uniformTotal)}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
            {simFinance.uniformTotalQty} item dipilih
          </p>
        </div>
      </section>

      {/* Editable Sandbox Tagihan & Seragam */}
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
          <div>
            <h4 className="text-sm font-bold text-[#102A56] dark:text-white">
              Pengaturan Tagihan &amp; Seragam Peserta Simulasi
            </h4>
            <p className="text-xs text-slate-500">
              Ubah nominal SPP, UPP, atau jumlah beli seragam untuk menguji berbagai skenario perhitungan.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              const def = createDefaultSandboxState(feeConfig);
              setSandbox((prev) => ({ ...prev, billing: def.billing }));
              onToast('info', 'Tagihan Simulasi Direset', 'Tagihan dikembalikan ke nilai default simulasi.');
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-[#EFF6FF]"
          >
            <RotateCcw className="h-3 w-3 text-[#2563EB]" />
            <span>Reset Tagihan Default</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <div>
            <label className="block text-[11px] font-semibold mb-1">Nama Peserta Simulasi</label>
            <input
              type="text"
              value={sandbox.studentName}
              onChange={(e) => setSandbox((p) => ({ ...p, studentName: e.target.value }))}
              className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1">SPP / Bulan (Rp)</label>
            <input
              type="number"
              min={0}
              step={5000}
              value={sandbox.billing.sppMonthly ?? 0}
              onChange={(e) => updateBillingField('sppMonthly', e.target.value)}
              className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1">Jumlah Bulan SPP</label>
            <input
              type="number"
              min={0}
              max={36}
              value={sandbox.billing.sppMonths ?? 1}
              onChange={(e) => updateBillingField('sppMonths', e.target.value)}
              className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1">UPP (Rp)</label>
            <input
              type="number"
              min={0}
              step={50000}
              value={sandbox.billing.uppAmount ?? 0}
              onChange={(e) => updateBillingField('uppAmount', e.target.value)}
              className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-xs font-mono font-semibold dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
        </div>

        {/* Uniform Qty Quick Editor */}
        <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
          <p className="text-[11px] font-bold text-[#102A56] dark:text-blue-200 mb-2">
            Jumlah Pembelian Seragam Simulasi (Harga Satuan Mengikuti Kebijakan Sekolah):
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {UNIFORM_CATALOG.map((u) => {
              const li = simFinance.uniforms.find((x) => x.key === u.key);
              return (
                <div key={u.key}>
                  <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-300 truncate mb-1">
                    {u.shortName} ({formatRupiah(li?.unitPrice ?? 0)})
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={li?.qty ?? 0}
                    onChange={(e) => updateUniformQty(u.key, e.target.value)}
                    className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-mono font-bold dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Live 17-Row Component Breakdown */}
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-[#102A56] dark:text-white">
              Status Rincian Tagihan Simulasi (17 Komponen)
            </h4>
            <p className="text-xs text-slate-500">
              Diperbarui otomatis setiap kali transaksi simulasi ditambahkan atau dihapus.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-900">
            <AlertTriangle className="h-3.5 w-3.5" />
            <span>Status: {simFinance.printPaymentStatus}</span>
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#102A56] text-white">
                <th className="py-2 px-2.5 text-center font-semibold">No.</th>
                <th className="py-2 px-2.5 font-semibold">Komponen Biaya</th>
                <th className="py-2 px-2.5 font-semibold">Keterangan</th>
                <th className="py-2 px-2.5 text-right font-semibold">Total Tagihan</th>
                <th className="py-2 px-2.5 text-right font-semibold">Sudah Dibayar</th>
                <th className="py-2 px-2.5 text-right font-semibold">Belum Dibayar</th>
                <th className="py-2 px-2.5 text-center font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {simFinance.lineItems.map((li) => (
                <tr key={li.componentKey} className="hover:bg-[#DBEAFE]/15 dark:hover:bg-slate-800/30">
                  <td className="py-2 px-2.5 text-center font-mono text-slate-500">{li.no}</td>
                  <td className="py-2 px-2.5 font-semibold text-[#102A56] dark:text-slate-100">
                    {li.name}
                  </td>
                  <td className="py-2 px-2.5 text-slate-600 dark:text-slate-300">{li.detail}</td>
                  <td className="py-2 px-2.5 text-right font-mono font-bold tabular-nums">
                    {formatRupiah(li.totalBill)}
                  </td>
                  <td className="py-2 px-2.5 text-right font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatRupiah(li.paidAmount)}
                  </td>
                  <td className="py-2 px-2.5 text-right font-mono font-bold tabular-nums text-red-700 dark:text-red-400">
                    {formatRupiah(li.unpaidAmount)}
                  </td>
                  <td className="py-2 px-2.5 text-center whitespace-nowrap">
                    <span
                      className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-bold ${
                        li.status === 'LUNAS'
                          ? 'bg-emerald-100 text-emerald-800'
                          : li.status === 'BELUM LUNAS'
                            ? 'bg-amber-100 text-amber-800'
                            : li.status === 'TIDAK ADA TAGIHAN'
                              ? 'bg-slate-100 text-slate-500'
                              : 'bg-red-100 text-red-700'
                      }`}
                    >
                      {li.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Interactive Multi-Allocation Form & History (Simulation Mode) */}
      <div className="bg-white rounded-2xl dark:bg-slate-900">
        <TransactionAllocationForm
          lineItems={simFinance.lineItems}
          transactions={sandbox.transactions}
          initialPaidConfirmed={simFinance.initialPaidConfirmed}
          transactionsPaidConfirmed={simFinance.transactionsPaidConfirmed}
          canEdit={true}
          saving={false}
          isSimulation={true}
          treasurerName={settings?.treasurerName}
          onSubmitTransaction={handleSubmitSimTransaction}
          onPrintReceipt={(tx) => setPrintPreviewMode({ type: 'RECEIPT', tx })}
          onDownloadReceiptPdf={(tx) =>
            downloadPaymentReceiptPdf(simApplicantDetail, settings, tx, { isSimulation: true })
          }
          onToggleTxStatus={handleToggleSimTxStatus}
          onDeleteTx={handleDeleteSimTx}
          onWarningToast={(title, desc) => onToast('warning', title, desc)}
        />
      </div>

      <PrintPreviewModal
        open={printPreviewMode !== null}
        title={
          printPreviewMode?.type === 'UNIFORM'
            ? `[SIMULASI] Cetak Seragam — ${sandbox.studentName}`
            : printPreviewMode?.type === 'RECEIPT'
              ? `[SIMULASI] Cetak Kuitansi — ${sandbox.studentName}`
              : `[SIMULASI] Cetak Rincian Biaya — ${sandbox.studentName}`
        }
        subtitle={`${sandbox.regNumber} · MODE UJI COBA / SIMULASI`}
        html={
          printPreviewMode?.type === 'UNIFORM'
            ? buildApplicantUniformPrintHtml(simApplicantDetail, settings, { isSimulation: true })
            : printPreviewMode?.type === 'RECEIPT'
              ? buildPaymentReceiptPrintHtml(
                  simApplicantDetail,
                  settings,
                  printPreviewMode.tx,
                  { isSimulation: true },
                )
              : buildApplicantPaymentPrintHtml(simApplicantDetail, settings, { isSimulation: true })
        }
        onClose={() => setPrintPreviewMode(null)}
        onDownloadPdf={() =>
          printPreviewMode?.type === 'UNIFORM'
            ? downloadApplicantUniformPdf(simApplicantDetail, settings, { isSimulation: true })
            : printPreviewMode?.type === 'RECEIPT'
              ? downloadPaymentReceiptPdf(
                  simApplicantDetail,
                  settings,
                  printPreviewMode.tx,
                  { isSimulation: true },
                )
              : downloadApplicantPaymentPdf(simApplicantDetail, settings, { isSimulation: true })
        }
        onPrintError={(msg) => onToast('error', 'Gagal Mencetak Dokumen', msg)}
      />
    </div>
  );
};
