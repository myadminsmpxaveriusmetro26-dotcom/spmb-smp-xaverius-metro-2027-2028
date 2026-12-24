import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { desc, eq } from 'drizzle-orm';
import { db, ensureDatabaseReady } from './src/db/index.ts';
import {
  INITIAL_PAYMENT_STATUS_VALUES,
  isValidRegistrationWave,
  normalizeRegistrationWave,
  REGISTRATION_WAVE_UNASSIGNED_KEY,
} from './src/lib/constants.ts';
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
  lookupPublicTpaAnnouncementLetter,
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
  updateApplicantWave,
  updateManagedUser,
  updateTpaIntegrationSettings,
  updateTpaThreshold,
  upsertApplicantPaymentDetails,
  upsertTpaScoresBulk,
} from './src/db/repository.ts';
import {
  VALID_USER_ROLES,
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
  sanitizeStampPlacementConfig,
  validateSignatureImageDataUrl,
  type SchoolSignatureAssets,
} from './src/lib/signatureAssets.ts';
import {
  clearWorkspaceOAuthTokens,
  computeBase64DataSha256,
  findKnownDriveFileById,
  findLatestPaymentDriveArchive,
  getApplicantWorkspaceEmail,
  getGlobalDriveBackupAuditSummary,
  getWorkspaceOAuthPublicSummary,
  getWorkspaceOAuthTokenRecord,
  getWorkspaceSettings,
  listApplicantDriveDocumentLinks,
  listApplicantPaymentDriveArchives,
  listWorkspaceLogs,
  logWorkspaceEvent,
  markApplicantDriveLinkStatus,
  recordApplicantDriveDocumentBackup,
  recordApplicantPaymentDriveArchive,
  updateWorkspaceSettings,
  upsertWorkspaceOAuthTokens,
} from './src/db/workspaceRepository.ts';
import {
  DEFAULT_DOCS_TEMPLATES,
  PAYMENT_DRIVE_DOC_KIND_LABELS,
  WORKSPACE_ROOT_FOLDER_NAME,
  WORKSPACE_SCOPES,
  WORKSPACE_SUBFOLDERS,
  buildApplicantDocumentDriveFileName,
  buildApplicantDriveFolderName,
  buildPaymentArchiveDriveFileName,
  interpolateWorkspaceTemplate,
  type ApplicantDriveStatusResponse,
  type GoogleDocsTemplateType,
  type PaymentDriveDocKind,
  type WorkspaceFolderKey,
} from './src/lib/googleWorkspaceTypes.ts';
import {
  WorkspaceAssetAccessError,
  WorkspaceTokenError,
  buildWorkspaceHeaderDiagnostics,
  createFormattedGoogleDoc,
  createSpmbSpreadsheet,
  downloadDriveFileContent,
  ensureWorkspaceDriveHierarchy,
  findDriveFileByNameInFolder,
  findOrCreateApplicantDriveFolder,
  findOrCreateDriveFolder,
  getDriveFileIfActive,
  inspectGoogleTokenInfo,
  listDriveFolders,
  listDriveSpreadsheets,
  replaceDriveFileBuffer,
  syncWorkspaceSheetsData,
  uploadBufferToDriveFolder,
  verifyDriveAbout,
  verifyLegacySpreadsheetAccess,
} from './src/lib/googleWorkspaceServer.ts';
import {
  decryptWorkspaceToken,
  encryptWorkspaceToken,
} from './src/lib/workspaceTokenCrypto.ts';
import {
  WORKSPACE_OAUTH_NONCE_COOKIE,
  buildGoogleOAuthAuthorizeUrl,
  consumeWorkspaceOAuthSessionDetailed,
  createWorkspaceOAuthSession,
  exchangeGoogleAuthorizationCode,
  getWorkspaceOAuthEnvStatus,
  parseCookieHeader,
  renderWorkspaceOAuthCallbackHtml,
  resolveGoogleRedirectUri,
  resolveRequestOrigin,
  revokeGoogleTokenBestEffort,
  withWorkspaceAccessToken,
} from './src/lib/workspaceOAuthServer.ts';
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
app.set('trust proxy', 1);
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

// In-memory sliding-window rate limiter for public applicant verification endpoints
const PUBLIC_STATUS_WINDOW_MS = 15 * 60 * 1000;
const PUBLIC_STATUS_MAX_PER_IP = 40;
const PUBLIC_STATUS_MAX_PER_IP_REG = 15;
const publicStatusIpHits = new Map<string, number[]>();
const publicStatusPairHits = new Map<string, number[]>();

function pruneRateLimitHits(map: Map<string, number[]>, now: number): void {
  for (const [key, timestamps] of map.entries()) {
    const active = timestamps.filter((ts) => now - ts < PUBLIC_STATUS_WINDOW_MS);
    if (active.length === 0) {
      map.delete(key);
    } else {
      map.set(key, active);
    }
  }
}

function checkPublicStatusRateLimit(ip: string, regNumber: string): boolean {
  const now = Date.now();
  if (publicStatusIpHits.size > 500 || publicStatusPairHits.size > 1000) {
    pruneRateLimitHits(publicStatusIpHits, now);
    pruneRateLimitHits(publicStatusPairHits, now);
  }

  const ipKey = ip || 'unknown';
  const ipHits = (publicStatusIpHits.get(ipKey) ?? []).filter(
    (ts) => now - ts < PUBLIC_STATUS_WINDOW_MS,
  );
  if (ipHits.length >= PUBLIC_STATUS_MAX_PER_IP) {
    publicStatusIpHits.set(ipKey, ipHits);
    return false;
  }

  const pairKey = `${ipKey}:${regNumber.trim().toUpperCase().slice(0, 64)}`;
  const pairHits = (publicStatusPairHits.get(pairKey) ?? []).filter(
    (ts) => now - ts < PUBLIC_STATUS_WINDOW_MS,
  );
  if (pairHits.length >= PUBLIC_STATUS_MAX_PER_IP_REG) {
    publicStatusPairHits.set(pairKey, pairHits);
    return false;
  }

  ipHits.push(now);
  pairHits.push(now);
  publicStatusIpHits.set(ipKey, ipHits);
  publicStatusPairHits.set(pairKey, pairHits);
  return true;
}

function parsePublicVerificationPayload(body: unknown): {
  registrationNumber: string;
} | null {
  const obj = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const registrationNumber =
    typeof obj.registrationNumber === 'string' ? obj.registrationNumber.trim() : '';
  if (!registrationNumber || registrationNumber.length > 64) return null;
  return { registrationNumber };
}

app.post('/api/public/admission-status', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const payload = parsePublicVerificationPayload(req.body);
    if (!payload) {
      return res.status(400).json({
        error: 'Masukkan Nomor Pendaftaran SPMB yang valid.',
      });
    }
    const clientIp = (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
    if (!checkPublicStatusRateLimit(clientIp, payload.registrationNumber)) {
      return res.status(429).json({
        error:
          'Terlalu banyak percobaan pencarian status. Silakan tunggu beberapa menit sebelum mencoba kembali.',
      });
    }
    const result = await lookupPublicAdmissionStatus(payload.registrationNumber);
    if (result.status === 'NOT_FOUND') {
      return res.status(404).json({
        error:
          'Nomor Pendaftaran tidak ditemukan. Silakan periksa kembali nomor pendaftaran Anda.',
      });
    }
    res.json(result.data);
  } catch (error) {
    console.error('Public admission status lookup error:', error);
    res.status(500).json({ error: 'Gagal memeriksa status pendaftaran SPMB.' });
  }
});

