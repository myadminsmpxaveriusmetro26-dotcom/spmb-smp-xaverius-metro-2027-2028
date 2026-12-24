import crypto from 'crypto';
import {
  clearWorkspaceOAuthTokens,
  getWorkspaceOAuthTokenRecord,
  markWorkspaceOAuthStatus,
  updateWorkspaceAccessTokenOnly,
  upsertWorkspaceOAuthTokens,
  type WorkspaceOAuthTokenRecord,
} from '../db/workspaceRepository.ts';
import {
  WORKSPACE_REQUIRED_APIS,
  WORKSPACE_SCOPES,
  type WorkspaceTokenStatus,
} from './googleWorkspaceTypes.ts';
import { WorkspaceTokenError } from './googleWorkspaceServer.ts';
import {
  decryptWorkspaceToken,
  encryptWorkspaceToken,
  isWorkspaceEncryptionKeyConfigured,
} from './workspaceTokenCrypto.ts';

export const WORKSPACE_OAUTH_NONCE_COOKIE = 'spmb_ws_oauth_nonce';
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_OAUTH_STATES = 200;
const MAX_CONSUMED_STATE_JTIS = 500;
const ACCESS_TOKEN_REFRESH_BUFFER_MS = 90 * 1000;
const OAUTH_STATE_TOKEN_PREFIX = 'wsst:v1:';
const OAUTH_STATE_HKDF_SALT = Buffer.from('spmb-smp-xaverius-metro-ws-oauth-state-salt-v1', 'utf8');
const OAUTH_STATE_HKDF_INFO = Buffer.from('spmb-smp-xaverius-metro-ws-oauth-state-aes-256-gcm-v1', 'utf8');
const OAUTH_STATE_AAD = Buffer.from('spmb-ws-oauth-state:v1', 'utf8');

export interface PendingWorkspaceOAuthState {
  jti?: string;
  nonceHash: string;
  userId: number;
  userName: string;
  redirectUri: string;
  origin: string;
  createdAt: number;
  expiresAt: number;
}

export type WorkspaceOAuthSessionConsumeFailureReason =
  | 'STATE_MISSING'
  | 'COOKIE_MISSING'
  | 'STATE_INVALID'
  | 'STATE_REPLAYED'
  | 'STATE_EXPIRED'
  | 'NONCE_MISMATCH';

export type WorkspaceOAuthSessionConsumeResult =
  | { ok: true; entry: PendingWorkspaceOAuthState }
  | { ok: false; reason: WorkspaceOAuthSessionConsumeFailureReason; message: string };

export interface RequestLike {
  protocol?: string;
  secure?: boolean;
  headers: Record<string, string | string[] | undefined>;
  get?: (name: string) => string | undefined;
}

export interface WorkspaceTokenStore {
  getRecord: () => Promise<WorkspaceOAuthTokenRecord | null>;
  updateAccessTokenOnly: (params: {
    encryptedAccessToken: string;
    accessTokenExpiresAt: Date;
    encryptedRefreshToken?: string | null;
    tokenScopes?: string[];
  }) => Promise<void>;
  markStatus: (params: {
    tokenStatus: WorkspaceTokenStatus;
    tokenErrorMessage: string | null;
    clearTokens?: boolean;
    disconnectSettings?: boolean;
    updatedByName?: string;
  }) => Promise<void>;
  upsertTokens: (params: {
    connectedEmail: string | null;
    connectedName: string | null;
    encryptedRefreshToken: string;
    encryptedAccessToken: string;
    accessTokenExpiresAt: Date;
    tokenScopes: string[];
    connectedByUserId: number | null;
    connectedByName: string | null;
  }) => Promise<WorkspaceOAuthTokenRecord>;
  clearTokens: () => Promise<void>;
}

const defaultTokenStore: WorkspaceTokenStore = {
  getRecord: getWorkspaceOAuthTokenRecord,
  updateAccessTokenOnly: updateWorkspaceAccessTokenOnly,
  markStatus: markWorkspaceOAuthStatus,
  upsertTokens: upsertWorkspaceOAuthTokens,
  clearTokens: clearWorkspaceOAuthTokens,
};

