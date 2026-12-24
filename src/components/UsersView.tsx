import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Edit3, Plus, Shield, Trash2, UserCheck, UserX, X } from 'lucide-react';
import {
  apiFetch,
  type AuthUser,
  type ManagedUser,
  type UserPermissions,
} from '../lib/api.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { useMobileBackGuard } from '../hooks/useMobileBackGuard.ts';

interface UsersViewProps {
  currentUser: AuthUser;
  onToast: (
    type: 'success' | 'error' | 'warning' | 'info',
    title: string,
    description?: string,
  ) => void;
}

const ROLES = [
  { id: 'ADMINISTRATOR', label: 'Administrator' },
  { id: 'OPERATOR', label: 'Operator' },
  { id: 'KEPALA_SEKOLAH', label: 'Kepala Sekolah' },
  { id: 'BENDAHARA', label: 'Bendahara' },
  { id: 'WAWANCARA', label: 'Wawancara' },
  { id: 'PROMOSI', label: 'Promosi' },
];

const ROLE_LABEL_MAP = new Map(ROLES.map((r) => [r.id, r.label]));

function formatRoleDisplay(roleId: string): string {
  return ROLE_LABEL_MAP.get(roleId) || roleId.replace(/_/g, ' ');
}

function isSelectableRole(roleId: string): boolean {
  return ROLE_LABEL_MAP.has(roleId);
}

const PERMISSION_LABELS: Array<{ key: keyof UserPermissions; label: string }> = [
  { key: 'canCreateApplicant', label: 'Input Pendaftar Baru' },
  { key: 'canEditApplicant', label: 'Edit Data Pendaftar' },
  { key: 'canDeleteApplicant', label: 'Hapus Data Pendaftar' },
  { key: 'canVerifyApplicant', label: 'Verifikasi Berkas, Wawancara & Pembayaran' },
  { key: 'canManageStamp', label: 'Kelola Stempel Sekolah (Bendahara)' },
  { key: 'canViewReports', label: 'Lihat Laporan & Statistik' },
  { key: 'canExportReports', label: 'Unduh Excel / PDF' },
  { key: 'canManageAcademicYears', label: 'Kelola Tahun Ajaran' },
  { key: 'canManageSettings', label: 'Ubah Pengaturan Sekolah' },
  { key: 'canBackupRestore', label: 'Backup & Pemulihan DB' },
];

function defaultPermsForRole(role: string): UserPermissions {
  switch (role) {
    case 'ADMINISTRATOR':
      return {
        canCreateApplicant: true,
        canEditApplicant: true,
        canDeleteApplicant: true,
        canVerifyApplicant: true,
        canViewReports: true,
        canExportReports: true,
        canManageAcademicYears: true,
        canManageUsers: true,
        canManageSettings: true,
        canBackupRestore: true,
        canManageStamp: true,
      };
    case 'OPERATOR':
      return {
        canCreateApplicant: true,
        canEditApplicant: true,
        canDeleteApplicant: false,
        canVerifyApplicant: true,
        canViewReports: true,
        canExportReports: true,
        canManageAcademicYears: false,
        canManageUsers: false,
        canManageSettings: false,
        canBackupRestore: false,
        canManageStamp: true,
      };
    case 'KEPALA_SEKOLAH':
      return {
        canCreateApplicant: false,
        canEditApplicant: false,
        canDeleteApplicant: false,
        canVerifyApplicant: false,
        canViewReports: true,
        canExportReports: true,
        canManageAcademicYears: false,
        canManageUsers: false,
        canManageSettings: false,
        canBackupRestore: false,
        canManageStamp: false,
      };
    case 'BENDAHARA':
      return {
        canCreateApplicant: false,
        canEditApplicant: false,
        canDeleteApplicant: false,
        canVerifyApplicant: true,
        canViewReports: true,
        canExportReports: true,
        canManageAcademicYears: false,
        canManageUsers: false,
        canManageSettings: false,
        canBackupRestore: false,
        canManageStamp: true,
      };
    case 'WAWANCARA':
      return {
        canCreateApplicant: false,
        canEditApplicant: true,
        canDeleteApplicant: false,
        canVerifyApplicant: true,
        canViewReports: true,
        canExportReports: false,
        canManageAcademicYears: false,
        canManageUsers: false,
        canManageSettings: false,
        canBackupRestore: false,
        canManageStamp: false,
      };
    case 'PROMOSI':
      return {
        canCreateApplicant: true,
        canEditApplicant: false,
        canDeleteApplicant: false,
        canVerifyApplicant: false,
        canViewReports: true,
        canExportReports: false,
        canManageAcademicYears: false,
        canManageUsers: false,
        canManageSettings: false,
        canBackupRestore: false,
        canManageStamp: false,
      };
    default:
      return {
        canCreateApplicant: true,
        canEditApplicant: true,
        canDeleteApplicant: false,
        canVerifyApplicant: true,
        canViewReports: true,
        canExportReports: false,
        canManageAcademicYears: false,
        canManageUsers: false,
        canManageSettings: false,
        canBackupRestore: false,
        canManageStamp: false,
      };
  }
}

