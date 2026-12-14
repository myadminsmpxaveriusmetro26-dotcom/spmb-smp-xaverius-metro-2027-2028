import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { desc, eq } from 'drizzle-orm';
import { db, ensureDatabaseReady } from './src/db/index.ts';
import { INITIAL_PAYMENT_STATUS_VALUES } from './src/lib/constants.ts';
import {
  activityLogs,
  notifications,
  profiles,
  schoolSettings,
  users,
} from './src/db/schema.ts';
import {
  activateAcademicYear,
  addApplicantPaymentTransaction,
  applyFeeConfigToAcademicYear,
  BackupValidationError,
  bootstrapFirstAdmin,
  checkDuplicateNisn,
  createAcademicYear,
  createApplicant,
  createManagedUser,
  createNotification,
  createTpaAnnouncement,
  deleteApplicant,
  deleteApplicantPaymentTransaction,
  deleteTpaAnnouncement,
  diagnoseTpaIntegrationConnection,
  ensureSchoolSettings,
  exportFullBackup,
  findUserForLogin,
  generateNextRegistrationNumber,
  getAcademicYears,
  getApplicantDetail,
  getBootstrapStatus,
  getDashboardStats,
  getReportSummary,
  getTpaWorkspace,
  listApplicants,
  listPaymentsOverview,
  listUsers,
  logActivity,
  lookupPublicAdmissionStatus,
  lookupPublicTpaApplicant,
  overrideTpaApplicantStatus,
  restoreFullBackup,
  setAcademicYearStatus,
  syncTpaFromGoogleSheets,
  syncTpaScoresFromRecords,
  touchUserLogin,
  updateAcademicYear,
  updateApplicant,
  updateApplicantPaymentTransactionStatus,
  updateApplicantProcess,
  updateApplicantStatus,
  updateManagedUser,
  updateTpaIntegrationSettings,
  updateTpaThreshold,
  upsertApplicantPaymentDetails,
  upsertTpaScoresBulk,
} from './src/db/repository.ts';
import {
  hashPassword,
  resolveEffectivePermissions,
  signSessionToken,
  verifyPassword,
} from './src/lib/security.ts';
import {
  requireAdmin,
  requireAuth,
  requirePermission,
  type AuthRequest,
} from './src/middleware/auth.ts';
import { resolveIncomeOptions } from './src/lib/constants.ts';
import { resolveFeeConfig, type FeeConfig } from './src/lib/finance.ts';
import {
  extractSignatureAssetsFromFeeConfig,
  mergeSignatureAssetsIntoFeeConfig,
  validateSignatureImageDataUrl,
  type SchoolSignatureAssets,
} from './src/lib/signatureAssets.ts';
import {
  getApplicantWorkspaceEmail,
  getWorkspaceSettings,
  listWorkspaceLogs,
  logWorkspaceEvent,
  setApplicantWorkspaceEmail,
  updateWorkspaceSettings,
} from './src/db/workspaceRepository.ts';
import {
  DEFAULT_DOCS_TEMPLATES,
  DEFAULT_GMAIL_TEMPLATES,
  WORKSPACE_ROOT_FOLDER_NAME,
  WORKSPACE_SUBFOLDERS,
  interpolateWorkspaceTemplate,
  type GmailTemplateCategory,
  type GoogleDocsTemplateType,
  type WorkspaceFolderKey,
} from './src/lib/googleWorkspaceTypes.ts';
import {
  createFormattedGoogleDoc,
  createSpmbSpreadsheet,
  ensureWorkspaceDriveHierarchy,
  findOrCreateDriveFolder,
  inspectGoogleTokenInfo,
  listDriveFolders,
  listDriveSpreadsheets,
  sendGmailMessage,
  syncWorkspaceSheetsData,
  uploadBufferToDriveFolder,
  verifyDriveAbout,
  verifySpreadsheetMeta,
} from './src/lib/googleWorkspaceServer.ts';
import {
  assembleWorkspaceSheetsPayload,
  buildWorkspaceTemplateVars,
} from './src/lib/workspaceDataAssembler.ts';
import { formatRupiah } from './src/lib/api.ts';
import {
  encryptBackupEnvelope,
  isEncryptedBackupEnvelope,
  protectBackupUsersInPlace,
} from './src/lib/backupCrypto.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

const defaultJsonParser = express.json({ limit: '25mb' });
const backupRestoreJsonParser = express.json({ limit: '120mb' });
app.use((req, res, next) => {
  if (req.path === '/api/backup/restore') {
    return backupRestoreJsonParser(req, res, next);
  }
  return defaultJsonParser(req, res, next);
});
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// ---------------------------------------------------------------------------
// Public Routes
// ---------------------------------------------------------------------------

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'spmb-smp-xaverius-metro' });
});

const BACKUP_OWNER_EMAIL = 'thomasanggian94@gmail.com';
const ORIGINAL_BACKUP_PATH = path.resolve(
  __dirname,
  'backups',
  'spmb-backup-before-master-upgrade.json',
);
const COPY_BACKUP_PATH = path.resolve(
  __dirname,
  'backups',
  'spmb-backup-before-master-upgrade-copy.json',
);

async function verifyBackupOwnerRequest(
  req: express.Request,
  res: express.Response,
): Promise<boolean> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      error: 'Autentikasi Google pemilik diperlukan untuk mengakses salinan backup.',
    });
    return false;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Token autentikasi tidak valid.' });
    return false;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = (decoded.email || '').trim().toLowerCase();
    if (!decoded.email_verified || email !== BACKUP_OWNER_EMAIL) {
      res.status(403).json({
        error:
          'Akses ditolak. Hanya akun Google pemilik sistem yang dapat mengunduh salinan backup.',
      });
      return false;
    }
    return true;
  } catch {
    res.status(401).json({
      error: 'Sesi Google tidak valid atau kedaluwarsa. Silakan verifikasi ulang akun Google Anda.',
    });
    return false;
  }
}

function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

app.get('/api/recovery/backup-info', async (req, res) => {
  if (!(await verifyBackupOwnerRequest(req, res))) return;
  try {
    if (!fs.existsSync(COPY_BACKUP_PATH) || !fs.existsSync(ORIGINAL_BACKUP_PATH)) {
      return res.status(404).json({ error: 'File backup tidak ditemukan di workspace.' });
    }
    const [origStat, copyStat, origHash, copyHash] = await Promise.all([
      fs.promises.stat(ORIGINAL_BACKUP_PATH),
      fs.promises.stat(COPY_BACKUP_PATH),
      computeFileSha256(ORIGINAL_BACKUP_PATH),
      computeFileSha256(COPY_BACKUP_PATH),
    ]);

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      fileName: 'spmb-backup-before-master-upgrade-copy.json',
      sizeBytes: copyStat.size,
      sha256: copyHash,
      matchesOriginal:
        origStat.size === copyStat.size && origHash === copyHash,
      originalIntact: origStat.size > 0,
    });
  } catch (error) {
    console.error('Failed to inspect recovery backup:', error);
    res.status(500).json({ error: 'Gagal memeriksa integritas file salinan backup.' });
  }
});

app.get('/api/recovery/download-backup', async (req, res) => {
  if (!(await verifyBackupOwnerRequest(req, res))) return;
  try {
    if (!fs.existsSync(COPY_BACKUP_PATH)) {
      return res.status(404).json({ error: 'File salinan backup tidak ditemukan.' });
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="spmb-backup-before-master-upgrade-copy.json"',
    );
    res.sendFile(COPY_BACKUP_PATH);
  } catch (error) {
    console.error('Failed to send recovery backup:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Gagal mengunduh file salinan backup.' });
    }
  }
});

app.get('/api/public/branding', async (_req, res) => {
  try {
    const settings = await ensureSchoolSettings();
    res.json({
      schoolName: settings.schoolName,
      appName: settings.appName,
      tagline: settings.tagline,
      logoData: settings.logoData,
      address: settings.address,
      phone: settings.phone,
      email: settings.email,
    });
  } catch (error) {
    console.error('Failed to fetch branding:', error);
    res.status(500).json({ error: 'Gagal memuat informasi sekolah.' });
  }
});

app.post('/api/public/tpa/lookup', async (req, res) => {
  try {
    const registrationNumber =
      typeof req.body?.registrationNumber === 'string'
        ? req.body.registrationNumber.trim()
        : '';
    if (!registrationNumber || registrationNumber.length > 64) {
      return res.status(400).json({
        error: 'Masukkan Nomor Pendaftaran yang valid.',
      });
    }
    const result = await lookupPublicTpaApplicant(registrationNumber);
    if (!result) {
      return res.status(404).json({
        error: 'Nomor pendaftaran tidak ditemukan dalam data SPMB.',
      });
    }
    res.json(result);
  } catch (error) {
    console.error('Public TPA lookup error:', error);
    res.status(500).json({ error: 'Gagal memeriksa nomor pendaftaran TPA.' });
  }
});

app.post('/api/public/admission-status', async (req, res) => {
  try {
    const registrationNumber =
      typeof req.body?.registrationNumber === 'string'
        ? req.body.registrationNumber.trim()
        : '';
    if (!registrationNumber || registrationNumber.length > 64) {
      return res.status(400).json({
        error: 'Masukkan Nomor Pendaftaran yang valid.',
      });
    }
    const result = await lookupPublicAdmissionStatus(registrationNumber);
    if (!result) {
      return res.status(404).json({
        error: 'Nomor pendaftaran tidak ditemukan dalam data SPMB.',
      });
    }
    res.json(result);
  } catch (error) {
    console.error('Public admission status lookup error:', error);
    res.status(500).json({ error: 'Gagal memeriksa status pendaftaran SPMB.' });
  }
});

app.get('/api/auth/bootstrap-status', async (_req, res) => {
  try {
    const status = await getBootstrapStatus();
    res.json(status);
  } catch (error) {
    console.error('Bootstrap status error:', error);
    res.status(500).json({ error: 'Gagal memeriksa status sistem.' });
  }
});

app.post('/api/auth/bootstrap-admin', async (req, res) => {
  try {
    const { username, email, fullName, password } = req.body || {};
    if (
      typeof username !== 'string' ||
      username.trim().length < 3 ||
      typeof email !== 'string' ||
      !email.includes('@') ||
      typeof fullName !== 'string' ||
      fullName.trim().length < 2 ||
      typeof password !== 'string' ||
      password.length < 6
    ) {
      return res.status(400).json({
        error:
          'Lengkapi nama lengkap, username (min. 3 karakter), email valid, dan password (min. 6 karakter).',
      });
    }

    const created = await bootstrapFirstAdmin({
      username,
      email,
      fullName,
      password,
    });

    await logActivity({
      userId: created.id,
      userName: fullName.trim(),
      action: 'BOOTSTRAP_ADMIN',
      entityType: 'USER',
      entityId: created.id,
      description: `Aktivasi akun Administrator utama (${created.username})`,
    });

    const token = signSessionToken({
      userId: created.id,
      uid: created.uid,
      role: created.role,
    });

    res.status(201).json({
      token,
      user: {
        id: created.id,
        uid: created.uid,
        username: created.username,
        email: created.email,
        role: created.role,
        isActive: created.isActive,
        permissions: resolveEffectivePermissions(created.role, created.permissions),
        fullName: fullName.trim(),
        position: 'Administrator Utama SPMB',
        themePreference: 'light',
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'ADMIN_ALREADY_EXISTS') {
      return res.status(409).json({
        error: 'Akun Administrator sudah terdaftar. Silakan login.',
      });
    }
    console.error('Bootstrap admin error:', error);
    res.status(500).json({ error: 'Gagal mengaktifkan akun Administrator.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
      return res.status(400).json({ error: 'Username dan password wajib diisi.' });
    }

    const userRow = await findUserForLogin(username);
    if (!userRow || !userRow.passwordHash) {
      return res.status(401).json({ error: 'Username atau password salah.' });
    }
    if (!userRow.isActive) {
      return res.status(403).json({ error: 'Akun Anda dinonaktifkan. Hubungi Administrator.' });
    }
    if (!verifyPassword(password, userRow.passwordHash)) {
      return res.status(401).json({ error: 'Username atau password salah.' });
    }

    await touchUserLogin(userRow.id);
    const fullName = userRow.fullName || userRow.username;
    await logActivity({
      userId: userRow.id,
      userName: fullName,
      action: 'LOGIN',
      entityType: 'SYSTEM',
      description: `${fullName} (${userRow.role}) masuk ke sistem SPMB.`,
    });

    const token = signSessionToken({
      userId: userRow.id,
      uid: userRow.uid,
      role: userRow.role,
    });

    res.json({
      token,
      user: {
        id: userRow.id,
        uid: userRow.uid,
        username: userRow.username,
        email: userRow.email,
        role: userRow.role,
        isActive: userRow.isActive,
        permissions: resolveEffectivePermissions(userRow.role, userRow.permissions),
        fullName,
        position: userRow.position,
        phone: userRow.phone,
        avatarUrl: userRow.avatarUrl,
        themePreference: userRow.themePreference || 'light',
      },
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Terjadi kesalahan saat memproses login.' });
  }
});

app.post('/api/auth/forgot-password', async (req, res) => {
  try {
    const { identifier, reason } = req.body || {};
    if (typeof identifier !== 'string' || identifier.trim().length < 2) {
      return res.status(400).json({ error: 'Masukkan username atau email terdaftar.' });
    }

    const cleanId = identifier.trim().toLowerCase();
    const userRow = await findUserForLogin(cleanId);

    if (userRow) {
      await createNotification({
        title: 'Permintaan Reset Password',
        message: `Pengguna "${userRow.username}" (${userRow.fullName || userRow.email}) mengajukan reset password.${reason ? ` Catatan: ${String(reason).slice(0, 120)}` : ''}`,
        category: 'WARNING',
      });
      await logActivity({
        userId: userRow.id,
        userName: userRow.fullName || userRow.username,
        action: 'FORGOT_PASSWORD_REQUEST',
        entityType: 'USER',
        entityId: userRow.id,
        description: `Permintaan reset password diajukan untuk akun ${userRow.username}.`,
      });
    }

    // Generic response to prevent account enumeration
    res.json({
      message:
        'Permintaan reset password telah dikirimkan ke Administrator sekolah. Silakan hubungi Administrator untuk verifikasi dan pembaruan kata sandi.',
    });
  } catch (error) {
    console.error('Forgot password error:', error);
    res.status(500).json({ error: 'Gagal memproses permintaan reset password.' });
  }
});

// ---------------------------------------------------------------------------
// Authenticated Profile & Session Routes
// ---------------------------------------------------------------------------

app.post('/api/auth/firebase-sync', requireAuth, async (req: AuthRequest, res) => {
  const user = req.authUser!;
  await logActivity({
    userId: user.id,
    userName: user.fullName,
    action: 'LOGIN_GOOGLE',
    entityType: 'SYSTEM',
    description: `${user.fullName} masuk menggunakan akun Google (${user.email}).`,
  });
  res.json({ user });
});

app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
  res.json({ user: req.authUser });
});

app.put('/api/auth/profile', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.authUser!;
    const { fullName, phone, position, themePreference, currentPassword, newPassword } =
      req.body || {};

    if (newPassword !== undefined) {
      if (typeof newPassword !== 'string' || newPassword.length < 6) {
        return res
          .status(400)
          .json({ error: 'Password baru minimal 6 karakter.' });
      }
      const [dbUser] = await db
        .select()
        .from(users)
        .where(eq(users.id, user.id))
        .limit(1);

      if (dbUser?.passwordHash) {
        if (!currentPassword || !verifyPassword(String(currentPassword), dbUser.passwordHash)) {
          return res.status(400).json({ error: 'Password saat ini tidak sesuai.' });
        }
      }

      await db
        .update(users)
        .set({ passwordHash: hashPassword(newPassword), updatedAt: new Date() })
        .where(eq(users.id, user.id));
    }

    await db
      .insert(profiles)
      .values({
        userId: user.id,
        fullName: typeof fullName === 'string' && fullName.trim() ? fullName.trim() : user.fullName,
        phone: typeof phone === 'string' ? phone.trim() : user.phone,
        position: typeof position === 'string' ? position.trim() : user.position,
        themePreference:
          themePreference === 'dark' || themePreference === 'light'
            ? themePreference
            : user.themePreference,
      })
      .onConflictDoUpdate({
        target: profiles.userId,
        set: {
          ...(typeof fullName === 'string' && fullName.trim()
            ? { fullName: fullName.trim() }
            : {}),
          ...(phone !== undefined ? { phone: phone ? String(phone).trim() : null } : {}),
          ...(position !== undefined
            ? { position: position ? String(position).trim() : null }
            : {}),
          ...(themePreference === 'dark' || themePreference === 'light'
            ? { themePreference }
            : {}),
          updatedAt: new Date(),
        },
      });

    await logActivity({
      userId: user.id,
      userName: user.fullName,
      action: 'UPDATE_PROFILE',
      entityType: 'USER',
      entityId: user.id,
      description: `${user.fullName} memperbarui profil akun.`,
    });

    const [updatedProfile] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.userId, user.id))
      .limit(1);

    res.json({
      user: {
        ...user,
        fullName: updatedProfile?.fullName || user.fullName,
        phone: updatedProfile?.phone ?? user.phone,
        position: updatedProfile?.position ?? user.position,
        themePreference: updatedProfile?.themePreference || user.themePreference,
      },
    });
  } catch (error) {
    console.error('Update profile error:', error);
    res.status(500).json({ error: 'Gagal memperbarui profil pengguna.' });
  }
});