declare global {
  var __spmbWorkspaceOAuthStates: Map<string, PendingWorkspaceOAuthState> | undefined;
  var __spmbWorkspaceConsumedStateJtis: Map<string, number> | undefined;
  var __spmbWorkspaceOAuthStateEphemeralKey: Buffer | undefined;
  var __spmbWorkspaceRefreshInFlight: Promise<string> | undefined;
}

function getPendingStateMap(): Map<string, PendingWorkspaceOAuthState> {
  if (!globalThis.__spmbWorkspaceOAuthStates) {
    globalThis.__spmbWorkspaceOAuthStates = new Map<string, PendingWorkspaceOAuthState>();
  }
  return globalThis.__spmbWorkspaceOAuthStates;
}

function getConsumedStateJtiMap(): Map<string, number> {
  if (!globalThis.__spmbWorkspaceConsumedStateJtis) {
    globalThis.__spmbWorkspaceConsumedStateJtis = new Map<string, number>();
  }
  return globalThis.__spmbWorkspaceConsumedStateJtis;
}

function markStateJtiConsumed(jti: string | undefined, expiresAt: number): boolean {
  if (!jti) return true;
  const map = getConsumedStateJtiMap();
  const now = Date.now();
  for (const [k, exp] of map.entries()) {
    if (exp <= now) map.delete(k);
  }
  if (map.has(jti)) {
    return false;
  }
  while (map.size >= MAX_CONSUMED_STATE_JTIS) {
    const oldest = map.keys().next().value;
    if (!oldest) break;
    map.delete(oldest);
  }
  map.set(jti, Math.max(expiresAt, now + OAUTH_STATE_TTL_MS));
  return true;
}

function resolveOAuthStateEncryptionKey(): Buffer {
  const material =
    process.env.WORKSPACE_TOKEN_ENCRYPTION_KEY?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    process.env.DATABASE_URL?.trim();

  if (material) {
    const derived = crypto.hkdfSync(
      'sha256',
      Buffer.from(material, 'utf8'),
      OAUTH_STATE_HKDF_SALT,
      OAUTH_STATE_HKDF_INFO,
      32,
    );
    return Buffer.from(derived);
  }

  if (!globalThis.__spmbWorkspaceOAuthStateEphemeralKey) {
    globalThis.__spmbWorkspaceOAuthStateEphemeralKey = crypto.randomBytes(32);
  }
  return globalThis.__spmbWorkspaceOAuthStateEphemeralKey;
}

