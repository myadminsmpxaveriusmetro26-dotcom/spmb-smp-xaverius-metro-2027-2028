import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  FileText,
  Layers,
  ListChecks,
  Plus,
  Printer,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  formatRupiah,
  type FinanceLineItem,
  type PaymentAllocationItem,
  type PaymentComponentKey,
  type PaymentTransactionLike,
} from '../lib/api.ts';
import {
  formatTransactionAllocationSummary,
  PAYMENT_COMPONENT_CATALOG,
  resolveTransactionAllocations,
  sanitizeNonNegInt,
  type PaymentAllocationCategory,
} from '../lib/finance.ts';

export const PAYMENT_METHODS = [
  'Tunai di Sekolah',
  'Transfer Bank',
  'QRIS',
  'Virtual Account',
  'Lainnya',
];

export interface SubmitTransactionPayload {
  amount: number;
  paymentDate: string;
  paymentMethod: string;
  receiptNumber: string | null;
  status: 'TERKONFIRMASI' | 'MENUNGGU_KONFIRMASI';
  allocationMode: 'AUTO' | 'MANUAL';
  allocationCategory: PaymentAllocationCategory;
  allocations: PaymentAllocationItem[];
  notes: string | null;
  proofData: string | null;
  proofName: string | null;
}

interface AllocationRowDraft {
  componentKey: PaymentComponentKey;
  amountStr: string;
}

interface TransactionAllocationFormProps {
  lineItems: FinanceLineItem[];
  transactions: PaymentTransactionLike[];
  initialPaidConfirmed: number;
  transactionsPaidConfirmed: number;
  canEdit: boolean;
  saving: boolean;
  isSimulation?: boolean;
  hasUnsavedBillingChanges?: boolean;
  treasurerName?: string;
  onSubmitTransaction: (payload: SubmitTransactionPayload) => Promise<void>;
  onPrintReceipt: (tx: PaymentTransactionLike) => void;
  onDownloadReceiptPdf: (tx: PaymentTransactionLike) => void;
  onToggleTxStatus?: (tx: PaymentTransactionLike) => void;
  onDeleteTx?: (tx: PaymentTransactionLike) => void;
  onWarningToast: (title: string, description?: string) => void;
}

function statusBadgeClasses(status: string): string {
  if (status === 'LUNAS') {
    return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300';
  }
  if (status === 'BELUM LUNAS') {
    return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300';
  }
  if (status === 'TIDAK ADA TAGIHAN') {
    return 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400';
  }
  return 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300';
}