// ---------------------------------------------------------------------------
// Academic Years Routes
// ---------------------------------------------------------------------------

app.get('/api/academic-years', requireAuth, async (_req, res) => {
  try {
    const years = await getAcademicYears();
    res.json({ years });
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Gagal memuat tahun ajaran.',
    });
  }
});

app.post(
  '/api/academic-years',
  requireAuth,
  requirePermission('canManageAcademicYears'),
  async (req: AuthRequest, res) => {
    try {
      const {
        code,
        name,
        registrationPrefix,
        startDate,
        endDate,
        quota,
        initialPaymentNominal,
        notes,
        activateImmediately,
      } = req.body || {};
      if (typeof code !== 'string' || !code.trim() || typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'Kode dan nama tahun ajaran wajib diisi.' });
      }
      const created = await createAcademicYear(
        {
          code,
          name,
          registrationPrefix,
          startDate,
          endDate,
          quota: quota ? Number(quota) : 250,
          initialPaymentNominal:
            initialPaymentNominal !== undefined ? Math.max(0, Number(initialPaymentNominal) || 0) : 0,
          notes,
          activateImmediately: Boolean(activateImmediately),
        },
        req.authUser!.id,
      );

      await logActivity({
        userId: req.authUser!.id,
        userName: req.authUser!.fullName,
        action: 'CREATE_YEAR',
        entityType: 'ACADEMIC_YEAR',
        entityId: created.id,
        description: `Menambahkan tahun ajaran ${created.code} (${created.name}).`,
      });

      res.status(201).json({ year: created });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Gagal menambahkan tahun ajaran.',
      });
    }
  },
);

app.put(
  '/api/academic-years/:id',
  requireAuth,
  requirePermission('canManageAcademicYears'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      if (Number.isNaN(id)) return res.status(400).json({ error: 'ID tidak valid.' });

      const updated = await updateAcademicYear(id, req.body || {});
      if (!updated) return res.status(404).json({ error: 'Tahun ajaran tidak ditemukan.' });

      await logActivity({
        userId: req.authUser!.id,
        userName: req.authUser!.fullName,
        action: 'UPDATE_YEAR',
        entityType: 'ACADEMIC_YEAR',
        entityId: id,
        description: `Memperbarui tahun ajaran ${updated.code}.`,
      });

      res.json({ year: updated });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Gagal memperbarui tahun ajaran.',
      });
    }
  },
);

app.post(
  '/api/academic-years/:id/activate',
  requireAuth,
  requirePermission('canManageAcademicYears'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      if (Number.isNaN(id)) return res.status(400).json({ error: 'ID tidak valid.' });

      const activated = await activateAcademicYear(id);
      if (!activated) return res.status(404).json({ error: 'Tahun ajaran tidak ditemukan.' });

      await logActivity({
        userId: req.authUser!.id,
        userName: req.authUser!.fullName,
        action: 'ACTIVATE_YEAR',
        entityType: 'ACADEMIC_YEAR',
        entityId: id,
        description: `Mengaktifkan tahun ajaran ${activated.code} sebagai periode aktif.`,
      });

      res.json({ year: activated });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Gagal mengaktifkan tahun ajaran.',
      });
    }
  },
);

app.post(
  '/api/academic-years/:id/status',
  requireAuth,
  requirePermission('canManageAcademicYears'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      const { status } = req.body || {};
      if (Number.isNaN(id) || !['ACTIVE', 'CLOSED', 'ARCHIVED'].includes(status)) {
        return res.status(400).json({ error: 'Parameter status tidak valid.' });
      }

      const updated = await setAcademicYearStatus(id, status);
      if (!updated) return res.status(404).json({ error: 'Tahun ajaran tidak ditemukan.' });

      await logActivity({
        userId: req.authUser!.id,
        userName: req.authUser!.fullName,
        action: 'CHANGE_YEAR_STATUS',
        entityType: 'ACADEMIC_YEAR',
        entityId: id,
        description: `Mengubah status tahun ajaran ${updated.code} menjadi ${status}.`,
      });

      res.json({ year: updated });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Gagal mengubah status tahun ajaran.',
      });
    }
  },
);

// ---------------------------------------------------------------------------
// Dashboard Analytics
// ---------------------------------------------------------------------------

app.get('/api/dashboard/stats', requireAuth, async (req, res) => {
  try {
    const yearParam = req.query.academicYearId
      ? Number.parseInt(String(req.query.academicYearId), 10)
      : undefined;
    const stats = await getDashboardStats(
      yearParam && !Number.isNaN(yearParam) ? yearParam : undefined,
    );
    res.json(stats);
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Gagal memuat statistik dashboard.',
    });
  }
});

// ---------------------------------------------------------------------------
// Applicants Routes
// ---------------------------------------------------------------------------

app.get('/api/applicants', requireAuth, async (req, res) => {
  try {
    const data = await listApplicants({
      academicYearId: req.query.academicYearId ? String(req.query.academicYearId) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      gender: req.query.gender ? String(req.query.gender) : undefined,
      originSchool: req.query.originSchool ? String(req.query.originSchool) : undefined,
      district: req.query.district ? String(req.query.district) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
      registrationPath: req.query.registrationPath
        ? String(req.query.registrationPath)
        : undefined,
      registrationMode: req.query.registrationMode
        ? String(req.query.registrationMode)
        : undefined,
      fileReturnStatus: req.query.fileReturnStatus
        ? String(req.query.fileReturnStatus)
        : undefined,
      interviewStatus: req.query.interviewStatus
        ? String(req.query.interviewStatus)
        : undefined,
      initialPaymentStatus: req.query.initialPaymentStatus
        ? String(req.query.initialPaymentStatus)
        : undefined,
      sortBy: req.query.sortBy ? String(req.query.sortBy) : undefined,
      sortDir: req.query.sortDir === 'asc' ? 'asc' : 'desc',
      page: req.query.page ? Number.parseInt(String(req.query.page), 10) : 1,
      pageSize: req.query.pageSize ? Number.parseInt(String(req.query.pageSize), 10) : 15,
    });
    res.json(data);
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Gagal memuat data pendaftar.',
    });
  }
});

app.get('/api/applicants/next-number', requireAuth, async (req, res) => {
  try {
    const academicYearId = Number.parseInt(String(req.query.academicYearId || ''), 10);
    if (Number.isNaN(academicYearId)) {
      return res.status(400).json({ error: 'academicYearId tidak valid.' });
    }
    const nextNumber = await generateNextRegistrationNumber(academicYearId);
    res.json({ nextNumber });
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Gagal membuat pratinjau nomor pendaftaran.',
    });
  }
});

app.get('/api/applicants/check-nisn', requireAuth, async (req, res) => {
  try {
    const nisn = String(req.query.nisn || '');
    const academicYearId = Number.parseInt(String(req.query.academicYearId || ''), 10);
    const excludeId = req.query.excludeId
      ? Number.parseInt(String(req.query.excludeId), 10)
      : undefined;
    if (Number.isNaN(academicYearId)) {
      return res.status(400).json({ error: 'academicYearId tidak valid.' });
    }
    const result = await checkDuplicateNisn(nisn, academicYearId, excludeId);
    res.json(result);
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Gagal memeriksa NISN.',
    });
  }
});

app.get('/api/applicants/:id', requireAuth, async (req, res) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    if (Number.isNaN(id)) return res.status(400).json({ error: 'ID tidak valid.' });
    const detail = await getApplicantDetail(id);
    if (!detail) return res.status(404).json({ error: 'Data pendaftar tidak ditemukan.' });
    res.json({ applicant: detail });
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Gagal memuat detail pendaftar.',
    });
  }
});

app.post(
  '/api/applicants',
  requireAuth,
  requirePermission('canCreateApplicant'),
  async (req: AuthRequest, res) => {
    try {
      const body = req.body || {};
      if (
        !body.academicYearId ||
        !body.fullName ||
        !body.gender ||
        !body.nisn ||
        !body.birthPlace ||
        !body.birthDate ||
        !body.religion ||
        !body.address ||
        !body.village ||
        !body.district ||
        !body.city ||
        !body.province ||
        !body.whatsappNumber ||
        !body.originSchoolName ||
        !body.graduationYear ||
        !body.registrationPath ||
        !body.parent?.fatherName ||
        !body.parent?.motherName
      ) {
        return res.status(400).json({
          error: 'Mohon lengkapi seluruh kolom wajib pada formulir pendaftaran.',
        });
      }

      if (
        body.initialPaymentStatus !== undefined &&
        body.initialPaymentStatus !== null &&
        body.initialPaymentStatus !== '' &&
        !(INITIAL_PAYMENT_STATUS_VALUES as readonly string[]).includes(body.initialPaymentStatus)
      ) {
        return res.status(400).json({ error: 'Status pembayaran awal tidak valid.' });
      }

      const result = await createApplicant(
        body,
        req.authUser!.id,
        req.authUser!.fullName,
      );
      res.status(201).json(result);
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Gagal menyimpan data pendaftar.',
      });
    }
  },
);

app.put(
  '/api/applicants/:id',
  requireAuth,
  requirePermission('canEditApplicant'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      if (Number.isNaN(id)) return res.status(400).json({ error: 'ID tidak valid.' });

      if (
        req.body?.initialPaymentStatus !== undefined &&
        req.body?.initialPaymentStatus !== null &&
        req.body?.initialPaymentStatus !== '' &&
        !(INITIAL_PAYMENT_STATUS_VALUES as readonly string[]).includes(
          req.body.initialPaymentStatus,
        )
      ) {
        return res.status(400).json({ error: 'Status pembayaran awal tidak valid.' });
      }

      const result = await updateApplicant(
        id,
        req.body,
        req.authUser!.id,
        req.authUser!.fullName,
      );
      if (!result) return res.status(404).json({ error: 'Data pendaftar tidak ditemukan.' });
      res.json(result);
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Gagal memperbarui data pendaftar.',
      });
    }
  },
);

app.patch(
  '/api/applicants/:id/status',
  requireAuth,
  requirePermission('canVerifyApplicant'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      const { status, notes } = req.body || {};
      const validStatuses = [
        'Menunggu Verifikasi',
        'Berkas Belum Lengkap',
        'Terverifikasi',
        'Diterima',
        'Tidak Diterima',
      ];
      if (Number.isNaN(id) || !validStatuses.includes(status)) {
        return res.status(400).json({ error: 'Status pendaftaran tidak valid.' });
      }

      const updated = await updateApplicantStatus(
        id,
        status,
        notes,
        req.authUser!.id,
        req.authUser!.fullName,
      );
      if (!updated) return res.status(404).json({ error: 'Data pendaftar tidak ditemukan.' });
      res.json({ applicant: updated });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Gagal memperbarui status.',
      });
    }
  },
);