app.post('/api/public/admission-status/announcement', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const payload = parsePublicVerificationPayload(req.body);
    if (!payload) {
      return res.status(400).json({
        error: 'Masukkan Nomor Pendaftaran SPMB yang valid.',
      });
    }
    const clientIp = (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
    if (!checkPublicStatusRateLimit(clientIp, payload.registrationNumber)) {
      return res.status(429).json({
        error:
          'Terlalu banyak percobaan akses surat pengumuman. Silakan tunggu beberapa menit sebelum mencoba kembali.',
      });
    }
    const result = await lookupPublicTpaAnnouncementLetter(payload.registrationNumber);
    if (result.status === 'NOT_FOUND') {
      return res.status(404).json({
        error:
          'Nomor Pendaftaran tidak ditemukan. Silakan periksa kembali nomor pendaftaran Anda.',
      });
    }
    if (result.status === 'ANNOUNCEMENT_NOT_FOUND') {
      return res.status(404).json({
        error: 'Pengumuman hasil TPA belum diterbitkan.',
      });
    }
    res.json(result.data);
  } catch (error) {
    console.error('Public TPA announcement letter lookup error:', error);
    res.status(500).json({ error: 'Gagal memuat surat pengumuman resmi TPA.' });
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
    const waveParam = req.query.registrationWave
      ? String(req.query.registrationWave)
      : undefined;
    const stats = await getDashboardStats(
      yearParam && !Number.isNaN(yearParam) ? yearParam : undefined,
      waveParam,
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
      registrationWave: req.query.registrationWave
        ? String(req.query.registrationWave)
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

      if (
        body.registrationWave !== undefined &&
        body.registrationWave !== null &&
        body.registrationWave !== '' &&
        !isValidRegistrationWave(body.registrationWave) &&
        !normalizeRegistrationWave(body.registrationWave)
      ) {
        return res.status(400).json({
          error: 'Gelombang pendaftaran tidak valid. Pilih Gelombang 1, Gelombang 2, atau Gelombang 3.',
        });
      }

      const updated = await updateApplicantProcess(
        id,
        {
          currentStatus: body.currentStatus,
          ...(body.registrationWave !== undefined
            ? {
                registrationWave:
                  body.registrationWave === null ||
                  body.registrationWave === '' ||
                  body.registrationWave === REGISTRATION_WAVE_UNASSIGNED_KEY
                    ? null
                    : normalizeRegistrationWave(body.registrationWave),
              }
            : {}),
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

app.patch(
  '/api/applicants/:id/wave',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const perms = req.authUser?.permissions;
      if (
        req.authUser?.role !== 'ADMINISTRATOR' &&
        !perms?.canEditApplicant &&
        !perms?.canVerifyApplicant
      ) {
        return res.status(403).json({
          error: 'Akses ditolak. Anda tidak memiliki hak akses untuk mengubah gelombang pendaftaran.',
        });
      }

      const id = Number.parseInt(req.params.id, 10);
      if (Number.isNaN(id)) return res.status(400).json({ error: 'ID tidak valid.' });

      const raw = req.body?.registrationWave;
      let nextWave: string | null = null;
      if (raw !== null && raw !== undefined && raw !== '' && raw !== REGISTRATION_WAVE_UNASSIGNED_KEY) {
        const normalized = normalizeRegistrationWave(raw);
        if (!normalized) {
          return res.status(400).json({
            error: 'Gelombang pendaftaran tidak valid. Pilih Gelombang 1, Gelombang 2, atau Gelombang 3.',
          });
        }
        nextWave = normalized;
      }

      const updated = await updateApplicantWave(
        id,
        nextWave,
        req.authUser!.id,
        req.authUser!.fullName,
      );
      if (!updated) return res.status(404).json({ error: 'Data pendaftar tidak ditemukan.' });
      res.json({ applicant: updated });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Gagal menyimpan gelombang pendaftaran.',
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
    const validRoles: readonly string[] = VALID_USER_ROLES;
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

    const payload = { ...(req.body || {}) };
    if (payload.role === '' || payload.role === undefined || payload.role === null) {
      delete payload.role;
    } else if (!(VALID_USER_ROLES as readonly string[]).includes(payload.role)) {
      const [currentTarget] = await db
        .select({ role: users.role })
        .from(users)
        .where(eq(users.id, id))
        .limit(1);
      if (!currentTarget) return res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
      if (payload.role !== currentTarget.role) {
        return res.status(400).json({ error: 'Pilihan jabatan atau tim petugas tidak valid.' });
      }
      delete payload.role;
    }

    const updated = await updateManagedUser(id, payload);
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
            | 'treasurerSignatureData'
            | 'treasurerStampData',
            string,
          ]
        > = [
          ['principalSignatureData', 'Tanda Tangan Kepala Sekolah'],
          ['officialStampData', 'Stempel Sekolah'],
          ['secretarySignatureData', 'Tanda Tangan Sekretaris'],
          ['secretaryStampData', 'Stempel Sekretaris'],
          ['treasurerSignatureData', 'Tanda Tangan Bendahara'],
          ['treasurerStampData', 'Stempel Bendahara'],
        ];
        const activeFlags: Array<
          | 'principalSignatureActive'
          | 'officialStampActive'
          | 'secretarySignatureActive'
          | 'secretaryStampActive'
          | 'treasurerSignatureActive'
          | 'treasurerStampActive'
        > = [
          'principalSignatureActive',
          'officialStampActive',
          'secretarySignatureActive',
          'secretaryStampActive',
          'treasurerSignatureActive',
          'treasurerStampActive',
        ];
        const validated: SchoolSignatureAssets = { ...existingSigAssets };
        for (const [key, label] of slots) {
          if (rawSig[key] !== undefined) {
            const check = validateSignatureImageDataUrl(rawSig[key], label);
            if (!check.valid) {
              return res.status(400).json({ error: check.error });
            }
            validated[key] = check.value;
            if (key === 'officialStampData' && check.value === null) {
              validated.officialStampDriveFileId = null;
              validated.officialStampDriveFileName = null;
              validated.officialStampDriveFolderId = null;
              validated.officialStampDriveFolderName = null;
              validated.officialStampDriveUrl = null;
              validated.officialStampUploadedAt = null;
              validated.officialStampUploadedBy = null;
            }
          }
        }
        for (const flagKey of activeFlags) {
          if (typeof rawSig[flagKey] === 'boolean') {
            validated[flagKey] = rawSig[flagKey] as boolean;
          }
        }
        if (rawSig.officialStampConfig !== undefined) {
          validated.officialStampConfig = sanitizeStampPlacementConfig(
            rawSig.officialStampConfig,
          );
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

function canManageStampPermission(req: AuthRequest): boolean {
  const user = req.authUser;
  if (!user) return false;
  if (user.role === 'ADMINISTRATOR') return true;
  return Boolean(user.permissions.canManageStamp || user.permissions.canManageSettings);
}

function parseAndVerifyStampImageDataUrl(raw: unknown):
  | {
      ok: true;
      dataUrl: string;
      buffer: Buffer;
      mimeType: 'image/png' | 'image/jpeg';
      ext: 'png' | 'jpg';
    }
  | { ok: false; error: string } {
  const check = validateSignatureImageDataUrl(raw, 'Stempel Sekolah');
  if (!check.valid) {
    return { ok: false, error: check.error };
  }
  if (!check.value) {
    return { ok: false, error: 'File gambar stempel wajib dipilih sebelum disimpan.' };
  }
  const match = check.value.match(/^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) {
    return { ok: false, error: 'Format stempel tidak valid. Gunakan PNG, JPG, atau JPEG.' };
  }
  const declaredPng = match[1].toLowerCase() === 'png';
  const base64Clean = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(base64Clean, 'base64');
  if (buffer.length < 16) {
    return { ok: false, error: 'File gambar stempel rusak atau terlalu kecil.' };
  }
  if (buffer.length > 2 * 1024 * 1024) {
    return {
      ok: false,
      error: 'Ukuran file Stempel Sekolah terlalu besar. Maksimal ukuran gambar adalah 2 MB.',
    };
  }
  const isPngMagic =
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  const isJpgMagic = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (!isPngMagic && !isJpgMagic) {
    return {
      ok: false,
      error: 'Isi file bukan gambar PNG atau JPG/JPEG yang valid.',
    };
  }
  if (declaredPng && !isPngMagic) {
    return { ok: false, error: 'Header file PNG tidak sesuai.' };
  }
  if (!declaredPng && !isJpgMagic) {
    return { ok: false, error: 'Header file JPG/JPEG tidak sesuai.' };
  }
  return {
    ok: true,
    dataUrl: check.value,
    buffer,
    mimeType: isPngMagic ? 'image/png' : 'image/jpeg',
    ext: isPngMagic ? 'png' : 'jpg',
  };
}

async function uploadOfficialStampToAdministrasiFolder(params: {
  buffer: Buffer;
  mimeType: 'image/png' | 'image/jpeg';
  ext: 'png' | 'jpg';
  userId: number;
  userName: string;
}): Promise<{
  fileId: string;
  fileName: string;
  folderId: string;
  folderName: string;
  webViewLink: string | null;
  uploadedAt: string;
}> {
  return withWorkspaceAccessToken(async (accessToken) => {
    const ws = await getWorkspaceSettings();
    const hierarchy = await ensureWorkspaceDriveHierarchy(
      accessToken,
      ws.driveRootFolderId,
      ws.driveSubfolders,
      ws.driveRootFolderName || WORKSPACE_ROOT_FOLDER_NAME,
    );
    if (hierarchy.rootFolderId !== ws.driveRootFolderId) {
      await updateWorkspaceSettings(
        {
          driveRootFolderId: hierarchy.rootFolderId,
          driveRootFolderName: hierarchy.rootFolderName,
          driveSubfolders: hierarchy.subfolders,
        },
        params.userName,
      );
    }

    const adminFolder = await findOrCreateDriveFolder(
      accessToken,
      'ADMINISTRASI',
      hierarchy.rootFolderId,
    );
    const stampDate = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const fileName = `Stempel_Resmi_SMP_Xaverius_Metro_${stampDate}.${params.ext}`;
    const uploaded = await uploadBufferToDriveFolder(accessToken, {
      folderId: adminFolder.id,
      fileName,
      mimeType: params.mimeType,
      buffer: params.buffer,
      description: `Stempel resmi sekolah SPMB SMP Xaverius Metro TA 2027/2028 (diunggah oleh ${params.userName})`,
    });

    const uploadedAt = new Date().toISOString();
    await logWorkspaceEvent({
      service: 'DRIVE',
      action: 'UPLOAD_OFFICIAL_STAMP',
      status: 'SUCCESS',
      targetId: uploaded.id,
      targetName: uploaded.name || fileName,
      message: `Stempel resmi sekolah berhasil disimpan permanen ke folder Google Drive "${adminFolder.name || 'ADMINISTRASI'}".`,
      createdById: params.userId,
      createdByName: params.userName,
    });

    return {
      fileId: uploaded.id,
      fileName: uploaded.name || fileName,
      folderId: adminFolder.id,
      folderName: adminFolder.name || 'ADMINISTRASI',
      webViewLink:
        uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
      uploadedAt,
    };
  });
}

function formatSchoolSettingsPayload(row: typeof schoolSettings.$inferSelect) {
  return {
    ...row,
    incomeOptions: resolveIncomeOptions(row.incomeOptions),
    feeConfig: resolveFeeConfig(row.feeConfig),
    signatureAssets: extractSignatureAssetsFromFeeConfig(row.feeConfig),
  };
}

app.post('/api/treasurer/stamp', requireAuth, async (req: AuthRequest, res) => {
  if (!canManageStampPermission(req)) {
    return res.status(403).json({
      error: 'Akses ditolak. Hanya Bendahara atau pengelola yang berwenang yang dapat mengunggah stempel sekolah.',
    });
  }
  try {
    const parsed = parseAndVerifyStampImageDataUrl(req.body?.imageData);
    if (!parsed.ok) {
      return res.status(400).json({ error: parsed.error });
    }

    const current = await ensureSchoolSettings();
    const baseFeeConfig = resolveFeeConfig(current.feeConfig);
    const existingSigAssets = extractSignatureAssetsFromFeeConfig(current.feeConfig);
    const nextStampConfig =
      req.body?.officialStampConfig !== undefined
        ? sanitizeStampPlacementConfig(req.body.officialStampConfig)
        : sanitizeStampPlacementConfig(existingSigAssets.officialStampConfig);
    const nextActive =
      typeof req.body?.officialStampActive === 'boolean'
        ? req.body.officialStampActive
        : existingSigAssets.officialStampActive !== false;
    const nextTreasurerActive =
      typeof req.body?.treasurerStampActive === 'boolean'
        ? req.body.treasurerStampActive
        : existingSigAssets.treasurerStampActive !== false;

    let driveSynced = false;
    let driveWarning: string | null = null;
    let driveFile: {
      fileId: string;
      fileName: string;
      folderId: string;
      folderName: string;
      webViewLink: string | null;
      uploadedAt: string;
    } | null = null;

    try {
      driveFile = await uploadOfficialStampToAdministrasiFolder({
        buffer: parsed.buffer,
        mimeType: parsed.mimeType,
        ext: parsed.ext,
        userId: req.authUser!.id,
        userName: req.authUser!.fullName,
      });
      driveSynced = true;
    } catch (err) {
      driveSynced = false;
      driveWarning =
        err instanceof Error
          ? err.message
          : 'Google Drive belum terhubung, stempel tersimpan aman di database aplikasi dan siap disinkronkan ke folder ADMINISTRASI.';
    }

    const nextSigAssets: SchoolSignatureAssets = {
      ...existingSigAssets,
      officialStampData: parsed.dataUrl,
      officialStampActive: nextActive,
      treasurerStampActive: nextTreasurerActive,
      officialStampConfig: nextStampConfig,
      officialStampDriveFileId: driveFile?.fileId ?? existingSigAssets.officialStampDriveFileId ?? null,
      officialStampDriveFileName:
        driveFile?.fileName ?? existingSigAssets.officialStampDriveFileName ?? null,
      officialStampDriveFolderId:
        driveFile?.folderId ?? existingSigAssets.officialStampDriveFolderId ?? null,
      officialStampDriveFolderName:
        driveFile?.folderName ?? existingSigAssets.officialStampDriveFolderName ?? null,
      officialStampDriveUrl: driveFile?.webViewLink ?? existingSigAssets.officialStampDriveUrl ?? null,
      officialStampUploadedAt: driveFile?.uploadedAt ?? new Date().toISOString(),
      officialStampUploadedBy: req.authUser!.fullName,
    };

    const persistedFeeConfig = mergeSignatureAssetsIntoFeeConfig(baseFeeConfig, nextSigAssets);
    const [updated] = await db
      .update(schoolSettings)
      .set({
        feeConfig: persistedFeeConfig,
        updatedAt: new Date(),
      })
      .where(eq(schoolSettings.id, current.id))
      .returning();

    await logActivity({
      userId: req.authUser!.id,
      userName: req.authUser!.fullName,
      action: 'UPLOAD_OFFICIAL_STAMP',
      entityType: 'SETTINGS',
      description: `${req.authUser!.fullName} mengunggah/memperbarui Stempel Resmi Sekolah${driveSynced ? ' (tersimpan di Google Drive folder ADMINISTRASI)' : ' (tersimpan di database lokal)'}.`,
    });

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      settings: formatSchoolSettingsPayload(updated),
      driveSynced,
      driveWarning,
      driveFile,
    });
  } catch (error) {
    console.error('Upload treasurer stamp error:', error);
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Gagal menyimpan stempel sekolah.',
    });
  }
});

app.put('/api/treasurer/stamp/settings', requireAuth, async (req: AuthRequest, res) => {
  if (!canManageStampPermission(req)) {
    return res.status(403).json({
      error: 'Akses ditolak. Hanya Bendahara atau pengelola yang berwenang yang dapat mengubah pengaturan stempel sekolah.',
    });
  }
  try {
    const current = await ensureSchoolSettings();
    const baseFeeConfig = resolveFeeConfig(current.feeConfig);
    const existingSigAssets = extractSignatureAssetsFromFeeConfig(current.feeConfig);

    const nextSigAssets: SchoolSignatureAssets = {
      ...existingSigAssets,
      ...(typeof req.body?.officialStampActive === 'boolean'
        ? { officialStampActive: req.body.officialStampActive }
        : {}),
      ...(typeof req.body?.treasurerStampActive === 'boolean'
        ? { treasurerStampActive: req.body.treasurerStampActive }
        : {}),
      ...(typeof req.body?.secretaryStampActive === 'boolean'
        ? { secretaryStampActive: req.body.secretaryStampActive }
        : {}),
      ...(req.body?.officialStampConfig !== undefined
        ? {
            officialStampConfig: sanitizeStampPlacementConfig(req.body.officialStampConfig),
          }
        : {}),
    };

    const persistedFeeConfig = mergeSignatureAssetsIntoFeeConfig(baseFeeConfig, nextSigAssets);
    const [updated] = await db
      .update(schoolSettings)
      .set({
        feeConfig: persistedFeeConfig,
        updatedAt: new Date(),
      })
      .where(eq(schoolSettings.id, current.id))
      .returning();

    await logActivity({
      userId: req.authUser!.id,
      userName: req.authUser!.fullName,
      action: 'UPDATE_OFFICIAL_STAMP_SETTINGS',
      entityType: 'SETTINGS',
      description: `${req.authUser!.fullName} memperbarui posisi, ukuran, atau status aktif Stempel Resmi Sekolah.`,
    });

    res.setHeader('Cache-Control', 'no-store');
    res.json({ settings: formatSchoolSettingsPayload(updated) });
  } catch (error) {
    console.error('Update treasurer stamp settings error:', error);
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Gagal menyimpan pengaturan stempel sekolah.',
    });
  }
});