function sealWorkspaceOAuthStateToken(payload: PendingWorkspaceOAuthState): string {
  const key = resolveOAuthStateEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(OAUTH_STATE_AAD);
  const compact = JSON.stringify({
    jti: payload.jti,
    nh: payload.nonceHash,
    uid: payload.userId,
    un: payload.userName,
    ru: payload.redirectUri,
    org: payload.origin,
    iat: payload.createdAt,
    exp: payload.expiresAt,
  });
  const encrypted = Buffer.concat([cipher.update(compact, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${OAUTH_STATE_TOKEN_PREFIX}${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

function unsealWorkspaceOAuthStateToken(stateToken: string): PendingWorkspaceOAuthState | null {
  if (!stateToken.startsWith(OAUTH_STATE_TOKEN_PREFIX)) return null;
  const parts = stateToken.slice(OAUTH_STATE_TOKEN_PREFIX.length).split(':');
  if (parts.length !== 3) return null;
  const [ivStr, tagStr, ctStr] = parts;
  if (!ivStr || !tagStr || !ctStr) return null;
  try {
    const iv = Buffer.from(ivStr, 'base64url');
    const tag = Buffer.from(tagStr, 'base64url');
    const ct = Buffer.from(ctStr, 'base64url');
    if (iv.length !== 12 || tag.length !== 16 || ct.length === 0) return null;

    const key = resolveOAuthStateEncryptionKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(OAUTH_STATE_AAD);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(decrypted) as Record<string, unknown>;
    if (
      typeof parsed.nh !== 'string' ||
      typeof parsed.uid !== 'number' ||
      typeof parsed.un !== 'string' ||
      typeof parsed.ru !== 'string' ||
      typeof parsed.org !== 'string' ||
      typeof parsed.iat !== 'number' ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    return {
      jti: typeof parsed.jti === 'string' ? parsed.jti : undefined,
      nonceHash: parsed.nh,
      userId: parsed.uid,
      userName: parsed.un,
      redirectUri: parsed.ru,
      origin: parsed.org,
      createdAt: parsed.iat,
      expiresAt: parsed.exp,
    };
  } catch {
    return null;
  }
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function timingSafeEqualHex(aHex: string, bHex: string): boolean {
  if (aHex.length !== bHex.length) return false;
  const aBuf = Buffer.from(aHex, 'hex');
  const bBuf = Buffer.from(bHex, 'hex');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export function parseCookieHeader(rawCookie: string | string[] | undefined): Record<string, string> {
  const header = Array.isArray(rawCookie) ? rawCookie.join('; ') : rawCookie;
  if (typeof header !== 'string' || !header.trim()) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function readHeaderFirst(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const raw = headers[name.toLowerCase()] ?? headers[name];
  if (Array.isArray(raw)) return raw[0];
  return raw;
}

export function resolveRequestOrigin(req?: RequestLike): string | null {
  const appUrl = process.env.APP_URL?.trim();
  const normalizedAppUrl = appUrl ? appUrl.replace(/\/+$/, '') : null;

  if (req) {
    const forwardedHost =
      req.get?.('x-forwarded-host') ||
      readHeaderFirst(req.headers, 'x-forwarded-host');
    const rawHost =
      forwardedHost ||
      req.get?.('host') ||
      readHeaderFirst(req.headers, 'host');
    const cleanHost = rawHost?.split(',')[0]?.trim();
    const isInternalProxyHost = Boolean(
      cleanHost && /^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(cleanHost),
    );

    if (cleanHost && !(isInternalProxyHost && normalizedAppUrl)) {
      const forwardedProto =
        req.get?.('x-forwarded-proto') ||
        readHeaderFirst(req.headers, 'x-forwarded-proto');
      const proto = forwardedProto
        ? forwardedProto.split(',')[0].trim().toLowerCase()
        : req.secure || !isInternalProxyHost
          ? 'https'
          : req.protocol || 'http';
      const normalizedHost =
        proto === 'https'
          ? cleanHost.replace(/:443$/, '')
          : proto === 'http'
            ? cleanHost.replace(/:80$/, '')
            : cleanHost;
      return `${proto}://${normalizedHost}`;
    }
  }
  return normalizedAppUrl;
}


export function resolveGoogleRedirectUri(req?: RequestLike): string | null {
  const origin = resolveRequestOrigin(req);

  if (origin) {
    return `${origin.replace(/\/+$/, '')}/api/workspace/oauth/callback`;
  }

  const explicit = process.env.GOOGLE_REDIRECT_URI?.trim();
  if (explicit) return explicit;

  const appUrl = process.env.APP_URL?.trim();
  if (appUrl) {
    return `${appUrl.replace(/\/+$/, '')}/api/workspace/oauth/callback`;
  }

  return null;
}


function maskGoogleClientIdHint(rawClientId: string | undefined): string | null {
  const clean = typeof rawClientId === 'string' ? rawClientId.trim() : '';
  if (!clean) return null;
  if (clean.length <= 36) {
    return `${clean.slice(0, 4)}…`;
  }
  return `${clean.slice(0, 8)}…${clean.slice(-28)}`;
}

export function getWorkspaceOAuthEnvStatus(req?: RequestLike): {
  oauthConfigured: boolean;
  missingEnvVars: string[];
  expectedRedirectUri: string | null;
  oauthEnvDetails: {
    googleClientIdConfigured: boolean;
    googleClientSecretConfigured: boolean;
    encryptionKeyConfigured: boolean;
    googleRedirectUriExplicitConfigured: boolean;
    clientIdHint: string | null;
    requiredApis: string[];
    requiredScopes: string[];
  };
} {
  const rawClientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const googleClientIdConfigured = Boolean(rawClientId);
  const googleClientSecretConfigured = Boolean(process.env.GOOGLE_CLIENT_SECRET?.trim());
  const encryptionKeyConfigured = isWorkspaceEncryptionKeyConfigured();
  const googleRedirectUriExplicitConfigured = Boolean(process.env.GOOGLE_REDIRECT_URI?.trim());

  const missingEnvVars: string[] = [];
  if (!googleClientIdConfigured) {
    missingEnvVars.push('GOOGLE_CLIENT_ID');
  }
  if (!googleClientSecretConfigured) {
    missingEnvVars.push('GOOGLE_CLIENT_SECRET');
  }
  if (!encryptionKeyConfigured) {
    missingEnvVars.push('WORKSPACE_TOKEN_ENCRYPTION_KEY');
  }

  const expectedRedirectUri = resolveGoogleRedirectUri(req);
  if (!expectedRedirectUri) {
    missingEnvVars.push('GOOGLE_REDIRECT_URI');
  }

  return {
    oauthConfigured: missingEnvVars.length === 0,
    missingEnvVars,
    expectedRedirectUri,
    oauthEnvDetails: {
      googleClientIdConfigured,
      googleClientSecretConfigured,
      encryptionKeyConfigured,
      googleRedirectUriExplicitConfigured,
      clientIdHint: maskGoogleClientIdHint(rawClientId),
      requiredApis: [...WORKSPACE_REQUIRED_APIS],
      requiredScopes: [...WORKSPACE_SCOPES],
    },
  };
}

export function createWorkspaceOAuthSession(params: {
  userId: number;
  userName: string;
  redirectUri: string;
  origin: string;
}): { state: string; nonce: string } {
  const map = getPendingStateMap();
  const now = Date.now();

  for (const [key, entry] of map.entries()) {
    if (entry.expiresAt <= now) {
      map.delete(key);
    }
  }
  while (map.size >= MAX_PENDING_OAUTH_STATES) {
    const oldestKey = map.keys().next().value;
    if (!oldestKey) break;
    map.delete(oldestKey);
  }

  const nonce = crypto.randomBytes(24).toString('base64url');
  const jti = crypto.randomBytes(16).toString('base64url');
  const entry: PendingWorkspaceOAuthState = {
    jti,
    nonceHash: sha256Hex(nonce),
    userId: params.userId,
    userName: params.userName,
    redirectUri: params.redirectUri,
    origin: params.origin,
    createdAt: now,
    expiresAt: now + OAUTH_STATE_TTL_MS,
  };

  const state = sealWorkspaceOAuthStateToken(entry);
  map.set(state, entry);

  return { state, nonce };
}

export function consumeWorkspaceOAuthSessionDetailed(
  state: string | undefined,
  nonceCookie: string | undefined,
): WorkspaceOAuthSessionConsumeResult {
  const trimmedState = typeof state === 'string' ? state.trim() : '';
  if (!trimmedState) {
    return {
      ok: false,
      reason: 'STATE_MISSING',
      message:
        'Parameter state otorisasi Google tidak ditemukan pada callback. Silakan ulangi proses hubungkan Google Workspace.',
    };
  }

  const map = getPendingStateMap();
  const memoryEntry = map.get(trimmedState);
  if (memoryEntry) {
    map.delete(trimmedState);
  }

  const entry = memoryEntry ?? unsealWorkspaceOAuthStateToken(trimmedState);
  if (!entry) {
    return {
      ok: false,
      reason: 'STATE_INVALID',
      message:
        'Sesi otorisasi OAuth tidak valid atau tidak dikenali server. Silakan ulangi dari menu Pengaturan → Integrasi Google Workspace.',
    };
  }

  if (!markStateJtiConsumed(entry.jti, entry.expiresAt)) {
    return {
      ok: false,
      reason: 'STATE_REPLAYED',
      message:
        'Tautan callback otorisasi Google ini sudah pernah digunakan. Silakan klik Hubungkan Google Workspace untuk memulai sesi baru.',
    };
  }

  if (entry.expiresAt <= Date.now()) {
    return {
      ok: false,
      reason: 'STATE_EXPIRED',
      message:
        'Waktu sesi otorisasi OAuth sudah kedaluwarsa (lebih dari 10 menit). Silakan ulangi proses hubungkan Google Workspace.',
    };
  }

  const trimmedNonce = typeof nonceCookie === 'string' ? nonceCookie.trim() : '';
  if (!trimmedNonce) {
    return {
      ok: false,
      reason: 'COOKIE_MISSING',
      message:
        'Cookie sesi otorisasi browser tidak diterima saat kembali dari Google (kemungkinan cookie diblokir oleh mode Incognito atau pengaturan privasi browser). Izinkan cookie untuk situs ini lalu coba lagi.',
    };
  }

  const actualHash = sha256Hex(trimmedNonce);
  if (!timingSafeEqualHex(actualHash, entry.nonceHash)) {
    return {
      ok: false,
      reason: 'NONCE_MISMATCH',
      message:
        'Verifikasi keamanan browser untuk otorisasi OAuth tidak cocok. Pastikan Anda menyelesaikan login Google pada browser yang sama.',
    };
  }

  return { ok: true, entry };
}

export function consumeWorkspaceOAuthSession(
  state: string | undefined,
  nonceCookie: string | undefined,
): PendingWorkspaceOAuthState | null {
  const result = consumeWorkspaceOAuthSessionDetailed(state, nonceCookie);
  return result.ok ? result.entry : null;
}

export function clearPendingWorkspaceOAuthStatesForTest(): void {
  getPendingStateMap().clear();
  getConsumedStateJtiMap().clear();
}

export function buildGoogleOAuthAuthorizeUrl(params: {
  clientId?: string;
  redirectUri: string;
  state: string;
}): string {
  const clientId = (params.clientId ?? process.env.GOOGLE_CLIENT_ID ?? '').trim();
  if (!clientId) {
    throw new Error('GOOGLE_CLIENT_ID belum dikonfigurasi pada server.');
  }

  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', WORKSPACE_SCOPES.join(' '));
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent select_account');
  url.searchParams.set('include_granted_scopes', 'true');
  url.searchParams.set('state', params.state);
  return url.toString();
}

interface GoogleTokenEndpointResponse {
  access_token?: unknown;
  expires_in?: unknown;
  refresh_token?: unknown;
  scope?: unknown;
  token_type?: unknown;
  error?: unknown;
  error_description?: unknown;
}

function parsePositiveExpiresInSeconds(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.floor(raw);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.floor(parsed);
      }
    }
  }
  return 3500;
}

function parseJsonObjectSafely(rawText: string): GoogleTokenEndpointResponse | null {
  if (!rawText) return null;
  try {
    const parsed = JSON.parse(rawText) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as GoogleTokenEndpointResponse;
    }
    return null;
  } catch {
    return null;
  }
}

export async function exchangeGoogleAuthorizationCode(params: {
  code: string;
  redirectUri: string;
  clientId?: string;
  clientSecret?: string;
}): Promise<{
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date;
  grantedScopes: string[];
}> {
  const clientId = (params.clientId ?? process.env.GOOGLE_CLIENT_ID ?? '').trim();
  const clientSecret = (params.clientSecret ?? process.env.GOOGLE_CLIENT_SECRET ?? '').trim();
  if (!clientId || !clientSecret) {
    throw new Error('Kredensial OAuth Google (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) belum dikonfigurasi.');
  }

  const body = new URLSearchParams({
    code: params.code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: params.redirectUri,
    grant_type: 'authorization_code',
  });

  let res: Response;
  try {
    res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Cache-Control': 'no-store',
      },
      body: body.toString(),
    });
  } catch {
    throw new Error(
      'Gagal menghubungi layanan OAuth Google untuk menukar kode otorisasi. Periksa koneksi jaringan server.',
    );
  }

  let rawText = '';
  try {
    rawText = await res.text();
  } catch {
    throw new Error('Gagal membaca respons layanan OAuth Google.');
  }

  const payload = parseJsonObjectSafely(rawText);
  if (!res.ok) {
    const errCode = typeof payload?.error === 'string' ? payload.error.trim().toLowerCase() : '';
    if (errCode === 'redirect_uri_mismatch') {
      throw new Error(
        'Redirect URI OAuth Google tidak cocok dengan konfigurasi Google Cloud Console.',
      );
    }
    if (errCode === 'invalid_client' || errCode === 'unauthorized_client') {
      throw new Error(
        'GOOGLE_CLIENT_ID atau GOOGLE_CLIENT_SECRET tidak valid pada konfigurasi server.',
      );
    }
    if (errCode === 'invalid_grant') {
      throw new Error(
        'Kode otorisasi Google sudah kedaluwarsa atau pernah digunakan. Silakan ulangi proses hubungkan Google.',
      );
    }
    if (errCode === 'invalid_scope') {
      throw new Error(
        'Cakupan izin (scope) Drive, Sheets, atau Docs ditolak oleh konfigurasi OAuth Google.',
      );
    }
    throw new Error(
      `Penukaran kode OAuth Google gagal (HTTP ${res.status}). Silakan coba hubungkan ulang.`,
    );
  }

  const accessToken =
    typeof payload?.access_token === 'string' ? payload.access_token.trim() : '';
  if (!accessToken) {
    throw new Error('Layanan OAuth Google tidak mengembalikan access token yang valid.');
  }

  const refreshToken =
    typeof payload?.refresh_token === 'string' && payload.refresh_token.trim()
      ? payload.refresh_token.trim()
      : null;

  const expiresInSec = parsePositiveExpiresInSeconds(payload?.expires_in);
  const expiresAt = new Date(Date.now() + expiresInSec * 1000);
  const scopeRaw = typeof payload?.scope === 'string' ? payload.scope : '';
  const grantedScopes = scopeRaw
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    accessToken,
    refreshToken,
    expiresAt,
    grantedScopes,
  };
}

function isInvalidGrantErrorPayload(
  status: number,
  payload: GoogleTokenEndpointResponse | null,
): boolean {
  if (status !== 400 && status !== 401) return false;
  const err = typeof payload?.error === 'string' ? payload.error.trim().toLowerCase() : '';
  const desc =
    typeof payload?.error_description === 'string'
      ? payload.error_description.trim().toLowerCase()
      : '';
  return (
    err === 'invalid_grant' ||
    /\binvalid_grant\b|expired or revoked|token has been revoked/i.test(desc)
  );
}

async function performSingleRefresh(store: WorkspaceTokenStore): Promise<string> {
  const clientId = (process.env.GOOGLE_CLIENT_ID ?? '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET ?? '').trim();
  if (!clientId || !clientSecret) {
    throw new Error(
      'Konfigurasi OAuth Google (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) belum tersedia pada server.',
    );
  }

  const record = await store.getRecord();
  if (!record || !record.encryptedRefreshToken) {
    throw new WorkspaceTokenError(
      'Koneksi Google Workspace sekolah belum aktif. Administrator perlu menghubungkan akun Google sekolah pada menu Pengaturan → Integrasi Google Workspace.',
      'WORKSPACE_TOKEN_MISSING',
      428,
    );
  }

  let refreshTokenPlain: string;
  try {
    refreshTokenPlain = decryptWorkspaceToken(record.encryptedRefreshToken, 'refresh_token');
  } catch (err) {
    await store.markStatus({
      tokenStatus: 'ERROR',
      tokenErrorMessage:
        err instanceof Error
          ? err.message
          : 'Gagal mendekripsi token Google Workspace sekolah.',
      clearTokens: false,
      disconnectSettings: false,
    });
    throw new WorkspaceTokenError(
      'Token Google Workspace sekolah tidak dapat didekripsi. Administrator perlu menghubungkan ulang akun Google sekolah.',
      'WORKSPACE_TOKEN_INVALID',
      428,
    );
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshTokenPlain,
    grant_type: 'refresh_token',
  });

  let res: Response;
  try {
    res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Cache-Control': 'no-store',
      },
      body: body.toString(),
    });
  } catch {
    throw new Error(
      'Gagal menghubungi layanan Google OAuth untuk memperbarui sesi akses. Silakan coba lagi.',
    );
  }

  let rawText = '';
  try {
    rawText = await res.text();
  } catch {
    throw new Error('Gagal membaca respons pembaruan token Google Workspace.');
  }

  const payload = parseJsonObjectSafely(rawText);

  if (!res.ok) {
    if (isInvalidGrantErrorPayload(res.status, payload)) {
      const revokedMsg =
        'Izin akses Google Workspace sekolah telah dicabut atau kedaluwarsa. Administrator perlu menghubungkan ulang akun Google sekolah.';
      await store.markStatus({
        tokenStatus: 'REVOKED',
        tokenErrorMessage: revokedMsg,
        clearTokens: true,
        disconnectSettings: true,
        updatedByName: 'Sistem OAuth Workspace',
      });
      throw new WorkspaceTokenError(revokedMsg, 'WORKSPACE_TOKEN_EXPIRED', 428);
    }

    // Transient / rate-limit / 5xx / config failure: DO NOT clear refresh_token
    const transientErr = new Error(
      `Layanan pembaruan token Google sedang mengalami gangguan sementara (HTTP ${res.status}). Silakan coba lagi.`,
    );
    (transientErr as Error & { status?: number }).status = 503;
    throw transientErr;
  }

  const newAccessToken =
    typeof payload?.access_token === 'string' ? payload.access_token.trim() : '';
  if (!newAccessToken) {
    const malformedErr = new Error(
      'Respons pembaruan token Google tidak berisi access token yang valid.',
    );
    (malformedErr as Error & { status?: number }).status = 502;
    throw malformedErr;
  }

  const expiresInSec = parsePositiveExpiresInSeconds(payload?.expires_in);
  const expiresAt = new Date(Date.now() + expiresInSec * 1000);
  const rotatedRefresh =
    typeof payload?.refresh_token === 'string' && payload.refresh_token.trim()
      ? encryptWorkspaceToken(payload.refresh_token.trim(), 'refresh_token')
      : null;
  const scopeRaw = typeof payload?.scope === 'string' ? payload.scope : '';
  const grantedScopes = scopeRaw
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const encryptedAccessToken = encryptWorkspaceToken(newAccessToken, 'access_token');
  await store.updateAccessTokenOnly({
    encryptedAccessToken,
    accessTokenExpiresAt: expiresAt,
    encryptedRefreshToken: rotatedRefresh,
    tokenScopes: grantedScopes.length > 0 ? grantedScopes : undefined,
  });

  return newAccessToken;
}