app.patch(
  '/api/applicants/:id/process',
  requireAuth,
  requirePermission('canVerifyApplicant'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      if (Number.isNaN(id)) return res.status(400).json({ error: 'ID tidak valid.' });

      const body = req.body || {};
      const validAcceptance = [
        'Menunggu Verifikasi',
        'Berkas Belum Lengkap',
        'Terverifikasi',
        'Diterima',
        'Tidak Diterima',
      ];
      const validFileStatuses = ['Belum kembali', 'Sudah kembali', 'Berkas belum lengkap'];
      const validInterviewStatuses = [
        'Belum wawancara',
        'Sudah wawancara',
        'Dijadwalkan wawancara',
        'Wawancara dijadwalkan ulang',
      ];
      const validPaymentStatuses: readonly string[] = INITIAL_PAYMENT_STATUS_VALUES;

      if (body.currentStatus !== undefined && !validAcceptance.includes(body.currentStatus)) {
        return res.status(400).json({ error: 'Status penerimaan tidak valid.' });
      }
      if (body.fileReturnStatus !== undefined && !validFileStatuses.includes(body.fileReturnStatus)) {
        return res.status(400).json({ error: 'Status pengembalian berkas tidak valid.' });
      }
      if (body.interviewStatus !== undefined && !validInterviewStatuses.includes(body.interviewStatus)) {
        return res.status(400).json({ error: 'Status wawancara tidak valid.' });
      }
      if (
        body.initialPaymentStatus !== undefined &&
        !validPaymentStatuses.includes(body.initialPaymentStatus)
      ) {
        return res.status(400).json({ error: 'Status pembayaran awal tidak valid.' });
      }

      const updated = await updateApplicantProcess(
        id,
        {
          currentStatus: body.currentStatus,
          statusNote: body.statusNote,
          fileReturnStatus: body.fileReturnStatus,
          fileSubmittedDate: body.fileSubmittedDate,
          fileReturnedDate: body.fileReturnedDate,
          fileNotes: body.fileNotes,
          fileReceiverName: body.fileReceiverName,
          interviewStatus: body.interviewStatus,
          interviewDate: body.interviewDate,
          interviewTime: body.interviewTime,
          interviewerName: body.interviewerName,
          interviewNotes: body.interviewNotes,
          initialPaymentStatus: body.initialPaymentStatus,
          initialPaymentAmount:
            body.initialPaymentAmount !== undefined
              ? Math.max(0, Number(body.initialPaymentAmount) || 0)
              : undefined,
          initialPaymentDate: body.initialPaymentDate,
          initialPaymentMethod: body.initialPaymentMethod,
          initialPaymentReceiptNumber: body.initialPaymentReceiptNumber,
          initialPaymentProofData: body.initialPaymentProofData,
          initialPaymentProofName: body.initialPaymentProofName,
          initialPaymentVerifierName: body.initialPaymentVerifierName,
        },
        req.authUser!.id,
        req.authUser!.fullName,
      );
      if (!updated) return res.status(404).json({ error: 'Data pendaftar tidak ditemukan.' });
      res.json({ applicant: updated });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Gagal memperbarui status proses.',
      });
    }
  },
);

app.delete(
  '/api/applicants/:id',
  requireAuth,
  requirePermission('canDeleteApplicant'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      if (Number.isNaN(id)) return res.status(400).json({ error: 'ID tidak valid.' });
      const deleted = await deleteApplicant(id, req.authUser!.id, req.authUser!.fullName);
      if (!deleted) return res.status(404).json({ error: 'Data pendaftar tidak ditemukan.' });
      res.json({ deleted });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Gagal menghapus data pendaftar.',
      });
    }
  },
);

// ---------------------------------------------------------------------------
// Payments, Fee Breakdown & Uniform Purchasing Routes
// ---------------------------------------------------------------------------

app.get('/api/payments/overview', requireAuth, async (req, res) => {
  try {
    const yearParam = req.query.academicYearId
      ? Number.parseInt(String(req.query.academicYearId), 10)
      : undefined;
    const search = req.query.search ? String(req.query.search) : undefined;
    const data = await listPaymentsOverview(
      yearParam && !Number.isNaN(yearParam) ? yearParam : undefined,
      search,
    );
    res.json(data);
  } catch (error) {
    res.status(500).json({
      error:
        error instanceof Error
          ? error.message
          : 'Gagal memuat ringkasan pembayaran dan seragam.',
    });
  }
});

app.put(
  '/api/applicants/:id/payment-details',
  requireAuth,
  requirePermission('canVerifyApplicant'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      if (Number.isNaN(id)) return res.status(400).json({ error: 'ID tidak valid.' });

      if (
        req.body?.initialPaymentStatus !== undefined &&
        req.body?.initialPaymentStatus !== null &&
        req.body?.initialPaymentStatus !== '' &&
        !(INITIAL_PAYMENT_STATUS_VALUES as readonly string[]).includes(
          req.body.initialPaymentStatus,
        )
      ) {
        return res.status(400).json({ error: 'Status pembayaran awal tidak valid.' });
      }

      const detail = await upsertApplicantPaymentDetails(
        id,
        req.body || {},
        req.authUser!.id,
        req.authUser!.fullName,
      );
      if (!detail) return res.status(404).json({ error: 'Data pendaftar tidak ditemukan.' });
      res.json({ applicant: detail });
    } catch (error) {
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'Gagal menyimpan rincian biaya dan seragam.',
      });
    }
  },
);

app.post(
  '/api/applicants/:id/payment-transactions',
  requireAuth,
  requirePermission('canVerifyApplicant'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      if (Number.isNaN(id)) return res.status(400).json({ error: 'ID tidak valid.' });

      const body = req.body || {};
      const detail = await addApplicantPaymentTransaction(
        id,
        {
          amount: Number(body.amount) || 0,
          paymentDate: body.paymentDate ? String(body.paymentDate) : undefined,
          paymentMethod: body.paymentMethod ? String(body.paymentMethod) : undefined,
          receiptNumber: body.receiptNumber ?? null,
          verifierName: body.verifierName ?? null,
          verifierNiy: body.verifierNiy !== undefined ? body.verifierNiy : undefined,
          status:
            body.status === 'MENUNGGU_KONFIRMASI' ? 'MENUNGGU_KONFIRMASI' : 'TERKONFIRMASI',
          allocationMode: body.allocationMode ? String(body.allocationMode) : undefined,
          allocationCategory: body.allocationCategory
            ? String(body.allocationCategory)
            : 'AUTO',
          allocations: Array.isArray(body.allocations) ? body.allocations : undefined,
          notes: body.notes ?? null,
          proofData: body.proofData ?? null,
          proofName: body.proofName ?? null,
        },
        req.authUser!.id,
        req.authUser!.fullName,
      );
      if (!detail) return res.status(404).json({ error: 'Data pendaftar tidak ditemukan.' });
      res.status(201).json({ applicant: detail });
    } catch (error) {
      res.status(400).json({
        error:
          error instanceof Error
            ? error.message
            : 'Gagal mencatat transaksi pembayaran.',
      });
    }
  },
);

app.patch(
  '/api/applicants/:id/payment-transactions/:txId',
  requireAuth,
  requirePermission('canVerifyApplicant'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      const txId = Number.parseInt(req.params.txId, 10);
      const { status } = req.body || {};
      if (
        Number.isNaN(id) ||
        Number.isNaN(txId) ||
        !['TERKONFIRMASI', 'MENUNGGU_KONFIRMASI'].includes(status)
      ) {
        return res.status(400).json({ error: 'Parameter transaksi pembayaran tidak valid.' });
      }
      const detail = await updateApplicantPaymentTransactionStatus(
        id,
        txId,
        status,
        req.authUser!.id,
        req.authUser!.fullName,
      );
      if (!detail) {
        return res.status(404).json({ error: 'Transaksi pembayaran tidak ditemukan.' });
      }
      res.json({ applicant: detail });
    } catch (error) {
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'Gagal memperbarui status transaksi pembayaran.',
      });
    }
  },
);

app.delete(
  '/api/applicants/:id/payment-transactions/:txId',
  requireAuth,
  requirePermission('canVerifyApplicant'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      const txId = Number.parseInt(req.params.txId, 10);
      if (Number.isNaN(id) || Number.isNaN(txId)) {
        return res.status(400).json({ error: 'Parameter tidak valid.' });
      }
      const detail = await deleteApplicantPaymentTransaction(
        id,
        txId,
        req.authUser!.id,
        req.authUser!.fullName,
      );
      if (!detail) {
        return res.status(404).json({ error: 'Transaksi pembayaran tidak ditemukan.' });
      }
      res.json({ applicant: detail });
    } catch (error) {
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'Gagal menghapus transaksi pembayaran.',
      });
    }
  },
);

// ---------------------------------------------------------------------------
// Tes Potensi Akademik (TPA) Routes
// ---------------------------------------------------------------------------

app.get('/api/tpa/overview', requireAuth, async (req, res) => {
  try {
    const yearParam = req.query.academicYearId
      ? Number.parseInt(String(req.query.academicYearId), 10)
      : undefined;
    const data = await getTpaWorkspace(
      yearParam && !Number.isNaN(yearParam) ? yearParam : undefined,
    );
    res.json(data);
  } catch (error) {
    res.status(500).json({
      error:
        error instanceof Error
          ? error.message
          : 'Gagal memuat data Tes Potensi Akademik (TPA).',
    });
  }
});

app.put(
  '/api/tpa/threshold',
  requireAuth,
  requirePermission('canVerifyApplicant'),
  async (req: AuthRequest, res) => {
    try {
      const { academicYearId, passingScore, reason } = req.body || {};
      const yearId = Number.parseInt(String(academicYearId || ''), 10);
      if (Number.isNaN(yearId)) {
        return res.status(400).json({ error: 'academicYearId tidak valid.' });
      }
      const data = await updateTpaThreshold(
        yearId,
        Number(passingScore),
        typeof reason === 'string' ? reason : undefined,
        req.authUser!.id,
        req.authUser!.fullName,
      );
      res.json(data);
    } catch (error) {
      res.status(400).json({
        error:
          error instanceof Error ? error.message : 'Gagal memperbarui batas kelulusan TPA.',
      });
    }
  },
);

app.post(
  '/api/tpa/scores',
  requireAuth,
  requirePermission('canVerifyApplicant'),
  async (req: AuthRequest, res) => {
    try {
      const { academicYearId, entries } = req.body || {};
      const yearId = academicYearId ? Number.parseInt(String(academicYearId), 10) : undefined;
      const data = await upsertTpaScoresBulk(
        entries,
        req.authUser!.id,
        req.authUser!.fullName,
        yearId && !Number.isNaN(yearId) ? yearId : undefined,
      );
      res.json(data);
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Gagal menyimpan nilai TPA.',
      });
    }
  },
);

app.patch(
  '/api/tpa/applicants/:id/status',
  requireAuth,
  requirePermission('canVerifyApplicant'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      if (Number.isNaN(id)) return res.status(400).json({ error: 'ID peserta tidak valid.' });

      const { manualOverrideStatus, reason } = req.body || {};
      const normalizedStatus =
        manualOverrideStatus === 'DITERIMA' || manualOverrideStatus === 'BELUM DITERIMA'
          ? manualOverrideStatus
          : null;

      const data = await overrideTpaApplicantStatus(
        id,
        normalizedStatus,
        typeof reason === 'string' ? reason : undefined,
        req.authUser!.id,
        req.authUser!.fullName,
      );
      if (!data) return res.status(404).json({ error: 'Data peserta tidak ditemukan.' });
      res.json(data);
    } catch (error) {
      res.status(400).json({
        error:
          error instanceof Error ? error.message : 'Gagal memperbarui penetapan status TPA.',
      });
    }
  },
);

app.post(
  '/api/tpa/announcements',
  requireAuth,
  requirePermission('canVerifyApplicant'),
  async (req: AuthRequest, res) => {
    try {
      const body = req.body || {};
      const academicYearId = Number.parseInt(String(body.academicYearId || ''), 10);
      if (Number.isNaN(academicYearId)) {
        return res.status(400).json({ error: 'Tahun ajaran tidak valid.' });
      }
      const result = await createTpaAnnouncement(
        {
          academicYearId,
          academicYearCode:
            typeof body.academicYearCode === 'string' ? body.academicYearCode : undefined,
          announcementNumber:
            typeof body.announcementNumber === 'string' ? body.announcementNumber : undefined,
          announcementDate:
            typeof body.announcementDate === 'string' ? body.announcementDate : undefined,
          announcementType: body.announcementType,
          documentType:
            body.documentType === 'INDIVIDUAL' ||
            body.documentType === 'KOLEKTIF' ||
            body.documentType === 'BERITA_ACARA'
              ? body.documentType
              : undefined,
          selectionMode: body.selectionMode === 'COUNT' ? 'COUNT' : 'MANUAL',
          showScores: body.showScores !== false,
          sortMode:
            body.sortMode === 'REG_ASC' || body.sortMode === 'NAME_ASC'
              ? body.sortMode
              : 'RANK_ASC',
          applicantIds: Array.isArray(body.applicantIds)
            ? body.applicantIds
                .map((v: unknown) => Number(v))
                .filter((n: number) => Number.isInteger(n) && n > 0)
            : [],
          notes: typeof body.notes === 'string' ? body.notes : null,
          beritaAcaraMeta:
            body.beritaAcaraMeta && typeof body.beritaAcaraMeta === 'object'
              ? body.beritaAcaraMeta
              : undefined,
        },
        req.authUser!.id,
        req.authUser!.fullName,
      );
      res.status(201).json(result);
    } catch (error) {
      res.status(400).json({
        error:
          error instanceof Error
            ? error.message
            : 'Gagal menerbitkan pengumuman hasil TPA.',
      });
    }
  },
);

app.delete(
  '/api/tpa/announcements/:id',
  requireAuth,
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      if (Number.isNaN(id)) return res.status(400).json({ error: 'ID tidak valid.' });
      const deleted = await deleteTpaAnnouncement(
        id,
        req.authUser!.id,
        req.authUser!.fullName,
      );
      if (!deleted) {
        return res.status(404).json({ error: 'Riwayat pengumuman tidak ditemukan.' });
      }
      res.json({ deleted });
    } catch (error) {
      res.status(500).json({
        error:
          error instanceof Error ? error.message : 'Gagal menghapus riwayat pengumuman TPA.',
      });
    }
  },
);

app.put(
  '/api/tpa/integration-settings',
  requireAuth,
  requirePermission('canVerifyApplicant'),
  async (req: AuthRequest, res) => {
    try {
      const academicYearId = Number.parseInt(String(req.body?.academicYearId || ''), 10);
      if (Number.isNaN(academicYearId)) {
        return res.status(400).json({ error: 'Tahun ajaran wajib dipilih.' });
      }
      const workspace = await updateTpaIntegrationSettings(
        {
          academicYearId,
          googleFormUrl: req.body?.googleFormUrl,
          googleSheetUrl: req.body?.googleSheetUrl,
          gasWebhookUrl: req.body?.gasWebhookUrl,
          tpaScheduleInfo: req.body?.tpaScheduleInfo,
        },
        req.authUser!.id,
        req.authUser!.fullName,
      );
      res.json(workspace);
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'Gagal menyimpan konfigurasi integrasi TPA.';
      const status =
        msg.includes('URL') || msg.includes('Tahun ajaran') ? 400 : 500;
      res.status(status).json({ error: msg });
    }
  },
);