app.post('/api/treasurer/stamp/sync-drive', requireAuth, async (req: AuthRequest, res) => {
  if (!canManageStampPermission(req)) {
    return res.status(403).json({
      error: 'Akses ditolak. Hanya Bendahara atau pengelola yang berwenang yang dapat menyinkronkan stempel ke Google Drive.',
    });
  }
  try {
    const current = await ensureSchoolSettings();
    const baseFeeConfig = resolveFeeConfig(current.feeConfig);
    const existingSigAssets = extractSignatureAssetsFromFeeConfig(current.feeConfig);
    if (!existingSigAssets.officialStampData) {
      return res.status(400).json({
        error: 'Belum ada gambar stempel sekolah yang tersimpan untuk diunggah ke Google Drive.',
      });
    }

    const parsed = parseAndVerifyStampImageDataUrl(existingSigAssets.officialStampData);
    if (!parsed.ok) {
      return res.status(400).json({ error: parsed.error });
    }

    const driveFile = await uploadOfficialStampToAdministrasiFolder({
      buffer: parsed.buffer,
      mimeType: parsed.mimeType,
      ext: parsed.ext,
      userId: req.authUser!.id,
      userName: req.authUser!.fullName,
    });

    const nextSigAssets: SchoolSignatureAssets = {
      ...existingSigAssets,
      officialStampDriveFileId: driveFile.fileId,
      officialStampDriveFileName: driveFile.fileName,
      officialStampDriveFolderId: driveFile.folderId,
      officialStampDriveFolderName: driveFile.folderName,
      officialStampDriveUrl: driveFile.webViewLink,
      officialStampUploadedAt: driveFile.uploadedAt,
      officialStampUploadedBy: req.authUser!.fullName,
    };

    const persistedFeeConfig = mergeSignatureAssetsIntoFeeConfig(baseFeeConfig, nextSigAssets);
    const [updated] = await db
      .update(schoolSettings)
      .set({
        feeConfig: persistedFeeConfig,
        updatedAt: new Date(),
      })
      .where(eq(schoolSettings.id, current.id))
      .returning();

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      settings: formatSchoolSettingsPayload(updated),
      driveSynced: true,
      driveFile,
    });
  } catch (error) {
    return sendWorkspaceRouteError(
      res,
      error,
      'Gagal mengunggah stempel resmi ke folder Google Drive ADMINISTRASI.',
    );
  }
});

app.delete('/api/treasurer/stamp', requireAuth, async (req: AuthRequest, res) => {
  if (!canManageStampPermission(req)) {
    return res.status(403).json({
      error: 'Akses ditolak. Hanya Bendahara atau pengelola yang berwenang yang dapat menghapus stempel sekolah.',
    });
  }
  try {
    const current = await ensureSchoolSettings();
    const baseFeeConfig = resolveFeeConfig(current.feeConfig);
    const existingSigAssets = extractSignatureAssetsFromFeeConfig(current.feeConfig);

    const nextSigAssets: SchoolSignatureAssets = {
      ...existingSigAssets,
      officialStampData: null,
      officialStampDriveFileId: null,
      officialStampDriveFileName: null,
      officialStampDriveFolderId: null,
      officialStampDriveFolderName: null,
      officialStampDriveUrl: null,
      officialStampUploadedAt: null,
      officialStampUploadedBy: null,
    };

    const persistedFeeConfig = mergeSignatureAssetsIntoFeeConfig(baseFeeConfig, nextSigAssets);
    const [updated] = await db
      .update(schoolSettings)
      .set({
        feeConfig: persistedFeeConfig,
        updatedAt: new Date(),
      })
      .where(eq(schoolSettings.id, current.id))
      .returning();

    await logActivity({
      userId: req.authUser!.id,
      userName: req.authUser!.fullName,
      action: 'DELETE_OFFICIAL_STAMP',
      entityType: 'SETTINGS',
      description: `${req.authUser!.fullName} menghapus gambar Stempel Resmi Sekolah dari pengaturan aplikasi.`,
    });

    res.setHeader('Cache-Control', 'no-store');
    res.json({ settings: formatSchoolSettingsPayload(updated) });
  } catch (error) {
    console.error('Delete treasurer stamp error:', error);
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Gagal menghapus stempel sekolah.',
    });
  }
});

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
// Google Workspace Integration Routes (Centralized Server-Side OAuth 2.0)
// ---------------------------------------------------------------------------

function sendWorkspaceRouteError(
  res: express.Response,
  error: unknown,
  fallbackMessage: string,
) {
  if (error instanceof WorkspaceTokenError) {
    return res.status(428).json({
      error: error.message,
      code: error.code,
    });
  }
  if (error instanceof WorkspaceAssetAccessError) {
    return res.status(error.status).json({
      error: error.message,
      code: error.code,
      assetType: error.assetType,
    });
  }
  const status = (error as { status?: number } | null)?.status;
  if (typeof status === 'number' && status >= 400 && status <= 599) {
    return res.status(status).json({
      error: error instanceof Error ? error.message : fallbackMessage,
    });
  }
  return res.status(400).json({
    error: error instanceof Error ? error.message : fallbackMessage,
  });
}

function extractSpreadsheetIdInput(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (match?.[1]) return match[1];
  if (/^[a-zA-Z0-9_-]{20,}$/.test(trimmed)) return trimmed;
  return null;
}

function canUseWorkspaceDocsPermission(req: AuthRequest): boolean {
  const user = req.authUser;
  if (!user) return false;
  if (user.role === 'ADMINISTRATOR') return true;
  return Boolean(
    user.permissions.canManageSettings ||
      user.permissions.canVerifyApplicant ||
      user.permissions.canExportReports,
  );
}

function canUploadWorkspaceFilesPermission(req: AuthRequest): boolean {
  const user = req.authUser;
  if (!user) return false;
  if (user.role === 'ADMINISTRATOR') return true;
  return Boolean(
    user.permissions.canManageSettings || user.permissions.canVerifyApplicant,
  );
}

function canBackupApplicantDocsPermission(req: AuthRequest): boolean {
  const user = req.authUser;
  if (!user) return false;
  if (user.role === 'ADMINISTRATOR') return true;
  return Boolean(
    user.permissions.canManageSettings ||
      user.permissions.canVerifyApplicant ||
      user.permissions.canEditApplicant ||
      user.permissions.canCreateApplicant,
  );
}

function canArchivePaymentPdfPermission(req: AuthRequest): boolean {
  const user = req.authUser;
  if (!user) return false;
  if (user.role === 'ADMINISTRATOR') return true;
  return Boolean(
    user.permissions.canManageSettings ||
      user.permissions.canVerifyApplicant ||
      user.permissions.canExportReports ||
      user.permissions.canManageStamp,
  );
}

function canDownloadApplicantDriveFilePermission(req: AuthRequest): boolean {
  const user = req.authUser;
  if (!user) return false;
  if (user.role === 'ADMINISTRATOR') return true;
  return Boolean(
    user.permissions.canManageSettings ||
      user.permissions.canVerifyApplicant ||
      user.permissions.canViewReports ||
      user.permissions.canExportReports ||
      user.permissions.canEditApplicant,
  );
}

function canSyncWorkspaceSheetsPermission(req: AuthRequest, isAutoSync: boolean): boolean {
  const user = req.authUser;
  if (!user) return false;
  if (user.role === 'ADMINISTRATOR') return true;
  if (isAutoSync) {
    return Boolean(
      user.permissions.canManageSettings ||
        user.permissions.canCreateApplicant ||
        user.permissions.canEditApplicant ||
        user.permissions.canVerifyApplicant,
    );
  }
  return Boolean(
    user.permissions.canManageSettings || user.permissions.canVerifyApplicant,
  );
}

function isSecureOAuthRequest(req: express.Request, redirectUri?: string | null): boolean {
  if (redirectUri && redirectUri.startsWith('https://')) return true;
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return req.secure || forwardedProto.includes('https');
}

function getWorkspaceNonceCookieOptions(req: express.Request, redirectUri?: string | null) {
  const secure = isSecureOAuthRequest(req, redirectUri);
  return {
    httpOnly: true,
    path: '/api/workspace/oauth',
    maxAge: 10 * 60 * 1000,
    sameSite: (secure ? 'none' : 'lax') as 'none' | 'lax',
    secure,
  };
}

async function buildEnrichedWorkspaceSettings(req: AuthRequest) {
  const [settings, oauthSummary] = await Promise.all([
    getWorkspaceSettings(),
    getWorkspaceOAuthPublicSummary(),
  ]);
  const envStatus = getWorkspaceOAuthEnvStatus(req);
  const isAdminManager = Boolean(
    req.authUser &&
      (req.authUser.role === 'ADMINISTRATOR' || req.authUser.permissions.canManageSettings),
  );

  return {
    ...settings,
    isConnected: Boolean(settings.isConnected && oauthSummary.hasRefreshToken),
    hasRefreshToken: oauthSummary.hasRefreshToken,
    tokenStatus: oauthSummary.tokenStatus,
    tokenErrorMessage: oauthSummary.tokenErrorMessage,
    lastRefreshedAt: oauthSummary.lastRefreshedAt,
    oauthConfigured: envStatus.oauthConfigured,
    ...(isAdminManager
      ? {
          missingEnvVars: envStatus.missingEnvVars,
          expectedRedirectUri: envStatus.expectedRedirectUri,
          oauthEnvDetails: envStatus.oauthEnvDetails,
        }
      : {}),
  };
}

