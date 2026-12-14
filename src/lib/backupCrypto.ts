import crypto from 'crypto';

export const ENCRYPTED_BACKUP_FORMAT = 'SPMB_ENCRYPTED_BACKUP' as const;
const PASSWORD_HASH_PREFIX = 'enc:v1:';

export interface EncryptedBackupEnvelope {
  schemaVersion: string;
  format: typeof ENCRYPTED_BACKUP_FORMAT;
  encrypted: true;
  requiresPassphrase: boolean;
  algorithm: 'aes-256-gcm';
  kdf: 'scrypt';
  exportedAt: string;
  schoolName: string;
  includesUsers: boolean;
  counts?: Record<string, number>;
  integritySha256: string;
  salt: string;
  iv: string;
  authTag: string;
  ciphertext: string;
}

function getBackupServerSecret(): string {
  if (process.env.BACKUP_ENCRYPTION_KEY && process.env.BACKUP_ENCRYPTION_KEY.trim()) {
    return process.env.BACKUP_ENCRYPTION_KEY.trim();
  }
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim()) {
    return process.env.SESSION_SECRET.trim();
  }
  const sqlSeed =
    process.env.DATABASE_URL ||
    (process.env.SQL_PASSWORD
      ? `${process.env.SQL_HOST || 'localhost'}:${process.env.SQL_USER || 'postgres'}:${process.env.SQL_PASSWORD}`
      : '');
  if (sqlSeed) {
    return crypto
      .createHmac('sha256', sqlSeed)
      .update('spmb-xaverius-metro-backup-secret-v1')
      .digest('hex');
  }
  return crypto
    .createHmac('sha256', 'spmb-xaverius-metro-local-backup-key-v1')
    .update(process.env.APP_URL || 'spmb-smp-xaverius-metro')
    .digest('hex');
}

function stableSortValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(stableSortValue);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) {
        out[key] = stableSortValue(v);
      }
    }
    return out;
  }
  return value;
}

export function computeCanonicalSha256(data: unknown): string {
  const canonicalJson = JSON.stringify(stableSortValue(data));
  return crypto.createHash('sha256').update(canonicalJson, 'utf8').digest('hex');
}