app.post(
  '/api/tpa/sync-sheets',
  requireAuth,
  requirePermission('canVerifyApplicant'),
  async (req: AuthRequest, res) => {
    try {
      const academicYearId = req.body?.academicYearId
        ? Number.parseInt(String(req.body.academicYearId), 10)
        : undefined;
      const result = await syncTpaFromGoogleSheets({
        academicYearId:
          academicYearId && !Number.isNaN(academicYearId) ? academicYearId : undefined,
        sheetUrl: typeof req.body?.sheetUrl === 'string' ? req.body.sheetUrl : undefined,
        overwriteExisting: Boolean(req.body?.overwriteExisting),
        userId: req.authUser!.id,
        userName: req.authUser!.fullName,
      });
      res.json(result);
    } catch (error) {
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'Gagal menyinkronkan nilai TPA dari Google Sheets.',
      });
    }
  },
);

app.post(
  '/api/tpa/test-integration',
  requireAuth,
  requirePermission('canVerifyApplicant'),
  async (req: AuthRequest, res) => {
    try {
      const academicYearId = req.body?.academicYearId
        ? Number.parseInt(String(req.body.academicYearId), 10)
        : undefined;
      const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
      const host = req.get('x-forwarded-host') || req.get('host');
      const requestOrigin = host ? `${proto}://${host}` : undefined;
      const diagnostic = await diagnoseTpaIntegrationConnection({
        academicYearId:
          academicYearId && !Number.isNaN(academicYearId) ? academicYearId : undefined,
        port: PORT,
        requestOrigin,
      });
      res.json(diagnostic);
    } catch (error) {
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : 'Gagal menguji koneksi integrasi TPA.',
      });
    }
  },
);

function normalizeWebhookSyncRecord(raw: unknown): {
  rowNumber?: number;
  timestamp?: string | null;
  registrationNumber?: string | null;
  fullName?: string | null;
  originSchoolName?: string | null;
  token?: string | null;
  rawScore?: string | number | null;
  email?: string | null;
} | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const asNullableStr = (val: unknown): string | null => {
    if (val === null || val === undefined) return null;
    const str = String(val).trim();
    return str || null;
  };
  const rawScoreVal = r.rawScore ?? r.score ?? r.skor ?? r.nilai ?? null;
  const parsedRowNum = Number.parseInt(String(r.rowNumber ?? ''), 10);
  return {
    rowNumber: Number.isNaN(parsedRowNum) ? undefined : parsedRowNum,
    timestamp: asNullableStr(r.timestamp ?? r.Timestamp ?? r.waktu),
    registrationNumber: asNullableStr(
      r.registrationNumber ?? r.noPendaftaran ?? r.nomorPendaftaran,
    ),
    fullName: asNullableStr(r.fullName ?? r.namaLengkap ?? r.nama ?? r.namaSiswa),
    originSchoolName: asNullableStr(
      r.originSchoolName ?? r.originSchool ?? r.asalSekolah ?? r.sekolahAsal,
    ),
    token: asNullableStr(r.token ?? r.TOKEN),
    rawScore:
      typeof rawScoreVal === 'number' || typeof rawScoreVal === 'string'
        ? rawScoreVal
        : rawScoreVal === null
          ? null
          : String(rawScoreVal),
    email: asNullableStr(r.email ?? r.emailAddress),
  };
}

app.post('/api/tpa/gas-webhook', async (req, res) => {
  try {
    const configuredSecret = (process.env.TPA_SYNC_SECRET || '').trim();
    if (!configuredSecret) {
      return res.status(503).json({
        error:
          'TPA_SYNC_SECRET belum dikonfigurasi pada server (process.env.TPA_SYNC_SECRET kosong).',
      });
    }

    const headerSecret =
      (typeof req.headers['x-tpa-sync-secret'] === 'string'
        ? req.headers['x-tpa-sync-secret']
        : '') ||
      (typeof req.headers.authorization === 'string' &&
      req.headers.authorization.startsWith('Bearer ')
        ? req.headers.authorization.slice(7)
        : '');

    const expectedBuf = Buffer.from(configuredSecret, 'utf8');
    const providedBuf = Buffer.from(headerSecret.trim(), 'utf8');
    if (
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      return res.status(401).json({
        error:
          'Secret sinkronisasi TPA tidak cocok. Pastikan nilai TPA_SYNC_SECRET pada Script Properties Google Apps Script sama dengan environment server.',
      });
    }

    const body = (req.body || {}) as Record<string, unknown>;
    if (body.ping === true || body.testConnection === true) {
      return res.json({
        ok: true,
        mode: 'ping',
        timestamp: new Date().toISOString(),
        message: 'Koneksi webhook Google Apps Script terverifikasi dengan TPA_SYNC_SECRET.',
      });
    }

    const academicYearId = body.academicYearId
      ? Number.parseInt(String(body.academicYearId), 10)
      : undefined;

    const candidateList = Array.isArray(body.records) ? body.records : [body];
    const rawRecords = candidateList
      .map(normalizeWebhookSyncRecord)
      .filter(
        (rec): rec is NonNullable<ReturnType<typeof normalizeWebhookSyncRecord>> =>
          Boolean(
            rec &&
              (rec.fullName ||
                rec.registrationNumber ||
                rec.token ||
                (rec.rawScore !== null && rec.rawScore !== undefined && String(rec.rawScore).trim() !== '')),
          ),
      );

    if (rawRecords.length === 0) {
      return res.status(400).json({ error: 'Payload data peserta TPA kosong atau tidak valid.' });
    }

    const result = await syncTpaScoresFromRecords({
      academicYearId:
        academicYearId && !Number.isNaN(academicYearId) ? academicYearId : undefined,
      records: rawRecords,
      source: 'GAS_WEBHOOK',
      overwriteExisting: Boolean(body.overwriteExisting),
      userId: null,
      userName: 'Google Apps Script',
    });

    res.json(result);
  } catch (error) {
    res.status(500).json({
      error:
        error instanceof Error
          ? error.message
          : 'Gagal memproses webhook sinkronisasi TPA.',
    });
  }
});

// ---------------------------------------------------------------------------
// Reports & Recap Routes
// ---------------------------------------------------------------------------

app.get(
  '/api/reports/summary',
  requireAuth,
  requirePermission('canViewReports'),
  async (req, res) => {
    try {
      const yearParam = req.query.academicYearId
        ? Number.parseInt(String(req.query.academicYearId), 10)
        : undefined;
      const startDate = req.query.startDate ? String(req.query.startDate) : undefined;
      const endDate = req.query.endDate ? String(req.query.endDate) : undefined;
      const summary = await getReportSummary(
        yearParam && !Number.isNaN(yearParam) ? yearParam : undefined,
        startDate,
        endDate,
      );
      res.json(summary);
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Gagal menyusun laporan.',
      });
    }
  },
);

// ---------------------------------------------------------------------------
// User Management Routes (Admin Only)
// ---------------------------------------------------------------------------

app.get('/api/users', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const list = await listUsers();
    res.json({ users: list });
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Gagal memuat pengguna.',
    });
  }
});

app.post('/api/users', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const { username, email, password, role, fullName, phone, position, permissions } =
      req.body || {};
    const validRoles = ['ADMINISTRATOR', 'OPERATOR', 'KEPALA_SEKOLAH', 'PANITIA'];
    if (
      typeof username !== 'string' ||
      username.trim().length < 3 ||
      typeof email !== 'string' ||
      !email.includes('@') ||
      typeof password !== 'string' ||
      password.length < 6 ||
      !validRoles.includes(role) ||
      typeof fullName !== 'string' ||
      !fullName.trim()
    ) {
      return res.status(400).json({
        error:
          'Lengkapi username (min. 3 karakter), email valid, password (min. 6 karakter), nama lengkap, dan tingkatan akun.',
      });
    }

    const created = await createManagedUser({
      username,
      email,
      password,
      role,
      fullName,
      phone,
      position,
      permissions,
    });

    await logActivity({
      userId: req.authUser!.id,
      userName: req.authUser!.fullName,
      action: 'CREATE_USER',
      entityType: 'USER',
      entityId: created.id,
      description: `Menambahkan pengguna baru ${created.username} (${created.role}).`,
    });

    res.status(201).json({
      user: {
        id: created.id,
        username: created.username,
        email: created.email,
        role: created.role,
        isActive: created.isActive,
      },
    });
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Gagal menambahkan pengguna.',
    });
  }
});

app.put('/api/users/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    if (Number.isNaN(id)) return res.status(400).json({ error: 'ID tidak valid.' });

    const updated = await updateManagedUser(id, req.body || {});
    if (!updated) return res.status(404).json({ error: 'Pengguna tidak ditemukan.' });

    await logActivity({
      userId: req.authUser!.id,
      userName: req.authUser!.fullName,
      action: 'UPDATE_USER',
      entityType: 'USER',
      entityId: id,
      description: `Memperbarui akun dan hak akses pengguna ${updated.username} (${updated.role}).`,
    });

    res.json({
      user: {
        id: updated.id,
        username: updated.username,
        email: updated.email,
        role: updated.role,
        isActive: updated.isActive,
        permissions: resolveEffectivePermissions(updated.role, updated.permissions),
      },
    });
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Gagal memperbarui pengguna.',
    });
  }
});

app.delete('/api/users/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    if (Number.isNaN(id)) return res.status(400).json({ error: 'ID tidak valid.' });
    if (id === req.authUser!.id) {
      return res.status(400).json({ error: 'Tidak dapat menghapus akun yang sedang aktif digunakan.' });
    }

    const [target] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!target) return res.status(404).json({ error: 'Pengguna tidak ditemukan.' });

    await db.delete(users).where(eq(users.id, id));
    await logActivity({
      userId: req.authUser!.id,
      userName: req.authUser!.fullName,
      action: 'DELETE_USER',
      entityType: 'USER',
      entityId: id,
      description: `Menghapus akun pengguna ${target.username}.`,
    });
    res.json({ success: true });
  } catch (error) {
    console.error('Delete user error:', error);
    res.status(500).json({ error: 'Gagal menghapus pengguna.' });
  }
});

// ---------------------------------------------------------------------------
// Settings, Notifications, Logs & Backup Routes
// ---------------------------------------------------------------------------

app.get('/api/settings', requireAuth, async (_req, res) => {
  try {
    const settings = await ensureSchoolSettings();
    res.json({
      settings: {
        ...settings,
        incomeOptions: resolveIncomeOptions(settings.incomeOptions),
        feeConfig: resolveFeeConfig(settings.feeConfig),
        signatureAssets: extractSignatureAssetsFromFeeConfig(settings.feeConfig),
      },
    });
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Gagal memuat pengaturan.',
    });
  }
});