app.get('/api/workspace/status', requireAuth, async (req: AuthRequest, res) => {
  try {
    const [settings, logs] = await Promise.all([
      buildEnrichedWorkspaceSettings(req),
      listWorkspaceLogs({ limit: 40 }),
    ]);
    res.setHeader('Cache-Control', 'no-store');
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

app.get(
  '/api/workspace/oauth/url',
  requireAuth,
  requirePermission('canManageSettings'),
  (req: AuthRequest, res) => {
    try {
      const envStatus = getWorkspaceOAuthEnvStatus(req);
      if (!envStatus.oauthConfigured || !envStatus.expectedRedirectUri) {
        return res.status(400).json({
          error: `Konfigurasi Google Workspace OAuth pada server belum lengkap. Variabel environment yang diperlukan: ${envStatus.missingEnvVars.join(', ')}.`,
        });
      }

      const redirectUri = envStatus.expectedRedirectUri;
      const origin =
        resolveRequestOrigin(req) || new URL(redirectUri).origin;
      const { state, nonce } = createWorkspaceOAuthSession({
        userId: req.authUser!.id,
        userName: req.authUser!.fullName,
        redirectUri,
        origin,
      });

      const url = buildGoogleOAuthAuthorizeUrl({
        redirectUri,
        state,
      });

      res.cookie(
        WORKSPACE_OAUTH_NONCE_COOKIE,
        nonce,
        getWorkspaceNonceCookieOptions(req, redirectUri),
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ url, redirectUri });
    } catch (error) {
      res.status(400).json({
        error:
          error instanceof Error
            ? error.message
            : 'Gagal menyiapkan URL otorisasi Google Workspace.',
      });
    }
  },
);

app.get(
  ['/api/workspace/oauth/callback', '/api/workspace/oauth/callback/'],
  async (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    const nonceCookie = cookies[WORKSPACE_OAUTH_NONCE_COOKIE];
    const clearCookieOpts = getWorkspaceNonceCookieOptions(
      req,
      resolveGoogleRedirectUri(req),
    );
    res.clearCookie(WORKSPACE_OAUTH_NONCE_COOKIE, {
      httpOnly: clearCookieOpts.httpOnly,
      path: clearCookieOpts.path,
      sameSite: clearCookieOpts.sameSite,
      secure: clearCookieOpts.secure,
    });
    res.setHeader('Cache-Control', 'no-store');

    const rawState = typeof req.query.state === 'string' ? req.query.state : undefined;
    const rawCode = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const rawError = typeof req.query.error === 'string' ? req.query.error.trim() : '';
    const fallbackOrigin = resolveRequestOrigin(req) || '';

    const mapGoogleOAuthError = (errRaw: string): string => {
      const code = errRaw.toLowerCase();
      if (code === 'access_denied') {
        return 'Otorisasi Google Workspace dibatalkan. Pastikan izin Google Drive, Google Sheets, dan Google Docs disetujui.';
      }
      if (code === 'redirect_uri_mismatch') {
        return 'Redirect URI OAuth tidak cocok dengan Authorized Redirect URI pada Google Cloud Console untuk domain aplikasi ini.';
      }
      if (code === 'org_internal') {
        return 'Akses OAuth dibatasi untuk akun dalam organisasi Google Workspace yang sama (Internal).';
      }
      if (code === 'admin_policy_enforced') {
        return 'Akses aplikasi ditolak oleh kebijakan administrator Google Workspace sekolah.';
      }
      const safeCode = /^[a-z0-9_.-]{1,64}$/i.test(errRaw) ? errRaw : 'oauth_rejected';
      return `Google menolak permintaan otorisasi (${safeCode}). Silakan coba lagi.`;
    };

    if (!rawState && rawError) {
      const mappedMessage = mapGoogleOAuthError(rawError);
      console.warn('[Workspace OAuth Callback] Google returned error without state:', rawError.slice(0, 64));
      return res.status(400).send(
        renderWorkspaceOAuthCallbackHtml({
          ok: false,
          message: mappedMessage,
          targetOrigin: fallbackOrigin,
        }),
      );
    }

    const sessionCheck = consumeWorkspaceOAuthSessionDetailed(rawState, nonceCookie);
    if (!sessionCheck.ok) {
      console.warn('[Workspace OAuth Callback] Rejected session:', sessionCheck.reason);
      return res.status(400).send(
        renderWorkspaceOAuthCallbackHtml({
          ok: false,
          message: sessionCheck.message,
          targetOrigin: fallbackOrigin,
        }),
      );
    }

    const stateEntry = sessionCheck.entry;

    if (rawError) {
      const mappedMessage = mapGoogleOAuthError(rawError);
      await logWorkspaceEvent({
        service: 'AUTH',
        action: 'CONNECT',
        status: 'FAILED',
        message: mappedMessage,
        createdById: stateEntry.userId,
        createdByName: stateEntry.userName,
      });
      return res.status(400).send(
        renderWorkspaceOAuthCallbackHtml({
          ok: false,
          message: mappedMessage,
          targetOrigin: stateEntry.origin,
        }),
      );
    }

    if (!rawCode) {
      await logWorkspaceEvent({
        service: 'AUTH',
        action: 'CONNECT',
        status: 'FAILED',
        message: 'Kode otorisasi Google tidak ditemukan pada respons callback.',
        createdById: stateEntry.userId,
        createdByName: stateEntry.userName,
      });
      return res.status(400).send(
        renderWorkspaceOAuthCallbackHtml({
          ok: false,
          message: 'Kode otorisasi Google tidak ditemukan pada respons callback.',
          targetOrigin: stateEntry.origin,
        }),
      );
    }

    try {
      const tokenResult = await exchangeGoogleAuthorizationCode({
        code: rawCode,
        redirectUri: stateEntry.redirectUri,
      });

      const [driveUser, tokenInfo] = await Promise.all([
        verifyDriveAbout(tokenResult.accessToken),
        inspectGoogleTokenInfo(tokenResult.accessToken),
      ]);

      const grantedScopeSet = new Set([
        ...tokenResult.grantedScopes,
        ...tokenInfo.grantedScopes,
      ]);
      const missingScopes = WORKSPACE_SCOPES.filter((s) => !grantedScopeSet.has(s));
      if (missingScopes.length > 0) {
        const missingScopesMsg =
          'Izin Google Workspace belum lengkap. Pastikan seluruh izin Google Drive, Google Sheets, dan Google Docs dicentang saat menyetujui akses.';
        await logWorkspaceEvent({
          service: 'AUTH',
          action: 'CONNECT',
          status: 'FAILED',
          message: missingScopesMsg,
          createdById: stateEntry.userId,
          createdByName: stateEntry.userName,
        });
        return res.status(400).send(
          renderWorkspaceOAuthCallbackHtml({
            ok: false,
            message: missingScopesMsg,
            targetOrigin: stateEntry.origin,
          }),
        );
      }

      const connectedEmail = (driveUser.emailAddress || tokenInfo.email || '').trim() || null;
      const connectedName =
        (driveUser.displayName || connectedEmail || '').trim() || null;

      let encryptedRefreshToken: string | null = null;
      if (tokenResult.refreshToken) {
        encryptedRefreshToken = encryptWorkspaceToken(
          tokenResult.refreshToken,
          'refresh_token',
        );
      } else {
        const existingRecord = await getWorkspaceOAuthTokenRecord();
        if (
          existingRecord?.encryptedRefreshToken &&
          existingRecord.connectedEmail &&
          connectedEmail &&
          existingRecord.connectedEmail.toLowerCase() === connectedEmail.toLowerCase()
        ) {
          encryptedRefreshToken = existingRecord.encryptedRefreshToken;
        }
      }

      if (!encryptedRefreshToken) {
        return res.status(400).send(
          renderWorkspaceOAuthCallbackHtml({
            ok: false,
            message:
              'Google tidak memberikan refresh token untuk sesi offline. Cabut izin aplikasi lama di keamanan akun Google lalu hubungkan kembali dengan menyetujui akses penuh.',
            targetOrigin: stateEntry.origin,
          }),
        );
      }

      const encryptedAccessToken = encryptWorkspaceToken(
        tokenResult.accessToken,
        'access_token',
      );

      await upsertWorkspaceOAuthTokens({
        connectedEmail,
        connectedName,
        encryptedRefreshToken,
        encryptedAccessToken,
        accessTokenExpiresAt: tokenResult.expiresAt,
        tokenScopes: Array.from(grantedScopeSet),
        connectedByUserId: stateEntry.userId,
        connectedByName: stateEntry.userName,
      });

      const settings = await updateWorkspaceSettings(
        {
          isConnected: true,
          connectedEmail,
          connectedName,
          connectedAt: new Date(),
        },
        stateEntry.userName,
      );

      await Promise.all([
        logWorkspaceEvent({
          service: 'AUTH',
          action: 'CONNECT',
          status: 'SUCCESS',
          recipientEmail: settings.connectedEmail,
          targetName: settings.connectedName,
          message: `Akun Google Workspace terhubung secara terpusat (${settings.connectedEmail || '-'}) dengan ${grantedScopeSet.size} cakupan izin.`,
          createdById: stateEntry.userId,
          createdByName: stateEntry.userName,
        }),
        logActivity({
          userId: stateEntry.userId,
          userName: stateEntry.userName,
          action: 'WORKSPACE_CONNECT',
          entityType: 'GOOGLE_WORKSPACE',
          description: `${stateEntry.userName} menghubungkan Google Workspace terpusat (${settings.connectedEmail || '-'}).`,
        }),
      ]);

      return res.status(200).send(
        renderWorkspaceOAuthCallbackHtml({
          ok: true,
          email: settings.connectedEmail,
          message: `Akun Google sekolah (${settings.connectedEmail || '-'}) berhasil terhubung. Seluruh pengguna SPMB dapat menggunakan integrasi sesuai hak akses.`,
          targetOrigin: stateEntry.origin,
        }),
      );
    } catch (error) {
      const safeMessage =
        error instanceof Error
          ? error.message
          : 'Gagal menyelesaikan otorisasi Google Workspace.';
      await logWorkspaceEvent({
        service: 'AUTH',
        action: 'CONNECT',
        status: 'FAILED',
        message: safeMessage,
        createdById: stateEntry.userId,
        createdByName: stateEntry.userName,
      });
      return res.status(400).send(
        renderWorkspaceOAuthCallbackHtml({
          ok: false,
          message: safeMessage,
          targetOrigin: stateEntry.origin,
        }),
      );
    }
  },
);

app.post(
  '/api/workspace/connect',
  requireAuth,
  requirePermission('canManageSettings'),
  (_req: AuthRequest, res) => {
    return res.status(410).json({
      error:
        'Koneksi Google Workspace kini menggunakan Server-Side OAuth 2.0 terpusat. Silakan klik tombol "Hubungkan Google Workspace".',
    });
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

      const tokenRecord = await getWorkspaceOAuthTokenRecord();
      if (tokenRecord?.encryptedRefreshToken) {
        try {
          const refreshPlain = decryptWorkspaceToken(
            tokenRecord.encryptedRefreshToken,
            'refresh_token',
          );
          await revokeGoogleTokenBestEffort(refreshPlain);
        } catch {
          // ignore if decryption fails; still clear stored tokens
        }
      } else if (tokenRecord?.encryptedAccessToken) {
        try {
          const accessPlain = decryptWorkspaceToken(
            tokenRecord.encryptedAccessToken,
            'access_token',
          );
          await revokeGoogleTokenBestEffort(accessPlain);
        } catch {
          // ignore
        }
      }

      await clearWorkspaceOAuthTokens();
      await updateWorkspaceSettings(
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
          message: `Koneksi Google Workspace terpusat diputuskan oleh ${req.authUser!.fullName}${clearLinks ? ' (beserta reset tautan folder & spreadsheet)' : ''}.`,
          createdById: req.authUser!.id,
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

      const settings = await buildEnrichedWorkspaceSettings(req);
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

      await updateWorkspaceSettings(patch, req.authUser!.fullName);
      const settings = await buildEnrichedWorkspaceSettings(req);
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
  '/api/workspace/diagnostics/headers',
  requireAuth,
  requirePermission('canManageSettings'),
  (req: AuthRequest, res) => {
    // Strictly boolean diagnostics only — never read, log, or return token values
    const diagnostics = buildWorkspaceHeaderDiagnostics(
      req.headers as Record<string, string | string[] | undefined>,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json(diagnostics);
  },
);

app.post(
  '/api/workspace/test-connection',
  requireAuth,
  requirePermission('canManageSettings'),
  async (_req: AuthRequest, res) => {
    try {
      const result = await withWorkspaceAccessToken(async (accessToken) => {
        const settings = await getWorkspaceSettings();
        const tokenInfo = await inspectGoogleTokenInfo(accessToken);
        const scopes = new Set(tokenInfo.grantedScopes);
        const hasDriveFileScope = scopes.has('https://www.googleapis.com/auth/drive.file');

        // 1. Google Drive
        let driveOk = false;
        let driveDetail = '';
        let driveUser: { emailAddress: string; displayName: string } | null = null;
        try {
          driveUser = await verifyDriveAbout(accessToken);
          const hasDriveScope =
            scopes.has('https://www.googleapis.com/auth/drive') || hasDriveFileScope;
          if (!driveUser.emailAddress || !hasDriveScope) {
            driveOk = false;
            driveDetail = 'Izin scope Google Drive belum lengkap pada sesi OAuth.';
          } else if (settings.driveRootFolderId) {
            const rootMeta = await getDriveFileIfActive(
              accessToken,
              settings.driveRootFolderId,
              {
                strict: true,
                assetType: 'ROOT_FOLDER',
                assetLabel: `Folder induk "${settings.driveRootFolderName}"`,
              },
            );
            driveOk = Boolean(rootMeta?.id);
            driveDetail = `Terhubung sebagai ${driveUser.displayName || driveUser.emailAddress} (${driveUser.emailAddress}). Folder induk "${rootMeta?.name || settings.driveRootFolderName}" dapat diakses.`;
          } else {
            driveOk = true;
            driveDetail = `Terhubung sebagai ${driveUser.displayName || driveUser.emailAddress} (${driveUser.emailAddress}).`;
          }
        } catch (err) {
          if (err instanceof WorkspaceTokenError) {
            throw err;
          }
          driveOk = false;
          driveDetail = err instanceof Error ? err.message : 'Gagal mengakses Google Drive API.';
        }

        // 2. Google Sheets
        let sheetsOk = false;
        let sheetsDetail = '';
        const hasSheetsScope =
          scopes.has('https://www.googleapis.com/auth/spreadsheets') || hasDriveFileScope;
        if (!hasSheetsScope) {
          sheetsDetail = 'Scope Google Sheets belum diberikan pada sesi OAuth.';
        } else if (settings.sheetsSpreadsheetId) {
          try {
            const meta = await verifyLegacySpreadsheetAccess(
              accessToken,
              settings.sheetsSpreadsheetId,
            );
            sheetsOk = true;
            sheetsDetail = `Terhubung ke spreadsheet "${meta.properties?.title || settings.sheetsSpreadsheetId}".`;
          } catch (err) {
            if (err instanceof WorkspaceTokenError) {
              throw err;
            }
            sheetsOk = false;
            sheetsDetail =
              err instanceof Error
                ? err.message
                : 'Scope aktif, namun spreadsheet utama lama tidak dapat diakses.';
          }
        } else {
          sheetsOk = true;
          sheetsDetail = 'Scope Google Sheets aktif. Siap membuat atau memilih spreadsheet utama.';
        }

        // 3. Google Docs
        const hasDocsScope =
          scopes.has('https://www.googleapis.com/auth/documents') || hasDriveFileScope;
        const hasDrivePermissionForDocs =
          scopes.has('https://www.googleapis.com/auth/drive') || hasDriveFileScope;
        const docsOk = hasDocsScope && hasDrivePermissionForDocs && Boolean(driveUser?.emailAddress);
        const docsDetail = docsOk
          ? driveOk
            ? 'Scope Google Docs API aktif & siap membuat dokumen resmi sekolah.'
            : 'Scope Google Docs API aktif, namun verifikasi folder Drive utama memerlukan perhatian.'
          : !hasDocsScope
            ? 'Scope Google Docs belum diberikan pada sesi OAuth.'
            : 'Memerlukan akses Google Drive untuk penempatan dokumen.';

        const checks = [
          { service: 'DRIVE' as const, label: 'Google Drive', connected: driveOk, detail: driveDetail },
          { service: 'SHEETS' as const, label: 'Google Sheets', connected: sheetsOk, detail: sheetsDetail },
          { service: 'DOCS' as const, label: 'Google Docs', connected: docsOk, detail: docsDetail },
        ];

        return {
          overallConnected: checks.every((c) => c.connected),
          email: driveUser?.emailAddress || tokenInfo.email || null,
          displayName: driveUser?.displayName || null,
          grantedScopes: tokenInfo.grantedScopes,
          checks,
        };
      });

      res.json(result);
    } catch (error) {
      return sendWorkspaceRouteError(
        res,
        error,
        'Koneksi Google Workspace tidak valid atau gagal memeriksa layanan.',
      );
    }
  },
);

app.get(
  '/api/workspace/drive/folders',
  requireAuth,
  requirePermission('canManageSettings'),
  async (req: AuthRequest, res) => {
    try {
      const parentId =
        typeof req.query.parentId === 'string' && req.query.parentId.trim()
          ? req.query.parentId.trim()
          : undefined;
      const folders = await withWorkspaceAccessToken((accessToken) =>
        listDriveFolders(accessToken, parentId),
      );
      res.json({ folders });
    } catch (error) {
      return sendWorkspaceRouteError(res, error, 'Gagal memuat daftar folder Google Drive.');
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
    try {
      const hierarchy = await withWorkspaceAccessToken(async (accessToken) => {
        const current = await getWorkspaceSettings();
        return ensureWorkspaceDriveHierarchy(
          accessToken,
          current.driveRootFolderId,
          current.driveSubfolders,
          current.driveRootFolderName || WORKSPACE_ROOT_FOLDER_NAME,
        );
      });

      await updateWorkspaceSettings(
        {
          driveRootFolderId: hierarchy.rootFolderId,
          driveRootFolderName: hierarchy.rootFolderName,
          driveSubfolders: hierarchy.subfolders,
        },
        req.authUser!.fullName,
      );
      const settings = await buildEnrichedWorkspaceSettings(req);

      await logWorkspaceEvent({
        service: 'DRIVE',
        action: 'INIT_FOLDERS',
        status: 'SUCCESS',
        targetId: hierarchy.rootFolderId,
        targetName: hierarchy.rootFolderName,
        message: `Struktur folder utama "${hierarchy.rootFolderName}" beserta 9 subfolder privat berhasil disiapkan di Google Drive.`,
        createdById: req.authUser!.id,
        createdByName: req.authUser!.fullName,
      });

      res.json({
        settings,
        rootFolderId: hierarchy.rootFolderId,
        rootFolderName: hierarchy.rootFolderName,
        rootWebViewLink: hierarchy.rootWebViewLink,
      });
    } catch (error) {
      return sendWorkspaceRouteError(res, error, 'Gagal membuat struktur folder Google Drive.');
    }
  },
);

app.get(
  '/api/workspace/drive/backup-audit',
  requireAuth,
  async (req: AuthRequest, res) => {
    if (!canDownloadApplicantDriveFilePermission(req)) {
      return res.status(403).json({
        error: 'Anda tidak memiliki izin melihat ringkasan audit cadangan dokumen Drive.',
      });
    }
    try {
      const summary = await getGlobalDriveBackupAuditSummary();
      res.json(summary);
    } catch (error) {
      return sendWorkspaceRouteError(
        res,
        error,
        'Gagal memuat audit penyimpanan dokumen PostgreSQL vs Google Drive.',
      );
    }
  },
);

app.get(
  '/api/workspace/drive/applicant/:id/status',
  requireAuth,
  async (req: AuthRequest, res) => {
    if (!canDownloadApplicantDriveFilePermission(req)) {
      return res.status(403).json({
        error: 'Anda tidak memiliki izin melihat status backup Drive calon murid.',
      });
    }
    const applicantId = Number.parseInt(req.params.id, 10);
    if (Number.isNaN(applicantId) || applicantId <= 0) {
      return res.status(400).json({ error: 'ID pendaftar tidak valid.' });
    }
    try {
      const [applicant, wsSettings, links, paymentArchives] = await Promise.all([
        getApplicantDetail(applicantId),
        buildEnrichedWorkspaceSettings(req),
        listApplicantDriveDocumentLinks(applicantId),
        listApplicantPaymentDriveArchives(applicantId),
      ]);
      if (!applicant) {
        return res.status(404).json({ error: 'Data pendaftar tidak ditemukan.' });
      }

      const activeByDocType = new Map(links.active.map((l) => [l.documentType, l]));
      let backedUpActiveCount = 0;
      let changedSinceBackupCount = 0;
      let unbackedCount = 0;
      let needsReuploadCount = 0;

      const documentsStatus = applicant.documents.map((docItem) => {
        const sha = docItem.fileData ? computeBase64DataSha256(docItem.fileData) : '';
        const existing = activeByDocType.get(docItem.documentType);
        let driveStatus: ApplicantDriveStatusResponse['documents'][number]['driveStatus'] =
          'BELUM_DIUNGGAH';
        if (existing) {
          if (existing.status === 'MISSING_IN_DRIVE') {
            driveStatus = 'PERLU_UNGGAH_ULANG';
            needsReuploadCount += 1;
          } else if (existing.contentSha256 === sha) {
            driveStatus = 'TERSIMPAN_DI_DRIVE';
            backedUpActiveCount += 1;
          } else {
            driveStatus = 'PERUBAHAN_BELUM_DIUNGGAH';
            changedSinceBackupCount += 1;
          }
        } else {
          unbackedCount += 1;
        }

        return {
          docId: docItem.id ?? 0,
          documentType: docItem.documentType,
          fileName: docItem.fileName,
          mimeType: docItem.mimeType,
          fileSize: docItem.fileSize,
          uploadedAt: docItem.uploadedAt ? String(docItem.uploadedAt) : new Date().toISOString(),
          contentSha256: sha,
          driveStatus,
          driveFileId: existing?.driveFileId ?? null,
          driveFileName: existing?.driveFileName ?? null,
          driveFolderId: existing?.driveFolderId ?? null,
          driveFolderName: existing?.driveFolderName ?? null,
          driveWebViewLink: existing?.driveWebViewLink ?? null,
          driveUploadedAt: existing?.uploadedAt ?? null,
          uploadedByName: existing?.uploadedByName ?? null,
        };
      });

      const firstLinkWithFolder = links.active[0];
      const hasInitialPaymentProofInDb = Boolean(applicant.initialPaymentProofData);
      const initialProofSha = applicant.initialPaymentProofData
        ? computeBase64DataSha256(applicant.initialPaymentProofData)
        : '';
      const initialProofArchive = paymentArchives.find(
        (p) => p.docKind === 'BUKTI_BAYAR_AWAL' && p.isLatest,
      );
      const initialPaymentProofBackedUp = Boolean(
        hasInitialPaymentProofInDb &&
          initialProofArchive &&
          initialProofArchive.contentSha256 === initialProofSha,
      );

      const responsePayload: ApplicantDriveStatusResponse = {
        applicantId: applicant.id,
        registrationNumber: applicant.registrationNumber,
        fullName: applicant.fullName,
        workspaceConnected: Boolean(wsSettings.isConnected),
        driveAutoUploadDocs: Boolean(wsSettings.driveAutoUploadDocs),
        applicantFolderId: firstLinkWithFolder?.driveFolderId ?? null,
        applicantFolderName:
          firstLinkWithFolder?.driveFolderName ??
          buildApplicantDriveFolderName(applicant.registrationNumber, applicant.fullName),
        applicantFolderUrl: firstLinkWithFolder?.driveFolderId
          ? `https://drive.google.com/drive/folders/${firstLinkWithFolder.driveFolderId}`
          : null,
        storageAudit: {
          totalDocumentsInDb: applicant.documents.length,
          backedUpActiveCount,
          changedSinceBackupCount,
          unbackedCount,
          needsReuploadCount,
          hasInitialPaymentProofInDb,
          initialPaymentProofBackedUp,
        },
        documents: documentsStatus,
        supersededDocuments: links.superseded,
        paymentArchives,
      };

      res.json(responsePayload);
    } catch (error) {
      return sendWorkspaceRouteError(
        res,
        error,
        'Gagal memuat status penyimpanan Google Drive calon murid.',
      );
    }
  },
);

app.post(
  '/api/workspace/drive/upload-applicant',
  requireAuth,
  async (req: AuthRequest, res) => {
    if (!canBackupApplicantDocsPermission(req)) {
      return res.status(403).json({
        error: 'Anda tidak memiliki hak akses untuk mengunggah dokumen persyaratan ke Google Drive.',
      });
    }
    if (req.body?.confirmed !== true) {
      return res.status(400).json({ error: 'Konfirmasi unggah dokumen ke Google Drive diperlukan.' });
    }
    const applicantId = Number.parseInt(String(req.body?.applicantId || ''), 10);
    if (Number.isNaN(applicantId) || applicantId <= 0) {
      return res.status(400).json({ error: 'ID pendaftar tidak valid.' });
    }

    const requestedTypes = Array.isArray(req.body?.documentTypes)
      ? req.body.documentTypes.map((t: unknown) => String(t).trim()).filter(Boolean)
      : null;
    const includeBiodataSummary =
      req.body?.includeBiodataSummary !== undefined ? Boolean(req.body.includeBiodataSummary) : true;

    let applicantSummaryForLog: {
      id: number;
      registrationNumber: string;
      fullName: string;
    } | null = null;

    try {
      const applicant = await getApplicantDetail(applicantId);
      if (!applicant) {
        return res.status(404).json({ error: 'Data pendaftar tidak ditemukan.' });
      }
      applicantSummaryForLog = {
        id: applicant.id,
        registrationNumber: applicant.registrationNumber,
        fullName: applicant.fullName,
      };

      const existingLinks = await listApplicantDriveDocumentLinks(applicantId);
      const activeByDocType = new Map(existingLinks.active.map((l) => [l.documentType, l]));
      const savedApplicantFolderId = existingLinks.active[0]?.driveFolderId || null;

      const result = await withWorkspaceAccessToken(async (accessToken) => {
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
        const folderTitle = buildApplicantDriveFolderName(
          applicant.registrationNumber,
          applicant.fullName,
        );
        const applicantFolder = await findOrCreateApplicantDriveFolder(
          accessToken,
          docsParentId,
          applicant.registrationNumber,
          applicant.fullName,
          savedApplicantFolderId,
        );

        const uploadedFiles: Array<{
          id: string;
          name: string;
          webViewLink?: string;
          documentType?: string;
          action: 'UPLOADED' | 'REPLACED';
        }> = [];
        const skippedFiles: Array<{
          documentType: string;
          fileName: string;
          driveFileId: string;
          reason: string;
        }> = [];

        if (includeBiodataSummary) {
          const biodataCore = {
            registrationNumber: applicant.registrationNumber,
            fullName: applicant.fullName,
            nisn: applicant.nisn,
            originSchoolName: applicant.originSchoolName,
            currentStatus: applicant.currentStatus,
            fileReturnStatus: applicant.fileReturnStatus,
            interviewStatus: applicant.interviewStatus,
            initialPaymentStatus: applicant.initialPaymentStatus,
          };
          const biodataSha256 = crypto
            .createHash('sha256')
            .update(JSON.stringify(biodataCore))
            .digest('hex');
          const summaryFileName = `${applicant.registrationNumber}_${safeName}_Biodata.json`;
          const existingBiodata = await findDriveFileByNameInFolder(
            accessToken,
            dataParentId,
            summaryFileName,
          );

          if (existingBiodata && existingBiodata.appProperties?.spmbSha256 === biodataSha256) {
            skippedFiles.push({
              documentType: 'BIODATA_JSON',
              fileName: existingBiodata.name,
              driveFileId: existingBiodata.id,
              reason: 'Biodata belum berubah dan sudah tersimpan di Google Drive.',
            });
          } else {
            const summaryJson = JSON.stringify(
              {
                ...biodataCore,
                exportedAt: new Date().toISOString(),
              },
              null,
              2,
            );
            const summaryBuffer = Buffer.from(summaryJson, 'utf8');
            const summaryAppProps = {
              spmbApplicantId: String(applicant.id),
              spmbRegNumber: applicant.registrationNumber,
              spmbDocType: 'BIODATA_JSON',
              spmbSha256: biodataSha256,
            };
            const summaryDesc = `Arsip biodata pendaftaran ${applicant.registrationNumber} - ${applicant.fullName}`;
            const summaryRes = existingBiodata
              ? await replaceDriveFileBuffer(accessToken, existingBiodata.id, {
                  fileName: summaryFileName,
                  mimeType: 'application/json',
                  buffer: summaryBuffer,
                  description: summaryDesc,
                  appProperties: summaryAppProps,
                })
              : await uploadBufferToDriveFolder(accessToken, {
                  folderId: dataParentId,
                  fileName: summaryFileName,
                  mimeType: 'application/json',
                  buffer: summaryBuffer,
                  description: summaryDesc,
                  appProperties: summaryAppProps,
                });
            uploadedFiles.push({
              id: summaryRes.id,
              name: summaryRes.name,
              webViewLink: summaryRes.webViewLink,
              documentType: 'BIODATA_JSON',
              action: existingBiodata ? 'REPLACED' : 'UPLOADED',
            });
          }
        }

        const docsToProcess = requestedTypes
          ? applicant.documents.filter((d) => requestedTypes.includes(d.documentType))
          : applicant.documents;

        for (const docItem of docsToProcess) {
          if (!docItem.fileData) continue;
          const base64Part = docItem.fileData.includes(',')
            ? docItem.fileData.split(',')[1]
            : docItem.fileData;
          const buffer = Buffer.from(base64Part, 'base64');
          const contentSha256 = crypto.createHash('sha256').update(buffer).digest('hex');

          const existingActive = activeByDocType.get(docItem.documentType);
          if (existingActive && existingActive.contentSha256 === contentSha256) {
            // Verify existing Drive file still exists and is not trashed before skipping
            const verifiedInDrive = await getDriveFileIfActive(
              accessToken,
              existingActive.driveFileId,
              { strict: false },
            );
            if (verifiedInDrive) {
              skippedFiles.push({
                documentType: docItem.documentType,
                fileName: existingActive.driveFileName,
                driveFileId: existingActive.driveFileId,
                reason: 'Identik dengan arsip aktif di Google Drive (dilewati agar tidak duplikat).',
              });
              continue;
            }
            await markApplicantDriveLinkStatus(
              existingActive.id,
              'MISSING_IN_DRIVE',
              'File sebelumnya tidak ditemukan di Drive, akan diunggah ulang.',
            );
          }

          const targetFileName = buildApplicantDocumentDriveFileName({
            registrationNumber: applicant.registrationNumber,
            fullName: applicant.fullName,
            documentType: docItem.documentType,
            originalFileName: docItem.fileName,
          });

          const uploaded = await uploadBufferToDriveFolder(accessToken, {
            folderId: applicantFolder.id,
            fileName: targetFileName,
            mimeType: docItem.mimeType || 'application/octet-stream',
            buffer,
            description: `Dokumen ${docItem.documentType} milik ${applicant.fullName} (${applicant.registrationNumber})`,
            appProperties: {
              spmbApplicantId: String(applicant.id),
              spmbRegNumber: applicant.registrationNumber,
              spmbDocType: docItem.documentType,
              spmbSha256: contentSha256,
            },
          });

          const recorded = await recordApplicantDriveDocumentBackup({
            applicantId: applicant.id,
            registrationNumber: applicant.registrationNumber,
            documentType: docItem.documentType,
            sourceFileName: docItem.fileName,
            mimeType: docItem.mimeType || 'application/octet-stream',
            fileSize: docItem.fileSize || buffer.length,
            contentSha256,
            driveFileId: uploaded.id,
            driveFileName: uploaded.name,
            driveFolderId: applicantFolder.id,
            driveFolderName: applicantFolder.name || folderTitle,
            driveWebViewLink: uploaded.webViewLink || null,
            uploadedById: req.authUser!.id,
            uploadedByName: req.authUser!.fullName,
          });

          const isReplacement = Boolean(recorded.replacedPreviousDriveFileId);
          uploadedFiles.push({
            id: uploaded.id,
            name: uploaded.name,
            webViewLink: uploaded.webViewLink,
            documentType: docItem.documentType,
            action: isReplacement ? 'REPLACED' : 'UPLOADED',
          });

          await logWorkspaceEvent({
            service: 'DRIVE',
            action: isReplacement ? 'REPLACE_APPLICANT_DOC' : 'UPLOAD_APPLICANT_DOC',
            status: 'SUCCESS',
            targetId: uploaded.id,
            targetName: uploaded.name,
            category: docItem.documentType,
            applicantId: applicant.id,
            applicantRegNumber: applicant.registrationNumber,
            message: isReplacement
              ? `Dokumen ${docItem.documentType} (${applicant.fullName}) diperbarui di Drive (${uploaded.name}). Arsip lama (${recorded.replacedPreviousDriveFileId}) tetap dipertahankan.`
              : `Dokumen ${docItem.documentType} (${applicant.fullName}) berhasil diunggah ke folder DOKUMEN PERSYARATAN (${uploaded.name}).`,
            createdById: req.authUser!.id,
            createdByName: req.authUser!.fullName,
          });
        }

        if (
          applicant.initialPaymentProofData &&
          (!requestedTypes || requestedTypes.includes('BUKTI_BAYAR_AWAL'))
        ) {
          const payParentId = hierarchy.subfolders.pembayaran.id;
          const base64Part = applicant.initialPaymentProofData.includes(',')
            ? applicant.initialPaymentProofData.split(',')[1]
            : applicant.initialPaymentProofData;
          const mimeMatch = applicant.initialPaymentProofData.match(/^data:([^;]+);base64,/);
          const proofBuffer = Buffer.from(base64Part, 'base64');
          const proofSha = crypto.createHash('sha256').update(proofBuffer).digest('hex');

          const latestProof = await findLatestPaymentDriveArchive(applicant.id, 'BUKTI_BAYAR_AWAL');
          let proofAlreadyExists = false;
          if (latestProof && latestProof.contentSha256 === proofSha) {
            const verifiedProof = await getDriveFileIfActive(accessToken, latestProof.driveFileId, {
              strict: false,
            });
            if (verifiedProof) {
              proofAlreadyExists = true;
              skippedFiles.push({
                documentType: 'BUKTI_BAYAR_AWAL',
                fileName: latestProof.fileName,
                driveFileId: latestProof.driveFileId,
                reason: 'Bukti pembayaran awal identik sudah ada di folder PEMBAYARAN.',
              });
            }
          }

          if (!proofAlreadyExists) {
            const nextVer = (latestProof?.versionNumber ?? 0) + 1;
            const proofFileName = `${applicant.registrationNumber}_${safeName}_BuktiBayarAwal_v${nextVer}_${applicant.initialPaymentProofName || 'bukti.jpg'}`;
            const uploadedProof = await uploadBufferToDriveFolder(accessToken, {
              folderId: payParentId,
              fileName: proofFileName,
              mimeType: mimeMatch?.[1] || 'application/octet-stream',
              buffer: proofBuffer,
              description: `Bukti pembayaran awal ${applicant.registrationNumber} - ${applicant.fullName}`,
              appProperties: {
                spmbApplicantId: String(applicant.id),
                spmbRegNumber: applicant.registrationNumber,
                spmbDocType: 'BUKTI_BAYAR_AWAL',
                spmbSha256: proofSha,
              },
            });
            await recordApplicantPaymentDriveArchive({
              applicantId: applicant.id,
              registrationNumber: applicant.registrationNumber,
              applicantName: applicant.fullName,
              docKind: 'BUKTI_BAYAR_AWAL',
              versionNumber: nextVer,
              documentDate: applicant.initialPaymentDate || new Date().toISOString().slice(0, 10),
              fileName: uploadedProof.name,
              mimeType: mimeMatch?.[1] || 'application/octet-stream',
              fileSize: proofBuffer.length,
              contentSha256: proofSha,
              driveFileId: uploadedProof.id,
              driveFolderId: payParentId,
              driveFolderName: hierarchy.subfolders.pembayaran.name || 'PEMBAYARAN',
              driveWebViewLink: uploadedProof.webViewLink || null,
              uploadedById: req.authUser!.id,
              uploadedByName: req.authUser!.fullName,
            });
            uploadedFiles.push({
              id: uploadedProof.id,
              name: uploadedProof.name,
              webViewLink: uploadedProof.webViewLink,
              documentType: 'BUKTI_BAYAR_AWAL',
              action: nextVer > 1 ? 'REPLACED' : 'UPLOADED',
            });
          }
        }

        return { applicantFolder, folderTitle, uploadedFiles, skippedFiles };
      });

      const replacedCount = result.uploadedFiles.filter((f) => f.action === 'REPLACED').length;
      const newCount = result.uploadedFiles.filter((f) => f.action === 'UPLOADED').length;

      await Promise.all([
        logWorkspaceEvent({
          service: 'DRIVE',
          action: 'UPLOAD_APPLICANT',
          status: 'SUCCESS',
          targetId: result.applicantFolder.id,
          targetName: result.folderTitle,
          applicantId: applicant.id,
          applicantRegNumber: applicant.registrationNumber,
          message: `Sinkronisasi Drive ${applicant.fullName} (${applicant.registrationNumber}): ${newCount} file baru diunggah, ${replacedCount} versi diperbarui, ${result.skippedFiles.length} dilewati karena sudah identik.`,
          createdById: req.authUser!.id,
          createdByName: req.authUser!.fullName,
        }),
        logActivity({
          userId: req.authUser!.id,
          userName: req.authUser!.fullName,
          action: 'DRIVE_BACKUP_APPLICANT_DOCS',
          entityType: 'APPLICANT',
          entityId: applicant.id,
          description: `${req.authUser!.fullName} mencadangkan dokumen persyaratan ${applicant.fullName} (${applicant.registrationNumber}) ke Google Drive (${newCount} baru, ${replacedCount} diperbarui, ${result.skippedFiles.length} sudah ada).`,
        }),
      ]);

      res.json({
        uploadedCount: result.uploadedFiles.length,
        newCount,
        replacedCount,
        skippedCount: result.skippedFiles.length,
        folderId: result.applicantFolder.id,
        folderUrl:
          result.applicantFolder.webViewLink ||
          `https://drive.google.com/drive/folders/${result.applicantFolder.id}`,
        files: result.uploadedFiles,
        skippedFiles: result.skippedFiles,
      });
    } catch (error) {
      if (applicantSummaryForLog) {
        await logWorkspaceEvent({
          service: 'DRIVE',
          action: 'UPLOAD_APPLICANT',
          status: 'FAILED',
          applicantId: applicantSummaryForLog.id,
          applicantRegNumber: applicantSummaryForLog.registrationNumber,
          message: `Gagal mengunggah dokumen ${applicantSummaryForLog.fullName} (${applicantSummaryForLog.registrationNumber}) ke Drive: ${error instanceof Error ? error.message : 'Kesalahan sistem'}. Dokumen asli di PostgreSQL tetap aman.`,
          createdById: req.authUser!.id,
          createdByName: req.authUser!.fullName,
        }).catch(() => {});
      }
      return sendWorkspaceRouteError(
        res,
        error,
        'Gagal mengunggah berkas calon murid ke Google Drive. Dokumen asli di database tetap aman.',
      );
    }
  },
);

app.post(
  '/api/workspace/drive/upload-payment-pdf',
  requireAuth,
  async (req: AuthRequest, res) => {
    if (!canArchivePaymentPdfPermission(req)) {
      return res.status(403).json({
        error: 'Anda tidak memiliki izin mengarsipkan PDF pembayaran ke Google Drive.',
      });
    }
    if (req.body?.confirmed !== true) {
      return res.status(400).json({
        error: 'Konfirmasi petugas diperlukan sebelum mengarsipkan PDF ke folder PEMBAYARAN.',
      });
    }
    if (req.body?.isSimulation === true) {
      return res.status(400).json({
        error: 'Dokumen PDF mode simulasi/uji coba tidak diperbolehkan masuk ke folder resmi PEMBAYARAN.',
      });
    }

    const applicantId = Number.parseInt(String(req.body?.applicantId || ''), 10);
    if (Number.isNaN(applicantId) || applicantId <= 0) {
      return res.status(400).json({ error: 'ID pendaftar tidak valid.' });
    }

    const allowedDocKinds: PaymentDriveDocKind[] = [
      'RINCIAN_BIAYA_PENDIDIKAN',
      'RINCIAN_BIAYA_SERAGAM',
      'GABUNGAN_BIAYA_DAN_SERAGAM',
      'KUITANSI_PEMBAYARAN',
    ];
    const docKind = String(req.body?.docKind || '').trim() as PaymentDriveDocKind;
    if (!allowedDocKinds.includes(docKind)) {
      return res.status(400).json({ error: 'Jenis dokumen PDF pembayaran tidak valid.' });
    }

    const base64Data = String(req.body?.base64Data || '').trim();
    if (!base64Data) {
      return res.status(400).json({ error: 'Isi file PDF wajib tersedia.' });
    }
    const cleanBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
    const pdfBuffer = Buffer.from(cleanBase64, 'base64');
    if (pdfBuffer.length < 16 || !pdfBuffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      return res.status(400).json({
        error: 'File harus berupa dokumen PDF resmi yang valid (%PDF-).',
      });
    }
    if (pdfBuffer.length > 15 * 1024 * 1024) {
      return res.status(400).json({ error: 'Ukuran PDF melebihi batas maksimal 15 MB.' });
    }

    const documentDate =
      typeof req.body?.documentDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.documentDate.trim())
        ? req.body.documentDate.trim()
        : new Date().toISOString().slice(0, 10);
    const billingSnapshotSummary =
      req.body?.billingSnapshotSummary &&
      typeof req.body.billingSnapshotSummary === 'object' &&
      !Array.isArray(req.body.billingSnapshotSummary)
        ? (req.body.billingSnapshotSummary as Record<string, unknown>)
        : null;

    let applicantForLog: { id: number; registrationNumber: string; fullName: string } | null = null;

    try {
      const applicant = await getApplicantDetail(applicantId);
      if (!applicant) {
        return res.status(404).json({ error: 'Data pendaftar tidak ditemukan.' });
      }
      applicantForLog = {
        id: applicant.id,
        registrationNumber: applicant.registrationNumber,
        fullName: applicant.fullName,
      };

      const contentSha256 = crypto.createHash('sha256').update(pdfBuffer).digest('hex');

      const result = await withWorkspaceAccessToken(async (accessToken) => {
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

        const pembayaranFolder = hierarchy.subfolders.pembayaran;
        const latestArchive = await findLatestPaymentDriveArchive(applicant.id, docKind);
        if (latestArchive && latestArchive.contentSha256 === contentSha256) {
          const activeInDrive = await getDriveFileIfActive(accessToken, latestArchive.driveFileId, {
            strict: false,
          });
          if (activeInDrive) {
            return {
              skippedDuplicate: true,
              archive: latestArchive,
              folderName: pembayaranFolder.name,
            };
          }
        }

        const nextVersion = (latestArchive?.versionNumber ?? 0) + 1;
        const fileName = buildPaymentArchiveDriveFileName({
          registrationNumber: applicant.registrationNumber,
          fullName: applicant.fullName,
          docKind,
          documentDate,
          versionNumber: nextVersion,
        });

        const uploaded = await uploadBufferToDriveFolder(accessToken, {
          folderId: pembayaranFolder.id,
          fileName,
          mimeType: 'application/pdf',
          buffer: pdfBuffer,
          description: `${PAYMENT_DRIVE_DOC_KIND_LABELS[docKind]} · ${applicant.registrationNumber} - ${applicant.fullName} · Tgl ${documentDate} · Versi ${nextVersion}`,
          appProperties: {
            spmbApplicantId: String(applicant.id),
            spmbRegNumber: applicant.registrationNumber,
            spmbDocKind: docKind,
            spmbDocDate: documentDate,
            spmbVersion: String(nextVersion),
            spmbSha256: contentSha256,
          },
        });

        const archive = await recordApplicantPaymentDriveArchive({
          applicantId: applicant.id,
          registrationNumber: applicant.registrationNumber,
          applicantName: applicant.fullName,
          docKind,
          versionNumber: nextVersion,
          documentDate,
          fileName: uploaded.name,
          mimeType: 'application/pdf',
          fileSize: pdfBuffer.length,
          contentSha256,
          driveFileId: uploaded.id,
          driveFolderId: pembayaranFolder.id,
          driveFolderName: pembayaranFolder.name,
          driveWebViewLink: uploaded.webViewLink || null,
          billingSnapshotSummary,
          uploadedById: req.authUser!.id,
          uploadedByName: req.authUser!.fullName,
        });

        return {
          skippedDuplicate: false,
          archive,
          folderName: pembayaranFolder.name,
        };
      });

      if (!result.skippedDuplicate) {
        await Promise.all([
          logWorkspaceEvent({
            service: 'DRIVE',
            action: 'ARCHIVE_PAYMENT_PDF',
            status: 'SUCCESS',
            targetId: result.archive.driveFileId,
            targetName: result.archive.fileName,
            category: docKind,
            applicantId: applicant.id,
            applicantRegNumber: applicant.registrationNumber,
            message: `PDF ${PAYMENT_DRIVE_DOC_KIND_LABELS[docKind]} versi ${result.archive.versionNumber} (${applicant.fullName}) disimpan ke folder PEMBAYARAN (${result.archive.fileName}).`,
            createdById: req.authUser!.id,
            createdByName: req.authUser!.fullName,
          }),
          logActivity({
            userId: req.authUser!.id,
            userName: req.authUser!.fullName,
            action: 'ARCHIVE_PAYMENT_PDF_DRIVE',
            entityType: 'PAYMENT',
            entityId: applicant.id,
            description: `${req.authUser!.fullName} mengarsipkan ${PAYMENT_DRIVE_DOC_KIND_LABELS[docKind]} v${result.archive.versionNumber} milik ${applicant.fullName} (${applicant.registrationNumber}) ke Google Drive.`,
          }),
        ]);
      }

      res.json({
        skippedDuplicate: result.skippedDuplicate,
        archive: result.archive,
        folderName: result.folderName,
        message: result.skippedDuplicate
          ? `PDF ${PAYMENT_DRIVE_DOC_KIND_LABELS[docKind]} terbaru yang identik sudah tersimpan di folder PEMBAYARAN (v${result.archive.versionNumber}).`
          : `PDF ${PAYMENT_DRIVE_DOC_KIND_LABELS[docKind]} v${result.archive.versionNumber} berhasil disimpan ke folder PEMBAYARAN.`,
      });
    } catch (error) {
      if (applicantForLog) {
        await logWorkspaceEvent({
          service: 'DRIVE',
          action: 'ARCHIVE_PAYMENT_PDF',
          status: 'FAILED',
          category: docKind,
          applicantId: applicantForLog.id,
          applicantRegNumber: applicantForLog.registrationNumber,
          message: `Gagal menyimpan PDF ${PAYMENT_DRIVE_DOC_KIND_LABELS[docKind]} (${applicantForLog.fullName}) ke folder PEMBAYARAN: ${error instanceof Error ? error.message : 'Kesalahan sistem'}.`,
          createdById: req.authUser!.id,
          createdByName: req.authUser!.fullName,
        }).catch(() => {});
      }
      return sendWorkspaceRouteError(
        res,
        error,
        'Gagal mengarsipkan dokumen PDF ke folder PEMBAYARAN Google Drive.',
      );
    }
  },
);

app.get(
  '/api/workspace/drive/files/:driveFileId/download',
  requireAuth,
  async (req: AuthRequest, res) => {
    if (!canDownloadApplicantDriveFilePermission(req)) {
      return res.status(403).json({
        error: 'Anda tidak memiliki izin mengunduh dokumen privat dari Google Drive.',
      });
    }
    const driveFileId = String(req.params.driveFileId || '').trim();
    if (!/^[a-zA-Z0-9_-]{10,128}$/.test(driveFileId)) {
      return res.status(400).json({ error: 'ID file Google Drive tidak valid.' });
    }

    try {
      const known = await findKnownDriveFileById(driveFileId);
      if (!known) {
        return res.status(404).json({
          error: 'File Google Drive tidak terdaftar pada arsip resmi SPMB.',
        });
      }

      const fileContent = await withWorkspaceAccessToken((accessToken) =>
        downloadDriveFileContent(accessToken, driveFileId),
      );
      const safeName = (fileContent.name || known.fileName || 'dokumen-spmb')
        .replace(/["\r\n\\]/g, '_');
      const isInline = req.query.inline === '1' || req.query.inline === 'true';

      res.setHeader('Content-Type', fileContent.mimeType || 'application/octet-stream');
      res.setHeader(
        'Content-Disposition',
        `${isInline ? 'inline' : 'attachment'}; filename="${safeName}"`,
      );
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(fileContent.buffer);
    } catch (error) {
      return sendWorkspaceRouteError(
        res,
        error,
        'Gagal mengunduh file dari Google Drive.',
      );
    }
  },
);

app.post(
  '/api/workspace/drive/upload-file',
  requireAuth,
  async (req: AuthRequest, res) => {
    if (!canUploadWorkspaceFilesPermission(req)) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin mengunggah file ke Drive.' });
    }
    if (req.body?.confirmed !== true) {
      return res.status(400).json({ error: 'Konfirmasi unggah ke Google Drive diperlukan.' });
    }

    try {
      const categoryKey = (req.body?.categoryKey || 'laporan') as WorkspaceFolderKey;
      const fileName = String(req.body?.fileName || '').trim();
      const mimeType = String(req.body?.mimeType || 'application/octet-stream').trim();
      const base64Data = String(req.body?.base64Data || '').trim();
      if (!fileName || !base64Data) {
        return res.status(400).json({ error: 'Nama file dan isi file wajib diisi.' });
      }

      const { uploaded, targetSub } = await withWorkspaceAccessToken(async (accessToken) => {
        const current = await getWorkspaceSettings();
        const hierarchy = await ensureWorkspaceDriveHierarchy(
          accessToken,
          current.driveRootFolderId,
          current.driveSubfolders,
          current.driveRootFolderName || WORKSPACE_ROOT_FOLDER_NAME,
        );

        const targetFolder =
          hierarchy.subfolders[categoryKey] || hierarchy.subfolders.laporan;
        const cleanBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
        const fileRes = await uploadBufferToDriveFolder(accessToken, {
          folderId: targetFolder.id,
          fileName,
          mimeType,
          buffer: Buffer.from(cleanBase64, 'base64'),
          description: req.body?.description ? String(req.body.description) : undefined,
        });
        return { uploaded: fileRes, targetSub: targetFolder };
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
        createdById: req.authUser!.id,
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
      return sendWorkspaceRouteError(res, error, 'Gagal mengunggah file ke Google Drive.');
    }
  },
);

app.post(
  '/api/workspace/drive/backup-db',
  requireAuth,
  requirePermission('canManageSettings'),
  requirePermission('canBackupRestore'),
  async (req: AuthRequest, res) => {
    if (req.body?.confirmed !== true) {
      return res.status(400).json({ error: 'Konfirmasi pencadangan database ke Drive diperlukan.' });
    }

    try {
      const snapshot = await exportFullBackup();
      const protectedSnapshot = protectBackupUsersInPlace(snapshot);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const fileName = `SPMB_Xaverius_Metro_Backup_${stamp}.json`;

      const { hierarchy, uploaded } = await withWorkspaceAccessToken(async (accessToken) => {
        const current = await getWorkspaceSettings();
        const driveHierarchy = await ensureWorkspaceDriveHierarchy(
          accessToken,
          current.driveRootFolderId,
          current.driveSubfolders,
          current.driveRootFolderName || WORKSPACE_ROOT_FOLDER_NAME,
        );
        const uploadedFile = await uploadBufferToDriveFolder(accessToken, {
          folderId: driveHierarchy.subfolders.backup_database.id,
          fileName,
          mimeType: 'application/json',
          buffer: Buffer.from(JSON.stringify(protectedSnapshot, null, 2), 'utf8'),
          description: `Cadangan penuh database PostgreSQL SPMB SMP Xaverius Metro (${stamp})`,
        });
        return { hierarchy: driveHierarchy, uploaded: uploadedFile };
      });

      await updateWorkspaceSettings(
        {
          driveRootFolderId: hierarchy.rootFolderId,
          driveRootFolderName: hierarchy.rootFolderName,
          driveSubfolders: hierarchy.subfolders,
          driveLastBackupAt: new Date(),
        },
        req.authUser!.fullName,
      );
      const settings = await buildEnrichedWorkspaceSettings(req);

      await Promise.all([
        logWorkspaceEvent({
          service: 'DRIVE',
          action: 'BACKUP_DB',
          status: 'SUCCESS',
          targetId: uploaded.id,
          targetName: uploaded.name,
          message: `Backup database penuh (${uploaded.name}) berhasil diunggah ke folder BACKUP DATABASE Google Drive.`,
          createdById: req.authUser!.id,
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
      return sendWorkspaceRouteError(res, error, 'Gagal mencadangkan database ke Google Drive.');
    }
  },
);

app.get(
  '/api/workspace/sheets/list',
  requireAuth,
  requirePermission('canManageSettings'),
  async (_req: AuthRequest, res) => {
    try {
      const spreadsheets = await withWorkspaceAccessToken((accessToken) =>
        listDriveSpreadsheets(accessToken),
      );
      res.json({ spreadsheets });
    } catch (error) {
      return sendWorkspaceRouteError(
        res,
        error,
        'Gagal memuat daftar Google Sheets dari Google Drive.',
      );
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

    try {
      const current = await getWorkspaceSettings();
      const title =
        typeof req.body?.title === 'string' && req.body.title.trim()
          ? req.body.title.trim()
          : 'SPMB SMP Xaverius Metro TA 2027-2028 - Master Data';

      const { hierarchy, created } = await withWorkspaceAccessToken(async (accessToken) => {
        if (current.sheetsSpreadsheetId) {
          await verifyLegacySpreadsheetAccess(accessToken, current.sheetsSpreadsheetId);
          if (req.body?.replaceExistingConfirmed !== true) {
            throw new WorkspaceAssetAccessError(
              'Spreadsheet Master Google Sheets sudah tertaut sebelumnya. Untuk melindungi spreadsheet lama sekolah, pembuatan spreadsheet baru tidak diizinkan menimpa ID lama tanpa konfirmasi penggantian eksplisit.',
              'WORKSPACE_LEGACY_ASSET_INACCESSIBLE',
              'SPREADSHEET',
            );
          }
        }

        const driveHierarchy = await ensureWorkspaceDriveHierarchy(
          accessToken,
          current.driveRootFolderId,
          current.driveSubfolders,
          current.driveRootFolderName || WORKSPACE_ROOT_FOLDER_NAME,
        );
        const sheetRes = await createSpmbSpreadsheet(
          accessToken,
          title,
          driveHierarchy.subfolders.laporan.id,
        );
        return { hierarchy: driveHierarchy, created: sheetRes };
      });

      await updateWorkspaceSettings(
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
      const settings = await buildEnrichedWorkspaceSettings(req);

      await logWorkspaceEvent({
        service: 'SHEETS',
        action: 'CREATE_SPREADSHEET',
        status: 'SUCCESS',
        targetId: created.spreadsheetId,
        targetName: created.spreadsheetName,
        message: `Spreadsheet baru "${created.spreadsheetName}" dengan 10 tab terstruktur berhasil dibuat.`,
        createdById: req.authUser!.id,
        createdByName: req.authUser!.fullName,
      });

      res.json({ ...created, settings });
    } catch (error) {
      return sendWorkspaceRouteError(res, error, 'Gagal membuat spreadsheet Google Sheets baru.');
    }
  },
);

app.post(
  '/api/workspace/sheets/sync',
  requireAuth,
  async (req: AuthRequest, res) => {
    const isAutoSync = req.body?.autoSync === true;
    if (!canSyncWorkspaceSheetsPermission(req, isAutoSync)) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin menyinkronkan Google Sheets.' });
    }
    if (req.body?.confirmed !== true) {
      return res.status(400).json({ error: 'Konfirmasi sinkronisasi Google Sheets diperlukan.' });
    }

    try {
      const [current, oauthSummary] = await Promise.all([
        getWorkspaceSettings(),
        getWorkspaceOAuthPublicSummary(),
      ]);
      if (isAutoSync && !current.sheetsAutoSyncEnabled) {
        return res.json({ skipped: true, reason: 'AUTO_SYNC_DISABLED' });
      }
      if (isAutoSync && (!current.isConnected || !oauthSummary.hasRefreshToken)) {
        return res.json({ skipped: true, reason: 'WORKSPACE_NOT_CONNECTED' });
      }
      if (!current.sheetsSpreadsheetId) {
        if (isAutoSync) {
          return res.json({ skipped: true, reason: 'SPREADSHEET_NOT_CONFIGURED' });
        }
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

      const syncResult = await withWorkspaceAccessToken((accessToken) =>
        syncWorkspaceSheetsData(accessToken, current.sheetsSpreadsheetId!, {
          academicYearCode: assembled.academicYearCode,
          applicants: assembled.applicants,
          reportSummary: assembled.reportSummary,
          financeSummary: assembled.financeSummary,
        }),
      );

      const summaryObj = {
        syncedApplicants: syncResult.syncedApplicants,
        updatedRows: syncResult.updatedRows,
        appendedRows: syncResult.appendedRows,
        tabsUpdated: syncResult.tabsUpdated,
      };

      await updateWorkspaceSettings(
        {
          sheetsSpreadsheetName: syncResult.spreadsheetName,
          sheetsSpreadsheetUrl: syncResult.spreadsheetUrl,
          sheetsLastSyncAt: new Date(),
          sheetsLastSyncSummary: summaryObj,
        },
        req.authUser!.fullName,
      );
      const settings = await buildEnrichedWorkspaceSettings(req);

      await logWorkspaceEvent({
        service: 'SHEETS',
        action: isAutoSync ? 'AUTO_SYNC' : 'MANUAL_SYNC',
        status: 'SUCCESS',
        targetId: syncResult.spreadsheetId,
        targetName: syncResult.spreadsheetName,
        message: `Sinkronisasi ${syncResult.syncedApplicants} pendaftar ke ${syncResult.tabsUpdated.length} tab (${syncResult.updatedRows} diperbarui, ${syncResult.appendedRows} ditambahkan tanpa duplikasi).`,
        createdById: req.authUser!.id,
        createdByName: req.authUser!.fullName,
      });

      res.json({ ...syncResult, settings });
    } catch (error) {
      return sendWorkspaceRouteError(res, error, 'Gagal menyinkronkan data SPMB ke Google Sheets.');
    }
  },
);

app.post(
  '/api/workspace/docs/generate',
  requireAuth,
  async (req: AuthRequest, res) => {
    if (!canUseWorkspaceDocsPermission(req)) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin membuat Google Docs.' });
    }
    if (req.body?.confirmed !== true) {
      return res.status(400).json({ error: 'Konfirmasi pembuatan dokumen Google Docs diperlukan.' });
    }

    try {
      const templateType = String(req.body?.templateType || 'DOKUMEN_KUSTOM') as GoogleDocsTemplateType;
      const applicantId = req.body?.applicantId ? Number(req.body.applicantId) : null;
      const academicYearId = req.body?.academicYearId ? Number(req.body.academicYearId) : null;
      const customTitle = typeof req.body?.customTitle === 'string' ? req.body.customTitle.trim() : '';
      const docNumber = typeof req.body?.docNumber === 'string' ? req.body.docNumber.trim() : '';
      const customBody = typeof req.body?.customBody === 'string' ? req.body.customBody.trim() : '';

      const isCollectiveReportTemplate =
        !applicantId &&
        (templateType === 'LAPORAN_KEGIATAN_SPMB' ||
          templateType === 'LAPORAN_PEMBAYARAN' ||
          templateType === 'LAPORAN_SERAGAM' ||
          templateType === 'BERITA_ACARA_SPMB');
      if (
        isCollectiveReportTemplate &&
        req.authUser!.role !== 'ADMINISTRATOR' &&
        !req.authUser!.permissions.canManageSettings &&
        !req.authUser!.permissions.canExportReports
      ) {
        return res.status(403).json({
          error: 'Anda tidak memiliki izin mengekspor laporan kolektif ke Google Docs.',
        });
      }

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

      const folderKey = (req.body?.targetFolder || tpl.targetFolder || 'laporan') as WorkspaceFolderKey;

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

      const { createdDoc, targetSubfolder } = await withWorkspaceAccessToken(async (accessToken) => {
        const hierarchy = await ensureWorkspaceDriveHierarchy(
          accessToken,
          wsSettings.driveRootFolderId,
          wsSettings.driveSubfolders,
          wsSettings.driveRootFolderName || WORKSPACE_ROOT_FOLDER_NAME,
        );
        const subfolder = hierarchy.subfolders[folderKey] || hierarchy.subfolders.laporan;

        const docRes = await createFormattedGoogleDoc(accessToken, {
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
          targetFolderId: subfolder.id,
        });
        return { createdDoc: docRes, targetSubfolder: subfolder };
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
        createdById: req.authUser!.id,
        createdByName: req.authUser!.fullName,
      });

      res.json({
        ...createdDoc,
        folderName: targetSubfolder.name,
      });
    } catch (error) {
      return sendWorkspaceRouteError(res, error, 'Gagal membuat dokumen resmi di Google Docs.');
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


app.post('/api/workspace/gmail/preview', requireAuth, async (_req, res) => {
  return res.status(403).json({
    error: 'Fitur Gmail telah dinonaktifkan.',
  });
});

app.post('/api/workspace/gmail/send', requireAuth, async (_req, res) => {
  return res.status(403).json({
    error: 'Fitur Gmail telah dinonaktifkan.',
  });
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
    app.all('/api/*', (_req, res) => {
      res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
    });
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          const normalized = filePath.replace(/\\/g, '/');
          const base = path.basename(normalized);
          if (
            base === 'index.html' ||
            base === 'service-worker.js' ||
            base === 'manifest.json'
          ) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          } else if (normalized.includes('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SPMB SMP Xaverius Metro server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