export const UsersView: React.FC<UsersViewProps> = ({ currentUser, onToast }) => {
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ManagedUser | null>(null);
  const [saving, setSaving] = useState(false);

  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [position, setPosition] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState('OPERATOR');
  const [password, setPassword] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [permissions, setPermissions] = useState<UserPermissions>(
    defaultPermsForRole('OPERATOR'),
  );

  const [deleteTarget, setDeleteTarget] = useState<ManagedUser | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [initialSnapshot, setInitialSnapshot] = useState<string>('');
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const currentSnapshot = useMemo(
    () =>
      JSON.stringify({
        username,
        email,
        fullName,
        position,
        phone,
        role,
        password,
        isActive,
        permissions,
      }),
    [username, email, fullName, position, phone, role, password, isActive, permissions],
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

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ users: ManagedUser[] }>('/api/users');
      setUsers(res.users);
    } catch (err) {
      onToast(
        'error',
        'Gagal Memuat Pengguna',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const openCreate = () => {
    const perms = defaultPermsForRole('OPERATOR');
    setEditing(null);
    setUsername('');
    setEmail('');
    setFullName('');
    setPosition('');
    setPhone('');
    setRole('OPERATOR');
    setPassword('');
    setIsActive(true);
    setPermissions(perms);
    setInitialSnapshot(
      JSON.stringify({
        username: '',
        email: '',
        fullName: '',
        position: '',
        phone: '',
        role: 'OPERATOR',
        password: '',
        isActive: true,
        permissions: perms,
      }),
    );
    setModalOpen(true);
  };

  const openEdit = (u: ManagedUser) => {
    const editableRole = isSelectableRole(u.role) ? u.role : '';
    setEditing(u);
    setUsername(u.username);
    setEmail(u.email);
    setFullName(u.fullName || u.username);
    setPosition(u.position || '');
    setPhone(u.phone || '');
    setRole(editableRole);
    setPassword('');
    setIsActive(u.isActive);
    setPermissions(u.permissions);
    setInitialSnapshot(
      JSON.stringify({
        username: u.username,
        email: u.email,
        fullName: u.fullName || u.username,
        position: u.position || '',
        phone: u.phone || '',
        role: editableRole,
        password: '',
        isActive: u.isActive,
        permissions: u.permissions,
      }),
    );
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editing) {
        await apiFetch(`/api/users/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            email,
            fullName,
            position,
            phone,
            ...(role ? { role } : {}),
            isActive,
            permissions,
            ...(password.trim().length >= 6 ? { password } : {}),
          }),
        });
        onToast('success', 'Pengguna Diperbarui', `Akun ${editing.username} berhasil diperbarui.`);
      } else {
        await apiFetch('/api/users', {
          method: 'POST',
          body: JSON.stringify({
            username,
            email,
            fullName,
            position,
            phone,
            role,
            password,
            permissions,
          }),
        });
        onToast('success', 'Pengguna Ditambahkan', `Akun ${username} siap digunakan untuk login.`);
      }
      setModalOpen(false);
      await loadUsers();
    } catch (err) {
      onToast(
        'error',
        'Gagal Menyimpan Pengguna',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiFetch(`/api/users/${deleteTarget.id}`, { method: 'DELETE' });
      onToast('success', 'Akun Dihapus', `Akun ${deleteTarget.username} telah dihapus.`);
      setDeleteTarget(null);
      await loadUsers();
    } catch (err) {
      onToast(
        'error',
        'Gagal Menghapus Akun',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xl font-bold text-[#102A56] dark:text-slate-100">
              Manajemen Pengguna & Hak Akses
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Kelola akun Administrator, Operator, Kepala Sekolah, Bendahara, Wawancara, dan Promosi beserta izin akses terperinci.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-4 py-2.5 text-sm font-semibold text-white hover:opacity-95 whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4 text-[#DBEAFE]" />
            <span>Tambah Pengguna</span>
          </button>
        </div>
      </section>

      <section className="rounded-2xl border border-[#E2E8F0] bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
        {loading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="h-12 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800"
              />
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F4F7FC] text-[#102A56] dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                  <th className="py-3 pl-5 pr-3 font-semibold">Nama Lengkap</th>
                  <th className="py-3 px-3 font-semibold">Username</th>
                  <th className="py-3 px-3 font-semibold">Email</th>
                  <th className="py-3 px-3 font-semibold">Tingkatan Akun</th>
                  <th className="py-3 px-3 font-semibold">Status</th>
                  <th className="py-3 px-3 font-semibold">Login Terakhir</th>
                  <th className="py-3 pl-3 pr-5 text-right font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-[#DBEAFE]/20 dark:hover:bg-slate-800/40">
                    <td className="py-3.5 pl-5 pr-3">
                      <p className="font-semibold text-[#102A56] dark:text-slate-100">
                        {u.fullName || u.username}
                      </p>
                      <p className="text-[11px] text-slate-500">{u.position || '-'}</p>
                    </td>
                    <td className="py-3.5 px-3 font-mono font-medium">{u.username}</td>
                    <td className="py-3.5 px-3">{u.email}</td>
                    <td className="py-3.5 px-3 font-semibold text-[#2563EB] dark:text-[#60A5FA]">
                      {formatRoleDisplay(u.role)}
                    </td>
                    <td className="py-3.5 px-3">
                      {u.isActive ? (
                        <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                          <UserCheck className="h-3.5 w-3.5" />
                          <span>Aktif</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-medium text-slate-400">
                          <UserX className="h-3.5 w-3.5" />
                          <span>Nonaktif</span>
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-slate-500">
                      {u.lastLoginAt
                        ? new Date(u.lastLoginAt).toLocaleString('id-ID')
                        : 'Belum pernah'}
                    </td>
                    <td className="py-3.5 pl-3 pr-5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(u)}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-[#DBEAFE]/50 hover:text-[#102A56] dark:hover:bg-slate-800 dark:hover:text-slate-100"
                          title="Edit Pengguna & Hak Akses"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        {u.id !== currentUser.id && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(u)}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                            title="Hapus Pengguna"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#102A56]/50 p-4 backdrop-blur-xs">
          <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <Shield className="h-5 w-5 text-[#2563EB] dark:text-[#60A5FA]" />
                <h3 className="text-lg font-bold text-[#102A56] dark:text-slate-100">
                  {editing ? `Edit Akun: ${editing.username}` : 'Tambah Akun Pengguna Baru'}
                </h3>
              </div>
              <button
                type="button"
                onClick={requestCloseModal}
                className="flex min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                aria-label="Tutup form pengguna"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold mb-1">Nama Lengkap *</label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Jabatan</label>
                  <input
                    type="text"
                    value={position}
                    onChange={(e) => setPosition(e.target.value)}
                    placeholder="Contoh: Operator TU"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold mb-1">Username *</label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editing)}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm font-mono disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Email *</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Tingkatan Akun *</label>
                  <select
                    value={role}
                    required={!editing}
                    onChange={(e) => {
                      const nextRole = e.target.value;
                      setRole(nextRole);
                      if (nextRole) {
                        setPermissions(defaultPermsForRole(nextRole));
                      }
                    }}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm font-semibold dark:border-slate-700 dark:bg-slate-800"
                  >
                    {editing && !isSelectableRole(editing.role) && (
                      <option value="" disabled>
                        Tetap (peran lama)
                      </option>
                    )}
                    {ROLES.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                  {editing && !isSelectableRole(editing.role) && !role && (
                    <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">
                      Akun ini masih memakai peran lama ({editing.role}) dan tetap aktif. Pilih jabatan/tim baru jika ingin memindahkannya.
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Nomor HP</label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm font-mono dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    {editing ? 'Reset Password (Opsional)' : 'Password *'}
                  </label>
                  <input
                    type="password"
                    required={!editing}
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={editing ? 'Kosongkan jika tetap' : 'Min. 6 karakter'}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>
              </div>

              {editing && (
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#2563EB]"
                  />
                  <span>Akun Aktif (Diizinkan Masuk)</span>
                </label>
              )}

              {role !== 'ADMINISTRATOR' && (
                <div className="rounded-xl border border-[#E2E8F0] p-4 dark:border-slate-800">
                  <p className="text-xs font-bold text-[#102A56] dark:text-slate-200 mb-2.5">
                    Pengaturan Hak Akses Khusus
                  </p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {PERMISSION_LABELS.map((item) => (
                      <label key={item.key} className="flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={Boolean(permissions[item.key])}
                          onChange={(e) =>
                            setPermissions((prev) => ({
                              ...prev,
                              [item.key]: e.target.checked,
                            }))
                          }
                          className="h-4 w-4 rounded border-slate-300 text-[#2563EB]"
                        />
                        <span>{item.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                <button
                  type="button"
                  onClick={requestCloseModal}
                  className="rounded-xl border border-[#E2E8F0] px-4 py-2 text-sm font-medium dark:border-slate-700"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-gradient-to-r from-[#102A56] to-[#2563EB] px-5 py-2 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
                >
                  {saving ? 'Menyimpan...' : 'Simpan Pengguna'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmDiscardOpen}
        title="Keluar Tanpa Menyimpan?"
        message="Terdapat perubahan data akun pengguna yang belum disimpan. Jika keluar sekarang, perubahan tersebut akan dibatalkan."
        confirmLabel="Keluar & Abaikan Perubahan"
        cancelLabel="Tetap di Halaman"
        danger
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          setModalOpen(false);
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Hapus Akun Pengguna?"
        message={
          deleteTarget
            ? `Akun "${deleteTarget.username}" (${deleteTarget.fullName}) akan dihapus permanen.`
            : ''
        }
        confirmLabel="Ya, Hapus Akun"
        loading={deleting}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