app.put(
  '/api/settings',
  requireAuth,
  requirePermission('canManageSettings'),
  async (req: AuthRequest, res) => {
    try {
      const current = await ensureSchoolSettings();
      const b = req.body || {};
      const sanitizedIncomeOptions = Array.isArray(b.incomeOptions)
        ? b.incomeOptions
            .map((item: unknown) => (typeof item === 'string' ? item.trim() : ''))
            .filter((item: string) => item.length > 0)
        : undefined;

      if (sanitizedIncomeOptions !== undefined && sanitizedIncomeOptions.length === 0) {
        return res.status(400).json({
          error: 'Minimal harus terdapat satu pilihan penghasilan orang tua.',
        });
      }

      const nextFeeConfig: FeeConfig | undefined =
        b.feeConfig && typeof b.feeConfig === 'object'
          ? resolveFeeConfig(b.feeConfig as Partial<FeeConfig>)
          : undefined;

      const existingSigAssets = extractSignatureAssetsFromFeeConfig(current.feeConfig);
      let nextSigAssets: SchoolSignatureAssets | undefined;
      if (b.signatureAssets && typeof b.signatureAssets === 'object') {
        const rawSig = b.signatureAssets as Record<string, unknown>;
        const slots: Array<
          [
            | 'principalSignatureData'
            | 'officialStampData'
            | 'secretarySignatureData'
            | 'secretaryStampData'
            | 'treasurerSignatureData',
            string,
          ]
        > = [
          ['principalSignatureData', 'Tanda Tangan Kepala Sekolah'],
          ['officialStampData', 'Stempel Sekolah'],
          ['secretarySignatureData', 'Tanda Tangan Sekretaris'],
          ['secretaryStampData', 'Stempel Sekretaris'],
          ['treasurerSignatureData', 'Tanda Tangan Bendahara'],
        ];
        const activeFlags: Array<
          | 'principalSignatureActive'
          | 'officialStampActive'
          | 'secretarySignatureActive'
          | 'secretaryStampActive'
          | 'treasurerSignatureActive'
        > = [
          'principalSignatureActive',
          'officialStampActive',
          'secretarySignatureActive',
          'secretaryStampActive',
          'treasurerSignatureActive',
        ];
        const validated: SchoolSignatureAssets = { ...existingSigAssets };
        for (const [key, label] of slots) {
          if (rawSig[key] !== undefined) {
            const check = validateSignatureImageDataUrl(rawSig[key], label);
            if (!check.valid) {
              return res.status(400).json({ error: check.error });
            }
            validated[key] = check.value;
          }
        }
        for (const flagKey of activeFlags) {
          if (typeof rawSig[flagKey] === 'boolean') {
            validated[flagKey] = rawSig[flagKey] as boolean;
          }
        }
        nextSigAssets = validated;
      }

      const persistedFeeConfig =
        nextFeeConfig !== undefined || nextSigAssets !== undefined
          ? mergeSignatureAssetsIntoFeeConfig(
              nextFeeConfig ?? resolveFeeConfig(current.feeConfig),
              nextSigAssets ?? existingSigAssets,
            )
          : undefined;

      const [updated] = await db
        .update(schoolSettings)
        .set({
          ...(typeof b.schoolName === 'string' ? { schoolName: b.schoolName.trim() } : {}),
          ...(typeof b.appName === 'string' ? { appName: b.appName.trim() } : {}),
          ...(typeof b.tagline === 'string' ? { tagline: b.tagline.trim() } : {}),
          ...(b.logoData !== undefined ? { logoData: b.logoData } : {}),
          ...(typeof b.address === 'string' ? { address: b.address.trim() } : {}),
          ...(typeof b.phone === 'string' ? { phone: b.phone.trim() } : {}),
          ...(typeof b.email === 'string' ? { email: b.email.trim() } : {}),
          ...(b.website !== undefined ? { website: b.website } : {}),
          ...(typeof b.principalName === 'string'
            ? { principalName: b.principalName.trim() }
            : {}),
          ...(b.principalNip !== undefined
            ? {
                principalNip:
                  typeof b.principalNip === 'string' ? b.principalNip.trim() : b.principalNip,
              }
            : {}),
          ...(typeof b.committeeHeadName === 'string'
            ? { committeeHeadName: b.committeeHeadName.trim() }
            : {}),
          ...(b.secretaryNiy !== undefined
            ? {
                secretaryNiy:
                  typeof b.secretaryNiy === 'string' ? b.secretaryNiy.trim() : b.secretaryNiy,
              }
            : {}),
          ...(typeof b.treasurerName === 'string'
            ? { treasurerName: b.treasurerName.trim() }
            : {}),
          ...(b.treasurerNiy !== undefined
            ? {
                treasurerNiy:
                  typeof b.treasurerNiy === 'string' ? b.treasurerNiy.trim() : b.treasurerNiy,
              }
            : {}),
          ...(typeof b.regNumberFormat === 'string'
            ? { regNumberFormat: b.regNumberFormat.trim() }
            : {}),
          ...(b.defaultInitialPaymentAmount !== undefined
            ? {
                defaultInitialPaymentAmount: Math.max(
                  0,
                  Number(b.defaultInitialPaymentAmount) || 0,
                ),
              }
            : {}),
          ...(typeof b.notifyOnNewApplicant === 'boolean'
            ? { notifyOnNewApplicant: b.notifyOnNewApplicant }
            : {}),
          ...(typeof b.notifyOnIncompleteDocs === 'boolean'
            ? { notifyOnIncompleteDocs: b.notifyOnIncompleteDocs }
            : {}),
          ...(typeof b.notifyOnDuplicateNisn === 'boolean'
            ? { notifyOnDuplicateNisn: b.notifyOnDuplicateNisn }
            : {}),
          ...(sanitizedIncomeOptions !== undefined
            ? { incomeOptions: sanitizedIncomeOptions }
            : {}),
          ...(persistedFeeConfig !== undefined ? { feeConfig: persistedFeeConfig } : {}),
          updatedAt: new Date(),
        })
        .where(eq(schoolSettings.id, current.id))
        .returning();

      if (nextFeeConfig && b.applyFeeConfigToYearId) {
        const yrId = Number.parseInt(String(b.applyFeeConfigToYearId), 10);
        if (!Number.isNaN(yrId) && yrId > 0) {
          await applyFeeConfigToAcademicYear(yrId, nextFeeConfig);
        }
      }

      await logActivity({
        userId: req.authUser!.id,
        userName: req.authUser!.fullName,
        action: 'UPDATE_SETTINGS',
        entityType: 'SETTINGS',
        description: `${req.authUser!.fullName} memperbarui pengaturan aplikasi, profil sekolah, tanda tangan & stempel resmi, dan kebijakan tarif biaya SPMB.`,
      });

      res.json({
        settings: {
          ...updated,
          incomeOptions: resolveIncomeOptions(updated.incomeOptions),
          feeConfig: resolveFeeConfig(updated.feeConfig),
          signatureAssets: extractSignatureAssetsFromFeeConfig(updated.feeConfig),
        },
      });
    } catch (error) {
      console.error('Update settings error:', error);
      res.status(500).json({ error: 'Gagal menyimpan pengaturan aplikasi.' });
    }
  },
);

app.get('/api/notifications', requireAuth, async (_req, res) => {
  try {
    const list = await db
      .select()
      .from(notifications)
      .orderBy(desc(notifications.createdAt))
      .limit(30);
    res.json({ notifications: list });
  } catch (error) {
    console.error('Notifications error:', error);
    res.status(500).json({ error: 'Gagal memuat notifikasi.' });
  }
});

app.patch('/api/notifications/:id/read', requireAuth, async (req, res) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    if (Number.isNaN(id)) return res.status(400).json({ error: 'ID tidak valid.' });
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(eq(notifications.id, id));
    res.json({ success: true });
  } catch (error) {
    console.error('Mark notification read error:', error);
    res.status(500).json({ error: 'Gagal memperbarui notifikasi.' });
  }
});

app.post('/api/notifications/read-all', requireAuth, async (_req, res) => {
  try {
    await db.update(notifications).set({ isRead: true });
    res.json({ success: true });
  } catch (error) {
    console.error('Mark all notifications read error:', error);
    res.status(500).json({ error: 'Gagal memperbarui notifikasi.' });
  }
});

app.get('/api/activity-logs', requireAuth, async (req, res) => {
  try {
    const limit = Math.min(200, Number.parseInt(String(req.query.limit || '100'), 10) || 100);
    const logs = await db
      .select()
      .from(activityLogs)
      .orderBy(desc(activityLogs.createdAt))
      .limit(limit);
    res.json({ logs });
  } catch (error) {
    console.error('Activity logs error:', error);
    res.status(500).json({ error: 'Gagal memuat riwayat aktivitas.' });
  }
});

app.get(
  '/api/backup/export',
  requireAuth,
  requireAdmin,
  requirePermission('canBackupRestore'),
  async (req: AuthRequest, res) => {
    try {
      const snapshot = await exportFullBackup();
      const passphraseHeader = req.header('x-backup-passphrase')?.trim() || '';
      const protectedPayload = passphraseHeader
        ? encryptBackupEnvelope(snapshot, passphraseHeader)
        : protectBackupUsersInPlace(snapshot);

      await logActivity({
        userId: req.authUser!.id,
        userName: req.authUser!.fullName,
        action: 'BACKUP_EXPORT',
        entityType: 'SYSTEM',
        description: `${req.authUser!.fullName} mengekspor cadangan database penuh v${snapshot.schemaVersion} (${snapshot.integrity.totalRecords} data, ${passphraseHeader ? 'enkripsi penuh AES-256-GCM' : 'passwordHash terenkripsi'}).`,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="spmb-xaverius-metro-backup-${new Date().toISOString().slice(0, 10)}.json"`,
      );
      res.send(JSON.stringify(protectedPayload, null, 2));
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Gagal mengekspor backup database.',
      });
    }
  },
);

app.post(
  '/api/backup/restore',
  requireAuth,
  requireAdmin,
  requirePermission('canBackupRestore'),
  async (req: AuthRequest, res) => {
    try {
      const body = req.body;
      const isWrapped =
        body &&
        typeof body === 'object' &&
        'backup' in body &&
        body.backup !== undefined;
      const backupPayload = isWrapped ? body.backup : body;
      const confirmed = isWrapped ? body.confirmed === true : body?.confirmed === true;
      const passphrase =
        isWrapped && typeof body.passphrase === 'string'
          ? body.passphrase
          : typeof req.header('x-backup-passphrase') === 'string'
            ? req.header('x-backup-passphrase')
            : undefined;

      if (!confirmed) {
        return res.status(400).json({
          error:
            'Konfirmasi eksplisit Administrator diperlukan sebelum mengganti database dengan file backup.',
        });
      }

      if (
        !backupPayload ||
        typeof backupPayload !== 'object' ||
        (!isEncryptedBackupEnvelope(backupPayload) &&
          (!backupPayload.data || !Array.isArray(backupPayload.data.academicYears)))
      ) {
        return res.status(400).json({
          error: 'Format file backup tidak valid. Pastikan file berasal dari ekspor resmi SPMB.',
        });
      }

      const report = await restoreFullBackup(
        backupPayload,
        req.authUser!.id,
        req.authUser!.fullName,
        {
          confirmed: true,
          requireConfirmation: true,
          saveSafetyBackup: true,
          passphrase,
        },
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(report);
    } catch (error) {
      if (error instanceof BackupValidationError) {
        return res.status(400).json({
          error: error.message,
          report: error.report,
        });
      }
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Gagal memulihkan database.',
      });
    }
  },
);

// ---------------------------------------------------------------------------
// Google Workspace Integration Routes (Drive, Sheets, Docs, Gmail)
// ---------------------------------------------------------------------------

function extractWorkspaceAccessToken(req: express.Request): string | null {
  const raw = req.header('x-google-access-token');
  if (!raw || !raw.trim() || raw === 'null' || raw === 'undefined') return null;
  return raw.trim();
}

function extractSpreadsheetIdInput(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (match?.[1]) return match[1];
  if (/^[a-zA-Z0-9_-]{20,}$/.test(trimmed)) return trimmed;
  return null;
}

function hasAnyWorkspaceStaffPermission(req: AuthRequest): boolean {
  const user = req.authUser;
  if (!user) return false;
  if (user.role === 'ADMINISTRATOR') return true;
  return Boolean(
    user.permissions.canManageSettings ||
      user.permissions.canVerifyApplicant ||
      user.permissions.canExportReports ||
      user.permissions.canViewReports,
  );
}

app.get('/api/workspace/status', requireAuth, async (_req, res) => {
  try {
    const [settings, logs] = await Promise.all([
      getWorkspaceSettings(),
      listWorkspaceLogs({ limit: 40 }),
    ]);
    res.json({ settings, logs });
  } catch (error) {
    res.status(500).json({
      error:
        error instanceof Error
          ? error.message
          : 'Gagal memuat status integrasi Google Workspace.',
    });
  }
});

app.get('/api/workspace/logs', requireAuth, async (req, res) => {
  try {
    const service =
      typeof req.query.service === 'string' && req.query.service.trim()
        ? req.query.service.trim().toUpperCase()
        : undefined;
    const limit = Math.min(200, Number.parseInt(String(req.query.limit || '80'), 10) || 80);
    const logs = await listWorkspaceLogs({ service, limit });
    res.json({ logs });
  } catch (error) {
    res.status(500).json({
      error:
        error instanceof Error
          ? error.message
          : 'Gagal memuat riwayat aktivitas Google Workspace.',
    });
  }
});

app.post(
  '/api/workspace/connect',
  requireAuth,
  requirePermission('canManageSettings'),
  async (req: AuthRequest, res) => {
    try {
      const accessToken = extractWorkspaceAccessToken(req);
      if (!accessToken) {
        return res.status(401).json({
          error: 'Token akses Google Workspace tidak ditemukan. Silakan masuk dengan Akun Google.',
        });
      }

      const [driveUser, tokenInfo] = await Promise.all([
        verifyDriveAbout(accessToken),
        inspectGoogleTokenInfo(accessToken),
      ]);

      const settings = await updateWorkspaceSettings(
        {
          isConnected: true,
          connectedEmail: driveUser.emailAddress || tokenInfo.email || null,
          connectedName: driveUser.displayName || driveUser.emailAddress || null,
          connectedAt: new Date(),
        },
        req.authUser!.fullName,
      );

      await Promise.all([
        logWorkspaceEvent({
          service: 'AUTH',
          action: 'CONNECT',
          status: 'SUCCESS',
          recipientEmail: settings.connectedEmail,
          targetName: settings.connectedName,
          message: `Akun Google Workspace terhubung (${settings.connectedEmail || '-'}) dengan ${tokenInfo.grantedScopes.length} cakupan izin.`,
          createdByName: req.authUser!.fullName,
        }),
        logActivity({
          userId: req.authUser!.id,
          userName: req.authUser!.fullName,
          action: 'WORKSPACE_CONNECT',
          entityType: 'GOOGLE_WORKSPACE',
          description: `${req.authUser!.fullName} menghubungkan Google Workspace (${settings.connectedEmail || '-'}).`,
        }),
      ]);

      res.json({ settings });
    } catch (error) {
      res.status(400).json({
        error:
          error instanceof Error
            ? error.message
            : 'Gagal memverifikasi akun Google Workspace.',
      });
    }
  },
);

app.post(
  '/api/workspace/disconnect',
  requireAuth,
  requirePermission('canManageSettings'),
  async (req: AuthRequest, res) => {
    try {
      if (req.body?.confirmed !== true) {
        return res.status(400).json({ error: 'Konfirmasi pemutusan koneksi diperlukan.' });
      }
      const clearLinks = req.body?.clearLinks === true;
      const settings = await updateWorkspaceSettings(
        {
          isConnected: false,
          connectedEmail: clearLinks ? null : undefined,
          connectedName: clearLinks ? null : undefined,
          connectedAt: clearLinks ? null : undefined,
          ...(clearLinks
            ? {
                driveRootFolderId: null,
                driveSubfolders: {},
                sheetsSpreadsheetId: null,
                sheetsSpreadsheetName: null,
                sheetsSpreadsheetUrl: null,
              }
            : {}),
        },
        req.authUser!.fullName,
      );

      await Promise.all([
        logWorkspaceEvent({
          service: 'AUTH',
          action: 'DISCONNECT',
          status: 'SUCCESS',
          message: `Koneksi Google Workspace diputuskan oleh ${req.authUser!.fullName}${clearLinks ? ' (beserta reset tautan folder & spreadsheet)' : ''}.`,
          createdByName: req.authUser!.fullName,
        }),
        logActivity({
          userId: req.authUser!.id,
          userName: req.authUser!.fullName,
          action: 'WORKSPACE_DISCONNECT',
          entityType: 'GOOGLE_WORKSPACE',
          description: `${req.authUser!.fullName} memutuskan koneksi Google Workspace.`,
        }),
      ]);

      res.json({ settings });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Gagal memutuskan koneksi Google Workspace.',
      });
    }
  },
);

app.put(
  '/api/workspace/config',
  requireAuth,
  requirePermission('canManageSettings'),
  async (req: AuthRequest, res) => {
    try {
      const b = req.body || {};
      const patch: Parameters<typeof updateWorkspaceSettings>[0] = {};

      if (b.driveRootFolderId !== undefined) {
        patch.driveRootFolderId =
          typeof b.driveRootFolderId === 'string' && b.driveRootFolderId.trim()
            ? b.driveRootFolderId.trim()
            : null;
      }
      if (typeof b.driveRootFolderName === 'string' && b.driveRootFolderName.trim()) {
        patch.driveRootFolderName = b.driveRootFolderName.trim();
      }
      if (typeof b.driveAutoUploadDocs === 'boolean') {
        patch.driveAutoUploadDocs = b.driveAutoUploadDocs;
      }
      if (typeof b.driveAutoBackupEnabled === 'boolean') {
        patch.driveAutoBackupEnabled = b.driveAutoBackupEnabled;
      }

      if (b.sheetsSpreadsheetUrl !== undefined || b.sheetsSpreadsheetId !== undefined) {
        const rawInput =
          typeof b.sheetsSpreadsheetUrl === 'string' && b.sheetsSpreadsheetUrl.trim()
            ? b.sheetsSpreadsheetUrl.trim()
            : typeof b.sheetsSpreadsheetId === 'string'
              ? b.sheetsSpreadsheetId.trim()
              : '';
        if (rawInput === '') {
          patch.sheetsSpreadsheetId = null;
          patch.sheetsSpreadsheetUrl = null;
          patch.sheetsSpreadsheetName = null;
        } else {
          const parsedId = extractSpreadsheetIdInput(rawInput);
          if (!parsedId) {
            return res.status(400).json({
              error: 'URL atau ID Google Sheets tidak valid. Tempel tautan lengkap Google Sheets.',
            });
          }
          patch.sheetsSpreadsheetId = parsedId;
          patch.sheetsSpreadsheetUrl = `https://docs.google.com/spreadsheets/d/${parsedId}/edit`;
          if (typeof b.sheetsSpreadsheetName === 'string' && b.sheetsSpreadsheetName.trim()) {
            patch.sheetsSpreadsheetName = b.sheetsSpreadsheetName.trim();
          }
        }
      } else if (typeof b.sheetsSpreadsheetName === 'string') {
        patch.sheetsSpreadsheetName = b.sheetsSpreadsheetName.trim() || null;
      }

      if (typeof b.sheetsAutoSyncEnabled === 'boolean') {
        patch.sheetsAutoSyncEnabled = b.sheetsAutoSyncEnabled;
      }
      if (Array.isArray(b.docsTemplates)) {
        patch.docsTemplates = b.docsTemplates;
      }
      if (Array.isArray(b.gmailTemplates)) {
        patch.gmailTemplates = b.gmailTemplates;
      }
      if (typeof b.gmailSenderName === 'string' && b.gmailSenderName.trim()) {
        patch.gmailSenderName = b.gmailSenderName.trim();
      }

      const settings = await updateWorkspaceSettings(patch, req.authUser!.fullName);
      await logActivity({
        userId: req.authUser!.id,
        userName: req.authUser!.fullName,
        action: 'WORKSPACE_UPDATE_CONFIG',
        entityType: 'GOOGLE_WORKSPACE',
        description: `${req.authUser!.fullName} memperbarui konfigurasi integrasi Google Workspace.`,
      });

      res.json({ settings });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Gagal menyimpan konfigurasi Workspace.',
      });
    }
  },
);

