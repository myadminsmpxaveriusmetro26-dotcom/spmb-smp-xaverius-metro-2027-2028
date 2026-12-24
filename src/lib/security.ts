import crypto from 'crypto';
import type { UserPermissions } from '../db/schema.ts';

export type UserRole =
  | 'ADMINISTRATOR'
  | 'OPERATOR'
  | 'KEPALA_SEKOLAH'
  | 'BENDAHARA'
  | 'WAWANCARA'
  | 'PROMOSI';

export type StoredUserRole = UserRole | 'PANITIA';

export const SELECTABLE_USER_ROLES: ReadonlyArray<{ id: UserRole; label: string }> = [
  { id: 'ADMINISTRATOR', label: 'Administrator' },
  { id: 'OPERATOR', label: 'Operator' },
  { id: 'KEPALA_SEKOLAH', label: 'Kepala Sekolah' },
  { id: 'BENDAHARA', label: 'Bendahara' },
  { id: 'WAWANCARA', label: 'Wawancara' },
  { id: 'PROMOSI', label: 'Promosi' },
];

export const VALID_USER_ROLES: readonly UserRole[] = SELECTABLE_USER_ROLES.map((r) => r.id);

const IN_MEMORY_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  if (process.env.SESSION_SECRET) {
    return process.env.SESSION_SECRET;
  }
  const envSeed =
    process.env.DATABASE_URL ||
    (process.env.SQL_PASSWORD
      ? `${process.env.SQL_HOST || 'localhost'}:${process.env.SQL_USER || 'postgres'}:${process.env.SQL_PASSWORD}`
      : '');
  if (envSeed) {
    return crypto
      .createHmac('sha256', envSeed)
      .update('spmb-xaverius-metro-session-secret-v1')
      .digest('hex');
  }
  return IN_MEMORY_SESSION_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuffer = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(password, salt, 64);
  if (keyBuffer.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuffer, derived);
}

export interface LocalTokenPayload {
  userId: number;
  uid: string;
  role: string;
  exp: number;
}

export function signSessionToken(payload: Omit<LocalTokenPayload, 'exp'>): string {
  const fullPayload: LocalTokenPayload = {
    ...payload,
    exp: Date.now() + 1000 * 60 * 60 * 12, // 12 hours
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `spmb.${encoded}.${sig}`;
}

export function verifySessionToken(token: string): LocalTokenPayload | null {
  if (!token.startsWith('spmb.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const decoded = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as LocalTokenPayload;
    if (!decoded.exp || decoded.exp < Date.now()) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function getDefaultPermissions(role: string): UserPermissions {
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
    case 'PANITIA':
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

export function resolveEffectivePermissions(
  role: string,
  overrides?: Partial<UserPermissions> | null,
): UserPermissions {
  const defaults = getDefaultPermissions(role);
  if (role === 'ADMINISTRATOR') return defaults;
  if (!overrides) return defaults;
  const definedOverrides = Object.fromEntries(
    Object.entries(overrides).filter(([, value]) => value !== undefined),
  ) as Partial<UserPermissions>;
  return {
    ...defaults,
    ...definedOverrides,
  };
}