function encryptAes256Gcm(plaintext: string, secret: string): {
  salt: string;
  iv: string;
  authTag: string;
  ciphertext: string;
} {
  const saltBuf = crypto.randomBytes(16);
  const ivBuf = crypto.randomBytes(12);
  const key = crypto.scryptSync(secret, saltBuf, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, ivBuf);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    salt: saltBuf.toString('base64'),
    iv: ivBuf.toString('base64'),
    authTag: authTag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

function decryptAes256Gcm(
  parts: { salt: string; iv: string; authTag: string; ciphertext: string },
  secret: string,
): string {
  const saltBuf = Buffer.from(parts.salt, 'base64');
  const ivBuf = Buffer.from(parts.iv, 'base64');
  const authTagBuf = Buffer.from(parts.authTag, 'base64');
  const ciphertextBuf = Buffer.from(parts.ciphertext, 'base64');
  const key = crypto.scryptSync(secret, saltBuf, 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, ivBuf);
  decipher.setAuthTag(authTagBuf);
  const decrypted = Buffer.concat([decipher.update(ciphertextBuf), decipher.final()]);
  return decrypted.toString('utf8');
}

export function isEncryptedPasswordHash(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(PASSWORD_HASH_PREFIX);
}

export function encryptPasswordHashForBackup(
  passwordHash: string | null | undefined,
  secretOverride?: string,
): string | null {
  if (!passwordHash) return null;
  if (isEncryptedPasswordHash(passwordHash)) return passwordHash;
  const parts = encryptAes256Gcm(passwordHash, secretOverride || getBackupServerSecret());
  return `${PASSWORD_HASH_PREFIX}${parts.salt}.${parts.iv}.${parts.authTag}.${parts.ciphertext}`;
}

export function decryptPasswordHashFromBackup(
  stored: string | null | undefined,
  secretOverride?: string,
): string | null {
  if (!stored) return null;
  if (!isEncryptedPasswordHash(stored)) return stored;
  const payload = stored.slice(PASSWORD_HASH_PREFIX.length);
  const segments = payload.split('.');
  if (segments.length !== 4) {
    throw new Error('Format passwordHash terenkripsi di dalam file backup rusak atau tidak valid.');
  }
  const [salt, iv, authTag, ciphertext] = segments;
  try {
    return decryptAes256Gcm(
      { salt, iv, authTag, ciphertext },
      secretOverride || getBackupServerSecret(),
    );
  } catch {
    throw new Error(
      'Gagal mendekripsi passwordHash pada file backup. Pastikan kunci/sandi enkripsi sesuai.',
    );
  }
}

export function protectBackupUsersInPlace<
  T extends { data?: { users?: Array<Record<string, unknown>> } },
>(snapshot: T, secretOverride?: string): T {
  const cloned = structuredClone(snapshot);
  if (Array.isArray(cloned.data?.users)) {
    cloned.data.users = cloned.data.users.map((u) => ({
      ...u,
      passwordHash: encryptPasswordHashForBackup(
        typeof u.passwordHash === 'string' ? u.passwordHash : null,
        secretOverride,
      ),
    }));
  }
  return cloned;
}

export function isEncryptedBackupEnvelope(
  value: unknown,
): value is EncryptedBackupEnvelope {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  return (
    obj.format === ENCRYPTED_BACKUP_FORMAT &&
    obj.encrypted === true &&
    typeof obj.ciphertext === 'string' &&
    typeof obj.salt === 'string' &&
    typeof obj.iv === 'string' &&
    typeof obj.authTag === 'string'
  );
}

export function encryptBackupEnvelope<
  T extends {
    schemaVersion: string;
    exportedAt: string;
    schoolName: string;
    data: object;
    integrity?: { tableCounts?: Record<string, number> };
  },
>(snapshot: T, passphrase?: string): EncryptedBackupEnvelope {
  const cleanPass = typeof passphrase === 'string' ? passphrase.trim() : '';
  const requiresPassphrase = cleanPass.length > 0;
  const secret = requiresPassphrase ? cleanPass : getBackupServerSecret();
  const plaintext = JSON.stringify(snapshot);
  const integritySha256 = computeCanonicalSha256(snapshot);
  const enc = encryptAes256Gcm(plaintext, secret);
  const dataObj = snapshot.data as Record<string, unknown>;

  return {
    schemaVersion: snapshot.schemaVersion,
    format: ENCRYPTED_BACKUP_FORMAT,
    encrypted: true,
    requiresPassphrase,
    algorithm: 'aes-256-gcm',
    kdf: 'scrypt',
    exportedAt: snapshot.exportedAt,
    schoolName: snapshot.schoolName,
    includesUsers: Array.isArray(dataObj?.users) && dataObj.users.length > 0,
    counts: snapshot.integrity?.tableCounts,
    integritySha256,
    ...enc,
  };
}

export function decryptBackupEnvelope<T = Record<string, unknown>>(
  envelope: EncryptedBackupEnvelope,
  passphrase?: string,
): T {
  if (envelope.requiresPassphrase && (!passphrase || !passphrase.trim())) {
    throw new Error('File backup ini dilindungi kata sandi enkripsi. Masukkan kata sandi terlebih dahulu.');
  }
  const secret = envelope.requiresPassphrase
    ? passphrase!.trim()
    : getBackupServerSecret();

  let plaintext: string;
  try {
    plaintext = decryptAes256Gcm(
      {
        salt: envelope.salt,
        iv: envelope.iv,
        authTag: envelope.authTag,
        ciphertext: envelope.ciphertext,
      },
      secret,
    );
  } catch {
    throw new Error(
      envelope.requiresPassphrase
        ? 'Kata sandi dekripsi backup salah atau file backup telah rusak.'
        : 'Gagal mendekripsi file backup terenkripsi. Periksa kunci enkripsi server atau keutuhan file.',
    );
  }

  let parsed: T;
  try {
    parsed = JSON.parse(plaintext) as T;
  } catch {
    throw new Error('Isi file backup setelah dekripsi bukan JSON yang valid.');
  }

  if (envelope.integritySha256) {
    const actualHash = computeCanonicalSha256(parsed);
    if (actualHash !== envelope.integritySha256) {
      throw new Error('Checksum integritas file backup tidak cocok. File mungkin korup.');
    }
  }
  return parsed;
}