app.post(
  '/api/workspace/test-connection',
  requireAuth,
  requirePermission('canManageSettings'),
  async (req: AuthRequest, res) => {
    const accessToken = extractWorkspaceAccessToken(req);
    if (!accessToken) {
      return res.status(401).json({
        error: 'Sesi Google Workspace belum diotorisasi pada browser ini. Klik "Hubungkan / Otorisasi Ulang Google".',
      });
    }

    try {
      const settings = await getWorkspaceSettings();
      const tokenInfo = await inspectGoogleTokenInfo(accessToken);
      const scopes = new Set(tokenInfo.grantedScopes);

      // 1. Google Drive
      let driveOk = false;
      let driveDetail = '';
      let driveUser: { emailAddress: string; displayName: string } | null = null;
      try {
        driveUser = await verifyDriveAbout(accessToken);
        const hasDriveScope = scopes.has('https://www.googleapis.com/auth/drive');
        driveOk = Boolean(driveUser.emailAddress) && hasDriveScope;
        driveDetail = hasDriveScope
          ? `Terhubung sebagai ${driveUser.displayName || driveUser.emailAddress} (${driveUser.emailAddress}).`
          : 'Izin scope Google Drive belum lengkap.';
      } catch (err) {
        driveDetail = err instanceof Error ? err.message : 'Gagal mengakses Google Drive API.';
      }

      // 2. Google Sheets
      let sheetsOk = false;
      let sheetsDetail = '';
      const hasSheetsScope = scopes.has('https://www.googleapis.com/auth/spreadsheets');
      if (!hasSheetsScope) {
        sheetsDetail = 'Scope Google Sheets belum diberikan pada sesi OAuth.';
      } else if (settings.sheetsSpreadsheetId) {
        try {
          const meta = await verifySpreadsheetMeta(accessToken, settings.sheetsSpreadsheetId);
          sheetsOk = true;
          sheetsDetail = `Terhubung ke spreadsheet "${meta.properties?.title || settings.sheetsSpreadsheetId}".`;
        } catch (err) {
          sheetsDetail = `Scope aktif, namun spreadsheet utama tidak dapat diakses (${err instanceof Error ? err.message : 'Periksa ID spreadsheet'}).`;
        }
      } else {
        sheetsOk = true;
        sheetsDetail = 'Scope Google Sheets aktif. Siap membuat atau memilih spreadsheet utama.';
      }

      // 3. Google Docs
      const hasDocsScope = scopes.has('https://www.googleapis.com/auth/documents');
      const docsOk = hasDocsScope && driveOk;
      const docsDetail = docsOk
        ? 'Scope Google Docs API aktif & siap membuat dokumen resmi sekolah.'
        : !hasDocsScope
          ? 'Scope Google Docs belum diberikan pada sesi OAuth.'
          : 'Memerlukan akses Google Drive untuk penempatan dokumen.';

      // 4. Gmail (using gmail.send scope check cleanly without invalid profile read)
      const hasGmailScope = scopes.has('https://www.googleapis.com/auth/gmail.send');
      const gmailOk = hasGmailScope;
      const gmailDetail = hasGmailScope
        ? `Scope Gmail Send aktif (${driveUser?.emailAddress || tokenInfo.email || 'akun sekolah'}).`
        : 'Scope Gmail Send (gmail.send) belum diberikan pada sesi OAuth.';

      const checks = [
        { service: 'DRIVE' as const, label: 'Google Drive', connected: driveOk, detail: driveDetail },
        { service: 'SHEETS' as const, label: 'Google Sheets', connected: sheetsOk, detail: sheetsDetail },
        { service: 'DOCS' as const, label: 'Google Docs', connected: docsOk, detail: docsDetail },
        { service: 'GMAIL' as const, label: 'Gmail Sekolah', connected: gmailOk, detail: gmailDetail },
      ];

      res.json({
        overallConnected: checks.every((c) => c.connected),
        email: driveUser?.emailAddress || tokenInfo.email || null,
        displayName: driveUser?.displayName || null,
        grantedScopes: tokenInfo.grantedScopes,
        checks,
      });
    } catch (error) {
      res.status(400).json({
        error:
          error instanceof Error
            ? error.message
            : 'Token Google Workspace sudah kedaluwarsa. Silakan otorisasi ulang.',
      });
    }
  },
);

app.get(
  '/api/workspace/drive/folders',
  requireAuth,
  requirePermission('canManageSettings'),
  async (req: AuthRequest, res) => {
    const accessToken = extractWorkspaceAccessToken(req);
    if (!accessToken) {
      return res.status(401).json({ error: 'Token Google Workspace belum aktif pada sesi ini.' });
    }
    try {
      const parentId =
        typeof req.query.parentId === 'string' && req.query.parentId.trim()
          ? req.query.parentId.trim()
          : undefined;
      const folders = await listDriveFolders(accessToken, parentId);
      res.json({ folders });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Gagal memuat daftar folder Google Drive.',
      });
    }
  },
);

app.post(
  '/api/workspace/drive/init-folders',
  requireAuth,
  requirePermission('canManageSettings'),
  async (req: AuthRequest, res) => {
    if (req.body?.confirmed !== true) {
      return res.status(400).json({ error: 'Konfirmasi pembuatan folder Drive diperlukan.' });
    }
    const accessToken = extractWorkspaceAccessToken(req);
    if (!accessToken) {
      return res.status(401).json({ error: 'Token Google Workspace belum aktif pada sesi ini.' });
    }
    try {
      const current = await getWorkspaceSettings();
      const hierarchy = await ensureWorkspaceDriveHierarchy(
        accessToken,
        current.driveRootFolderId,
        current.driveSubfolders,
        current.driveRootFolderName || WORKSPACE_ROOT_FOLDER_NAME,
      );

      const settings = await updateWorkspaceSettings(
        {
          driveRootFolderId: hierarchy.rootFolderId,
          driveRootFolderName: hierarchy.rootFolderName,
          driveSubfolders: hierarchy.subfolders,
        },
        req.authUser!.fullName,
      );

      await logWorkspaceEvent({
        service: 'DRIVE',
        action: 'INIT_FOLDERS',
        status: 'SUCCESS',
        targetId: hierarchy.rootFolderId,
        targetName: hierarchy.rootFolderName,
        message: `Struktur folder utama "${hierarchy.rootFolderName}" beserta 9 subfolder privat berhasil disiapkan di Google Drive.`,
        createdByName: req.authUser!.fullName,
      });

      res.json({
        settings,
        rootFolderId: hierarchy.rootFolderId,
        rootFolderName: hierarchy.rootFolderName,
        rootWebViewLink: hierarchy.rootWebViewLink,
      });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Gagal membuat struktur folder Google Drive.',
      });
    }
  },
);

app.post(
  '/api/workspace/drive/upload-applicant',
  requireAuth,
  requirePermission('canVerifyApplicant'),
  async (req: AuthRequest, res) => {
    if (req.body?.confirmed !== true) {
      return res.status(400).json({ error: 'Konfirmasi unggah dokumen ke Google Drive diperlukan.' });
    }
    const accessToken = extractWorkspaceAccessToken(req);
    if (!accessToken) {
      return res.status(401).json({ error: 'Token Google Workspace belum aktif pada sesi ini.' });
    }
    const applicantId = Number.parseInt(String(req.body?.applicantId || ''), 10);
    if (Number.isNaN(applicantId) || applicantId <= 0) {
      return res.status(400).json({ error: 'ID pendaftar tidak valid.' });
    }

    try {
      const applicant = await getApplicantDetail(applicantId);
      if (!applicant) {
        return res.status(404).json({ error: 'Data pendaftar tidak ditemukan.' });
      }

      const current = await getWorkspaceSettings();
      const hierarchy = await ensureWorkspaceDriveHierarchy(
        accessToken,
        current.driveRootFolderId,
        current.driveSubfolders,
        current.driveRootFolderName || WORKSPACE_ROOT_FOLDER_NAME,
      );
      if (hierarchy.rootFolderId !== current.driveRootFolderId) {
        await updateWorkspaceSettings(
          {
            driveRootFolderId: hierarchy.rootFolderId,
            driveRootFolderName: hierarchy.rootFolderName,
            driveSubfolders: hierarchy.subfolders,
          },
          req.authUser!.fullName,
        );
      }

      const docsParentId = hierarchy.subfolders.dokumen_persyaratan.id;
      const dataParentId = hierarchy.subfolders.data_pendaftar.id;
      const safeName = applicant.fullName.replace(/[\\/:*?"<>|]/g, '_');
      const folderTitle = `${applicant.registrationNumber} - ${safeName}`;
      const applicantFolder = await findOrCreateDriveFolder(accessToken, folderTitle, docsParentId);

      const uploadedFiles: Array<{ id: string; name: string; webViewLink?: string }> = [];

      // 1. Upload biodata summary JSON & ringkasan teks to DATA PENDAFTAR
      const summaryJson = JSON.stringify(
        {
          registrationNumber: applicant.registrationNumber,
          fullName: applicant.fullName,
          nisn: applicant.nisn,
          originSchoolName: applicant.originSchoolName,
          currentStatus: applicant.currentStatus,
          fileReturnStatus: applicant.fileReturnStatus,
          interviewStatus: applicant.interviewStatus,
          initialPaymentStatus: applicant.initialPaymentStatus,
          exportedAt: new Date().toISOString(),
        },
        null,
        2,
      );
      const summaryRes = await uploadBufferToDriveFolder(accessToken, {
        folderId: dataParentId,
        fileName: `${applicant.registrationNumber}_${safeName}_Biodata.json`,
        mimeType: 'application/json',
        buffer: Buffer.from(summaryJson, 'utf8'),
        description: `Arsip biodata pendaftaran ${applicant.registrationNumber} - ${applicant.fullName}`,
      });
      uploadedFiles.push({
        id: summaryRes.id,
        name: summaryRes.name,
        webViewLink: summaryRes.webViewLink,
      });

      // 2. Upload all attached applicant documents to DOKUMEN PERSYARATAN/<RegNo - Name>
      for (const docItem of applicant.documents) {
        if (!docItem.fileData) continue;
        const base64Part = docItem.fileData.includes(',')
          ? docItem.fileData.split(',')[1]
          : docItem.fileData;
        const buffer = Buffer.from(base64Part, 'base64');
        const uploaded = await uploadBufferToDriveFolder(accessToken, {
          folderId: applicantFolder.id,
          fileName: `${applicant.registrationNumber}_${docItem.documentType}_${docItem.fileName}`,
          mimeType: docItem.mimeType || 'application/octet-stream',
          buffer,
          description: `Dokumen ${docItem.documentType} milik ${applicant.fullName} (${applicant.registrationNumber})`,
        });
        uploadedFiles.push({
          id: uploaded.id,
          name: uploaded.name,
          webViewLink: uploaded.webViewLink,
        });
      }

      // 3. Upload initial payment proof if present
      if (applicant.initialPaymentProofData) {
        const payParentId = hierarchy.subfolders.pembayaran.id;
        const base64Part = applicant.initialPaymentProofData.includes(',')
          ? applicant.initialPaymentProofData.split(',')[1]
          : applicant.initialPaymentProofData;
        const mimeMatch = applicant.initialPaymentProofData.match(/^data:([^;]+);base64,/);
        const uploadedProof = await uploadBufferToDriveFolder(accessToken, {
          folderId: payParentId,
          fileName: `${applicant.registrationNumber}_BuktiBayar_${applicant.initialPaymentProofName || 'bukti.jpg'}`,
          mimeType: mimeMatch?.[1] || 'application/octet-stream',
          buffer: Buffer.from(base64Part, 'base64'),
          description: `Bukti pembayaran awal ${applicant.registrationNumber} - ${applicant.fullName}`,
        });
        uploadedFiles.push({
          id: uploadedProof.id,
          name: uploadedProof.name,
          webViewLink: uploadedProof.webViewLink,
        });
      }

      await logWorkspaceEvent({
        service: 'DRIVE',
        action: 'UPLOAD_APPLICANT',
        status: 'SUCCESS',
        targetId: applicantFolder.id,
        targetName: folderTitle,
        applicantId: applicant.id,
        applicantRegNumber: applicant.registrationNumber,
        message: `Berhasil mengunggah ${uploadedFiles.length} file arsip & dokumen ${applicant.fullName} (${applicant.registrationNumber}) ke Google Drive.`,
        createdByName: req.authUser!.fullName,
      });

      res.json({
        uploadedCount: uploadedFiles.length,
        folderUrl: applicantFolder.webViewLink,
        files: uploadedFiles,
      });
    } catch (error) {
      res.status(400).json({
        error:
          error instanceof Error
            ? error.message
            : 'Gagal mengunggah berkas calon murid ke Google Drive.',
      });
    }
  },
);

app.post(
  '/api/workspace/drive/upload-file',
  requireAuth,
  async (req: AuthRequest, res) => {
    if (!hasAnyWorkspaceStaffPermission(req)) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin mengunggah file ke Drive.' });
    }
    if (req.body?.confirmed !== true) {
      return res.status(400).json({ error: 'Konfirmasi unggah ke Google Drive diperlukan.' });
    }
    const accessToken = extractWorkspaceAccessToken(req);
    if (!accessToken) {
      return res.status(401).json({ error: 'Token Google Workspace belum aktif pada sesi ini.' });
    }

    try {
      const categoryKey = (req.body?.categoryKey || 'laporan') as WorkspaceFolderKey;
      const fileName = String(req.body?.fileName || '').trim();
      const mimeType = String(req.body?.mimeType || 'application/octet-stream').trim();
      const base64Data = String(req.body?.base64Data || '').trim();
      if (!fileName || !base64Data) {
        return res.status(400).json({ error: 'Nama file dan isi file wajib diisi.' });
      }

      const current = await getWorkspaceSettings();
      const hierarchy = await ensureWorkspaceDriveHierarchy(
        accessToken,
        current.driveRootFolderId,
        current.driveSubfolders,
        current.driveRootFolderName || WORKSPACE_ROOT_FOLDER_NAME,
      );

      const targetSub =
        hierarchy.subfolders[categoryKey] || hierarchy.subfolders.laporan;
      const cleanBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
      const uploaded = await uploadBufferToDriveFolder(accessToken, {
        folderId: targetSub.id,
        fileName,
        mimeType,
        buffer: Buffer.from(cleanBase64, 'base64'),
        description: req.body?.description ? String(req.body.description) : undefined,
      });

      await logWorkspaceEvent({
        service: 'DRIVE',
        action: 'UPLOAD_FILE',
        status: 'SUCCESS',
        targetId: uploaded.id,
        targetName: uploaded.name,
        applicantId: req.body?.applicantId ? Number(req.body.applicantId) : null,
        applicantRegNumber: req.body?.registrationNumber
          ? String(req.body.registrationNumber)
          : null,
        message: `File "${uploaded.name}" diunggah ke folder Google Drive "${targetSub.name}".`,
        createdByName: req.authUser!.fullName,
      });

      res.json({
        file: {
          id: uploaded.id,
          name: uploaded.name,
          webViewLink: uploaded.webViewLink,
        },
        folderName: targetSub.name,
      });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Gagal mengunggah file ke Google Drive.',
      });
    }
  },
);

