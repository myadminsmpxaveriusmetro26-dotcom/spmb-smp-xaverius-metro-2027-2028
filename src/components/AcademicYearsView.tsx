import React, { useCallback, useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Calendar,
  CheckCircle2,
  Edit3,
  FolderOpen,
  Lock,
  Plus,
  X,
} from 'lucide-react';
import { apiFetch, formatRupiah, type AcademicYear, type AuthUser } from '../lib/api.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { useMobileBackGuard } from '../hooks/useMobileBackGuard.ts';

interface AcademicYearsViewProps {
  user: AuthUser;
  years: AcademicYear[];
  selectedYearId: number | null;
  onSelectWorkingYear: (yearId: number) => void;
  onRefreshYears: () => Promise<void>;
  onToast: (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    description?: string,
  ) => void;
}

export const AcademicYearsView: React.FC<AcademicYearsViewProps> = ({
  user,
  years,
  selectedYearId,
  onSelectWorkingYear,
  onRefreshYears,
  onToast,
}) => {
  const canManage = user.permissions.canManageAcademicYears;

  const [modalOpen, setModalOpen] = useState(false);
  const [editingYear, setEditingYear] = useState<AcademicYear | null>(null);
  const [saving, setSaving] = useState(false);

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [registrationPrefix, setRegistrationPrefix] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [quota, setQuota] = useState('250');
  const [initialPaymentNominal, setInitialPaymentNominal] = useState('0');
  const [notes, setNotes] = useState('');
  const [activateImmediately, setActivateImmediately] = useState(false);
  const [initialSnapshot, setInitialSnapshot] = useState('');
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const currentSnapshot = useMemo(
    () =>
      JSON.stringify({
        code,
        name,
        registrationPrefix,
        startDate,
        endDate,
        quota,
        initialPaymentNominal,
        notes,
        activateImmediately,
      }),
    [code, name, registrationPrefix, startDate, endDate, quota, initialPaymentNominal, notes, activateImmediately],
  );
  const isFormDirty = modalOpen && initialSnapshot !== '' && currentSnapshot !== initialSnapshot;

  const requestCloseModal = useCallback(() => {
    if (isFormDirty) {
      setConfirmDiscardOpen(true);
    } else {
      setModalOpen(false);
    }
  }, [isFormDirty]);

  useMobileBackGuard(modalOpen, requestCloseModal, 300);

  const openCreateModal = () => {
    let nextStart = new Date().getFullYear() + 1;
    if (years.length > 0) {
      const parsedStarts = years
        .map((y) => Number.parseInt(y.code.split('/')[0], 10))
        .filter((n) => !Number.isNaN(n));
      if (parsedStarts.length > 0) {
        nextStart = Math.max(...parsedStarts) + 1;
      }
    }
    const nextCode = `${nextStart}/${nextStart + 1}`;
    const short = `${String(nextStart).slice(-2)}${String(nextStart + 1).slice(-2)}`;

    const initName = `Tahun Ajaran ${nextCode}`;
    const initPrefix = `SPMB-${short}-`;
    const initStart = `${nextStart}-01-02`;
    const initEnd = `${nextStart}-07-15`;

    setEditingYear(null);
    setCode(nextCode);
    setName(initName);
    setRegistrationPrefix(initPrefix);
    setStartDate(initStart);
    setEndDate(initEnd);
    setQuota('250');
    setInitialPaymentNominal('0');
    setNotes('');
    setActivateImmediately(false);
    setInitialSnapshot(
      JSON.stringify({
        code: nextCode,
        name: initName,
        registrationPrefix: initPrefix,
        startDate: initStart,
        endDate: initEnd,
        quota: '250',
        initialPaymentNominal: '0',
        notes: '',
        activateImmediately: false,
      }),
    );
    setModalOpen(true);
  };

  const openEditModal = (yr: AcademicYear) => {
    const initStart = yr.startDate || '';
    const initEnd = yr.endDate || '';
    const initQuota = String(yr.quota);
    const initNominal = String(yr.initialPaymentNominal ?? 0);
    const initNotes = yr.notes || '';

    setEditingYear(yr);
    setCode(yr.code);
    setName(yr.name);
    setRegistrationPrefix(yr.registrationPrefix);
    setStartDate(initStart);
    setEndDate(initEnd);
    setQuota(initQuota);
    setInitialPaymentNominal(initNominal);
    setNotes(initNotes);
    setActivateImmediately(yr.isActive);
    setInitialSnapshot(
      JSON.stringify({
        code: yr.code,
        name: yr.name,
        registrationPrefix: yr.registrationPrefix,
        startDate: initStart,
        endDate: initEnd,
        quota: initQuota,
        initialPaymentNominal: initNominal,
        notes: initNotes,
        activateImmediately: yr.isActive,
      }),
    );
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const parsedNominal = Math.max(0, Number(initialPaymentNominal) || 0);
      if (editingYear) {
        await apiFetch(`/api/academic-years/${editingYear.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            code,
            name,
            registrationPrefix,
            startDate: startDate || null,
            endDate: endDate || null,
            quota: Number(quota) || 250,
            initialPaymentNominal: parsedNominal,
            notes: notes || null,
          }),
        });
        onToast('success', 'Tahun Ajaran Diperbarui', `Tahun ajaran ${code} berhasil disimpan.`);
      } else {
        await apiFetch('/api/academic-years', {
          method: 'POST',
          body: JSON.stringify({
            code,
            name,
            registrationPrefix,
            startDate: startDate || null,
            endDate: endDate || null,
            quota: Number(quota) || 250,
            initialPaymentNominal: parsedNominal,
            notes: notes || null,
            activateImmediately,
          }),
        });
        onToast(
          'success',
          'Tahun Ajaran Ditambahkan',
          `Tahun ajaran ${code} berhasil dibuat tanpa mengubah data lama.`,
        );
      }
      setModalOpen(false);
      await onRefreshYears();
    } catch (err) {
      onToast(
        'error',
        'Gagal Menyimpan Tahun Ajaran',
        err instanceof Error ? err.message : 'Silakan periksa kembali isian.',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleActivate = async (yr: AcademicYear) => {
    try {
      await apiFetch(`/api/academic-years/${yr.id}/activate`, { method: 'POST' });
      onToast('success', 'Tahun Ajaran Diaktifkan', `${yr.code} kini menjadi periode aktif.`);
      await onRefreshYears();
      onSelectWorkingYear(yr.id);
    } catch (err) {
      onToast('error', 'Gagal Mengaktifkan', err instanceof Error ? err.message : undefined);
    }
  };

  const handleChangeStatus = async (
    yr: AcademicYear,
    status: 'ACTIVE' | 'CLOSED' | 'ARCHIVED',
  ) => {
    try {
      await apiFetch(`/api/academic-years/${yr.id}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      const label =
        status === 'CLOSED'
          ? 'ditutup'
          : status === 'ARCHIVED'
            ? 'diarsipkan'
            : 'dibuka kembali';
      onToast('success', 'Status Diperbarui', `Tahun ajaran ${yr.code} berhasil ${label}.`);
      await onRefreshYears();
    } catch (err) {
      onToast('error', 'Gagal Mengubah Status', err instanceof Error ? err.message : undefined);
    }
  };

  const statusText = (yr: AcademicYear) => {
    if (yr.isActive) return 'Aktif Berjalan';
    if (yr.status === 'CLOSED') return 'Pendaftaran Ditutup';
    if (yr.status === 'ARCHIVED') return 'Diarsipkan';
    if (yr.status === 'ACTIVE') return 'Terbuka';
    return 'Draf / Persiapan';
  };

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xl font-bold text-[#102A56] dark:text-slate-100">
              Manajemen Tahun Ajaran
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Kelola periode SPMB lintas tahun secara berkelanjutan serta nominal pembayaran awal tiap angkatan. Data tahun sebelumnya tetap tersimpan permanen.
            </p>
          </div>
          {canManage && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2.5 text-sm font-semibold text-white hover:opacity-95 transition-opacity whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4 text-[#DBEAFE]" />
              <span>Tambah Tahun Ajaran</span>
            </button>
          )}
        </div>
      </section>

      {/* Academic Years Cards Grid */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {years.map((yr) => {
          const isSelected = yr.id === selectedYearId;
          const total = yr.applicantCount ?? 0;
          const accepted = yr.acceptedCount ?? 0;
          const fillPct = yr.quota > 0 ? Math.min(100, Math.round((total / yr.quota) * 100)) : 0;

          return (
            <div
              key={yr.id}
              className={`flex flex-col justify-between rounded-2xl border p-5 transition-colors ${
                yr.isActive
                  ? 'border-[#2563EB] bg-white shadow-xs dark:border-[#60A5FA]/60 dark:bg-slate-900'
                  : 'border-[#E2E8F0] bg-white dark:border-slate-800 dark:bg-slate-900'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Calendar className="h-4 w-4 text-[#2563EB] dark:text-[#60A5FA]" />
                      <span className="font-mono text-lg font-bold text-[#102A56] dark:text-slate-100">
                        {yr.code}
                      </span>
                    </div>
                    <p className="mt-0.5 text-sm font-medium text-slate-700 dark:text-slate-300">
                      {yr.name}
                    </p>
                  </div>
                  <span
                    className={`rounded-lg px-2 py-0.5 text-xs font-semibold ${
                      yr.isActive
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400'
                        : yr.status === 'ARCHIVED'
                          ? 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                          : yr.status === 'CLOSED'
                            ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400'
                            : 'bg-[#DBEAFE] text-[#102A56] dark:bg-blue-950 dark:text-[#93C5FD]'
                    }`}
                  >
                    {statusText(yr)}
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-[#F4F7FC] p-3 text-center dark:bg-slate-800/60">
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Pendaftar</p>
                    <p className="mt-0.5 font-mono text-base font-bold tabular-nums text-[#102A56] dark:text-slate-100">
                      {total}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Diterima</p>
                    <p className="mt-0.5 font-mono text-base font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {accepted}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Kuota</p>
                    <p className="mt-0.5 font-mono text-base font-bold tabular-nums text-[#102A56] dark:text-slate-100">
                      {yr.quota}
                    </p>
                  </div>
                </div>

                <div className="mt-3 space-y-1 text-xs text-slate-500 dark:text-slate-400">
                  <div className="flex justify-between">
                    <span>Awalan Nomor:</span>
                    <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                      {yr.registrationPrefix}0001
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Nominal Bayar Awal:</span>
                    <span className="font-mono font-semibold text-[#2563EB] dark:text-[#60A5FA]">
                      {yr.initialPaymentNominal > 0
                        ? formatRupiah(yr.initialPaymentNominal)
                        : 'Ikuti Pengaturan Sekolah'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Jadwal:</span>
                    <span>
                      {yr.startDate || '-'} s/d {yr.endDate || '-'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Keterisian Kuota:</span>
                    <span className="tabular-nums font-medium">{fillPct}%</span>
                  </div>
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => onSelectWorkingYear(yr.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    isSelected
                      ? 'bg-[#102A56] text-white'
                      : 'border border-[#E2E8F0] bg-white text-slate-700 hover:bg-[#DBEAFE]/40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                  }`}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>{isSelected ? 'Sedang Ditampilkan' : 'Lihat Data'}</span>
                </button>

                {canManage && (
                  <>
                    <button
                      type="button"
                      onClick={() => openEditModal(yr)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      <span>Edit</span>
                    </button>

                    {!yr.isActive && yr.status !== 'ARCHIVED' && (
                      <button
                        type="button"
                        onClick={() => handleActivate(yr)}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Aktifkan</span>
                      </button>
                    )}

                    {yr.status !== 'CLOSED' && yr.status !== 'ARCHIVED' && (
                      <button
                        type="button"
                        onClick={() => handleChangeStatus(yr, 'CLOSED')}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-300"
                      >
                        <Lock className="h-3.5 w-3.5" />
                        <span>Tutup</span>
                      </button>
                    )}

                    {yr.status !== 'ARCHIVED' ? (
                      <button
                        type="button"
                        onClick={() => handleChangeStatus(yr, 'ARCHIVED')}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
                      >
                        <Archive className="h-3.5 w-3.5" />
                        <span>Arsipkan</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleChangeStatus(yr, 'ACTIVE')}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <ArchiveRestore className="h-3.5 w-3.5" />
                        <span>Buka Arsip</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </section>

      {/* Cross-Year Comparison Table */}
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
        <h3 className="text-base font-bold text-[#102A56] dark:text-slate-100">
          Perbandingan Antar-Tahun Ajaran
        </h3>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Rekapitulasi permanen seluruh periode pendaftaran yang pernah dibuat
        </p>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#E2E8F0] text-xs font-semibold text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="py-3 pr-4">Tahun Ajaran</th>
                <th className="py-3 px-4">Nama Periode</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Kuota</th>
                <th className="py-3 px-4 text-right">Nominal Awal</th>
                <th className="py-3 px-4 text-right">Total Pendaftar</th>
                <th className="py-3 px-4 text-right">Siswa Diterima</th>
                <th className="py-3 pl-4 text-right">Rasio Penerimaan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {years.map((y) => {
                const total = y.applicantCount ?? 0;
                const accepted = y.acceptedCount ?? 0;
                const pct = total > 0 ? Math.round((accepted / total) * 100) : 0;
                return (
                  <tr key={y.id} className="hover:bg-[#DBEAFE]/20 dark:hover:bg-slate-800/40">
                    <td className="py-3 pr-4 font-mono font-bold text-[#102A56] dark:text-slate-100">
                      {y.code}
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300">{y.name}</td>
                    <td className="py-3 px-4 text-xs font-medium text-slate-600 dark:text-slate-400">
                      {statusText(y)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{y.quota}</td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                      {y.initialPaymentNominal > 0 ? formatRupiah(y.initialPaymentNominal) : 'Default'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">
                      {total}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {accepted}
                    </td>
                    <td className="py-3 pl-4 text-right font-mono tabular-nums">{pct}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#102A56]/50 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4 dark:border-slate-800">
              <h3 className="text-lg font-bold text-[#102A56] dark:text-slate-100">
                {editingYear ? `Edit Tahun Ajaran ${editingYear.code}` : 'Tambah Tahun Ajaran Baru'}
              </h3>
              <button
                type="button"
                onClick={requestCloseModal}
                className="flex min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                aria-label="Tutup form tahun ajaran"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Kode Tahun Ajaran *
                  </label>
                  <input
                    type="text"
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="2028/2029"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm font-mono dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Awalan Nomor Pendaftaran *
                  </label>
                  <input
                    type="text"
                    required
                    value={registrationPrefix}
                    onChange={(e) => setRegistrationPrefix(e.target.value)}
                    placeholder="SPMB-2829-"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm font-mono dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Nama Periode *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Tahun Ajaran 2028/2029"
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Tanggal Mulai
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Tanggal Selesai
                  </label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Kuota Penerimaan
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={quota}
                    onChange={(e) => setQuota(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm font-mono dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Nominal Pembayaran Awal (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1000}
                    value={initialPaymentNominal}
                    onChange={(e) => setInitialPaymentNominal(e.target.value)}
                    placeholder="0 = ikuti pengaturan sekolah"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm font-mono dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Catatan Periode
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Informasi gelombang pendaftaran atau ketentuan khusus..."
                  className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3.5 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                />
              </div>

              {!editingYear && (
                <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={activateImmediately}
                    onChange={(e) => setActivateImmediately(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
                  />
                  <span>Langsung aktifkan sebagai tahun ajaran berjalan</span>
                </label>
              )}

              <div className="flex justify-end gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                <button
                  type="button"
                  onClick={requestCloseModal}
                  className="rounded-xl border border-[#E2E8F0] px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-5 py-2 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
                >
                  {saving ? 'Menyimpan...' : 'Simpan Tahun Ajaran'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmDiscardOpen}
        title="Keluar Tanpa Menyimpan?"
        message="Terdapat perubahan data tahun ajaran yang belum disimpan. Jika keluar sekarang, perubahan tersebut akan dibatalkan."
        confirmLabel="Keluar & Abaikan Perubahan"
        cancelLabel="Tetap di Halaman"
        danger
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          setModalOpen(false);
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
      />
    </div>
  );
};
