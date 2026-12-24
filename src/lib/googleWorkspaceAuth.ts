import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { workspaceAuth } from './firebase.ts';
import { WORKSPACE_SCOPES } from './googleWorkspaceTypes.ts';

export { WORKSPACE_SCOPES };


const workspaceProvider = new GoogleAuthProvider();
for (const scope of WORKSPACE_SCOPES) {
  workspaceProvider.addScope(scope);
}
workspaceProvider.setCustomParameters({
  prompt: 'consent select_account',
});

export interface WorkspaceSessionState {
  hasToken: boolean;
  email: string | null;
  displayName: string | null;
}

// Strict in-memory token cache (NEVER persisted to localStorage, sessionStorage, or database)
let cachedWorkspaceToken: string | null = null;
let cachedWorkspaceEmail: string | null = null;
let cachedWorkspaceName: string | null = null;
let cachedExpiresAt = 0;
let isWorkspaceSigningIn = false;

const listeners = new Set<(state: WorkspaceSessionState) => void>();

function notifyListeners() {
  const snapshot = getWorkspaceSessionState();
  for (const listener of listeners) {
    listener(snapshot);
  }
}

export function getWorkspaceSessionState(): WorkspaceSessionState {
  const valid =
    Boolean(cachedWorkspaceToken) &&
    (cachedExpiresAt === 0 || Date.now() < cachedExpiresAt);
  if (!valid && cachedWorkspaceToken) {
    cachedWorkspaceToken = null;
    cachedExpiresAt = 0;
  }
  return {
    hasToken: Boolean(cachedWorkspaceToken),
    email: cachedWorkspaceEmail,
    displayName: cachedWorkspaceName,
  };
}

export function getWorkspaceAccessToken(): string | null {
  if (cachedWorkspaceToken && cachedExpiresAt > 0 && Date.now() >= cachedExpiresAt) {
    cachedWorkspaceToken = null;
    cachedExpiresAt = 0;
    notifyListeners();
  }
  return cachedWorkspaceToken;
}

export function clearWorkspaceAccessToken() {
  cachedWorkspaceToken = null;
  cachedWorkspaceEmail = null;
  cachedWorkspaceName = null;
  cachedExpiresAt = 0;
  notifyListeners();
}

export function subscribeWorkspaceAuth(
  callback: (state: WorkspaceSessionState) => void,
): () => void {
  listeners.add(callback);
  callback(getWorkspaceSessionState());
  return () => {
    listeners.delete(callback);
  };
}

// Clear cached Workspace token whenever secondary Workspace Auth signs out
onAuthStateChanged(workspaceAuth, (user: User | null) => {
  if (!user && !isWorkspaceSigningIn) {
    if (cachedWorkspaceToken || cachedWorkspaceEmail) {
      clearWorkspaceAccessToken();
    }
  }
});

export async function connectGoogleWorkspacePopup(): Promise<{
  accessToken: string;
  email: string;
  displayName: string;
}> {
  isWorkspaceSigningIn = true;
  try {
    const result = await signInWithPopup(workspaceAuth, workspaceProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const rawAccessToken =
      typeof credential?.accessToken === 'string' ? credential.accessToken.trim() : '';
    if (!rawAccessToken || rawAccessToken === 'null' || rawAccessToken === 'undefined') {
      throw new Error(
        'Token akses Google Workspace tidak diterima dari proses autentikasi. Pastikan izin Drive, Sheets, dan Docs disetujui pada jendela Google.',
      );
    }

    cachedWorkspaceToken = rawAccessToken;
    cachedWorkspaceEmail = result.user.email || 'akun-google@sekolah';
    cachedWorkspaceName = result.user.displayName || cachedWorkspaceEmail;
    // Standard Google OAuth access tokens are valid ~55 minutes
    cachedExpiresAt = Date.now() + 55 * 60 * 1000;
    notifyListeners();

    return {
      accessToken: cachedWorkspaceToken,
      email: cachedWorkspaceEmail,
      displayName: cachedWorkspaceName,
    };
  } finally {
    isWorkspaceSigningIn = false;
  }
}

export async function disconnectGoogleWorkspaceSession(signOutWorkspace = true) {
  clearWorkspaceAccessToken();
  if (signOutWorkspace) {
    try {
      await signOut(workspaceAuth);
    } catch {
      // ignore if secondary workspace auth has no active user
    }
  }
}