app.post(
  '/api/workspace/drive/backup-db',
  requireAuth,
  requirePermission('canManageSettings'),
  async (req: AuthRequest, res) => {
    if (req.body?.confirmed !== true) {
      return res.status(400).json({ error: 'Konfirmasi pencadangan database ke Drive diperlukan.' });
    }
    const accessToken = extractWorkspaceAccessToken(req);
    if (!accessToken) {
      return res.status(401).json({ error: 'Token Google Workspace belum aktif pada sesi ini.' });
    }

    try {
      const current = await getWorkspaceSettings();
      const hierarchy = await ensureWorkspaceDriveHierarchy(
        accessToken,
        current.driveRootFolderId,
        current.driveSubfolders,
        current.driveRootFolderName || WORKSPACE_ROOT_FOLDER_NAME,
      );
      const snapshot = await exportFullBackup();
      const protectedSnapshot = protectBackupUsersInPlace(snapshot);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const fileName = `SPMB_Xaverius_Metro_Backup_${stamp}.json`;

      const uploaded = await uploadBufferToDriveFolder(accessToken, {
        folderId: hierarchy.subfolders.backup_database.id,
        fileName,
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(protectedSnapshot, null, 2), 'utf8'),
        description: `Cadangan penuh database PostgreSQL SPMB SMP Xaverius Metro (${stamp})`,
      });

      const settings = await updateWorkspaceSettings(
        {
          driveRootFolderId: hierarchy.rootFolderId,
          driveRootFolderName: hierarchy.rootFolderName,
          driveSubfolders: hierarchy.subfolders,
          driveLastBackupAt: new Date(),
        },
        req.authUser!.fullName,
      );

      await Promise.all([
        logWorkspaceEvent({
          service: 'DRIVE',
          action: 'BACKUP_DB',
          status: 'SUCCESS',
          targetId: uploaded.id,
          targetName: uploaded.name,
          message: `Backup database penuh (${uploaded.name}) berhasil diunggah ke folder BACKUP DATABASE Google Drive.`,
          createdByName: req.authUser!.fullName,
        }),
        logActivity({
          userId: req.authUser!.id,
          userName: req.authUser!.fullName,
          action: 'WORKSPACE_DRIVE_BACKUP',
          entityType: 'GOOGLE_WORKSPACE',
          description: `${req.authUser!.fullName} mencadangkan database JSON ke Google Drive (${uploaded.name}).`,
        }),
      ]);

      res.json({
        file: {
          id: uploaded.id,
          name: uploaded.name,
          webViewLink: uploaded.webViewLink,
        },
        settings,
      });
    } catch (error) {
      res.status(400).json({
        error:
          error instanceof Error
            ? error.message
            : 'Gagal mencadangkan database ke Google Drive.',
      });
    }
  },
);

app.get(
  '/api/workspace/sheets/list',
  requireAuth,
  requirePermission('canManageSettings'),
  async (req: AuthRequest, res) => {
    const accessToken = extractWorkspaceAccessToken(req);
    if (!accessToken) {
      return res.status(401).json({ error: 'Token Google Workspace belum aktif pada sesi ini.' });
    }
    try {
      const spreadsheets = await listDriveSpreadsheets(accessToken);
      res.json({ spreadsheets });
    } catch (error) {
      res.status(400).json({
        error:
          error instanceof Error
            ? error.message
            : 'Gagal memuat daftar Google Sheets dari Google Drive.',
      });
    }
  },
);

app.post(
  '/api/workspace/sheets/create',
  requireAuth,
  requirePermission('canManageSettings'),
  async (req: AuthRequest, res) => {
    if (req.body?.confirmed !== true) {
      return res.status(400).json({ error: 'Konfirmasi pembuatan spreadsheet baru diperlukan.' });
    }
    const accessToken = extractWorkspaceAccessToken(req);
    if (!accessToken) {
      return res.status(401).json({ error: 'Token Google Workspace belum aktif pada sesi ini.' });
    }

    try {
      const current = await getWorkspaceSettings();
      const hierarchy = await ensureWorkspaceDriveHierarchy(
        accessToken,
        current.driveRootFolderId,
        current.driveSubfolders,
        current.driveRootFolderName || WORKSPACE_ROOT_FOLDER_NAME,
      );
      const title =
        typeof req.body?.title === 'string' && req.body.title.trim()
          ? req.body.title.trim()
          : 'SPMB SMP Xaverius Metro TA 2027-2028 - Master Data';

      const created = await createSpmbSpreadsheet(
        accessToken,
        title,
        hierarchy.subfolders.laporan.id,
      );

      const settings = await updateWorkspaceSettings(
        {
          driveRootFolderId: hierarchy.rootFolderId,
          driveRootFolderName: hierarchy.rootFolderName,
          driveSubfolders: hierarchy.subfolders,
          sheetsSpreadsheetId: created.spreadsheetId,
          sheetsSpreadsheetName: created.spreadsheetName,
          sheetsSpreadsheetUrl: created.spreadsheetUrl,
        },
        req.authUser!.fullName,
      );

      await logWorkspaceEvent({
        service: 'SHEETS',
        action: 'CREATE_SPREADSHEET',
        status: 'SUCCESS',
        targetId: created.spreadsheetId,
        targetName: created.spreadsheetName,
        message: `Spreadsheet baru "${created.spreadsheetName}" dengan 10 tab terstruktur berhasil dibuat.`,
        createdByName: req.authUser!.fullName,
      });

      res.json({ ...created, settings });
    } catch (error) {
      res.status(400).json({
        error:
          error instanceof Error
            ? error.message
            : 'Gagal membuat spreadsheet Google Sheets baru.',
      });
    }
  },
);

app.post(
  '/api/workspace/sheets/sync',
  requireAuth,
  async (req: AuthRequest, res) => {
    if (!hasAnyWorkspaceStaffPermission(req)) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin menyinkronkan Google Sheets.' });
    }
    if (req.body?.confirmed !== true) {
      return res.status(400).json({ error: 'Konfirmasi sinkronisasi Google Sheets diperlukan.' });
    }
    const accessToken = extractWorkspaceAccessToken(req);
    if (!accessToken) {
      return res.status(401).json({ error: 'Token Google Workspace belum aktif pada sesi ini.' });
    }

    try {
      const isAutoSync = req.body?.autoSync === true;
      const current = await getWorkspaceSettings();
      if (isAutoSync && !current.sheetsAutoSyncEnabled) {
        return res.json({ skipped: true, reason: 'AUTO_SYNC_DISABLED' });
      }
      if (!current.sheetsSpreadsheetId) {
        return res.status(400).json({
          error:
            'Spreadsheet tujuan belum dikonfigurasi. Buat atau pilih spreadsheet di Pengaturan -> Integrasi Google Workspace.',
        });
      }

      const academicYearId = req.body?.academicYearId
        ? Number.parseInt(String(req.body.academicYearId), 10)
        : undefined;
      const assembled = await assembleWorkspaceSheetsPayload(
        academicYearId && !Number.isNaN(academicYearId) ? academicYearId : undefined,
      );

      const syncResult = await syncWorkspaceSheetsData(accessToken, current.sheetsSpreadsheetId, {
        academicYearCode: assembled.academicYearCode,
        applicants: assembled.applicants,
        reportSummary: assembled.reportSummary,
        financeSummary: assembled.financeSummary,
      });

      const summaryObj = {
        syncedApplicants: syncResult.syncedApplicants,
        updatedRows: syncResult.updatedRows,
        appendedRows: syncResult.appendedRows,
        tabsUpdated: syncResult.tabsUpdated,
      };

      const settings = await updateWorkspaceSettings(
        {
          sheetsSpreadsheetName: syncResult.spreadsheetName,
          sheetsSpreadsheetUrl: syncResult.spreadsheetUrl,
          sheetsLastSyncAt: new Date(),
          sheetsLastSyncSummary: summaryObj,
        },
        req.authUser!.fullName,
      );

      await logWorkspaceEvent({
        service: 'SHEETS',
        action: isAutoSync ? 'AUTO_SYNC' : 'MANUAL_SYNC',
        status: 'SUCCESS',
        targetId: syncResult.spreadsheetId,
        targetName: syncResult.spreadsheetName,
        message: `Sinkronisasi ${syncResult.syncedApplicants} pendaftar ke ${syncResult.tabsUpdated.length} tab (${syncResult.updatedRows} diperbarui, ${syncResult.appendedRows} ditambahkan tanpa duplikasi).`,
        createdByName: req.authUser!.fullName,
      });

      res.json({ ...syncResult, settings });
    } catch (error) {
      res.status(400).json({
        error:
          error instanceof Error
            ? error.message
            : 'Gagal menyinkronkan data SPMB ke Google Sheets.',
      });
    }
  },
);

