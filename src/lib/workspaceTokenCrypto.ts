import crypto from 'crypto';

const WORKSPACE_TOKEN_PREFIX = 'wenc:v1:';
const HKDF_SALT = Buffer.from('spmb-smp-xaverius-metro-ws-token-salt-v1', 'utf8');
const HKDF_INFO = Buffer.from('spmb-smp-xaverius-metro-ws-aes-256-gcm-v1', 'utf8');

export type WorkspaceEncryptedTokenKind = 'refresh_token' | 'access_token';

function parseEncryptionKeyMaterial(rawSecret: string | undefined): Buffer | null {
  if (typeof rawSecret !== 'string') return null;
  const trimmed = rawSecret.trim();
  if (!trimmed) return null;

  // Accept exact 64-character hex string (32 bytes)
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }

  // Accept exact 32-byte base64 string (43-44 chars)
  if (/^[A-Za-z0-9+/=_-]{43,44}$/.test(trimmed)) {
    try {
      const normalized = trimmed.replace(/-/g, '+').replace(/_/g, '/');
      const decoded = Buffer.from(normalized, 'base64');
      if (decoded.length === 32) {
        return decoded;
      }
    } catch {
      // fall through to passphrase derivation check
    }
  }

  // Accept strong passphrase (>= 16 chars) and derive 32-byte key via HKDF-SHA256
  if (trimmed.length >= 16) {
    const derived = crypto.hkdfSync(
      'sha256',
      Buffer.from(trimmed, 'utf8'),
      HKDF_SALT,
      HKDF_INFO,
      32,
    );
    return Buffer.from(derived);
  }

  return null;
}

export function isWorkspaceEncryptionKeyConfigured(): boolean {
  return parseEncryptionKeyMaterial(process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY) !== null;
}

function requireWorkspaceEncryptionKey(): Buffer {
  const key = parseEncryptionKeyMaterial(process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY);
  if (!key) {
    throw new Error(
      'Kunci enkripsi token Google Workspace (WORKSPACE_TOKEN_ENCRYPTION_KEY) belum dikonfigurasi atau kurang dari 16 karakter pada environment server.',
    );
  }
  return key;
}

export function encryptWorkspaceToken(
  plaintext: string,
  kind: WorkspaceEncryptedTokenKind,
): string {
  const clean = typeof plaintext === 'string' ? plaintext.trim() : '';
  if (!clean) {
    throw new Error('Token Google Workspace kosong sehingga tidak dapat dienkripsi.');
  }

  const key = requireWorkspaceEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`spmb-ws-token:v1:${kind}`, 'utf8'));

  const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${WORKSPACE_TOKEN_PREFIX}${iv.toString('base64url')}:${authTag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptWorkspaceToken(
  ciphertextEnvelope: string,
  kind: WorkspaceEncryptedTokenKind,
): string {
  if (
    typeof ciphertextEnvelope !== 'string' ||
    !ciphertextEnvelope.startsWith(WORKSPACE_TOKEN_PREFIX)
  ) {
    throw new Error(
      'Format token terenkripsi Google Workspace tidak valid. Silakan hubungkan ulang akun Google sekolah.',
    );
  }

  const body = ciphertextEnvelope.slice(WORKSPACE_TOKEN_PREFIX.length);
  const parts = body.split(':');
  if (parts.length !== 3) {
    throw new Error(
      'Struktur token terenkripsi Google Workspace rusak. Silakan hubungkan ulang akun Google sekolah.',
    );
  }

  const [ivStr, tagStr, ctStr] = parts;
  const iv = Buffer.from(ivStr, 'base64url');
  const authTag = Buffer.from(tagStr, 'base64url');
  const ciphertext = Buffer.from(ctStr, 'base64url');

  if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length === 0) {
    throw new Error(
      'Metadata enkripsi token Google Workspace tidak valid. Silakan hubungkan ulang akun Google sekolah.',
    );
  }

  const key = requireWorkspaceEncryptionKey();
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(`spmb-ws-token:v1:${kind}`, 'utf8'));
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const plain = decrypted.toString('utf8').trim();
    if (!plain) {
      throw new Error('Decrypted token empty');
    }
    return plain;
  } catch {
    throw new Error(
      'Gagal mendekripsi token Google Workspace (kunci enkripsi berubah atau data token rusak). Administrator perlu menghubungkan ulang akun Google sekolah.',
    );
  }
}