export const TransactionAllocationForm: React.FC<TransactionAllocationFormProps> = ({
  lineItems,
  transactions,
  initialPaidConfirmed,
  transactionsPaidConfirmed,
  canEdit,
  saving,
  isSimulation = false,
  hasUnsavedBillingChanges = false,
  treasurerName,
  onSubmitTransaction,
  onPrintReceipt,
  onDownloadReceiptPdf,
  onToggleTxStatus,
  onDeleteTx,
  onWarningToast,
}) => {
  const [allocationMode, setAllocationMode] = useState<'MANUAL' | 'AUTO'>('MANUAL');
  const [selectedComponentKey, setSelectedComponentKey] =
    useState<PaymentComponentKey>('BUKU_HK3P');
  const [allocationRows, setAllocationRows] = useState<AllocationRowDraft[]>([]);
  const [autoSyncAmount, setAutoSyncAmount] = useState(true);

  const [txAmount, setTxAmount] = useState('');
  const [txDate, setTxDate] = useState(new Date().toISOString().slice(0, 10));
  const [txMethod, setTxMethod] = useState('Tunai di Sekolah');
  const [txReceiptNumber, setTxReceiptNumber] = useState('');
  const [txStatus, setTxStatus] = useState<'TERKONFIRMASI' | 'MENUNGGU_KONFIRMASI'>(
    'TERKONFIRMASI',
  );
  const [txNotes, setTxNotes] = useState('');
  const [txProofData, setTxProofData] = useState<string | null>(null);
  const [txProofName, setTxProofName] = useState<string | null>(null);

  const lineItemMap = useMemo(
    () => new Map(lineItems.map((li) => [li.componentKey, li])),
    [lineItems],
  );

  // Choose first unpaid component cleanly when lineItems change and selected key is already in rows
  const selectedLineItem = lineItemMap.get(selectedComponentKey) || lineItems[0];

  const selectedKeysSet = useMemo(
    () => new Set(allocationRows.map((r) => r.componentKey)),
    [allocationRows],
  );

  const availableComponents = useMemo(
    () =>
      PAYMENT_COMPONENT_CATALOG.filter((cat) => !selectedKeysSet.has(cat.key)),
    [selectedKeysSet],
  );

  useEffect(() => {
    if (selectedKeysSet.has(selectedComponentKey) && availableComponents.length > 0) {
      const firstUnpaid = availableComponents.find((c) => {
        const li = lineItemMap.get(c.key);
        return li && li.unpaidAmount > 0;
      });
      setSelectedComponentKey((firstUnpaid || availableComponents[0]).key);
    }
  }, [selectedKeysSet, selectedComponentKey, availableComponents, lineItemMap]);

  const totalAllocated = useMemo(
    () => allocationRows.reduce((sum, r) => sum + sanitizeNonNegInt(r.amountStr, 0), 0),
    [allocationRows],
  );

  useEffect(() => {
    if (allocationMode === 'MANUAL' && autoSyncAmount) {
      setTxAmount(totalAllocated > 0 ? String(totalAllocated) : '');
    }
  }, [allocationMode, autoSyncAmount, totalAllocated]);

  const parsedTxAmount = sanitizeNonNegInt(txAmount, 0);
  const allocationDiff = parsedTxAmount - totalAllocated;

  const manualValidationIssues = useMemo(() => {
    if (allocationMode !== 'MANUAL') return [];
    const issues: string[] = [];
    if (allocationRows.length === 0) {
      issues.push('Tambahkan minimal 1 komponen biaya ke tabel alokasi.');
    }
    for (const row of allocationRows) {
      const li = lineItemMap.get(row.componentKey);
      const amt = sanitizeNonNegInt(row.amountStr, 0);
      const label = li?.name || row.componentKey;
      if (!li || li.totalBill <= 0) {
        issues.push(`${label} belum memiliki tagihan (Rp0).`);
      } else if (li.unpaidAmount <= 0) {
        issues.push(`${label} sudah berstatus LUNAS.`);
      } else if (amt <= 0) {
        issues.push(`Isi nominal pembayaran lebih dari Rp0 untuk ${label}.`);
      } else if (amt > li.unpaidAmount) {
        issues.push(
          `Nominal ${label} (${formatRupiah(amt)}) melebihi sisa tagihan (${formatRupiah(li.unpaidAmount)}).`,
        );
      }
    }
    if (allocationRows.length > 0 && parsedTxAmount <= 0) {
      issues.push('Nominal total pembayaran harus lebih dari Rp0.');
    } else if (allocationRows.length > 0 && parsedTxAmount !== totalAllocated) {
      issues.push(
        `Total alokasi (${formatRupiah(totalAllocated)}) harus sama persis dengan nominal pembayaran (${formatRupiah(parsedTxAmount)}).`,
      );
    }
    return issues;
  }, [allocationMode, allocationRows, lineItemMap, parsedTxAmount, totalAllocated]);

  const autoPreviewAllocations = useMemo(() => {
    if (allocationMode !== 'AUTO' || parsedTxAmount <= 0) return [];
    let pool = parsedTxAmount;
    const result: Array<{ name: string; take: number; remainingAfter: number }> = [];
    for (const li of lineItems) {
      if (pool <= 0) break;
      if (li.unpaidAmount <= 0) continue;
      const take = Math.min(li.unpaidAmount, pool);
      result.push({
        name: li.name,
        take,
        remainingAfter: Math.max(0, li.unpaidAmount - take),
      });
      pool -= take;
    }
    return result;
  }, [allocationMode, parsedTxAmount, lineItems]);

  const handleAddComponentRow = (keyToAdd: PaymentComponentKey = selectedComponentKey) => {
    if (selectedKeysSet.has(keyToAdd)) {
      onWarningToast(
        'Komponen Sudah Dipilih',
        'Komponen biaya yang sama tidak boleh muncul dua kali dalam satu transaksi.',
      );
      return;
    }
    const li = lineItemMap.get(keyToAdd);
    if (!li || li.totalBill <= 0) {
      onWarningToast(
        'Komponen Belum Memiliki Tagihan',
        `${li?.name || keyToAdd} saat ini memiliki tagihan Rp0. Atur nominal tagihan atau jumlah beli seragam pada bagian A/B/C terlebih dahulu.`,
      );
      return;
    }
    if (li.unpaidAmount <= 0) {
      onWarningToast(
        'Komponen Sudah Lunas',
        `${li.name} sudah dibayar penuh (sisa tagihan Rp0).`,
      );
      return;
    }
    const defaultAmt =
      !autoSyncAmount && allocationDiff > 0
        ? Math.min(li.unpaidAmount, allocationDiff)
        : li.unpaidAmount;
    setAllocationRows((prev) => [
      ...prev,
      { componentKey: keyToAdd, amountStr: String(defaultAmt) },
    ]);
  };

  const handleAddAllUnpaid = () => {
    const unpaidToAdd = lineItems.filter(
      (li) => li.unpaidAmount > 0 && !selectedKeysSet.has(li.componentKey),
    );
    if (unpaidToAdd.length === 0) {
      onWarningToast('Semua Tunggakan Sudah Masuk', 'Tidak ada komponen tunggakan tambahan.');
      return;
    }
    setAllocationRows((prev) => [
      ...prev,
      ...unpaidToAdd.map((li) => ({
        componentKey: li.componentKey,
        amountStr: String(li.unpaidAmount),
      })),
    ]);
  };

  const handleRemoveRow = (key: PaymentComponentKey) => {
    setAllocationRows((prev) => prev.filter((r) => r.componentKey !== key));
  };

  const handleUpdateRowAmount = (key: PaymentComponentKey, nextVal: string) => {
    setAllocationRows((prev) =>
      prev.map((r) => (r.componentKey === key ? { ...r, amountStr: nextVal } : r)),
    );
  };

  const handleTxProofUpload = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      onWarningToast('File Terlalu Besar', 'Maksimal ukuran bukti pembayaran 4 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setTxProofData(reader.result);
        setTxProofName(file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parsedTxAmount <= 0) {
      onWarningToast('Nominal Tidak Valid', 'Masukkan nominal pembayaran lebih dari Rp0.');
      return;
    }

    if (allocationMode === 'MANUAL') {
      if (manualValidationIssues.length > 0) {
        onWarningToast('Validasi Alokasi Komponen', manualValidationIssues[0]);
        return;
      }
      const allocations: PaymentAllocationItem[] = allocationRows.map((r) => {
        const li = lineItemMap.get(r.componentKey);
        return {
          componentKey: r.componentKey,
          componentName: li?.name || r.componentKey,
          amount: sanitizeNonNegInt(r.amountStr, 0),
        };
      });
      await onSubmitTransaction({
        amount: parsedTxAmount,
        paymentDate: txDate,
        paymentMethod: txMethod,
        receiptNumber: txReceiptNumber.trim() || null,
        status: txStatus,
        allocationMode: 'MANUAL',
        allocationCategory:
          allocations.length > 1 ? 'MULTI' : allocations[0].componentKey,
        allocations,
        notes: txNotes.trim() || null,
        proofData: txProofData,
        proofName: txProofName,
      });
    } else {
      await onSubmitTransaction({
        amount: parsedTxAmount,
        paymentDate: txDate,
        paymentMethod: txMethod,
        receiptNumber: txReceiptNumber.trim() || null,
        status: txStatus,
        allocationMode: 'AUTO',
        allocationCategory: 'AUTO',
        allocations: [],
        notes: txNotes.trim() || null,
        proofData: txProofData,
        proofName: txProofName,
      });
    }

    setAllocationRows([]);
    setAutoSyncAmount(true);
    setTxAmount('');
    setTxReceiptNumber('');
    setTxNotes('');
    setTxProofData(null);
    setTxProofName(null);
  };

  return (
    <section className="rounded-2xl border border-[#E2E8F0] p-4 sm:p-5 space-y-4 dark:border-slate-800">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <CreditCard className="h-4 w-4 text-[#2563EB]" />
          <div>
            <h4 className="text-sm font-bold text-[#102A56] dark:text-white">
              {isSimulation
                ? 'D. Simulasi Pencatatan Transaksi Pembayaran (Uji Coba)'
                : 'D. Catatan Transaksi Pembayaran / Cicilan'}
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Pembayaran awal terkonfirmasi ({formatRupiah(initialPaidConfirmed)}) + transaksi cicilan terkonfirmasi ({formatRupiah(transactionsPaidConfirmed)}).
            </p>
          </div>
        </div>
        {isSimulation && (
          <span className="inline-flex items-center rounded-md border border-amber-300 bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-900">
            DATA SIMULASI · TIDAK MENGUBAH DATA ASLI
          </span>
        )}
      </div>

      {hasUnsavedBillingChanges && (
        <div className="no-print flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
          <span>
            Ada perubahan pada rincian biaya / jumlah beli seragam (Bagian A/B/C) yang belum disimpan ke database. Klik tombol <strong>Simpan Rincian Biaya &amp; Seragam</strong> terlebih dahulu sebelum mencatat transaksi.
          </span>
        </div>
      )}

      {canEdit && (
        <form
          onSubmit={handleSubmit}
          className="no-print rounded-xl border border-[#DBEAFE] bg-[#F4F7FC] p-4 space-y-4 dark:border-slate-800 dark:bg-slate-800/40"
        >
          {/* Method Toggle */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-bold text-[#102A56] dark:text-[#93C5FD]">
                Catat Pembayaran Baru / Multi Alokasi Komponen
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Pilih satu atau beberapa komponen sekaligus, atau gunakan alokasi otomatis berurutan.
              </p>
            </div>

            <div className="inline-flex rounded-xl border border-[#BFDBFE] bg-white p-1 dark:border-slate-700 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => {
                  setAllocationMode('MANUAL');
                  setAutoSyncAmount(true);
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  allocationMode === 'MANUAL'
                    ? 'bg-[#102A56] text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <ListChecks className="h-3.5 w-3.5" />
                <span>Pilih Komponen Manual</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAllocationMode('AUTO');
                  setAutoSyncAmount(false);
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  allocationMode === 'AUTO'
                    ? 'bg-[#102A56] text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                <span>Otomatis (Berurutan)</span>
              </button>
            </div>
          </div>

          {/* MANUAL: Full 17-Component Dropdown + Live Info + Multi-Allocation Table */}
          {allocationMode === 'MANUAL' && (
            <div className="space-y-3 rounded-xl border border-[#BFDBFE] bg-white p-3.5 dark:border-slate-700 dark:bg-slate-900">
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 lg:items-end">
                <div className="lg:col-span-7">
                  <label className="block text-[11px] font-bold text-[#102A56] dark:text-blue-200 mb-1">
                    Alokasi Komponen (17 Komponen Biaya Pendidikan, Dana Siswa &amp; Seragam)
                  </label>
                  <select
                    value={selectedComponentKey}
                    onChange={(e) =>
                      setSelectedComponentKey(e.target.value as PaymentComponentKey)
                    }
                    className="w-full rounded-xl border border-[#CBD5E1] bg-slate-50 px-3 py-2 text-xs font-semibold text-[#102A56] focus:border-[#2563EB] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    <optgroup label="A. RINCIAN BIAYA PENDIDIKAN (SPP, KOMPUTER & UPP)">
                      {PAYMENT_COMPONENT_CATALOG.filter((c) => c.section === 'A').map((c) => {
                        const li = lineItemMap.get(c.key);
                        const added = selectedKeysSet.has(c.key);
                        return (
                          <option key={c.key} value={c.key} disabled={added}>
                            {c.no}. {c.name} — Sisa: {formatRupiah(li?.unpaidAmount ?? 0)}
                            {added ? ' (Sudah di tabel)' : li?.status === 'LUNAS' ? ' (LUNAS)' : ''}
                          </option>
                        );
                      })}
                    </optgroup>
                    <optgroup label="B. DANA SISWA">
                      {PAYMENT_COMPONENT_CATALOG.filter((c) => c.section === 'B').map((c) => {
                        const li = lineItemMap.get(c.key);
                        const added = selectedKeysSet.has(c.key);
                        return (
                          <option key={c.key} value={c.key} disabled={added}>
                            {c.no}. {c.name} — Sisa: {formatRupiah(li?.unpaidAmount ?? 0)}
                            {added ? ' (Sudah di tabel)' : li?.status === 'LUNAS' ? ' (LUNAS)' : ''}
                          </option>
                        );
                      })}
                    </optgroup>
                    <optgroup label="C. PEMBELIAN SERAGAM SEKOLAH">
                      {PAYMENT_COMPONENT_CATALOG.filter((c) => c.section === 'C').map((c) => {
                        const li = lineItemMap.get(c.key);
                        const added = selectedKeysSet.has(c.key);
                        return (
                          <option key={c.key} value={c.key} disabled={added}>
                            {c.no}. {c.name} ({li?.detail || '0 pcs'}) — Sisa:{' '}
                            {formatRupiah(li?.unpaidAmount ?? 0)}
                            {added ? ' (Sudah di tabel)' : li?.status === 'LUNAS' ? ' (LUNAS)' : ''}
                          </option>
                        );
                      })}
                    </optgroup>
                  </select>
                </div>

                <div className="flex flex-wrap gap-2 lg:col-span-5 lg:justify-end">
                  <button
                    type="button"
                    onClick={() => handleAddComponentRow(selectedComponentKey)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#2563EB] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] shadow-xs"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>+ Tambah Komponen</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleAddAllUnpaid}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-xs font-semibold text-[#102A56] hover:bg-[#DBEAFE] dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-200"
                  >
                    <span>+ Semua Tunggakan</span>
                  </button>
                </div>
              </div>

              {/* Automatic Selected Component Info Card */}
              {selectedLineItem && (
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 dark:border-slate-800 dark:bg-slate-800/50">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <div>
                      <span className="text-[11px] font-extrabold uppercase tracking-wide text-[#102A56] dark:text-blue-200">
                        {selectedLineItem.name}
                      </span>
                      <span className="ml-2 text-[11px] text-slate-500">
                        ({selectedLineItem.detail})
                      </span>
                    </div>
                    <span
                      className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-bold ${statusBadgeClasses(selectedLineItem.status)}`}
                    >
                      {selectedLineItem.status}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div className="rounded-lg bg-white px-2.5 py-1.5 border border-slate-200 dark:bg-slate-900 dark:border-slate-700">
                      <span className="block text-[10px] text-slate-500">Total Tagihan</span>
                      <span className="font-mono font-bold text-[#102A56] dark:text-white">
                        {formatRupiah(selectedLineItem.totalBill)}
                      </span>
                    </div>
                    <div className="rounded-lg bg-white px-2.5 py-1.5 border border-slate-200 dark:bg-slate-900 dark:border-slate-700">
                      <span className="block text-[10px] text-slate-500">Sudah Dibayar</span>
                      <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                        {formatRupiah(selectedLineItem.paidAmount)}
                      </span>
                    </div>
                    <div className="rounded-lg bg-white px-2.5 py-1.5 border border-slate-200 dark:bg-slate-900 dark:border-slate-700">
                      <span className="block text-[10px] text-slate-500">Sisa Tagihan</span>
                      <span className="font-mono font-bold text-red-700 dark:text-red-400">
                        {formatRupiah(selectedLineItem.unpaidAmount)}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Multi-Allocation Table */}
              {allocationRows.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-slate-50/70 p-4 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-800/30">
                  Pilih komponen pada dropdown di atas lalu klik <strong>+ Tambah Komponen</strong> untuk mengalokasikan pembayaran (bisa 1 komponen atau beberapa komponen sekaligus).
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-[#102A56] text-white">
                        <th className="py-2 px-3 font-semibold">Komponen Biaya</th>
                        <th className="py-2 px-2.5 text-right font-semibold">Total Tagihan</th>
                        <th className="py-2 px-2.5 text-right font-semibold">Sudah Dibayar</th>
                        <th className="py-2 px-2.5 text-right font-semibold">Sisa Tagihan</th>
                        <th className="py-2 px-2.5 font-semibold">Nominal Dibayarkan (Rp)</th>
                        <th className="py-2 px-2.5 text-center font-semibold">Status Setelah Bayar</th>
                        <th className="py-2 px-2.5 text-right font-semibold">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {allocationRows.map((row) => {
                        const li = lineItemMap.get(row.componentKey);
                        const payAmt = sanitizeNonNegInt(row.amountStr, 0);
                        const unpaid = li?.unpaidAmount ?? 0;
                        const exceeds = payAmt > unpaid;
                        const willBePaidOff = unpaid > 0 && payAmt === unpaid;
                        const projectedStatus = exceeds
                          ? 'MELEBIHI SISA'
                          : willBePaidOff
                            ? 'LUNAS'
                            : payAmt > 0
                              ? 'BELUM LUNAS'
                              : 'BELUM DIISI';
                        return (
                          <tr
                            key={row.componentKey}
                            className="hover:bg-[#DBEAFE]/15 dark:hover:bg-slate-800/30"
                          >
                            <td className="py-2 px-3">
                              <p className="font-semibold text-[#102A56] dark:text-white">
                                {li?.name || row.componentKey}
                              </p>
                              <p className="text-[10px] text-slate-500">{li?.detail}</p>
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                              {formatRupiah(li?.totalBill ?? 0)}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                              {formatRupiah(li?.paidAmount ?? 0)}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono font-bold tabular-nums text-red-700 dark:text-red-400">
                              {formatRupiah(unpaid)}
                            </td>
                            <td className="py-2 px-2.5">
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="number"
                                  min={0}
                                  max={unpaid > 0 ? unpaid : undefined}
                                  step={1}
                                  value={row.amountStr}
                                  onChange={(e) =>
                                    handleUpdateRowAmount(row.componentKey, e.target.value)
                                  }
                                  aria-label={`Nominal ${li?.name || row.componentKey}`}
                                  className={`w-32 rounded-lg border px-2.5 py-1.5 text-xs font-mono font-bold focus:outline-none ${
                                    exceeds
                                      ? 'border-red-400 bg-red-50 text-red-800'
                                      : 'border-[#CBD5E1] bg-white text-[#102A56] focus:border-[#2563EB] dark:border-slate-700 dark:bg-slate-900 dark:text-white'
                                  }`}
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUpdateRowAmount(row.componentKey, String(unpaid))
                                  }
                                  className="rounded-md bg-[#EFF6FF] px-2 py-1 text-[10px] font-semibold text-[#2563EB] hover:bg-[#DBEAFE]"
                                  title="Isi penuh sisa tagihan"
                                >
                                  Penuh
                                </button>
                              </div>
                            </td>
                            <td className="py-2 px-2.5 text-center">
                              <span
                                className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-bold ${
                                  exceeds
                                    ? 'bg-red-100 text-red-800'
                                    : projectedStatus === 'LUNAS'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : projectedStatus === 'BELUM LUNAS'
                                        ? 'bg-amber-100 text-amber-800'
                                        : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {projectedStatus}
                              </span>
                            </td>
                            <td className="py-2 px-2.5 text-right">
                              <button
                                type="button"
                                onClick={() => handleRemoveRow(row.componentKey)}
                                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-red-600 hover:bg-red-50"
                                title="Hapus komponen dari transaksi ini"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>Hapus</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                      <tr className="bg-[#EFF6FF] font-bold text-[#102A56] dark:bg-blue-950/40 dark:text-blue-200">
                        <td colSpan={4} className="py-2.5 px-3">
                          TOTAL ALOKASI ({allocationRows.length} KOMPONEN)
                        </td>
                        <td className="py-2.5 px-2.5 font-mono text-sm tabular-nums">
                          {formatRupiah(totalAllocated)}
                        </td>
                        <td colSpan={2} className="py-2.5 px-2.5 text-right text-[11px]">
                          {allocationDiff === 0 && totalAllocated > 0 ? (
                            <span className="text-emerald-700 font-bold">✓ Sesuai Total Bayar</span>
                          ) : allocationRows.length > 0 ? (
                            <span className="text-red-700 font-bold">
                              Selisih: {formatRupiah(Math.abs(allocationDiff))}
                            </span>
                          ) : null}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}

              {/* Validation Alert Banner */}
              {allocationRows.length > 0 && manualValidationIssues.length > 0 && (
                <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
                  <div className="space-y-0.5">
                    {manualValidationIssues.map((msg, i) => (
                      <p key={i}>{msg}</p>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* AUTO: Live Sequential Waterfall Preview */}
          {allocationMode === 'AUTO' && autoPreviewAllocations.length > 0 && (
            <div className="rounded-xl border border-[#BFDBFE] bg-white p-3 text-xs dark:border-slate-700 dark:bg-slate-900">
              <p className="font-bold text-[#102A56] dark:text-blue-200 mb-1.5">
                Simulasi Distribusi Otomatis (Berurutan) untuk {formatRupiah(parsedTxAmount)}:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {autoPreviewAllocations.map((a) => (
                  <span
                    key={a.name}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#DBEAFE] bg-[#EFF6FF] px-2 py-1 text-[11px] font-semibold text-[#102A56]"
                  >
                    <span>{a.name}:</span>
                    <span className="font-mono text-[#2563EB]">{formatRupiah(a.take)}</span>
                    <span className="text-[10px] text-slate-500">
                      (sisa {formatRupiah(a.remainingAfter)})
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Transaction Metadata Row */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <div className="lg:col-span-2">
              <div className="flex items-center justify-between mb-1">
                <label className="block text-[11px] font-semibold">
                  Total Pembayaran Diterima (Rp)
                </label>
                {allocationMode === 'MANUAL' && totalAllocated > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setAutoSyncAmount(true);
                      setTxAmount(String(totalAllocated));
                    }}
                    className="text-[10px] font-bold text-[#2563EB] hover:underline"
                  >
                    Samakan Alokasi ({formatRupiah(totalAllocated)})
                  </button>
                )}
              </div>
              <input
                type="number"
                min={1}
                step={1}
                required
                value={txAmount}
                onChange={(e) => {
                  setAutoSyncAmount(false);
                  setTxAmount(e.target.value);
                }}
                placeholder="500000"
                className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-mono font-bold text-[#102A56] dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1">Tanggal Bayar</label>
              <input
                type="date"
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1">Metode</label>
              <select
                value={txMethod}
                onChange={(e) => setTxMethod(e.target.value)}
                className="w-full rounded-xl border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1">No. Kuitansi / Ref</label>
              <input
                type="text"
                value={txReceiptNumber}
                onChange={(e) => setTxReceiptNumber(e.target.value)}
                placeholder="Opsional"
                className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1">Status</label>
              <select
                value={txStatus}
                onChange={(e) =>
                  setTxStatus(e.target.value as 'TERKONFIRMASI' | 'MENUNGGU_KONFIRMASI')
                }
                className="w-full rounded-xl border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="TERKONFIRMASI">Terkonfirmasi</option>
                <option value="MENUNGGU_KONFIRMASI">Menunggu Konfirmasi</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-center">
            <div className="sm:col-span-6">
              <label className="block text-[11px] font-semibold mb-1">Keterangan Pembayaran</label>
              <input
                type="text"
                value={txNotes}
                onChange={(e) => setTxNotes(e.target.value)}
                placeholder="Contoh: Pembayaran Buku HK3P, Tes Psikologi & Sampul Rapor..."
                className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
            <div className="sm:col-span-6 flex flex-wrap items-center justify-between gap-2 sm:pt-4">
              {!isSimulation ? (
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-[11px] font-semibold text-[#102A56] hover:bg-[#EFF6FF] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                  <Upload className="h-3.5 w-3.5 text-[#2563EB]" />
                  <span>{txProofName ? `Bukti: ${txProofName}` : 'Unggah Bukti Bayar'}</span>
                  <input
                    type="file"
                    accept="image/*,.pdf"
                    className="hidden"
                    onChange={(e) => handleTxProofUpload(e.target.files?.[0])}
                  />
                </label>
              ) : (
                <span className="text-[11px] font-semibold text-amber-800">
                  Mode Simulasi · Transaksi berlabel [SIMULASI]
                </span>
              )}

              <button
                type="submit"
                disabled={
                  saving ||
                  (allocationMode === 'MANUAL' && manualValidationIssues.length > 0) ||
                  parsedTxAmount <= 0
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2 text-xs font-bold text-white hover:opacity-95 disabled:opacity-50 shadow-xs"
              >
                <Plus className="h-3.5 w-3.5 text-[#DBEAFE]" />
                <span>
                  {saving
                    ? 'Menyimpan...'
                    : isSimulation
                      ? 'Simpan Pembayaran Simulasi'
                      : 'Simpan Pembayaran'}
                </span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Transaction History Table */}
      <div className="overflow-x-auto">
        {transactions.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-500">
            {isSimulation
              ? 'Belum ada transaksi simulasi. Tambahkan transaksi di atas atau pilih skenario uji coba.'
              : 'Belum ada catatan angsuran/pembayaran tambahan.'}
          </p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E2E8F0] text-slate-500 dark:border-slate-800">
                <th className="py-2 pr-2">No. Transaksi</th>
                <th className="py-2 px-2">Tanggal</th>
                <th className="py-2 px-2">Total Bayar</th>
                <th className="py-2 px-2">Alokasi Komponen</th>
                <th className="py-2 px-2">Metode &amp; Keterangan</th>
                <th className="py-2 px-2">Status</th>
                <th className="no-print py-2 pl-2 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {transactions.map((tx) => {
                const trxNo =
                  tx.transactionNumber ||
                  (tx.id ? `TRX-${String(tx.id).padStart(4, '0')}` : '-');
                const allocs = resolveTransactionAllocations(tx);
                return (
                  <tr key={tx.id || trxNo}>
                    <td className="py-2.5 pr-2 font-mono text-[11px] font-bold text-[#102A56] dark:text-blue-200 whitespace-nowrap">
                      {trxNo}
                      {tx.isSimulation && (
                        <span className="ml-1.5 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-800">
                          SIMULASI
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 font-mono whitespace-nowrap">{tx.paymentDate}</td>
                    <td className="py-2.5 px-2 font-mono font-bold text-[#102A56] dark:text-white whitespace-nowrap">
                      {formatRupiah(tx.amount)}
                    </td>
                    <td className="py-2.5 px-2 min-w-[210px]">
                      {allocs.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {allocs.map((a) => (
                            <span
                              key={a.componentKey}
                              className="inline-flex items-center gap-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-1.5 py-0.5 text-[10px] font-semibold text-[#102A56] dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-200"
                            >
                              <span>{a.componentName}:</span>
                              <span className="font-mono text-[#2563EB] dark:text-blue-300">
                                {formatRupiah(a.amount)}
                              </span>
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="inline-block rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          {formatTransactionAllocationSummary(tx)}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-slate-600 dark:text-slate-300">
                      <p className="font-medium">
                        {tx.paymentMethod}
                        {tx.receiptNumber ? ` · Ref: ${tx.receiptNumber}` : ''}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {tx.notes || '-'}
                        {(() => {
                          const raw = tx.verifierName?.trim();
                          const display =
                            raw && !/thomas\s*anggian/i.test(raw)
                              ? raw
                              : treasurerName?.trim() || '';
                          return display ? ` · Petugas: ${display}` : '';
                        })()}
                      </p>
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                          tx.status === 'TERKONFIRMASI'
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                        }`}
                      >
                        {tx.status === 'TERKONFIRMASI' ? 'Terkonfirmasi' : 'Menunggu Konfirmasi'}
                      </span>
                    </td>
                    <td className="no-print py-2.5 pl-2 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onPrintReceipt(tx)}
                          title="Pratinjau & Print Kuitansi Transaksi Ini"
                          className="rounded-lg p-1.5 text-[#102A56] hover:bg-[#DBEAFE]/60 dark:text-blue-200"
                        >
                          <Printer className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDownloadReceiptPdf(tx)}
                          title="Unduh Kuitansi PDF Transaksi Ini"
                          className="rounded-lg p-1.5 text-[#2563EB] hover:bg-[#DBEAFE]/60"
                        >
                          <FileText className="h-3.5 w-3.5" />
                        </button>
                        {canEdit && onToggleTxStatus && (
                          <button
                            type="button"
                            onClick={() => onToggleTxStatus(tx)}
                            title="Ubah Status Konfirmasi"
                            className="rounded-lg p-1.5 text-emerald-700 hover:bg-emerald-50"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {canEdit && onDeleteTx && (
                          <button
                            type="button"
                            onClick={() => onDeleteTx(tx)}
                            title="Hapus Catatan Transaksi"
                            className="rounded-lg p-1.5 text-red-600 hover:bg-red-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
};