export async function refreshGoogleAccessToken(
  store: WorkspaceTokenStore = defaultTokenStore,
): Promise<string> {
  if (globalThis.__spmbWorkspaceRefreshInFlight) {
    return globalThis.__spmbWorkspaceRefreshInFlight;
  }

  const promise = performSingleRefresh(store).finally(() => {
    globalThis.__spmbWorkspaceRefreshInFlight = undefined;
  });
  globalThis.__spmbWorkspaceRefreshInFlight = promise;
  return promise;
}

export async function getValidWorkspaceAccessToken(
  forceRefresh = false,
  store: WorkspaceTokenStore = defaultTokenStore,
): Promise<string> {
  const record = await store.getRecord();
  if (!record || !record.encryptedRefreshToken) {
    throw new WorkspaceTokenError(
      'Google Workspace sekolah belum terhubung. Administrator perlu menghubungkan akun Google sekolah pada menu Pengaturan → Integrasi Google Workspace.',
      'WORKSPACE_TOKEN_MISSING',
      428,
    );
  }

  if (
    !forceRefresh &&
    record.encryptedAccessToken &&
    record.accessTokenExpiresAt &&
    record.accessTokenExpiresAt.getTime() - ACCESS_TOKEN_REFRESH_BUFFER_MS > Date.now()
  ) {
    try {
      return decryptWorkspaceToken(record.encryptedAccessToken, 'access_token');
    } catch {
      // Fallback cleanly to refresh_token if cached access token decryption fails
    }
  }

  return refreshGoogleAccessToken(store);
}