app.post(
  '/api/workspace/docs/generate',
  requireAuth,
  async (req: AuthRequest, res) => {
    if (!hasAnyWorkspaceStaffPermission(req)) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin membuat Google Docs.' });
    }
    if (req.body?.confirmed !== true) {
      return res.status(400).json({ error: 'Konfirmasi pembuatan dokumen Google Docs diperlukan.' });
    }
    const accessToken = extractWorkspaceAccessToken(req);
    if (!accessToken) {
      return res.status(401).json({ error: 'Token Google Workspace belum aktif pada sesi ini.' });
    }

    try {
      const templateType = String(req.body?.templateType || 'DOKUMEN_KUSTOM') as GoogleDocsTemplateType;
      const applicantId = req.body?.applicantId ? Number(req.body.applicantId) : null;
      const academicYearId = req.body?.academicYearId ? Number(req.body.academicYearId) : null;
      const customTitle = typeof req.body?.customTitle === 'string' ? req.body.customTitle.trim() : '';
      const docNumber = typeof req.body?.docNumber === 'string' ? req.body.docNumber.trim() : '';
      const customBody = typeof req.body?.customBody === 'string' ? req.body.customBody.trim() : '';

      const [wsSettings, schoolRow, ctx] = await Promise.all([
        getWorkspaceSettings(),
        ensureSchoolSettings(),
        buildWorkspaceTemplateVars({
          applicantId,
          academicYearId,
          extraNotes: customBody,
        }),
      ]);

      const tpl =
        wsSettings.docsTemplates.find((t) => t.type === templateType) ||
        DEFAULT_DOCS_TEMPLATES.find((t) => t.type === templateType) ||
        DEFAULT_DOCS_TEMPLATES[DEFAULT_DOCS_TEMPLATES.length - 1];

      const title =
        customTitle || interpolateWorkspaceTemplate(tpl.defaultTitle, ctx.vars);
      const openingText = customBody
        ? `${interpolateWorkspaceTemplate(tpl.openingText, ctx.vars)}\n\n${customBody}`
        : interpolateWorkspaceTemplate(tpl.openingText, ctx.vars);
      const closingText = interpolateWorkspaceTemplate(tpl.closingText, ctx.vars);

      const hierarchy = await ensureWorkspaceDriveHierarchy(
        accessToken,
        wsSettings.driveRootFolderId,
        wsSettings.driveSubfolders,
        wsSettings.driveRootFolderName || WORKSPACE_ROOT_FOLDER_NAME,
      );
      const folderKey = (req.body?.targetFolder || tpl.targetFolder || 'laporan') as WorkspaceFolderKey;
      const targetSubfolder = hierarchy.subfolders[folderKey] || hierarchy.subfolders.laporan;

      let keyValues: Array<[string, string]> | undefined;
      let tableData: { headers: string[]; rows: string[][] } | null = null;
      let leftSignerRole = 'Mengetahui, Kepala Sekolah';
      let leftSignerName = schoolRow.principalName || 'Kepala SMP Xaverius Metro';
      let leftSignerNiy =
        schoolRow.principalNip && schoolRow.principalNip !== '-' ? schoolRow.principalNip : null;
      let rightSignerRole = 'Sekretaris Panitia SPMB';
      let rightSignerName = schoolRow.committeeHeadName || 'Sekretaris SPMB';
      let rightSignerNiy =
        schoolRow.secretaryNiy && schoolRow.secretaryNiy !== '-' ? schoolRow.secretaryNiy : null;

      if (ctx.applicant) {
        keyValues = [
          ['Nomor Pendaftaran', ctx.applicant.registrationNumber],
          ['Nama Calon Murid', ctx.applicant.fullName],
          ['NISN', ctx.applicant.nisn],
          ['Asal Sekolah', ctx.applicant.originSchoolName],
          ['Jalur Pendaftaran', ctx.applicant.registrationPath],
          ['Status Penerimaan', ctx.applicant.currentStatus],
          ['Kelengkapan Berkas', ctx.applicant.fileReturnStatus],
          [
            'Jadwal Wawancara',
            `${ctx.applicant.interviewStatus}${ctx.applicant.interviewDate ? ` (${ctx.applicant.interviewDate} ${ctx.applicant.interviewTime || ''})` : ''}`,
          ],
          ['Nilai / Status TPA', `${ctx.vars.nilai_tpa} (${ctx.vars.status_tpa})`],
          [
            'Status Pembayaran',
            `${ctx.applicant.initialPaymentStatus} | Tagihan: ${ctx.vars.total_tagihan} | Dibayar: ${ctx.vars.total_bayar}`,
          ],
        ];
      } else {
        const assembled = await assembleWorkspaceSheetsPayload(academicYearId || undefined);
        if (templateType === 'LAPORAN_PEMBAYARAN') {
          rightSignerRole = 'Bendahara Sekolah';
          rightSignerName = schoolRow.treasurerName || 'Bendahara Sekolah';
          rightSignerNiy =
            schoolRow.treasurerNiy && schoolRow.treasurerNiy !== '-'
              ? schoolRow.treasurerNiy
              : null;
          const fin = assembled.financeSummary;
          keyValues = [
            ['Tahun Ajaran', assembled.academicYearCode],
            ['Total Siswa Terhitung', `${fin?.totalApplicants ?? 0} calon murid`],
            ['Total Tagihan', formatRupiah(fin?.totalBillingAll ?? 0)],
            ['Total Sudah Dibayar', formatRupiah(fin?.totalPaidConfirmed ?? 0)],
            ['Total Sisa Tunggakan', formatRupiah(fin?.totalArrears ?? 0)],
          ];
          tableData = {
            headers: ['No', 'No. Pendaftaran', 'Nama Calon Murid', 'Total Tagihan', 'Dibayar', 'Sisa', 'Status'],
            rows: assembled.applicants.slice(0, 60).map((a, idx) => [
              String(idx + 1),
              a.registrationNumber,
              a.fullName,
              formatRupiah(a.totalBill),
              formatRupiah(a.totalPaid),
              formatRupiah(a.remainingDue),
              a.billingStatus,
            ]),
          };
        } else if (templateType === 'LAPORAN_SERAGAM') {
          rightSignerRole = 'Bendahara Sekolah';
          rightSignerName = schoolRow.treasurerName || 'Bendahara Sekolah';
          rightSignerNiy =
            schoolRow.treasurerNiy && schoolRow.treasurerNiy !== '-'
              ? schoolRow.treasurerNiy
              : null;
          const fin = assembled.financeSummary;
          tableData = {
            headers: ['No', 'Jenis Seragam', 'Satuan', 'Total Qty', 'Harga Satuan', 'Total Nominal'],
            rows: (fin?.uniformRecap || []).map((u, idx) => [
              String(idx + 1),
              u.fullName,
              u.unit,
              String(u.totalQty),
              formatRupiah(u.unitPrice),
              formatRupiah(u.totalAmount),
            ]),
          };
        } else if (templateType === 'BERITA_ACARA_TPA') {
          const tpaParticipants = assembled.applicants;
          keyValues = [
            ['Tahun Ajaran', assembled.academicYearCode],
            ['Total Peserta Terdaftar', `${tpaParticipants.length} peserta`],
            ['Sudah Mengikuti TPA', `${tpaParticipants.filter((a) => a.tpaAttended || a.tpaScore !== null).length} peserta`],
            ['Dinyatakan Diterima TPA', `${tpaParticipants.filter((a) => a.tpaResultStatus === 'Diterima').length} peserta`],
          ];
          tableData = {
            headers: ['No', 'No. Pendaftaran', 'Nama Peserta', 'Asal Sekolah', 'Nilai TPA', 'Status TPA'],
            rows: tpaParticipants.slice(0, 60).map((a, idx) => [
              String(idx + 1),
              a.registrationNumber,
              a.fullName,
              a.originSchoolName,
              a.tpaScore !== null ? String(a.tpaScore) : '-',
              a.tpaResultStatus,
            ]),
          };
        } else {
          keyValues = [
            ['Tahun Ajaran', assembled.academicYearCode],
            ['Total Pendaftar', `${assembled.applicants.length} calon murid`],
            ['Diterima', `${assembled.applicants.filter((a) => a.currentStatus === 'Diterima').length} calon murid`],
            ['Sudah Wawancara', `${assembled.applicants.filter((a) => a.interviewStatus === 'Sudah wawancara').length} calon murid`],
            ['Berkas Kembali', `${assembled.applicants.filter((a) => a.fileReturnStatus === 'Sudah kembali').length} calon murid`],
          ];
          tableData = {
            headers: ['No', 'No. Pendaftaran', 'Nama Lengkap', 'Asal Sekolah', 'Status', 'Berkas', 'Wawancara'],
            rows: assembled.applicants.slice(0, 60).map((a, idx) => [
              String(idx + 1),
              a.registrationNumber,
              a.fullName,
              a.originSchoolName,
              a.currentStatus,
              a.fileReturnStatus,
              a.interviewStatus,
            ]),
          };
        }
      }

      const createdDoc = await createFormattedGoogleDoc(accessToken, {
        title,
        schoolName: schoolRow.schoolName || 'SMP Xaverius Metro',
        schoolAddress: schoolRow.address || 'Kota Metro, Lampung',
        schoolPhone: schoolRow.phone || '-',
        schoolEmail: schoolRow.email || '-',
        heading: tpl.label,
        subHeading: `TAHUN AJARAN ${ctx.academicYearCode}`,
        docNumber: docNumber || undefined,
        docDateLabel: ctx.vars.tanggal_hari_ini,
        openingText,
        keyValues,
        tableData,
        closingText,
        leftSignerRole,
        leftSignerName,
        leftSignerNiy,
        rightSignerRole,
        rightSignerName,
        rightSignerNiy,
        targetFolderId: targetSubfolder.id,
      });

      await logWorkspaceEvent({
        service: 'DOCS',
        action: 'GENERATE_DOC',
        status: 'SUCCESS',
        targetId: createdDoc.documentId,
        targetName: createdDoc.title,
        category: templateType,
        applicantId: ctx.applicant?.id ?? null,
        applicantRegNumber: ctx.applicant?.registrationNumber ?? null,
        message: `Dokumen Google Docs "${createdDoc.title}" berhasil dibuat dan disimpan ke folder "${targetSubfolder.name}".`,
        createdByName: req.authUser!.fullName,
      });

      res.json({
        ...createdDoc,
        folderName: targetSubfolder.name,
      });
    } catch (error) {
      res.status(400).json({
        error:
          error instanceof Error
            ? error.message
            : 'Gagal membuat dokumen resmi di Google Docs.',
      });
    }
  },
);

app.get('/api/workspace/applicants/:id/email', requireAuth, async (req, res) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    if (Number.isNaN(id) || id <= 0) {
      return res.status(400).json({ error: 'ID pendaftar tidak valid.' });
    }
    const email = await getApplicantWorkspaceEmail(id);
    res.json({ email });
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Gagal memuat email calon murid.',
    });
  }
});

app.post('/api/workspace/gmail/preview', requireAuth, async (req: AuthRequest, res) => {
  try {
    const category = String(req.body?.category || 'PENDAFTARAN_BERHASIL') as GmailTemplateCategory;
    const applicantId = req.body?.applicantId ? Number(req.body.applicantId) : null;
    const academicYearId = req.body?.academicYearId ? Number(req.body.academicYearId) : null;
    const extraNotes = typeof req.body?.extraNotes === 'string' ? req.body.extraNotes : undefined;

    const [wsSettings, ctx] = await Promise.all([
      getWorkspaceSettings(),
      buildWorkspaceTemplateVars({ applicantId, academicYearId, extraNotes }),
    ]);

    const tpl =
      wsSettings.gmailTemplates.find((t) => t.category === category) ||
      DEFAULT_GMAIL_TEMPLATES.find((t) => t.category === category) ||
      DEFAULT_GMAIL_TEMPLATES[0];

    const subject = interpolateWorkspaceTemplate(tpl.subject, ctx.vars);
    const body = interpolateWorkspaceTemplate(tpl.body, ctx.vars);

    res.json({
      subject,
      body,
      savedEmail: ctx.savedEmail,
      applicantName: ctx.applicant?.fullName || null,
      registrationNumber: ctx.applicant?.registrationNumber || null,
    });
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Gagal menyusun pratinjau email.',
    });
  }
});

app.post('/api/workspace/gmail/send', requireAuth, async (req: AuthRequest, res) => {
  if (!hasAnyWorkspaceStaffPermission(req)) {
    return res.status(403).json({ error: 'Anda tidak memiliki izin mengirim email melalui Gmail.' });
  }
  if (req.body?.confirmed !== true) {
    return res.status(400).json({ error: 'Konfirmasi pengiriman email diperlukan.' });
  }
  const accessToken = extractWorkspaceAccessToken(req);
  if (!accessToken) {
    return res.status(401).json({ error: 'Token Google Workspace belum aktif pada sesi ini.' });
  }

  const toEmail = String(req.body?.toEmail || '').trim();
  const subject = String(req.body?.subject || '').trim();
  const bodyText = String(req.body?.bodyText || '').trim();
  const category = String(req.body?.category || 'INFORMASI_ADMIN');
  const applicantId = req.body?.applicantId ? Number(req.body.applicantId) : null;
  const registrationNumber = req.body?.registrationNumber
    ? String(req.body.registrationNumber)
    : null;

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
    return res.status(400).json({ error: 'Alamat email penerima tidak valid.' });
  }
  if (!subject || !bodyText) {
    return res.status(400).json({ error: 'Subjek dan isi email wajib diisi.' });
  }

  try {
    const [wsSettings, schoolRow, tokenInfo] = await Promise.all([
      getWorkspaceSettings(),
      ensureSchoolSettings(),
      inspectGoogleTokenInfo(accessToken),
    ]);

    let fromEmail = wsSettings.connectedEmail || tokenInfo.email || '';
    if (!fromEmail) {
      const driveUser = await verifyDriveAbout(accessToken);
      fromEmail = driveUser.emailAddress;
    }

    const attachment =
      req.body?.attachment && req.body.attachment.base64Content
        ? {
            fileName: String(req.body.attachment.fileName || 'lampiran-spmb.pdf'),
            mimeType: String(req.body.attachment.mimeType || 'application/pdf'),
            base64Content: String(req.body.attachment.base64Content),
          }
        : null;

    const sent = await sendGmailMessage(accessToken, {
      fromName: wsSettings.gmailSenderName || schoolRow.appName || 'Panitia SPMB SMP Xaverius Metro',
      fromEmail,
      toEmail,
      subject,
      bodyText,
      schoolName: schoolRow.schoolName || 'SMP Xaverius Metro',
      attachment,
    });

    if (applicantId && !Number.isNaN(applicantId) && applicantId > 0) {
      await setApplicantWorkspaceEmail(applicantId, toEmail);
    }

    await Promise.all([
      logWorkspaceEvent({
        service: 'GMAIL',
        action: 'SEND_EMAIL',
        status: 'TERKIRIM',
        targetId: sent.id,
        recipientEmail: toEmail,
        subject,
        category,
        applicantId,
        applicantRegNumber: registrationNumber,
        message: `Email berhasil dikirim ke ${toEmail} (${subject}).`,
        createdByName: req.authUser!.fullName,
      }),
      logActivity({
        userId: req.authUser!.id,
        userName: req.authUser!.fullName,
        action: 'WORKSPACE_GMAIL_SEND',
        entityType: 'GOOGLE_WORKSPACE',
        entityId: applicantId ? String(applicantId) : null,
        description: `${req.authUser!.fullName} mengirim email Gmail ke ${toEmail} (${subject}).`,
      }),
    ]);

    res.json({
      messageId: sent.id,
      toEmail,
      status: 'TERKIRIM',
    });
  } catch (error) {
    const errMessage =
      error instanceof Error ? error.message : 'Gagal mengirim email melalui Gmail API.';
    await logWorkspaceEvent({
      service: 'GMAIL',
      action: 'SEND_EMAIL',
      status: 'GAGAL',
      recipientEmail: toEmail,
      subject,
      category,
      applicantId,
      applicantRegNumber: registrationNumber,
      message: errMessage,
      createdByName: req.authUser!.fullName,
    }).catch(() => {});
    res.status(400).json({ error: errMessage });
  }
});

// ---------------------------------------------------------------------------
// Frontend Serving (Vite Dev Middleware / Static Prod)
// ---------------------------------------------------------------------------

async function startServer() {
  await ensureDatabaseReady();
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
      appType: 'spa',
    });
    app.get('/@vite/client', (_req, res) => {
      res
        .status(200)
        .setHeader('Content-Type', 'application/javascript; charset=utf-8')
        .setHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
        .send(`const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  const noop = () => {};
  return {
    data: {},
    accept: noop,
    acceptExports: noop,
    dispose: noop,
    prune: noop,
    decline: noop,
    invalidate: noop,
    on: noop,
    off: noop,
    send: noop,
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SPMB SMP Xaverius Metro server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