export async function withWorkspaceAccessToken<T>(
  operation: (accessToken: string) => Promise<T>,
  store: WorkspaceTokenStore = defaultTokenStore,
): Promise<T> {
  const accessToken = await getValidWorkspaceAccessToken(false, store);
  try {
    return await operation(accessToken);
  } catch (err) {
    if (
      err instanceof WorkspaceTokenError &&
      (err.code === 'WORKSPACE_TOKEN_EXPIRED' || err.code === 'WORKSPACE_TOKEN_INVALID')
    ) {
      const refreshedToken = await getValidWorkspaceAccessToken(true, store);
      return operation(refreshedToken);
    }
    throw err;
  }
}

export async function revokeGoogleTokenBestEffort(token: string | null | undefined): Promise<void> {
  const clean = typeof token === 'string' ? token.trim() : '';
  if (!clean) return;
  try {
    await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Cache-Control': 'no-store',
      },
      body: new URLSearchParams({ token: clean }).toString(),
    });
  } catch {
    // Best-effort revocation; local disconnect still clears stored tokens cleanly
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderWorkspaceOAuthCallbackHtml(params: {
  ok: boolean;
  email?: string | null;
  message: string;
  targetOrigin: string;
}): string {
  const payload = params.ok
    ? {
        type: 'WORKSPACE_OAUTH_SUCCESS',
        email: params.email ?? null,
        message: params.message,
      }
    : {
        type: 'WORKSPACE_OAUTH_ERROR',
        message: params.message,
      };
  const safePayloadJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const safeOriginJson = JSON.stringify(params.targetOrigin).replace(/</g, '\\u003c');
  const heading = params.ok
    ? 'Google Workspace Berhasil Terhubung'
    : 'Koneksi Google Workspace Gagal';

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(heading)}</title>
  <style>
    body {
      margin: 0;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #F8FAFC;
      color: #0F172A;
      display: flex;
      min-height: 100vh;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .card {
      max-width: 420px;
      width: 100%;
      background: #FFFFFF;
      border: 1px solid #E2E8F0;
      border-radius: 16px;
      padding: 24px;
      text-align: center;
      box-shadow: 0 10px 25px rgba(16, 42, 86, 0.08);
    }
    h1 {
      margin: 0 0 8px;
      font-size: 18px;
      color: ${params.ok ? '#047857' : '#B91C1C'};
    }
    p {
      margin: 0 0 16px;
      font-size: 13px;
      line-height: 1.5;
      color: #475569;
    }
    button {
      background: #102A56;
      color: #FFFFFF;
      border: 0;
      border-radius: 10px;
      padding: 10px 18px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(heading)}</h1>
    <p>${escapeHtml(params.message)}</p>
    <button type="button" onclick="window.close()">Tutup Jendela</button>
  </div>
  <script>
    (function () {
      var payload = ${safePayloadJson};
      var expectedOrigin = ${safeOriginJson};
      try {
        if (window.opener && !window.opener.closed) {
          var targetOrigin = expectedOrigin || window.location.origin;
          window.opener.postMessage(payload, targetOrigin);
        }
      } catch (e) {}
      setTimeout(function () {
        try { window.close(); } catch (e) {}
      }, 300);
    })();
  </script>
</body>
</html>`;
}
