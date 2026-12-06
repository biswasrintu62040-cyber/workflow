import { getApp, getApps, initializeApp, type FirebaseOptions } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  type User,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import bundledFirebaseConfig from '../firebase-applet-config.json';

export const GOOGLE_SHEETS_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
] as const;

function readEnv(key: string): string {
  const env = import.meta.env as Record<string, string | undefined>;
  const raw = env[key];
  return typeof raw === 'string' ? raw.trim() : '';
}

function resolveAuthDomain(
  envAuthDomain: string,
  bundledAuthDomain: string,
  projectId: string
): string {
  const candidate = envAuthDomain || bundledAuthDomain;
  if (
    candidate &&
    !candidate.includes('localhost') &&
    !candidate.includes('127.0.0.1')
  ) {
    return candidate;
  }
  return projectId ? `${projectId}.firebaseapp.com` : '';
}

const resolvedProjectId =
  readEnv('VITE_FIREBASE_PROJECT_ID') || bundledFirebaseConfig.projectId;
const resolvedFirestoreDatabaseId =
  readEnv('VITE_FIREBASE_DATABASE_ID') ||
  bundledFirebaseConfig.firestoreDatabaseId ||
  '(default)';

const firebaseConfig: FirebaseOptions = {
  apiKey: readEnv('VITE_FIREBASE_API_KEY') || bundledFirebaseConfig.apiKey,
  authDomain: resolveAuthDomain(
    readEnv('VITE_FIREBASE_AUTH_DOMAIN'),
    bundledFirebaseConfig.authDomain,
    resolvedProjectId
  ),
  projectId: resolvedProjectId,
  storageBucket:
    readEnv('VITE_FIREBASE_STORAGE_BUCKET') ||
    bundledFirebaseConfig.storageBucket,
  messagingSenderId:
    readEnv('VITE_FIREBASE_MESSAGING_SENDER_ID') ||
    bundledFirebaseConfig.messagingSenderId,
  appId: readEnv('VITE_FIREBASE_APP_ID') || bundledFirebaseConfig.appId,
};

export const FIREBASE_PROJECT_ID = resolvedProjectId;

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, resolvedFirestoreDatabaseId);
export const auth = getAuth(app);

// Ensure users stay signed in across page refreshes using local persistence
const persistenceReady: Promise<void> = setPersistence(
  auth,
  browserLocalPersistence
).catch((err) => {
  console.warn('[Auth] Could not set browserLocalPersistence:', err);
});

// Standard Google Login provider (no restricted Workspace scopes — allows any verified Gmail to sign in)
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Dedicated Google Sheets OAuth provider (used ONLY when user explicitly connects Google Sheets in Settings)
export const googleSheetsProvider = new GoogleAuthProvider();
googleSheetsProvider.setCustomParameters({ prompt: 'consent select_account' });
for (const scope of GOOGLE_SHEETS_SCOPES) {
  googleSheetsProvider.addScope(scope);
}

// Strictly in-memory OAuth access token cache (NEVER persisted to localStorage/sessionStorage)
let cachedGoogleSheetsAccessToken: string | null = null;
const tokenListeners = new Set<(token: string | null) => void>();

function setGoogleSheetsAccessToken(token: string | null): void {
  cachedGoogleSheetsAccessToken = token;
  for (const listener of tokenListeners) {
    listener(token);
  }
}

export function getGoogleSheetsAccessToken(): string | null {
  return cachedGoogleSheetsAccessToken;
}

export function clearGoogleSheetsAccessToken(): void {
  setGoogleSheetsAccessToken(null);
}

export function subscribeGoogleSheetsToken(
  listener: (token: string | null) => void
): () => void {
  tokenListeners.add(listener);
  listener(cachedGoogleSheetsAccessToken);
  return () => {
    tokenListeners.delete(listener);
  };
}

// Clear in-memory Google Sheets access token automatically on sign-out
onAuthStateChanged(auth, (user) => {
  if (!user) {
    setGoogleSheetsAccessToken(null);
  }
});

function getAuthErrorCode(error: unknown): string {
  if (
    error &&
    typeof error === 'object' &&
    'code' in error &&
    typeof (error as { code?: unknown }).code === 'string'
  ) {
    return (error as { code: string }).code.toLowerCase();
  }
  const msg = error instanceof Error ? error.message : String(error ?? '');
  const match = msg.toLowerCase().match(/auth\/[a-z0-9-]+/);
  return match ? match[0] : '';
}

function isTopLevelWindow(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self === window.top;
  } catch {
    return false;
  }
}

function isMobileBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
    navigator.userAgent
  );
}

function shouldFallbackToRedirect(errorCode: string): boolean {
  if (!isTopLevelWindow()) {
    return false;
  }
  if (
    errorCode === 'auth/popup-blocked' ||
    errorCode === 'auth/operation-not-supported-in-this-environment' ||
    errorCode === 'auth/cancelled-popup-request'
  ) {
    return true;
  }
  if (errorCode === 'auth/popup-closed-by-user' && isMobileBrowser()) {
    return true;
  }
  return false;
}

export function isUnauthorizedDomainAuthError(error: unknown): boolean {
  const code = getAuthErrorCode(error);
  if (code === 'auth/unauthorized-domain') return true;
  const raw = error instanceof Error ? error.message : String(error ?? '');
  return raw.toLowerCase().includes('unauthorized-domain');
}

export function formatFirebaseAuthError(error: unknown): string {
  const code = getAuthErrorCode(error);
  const host =
    typeof window !== 'undefined' ? window.location.hostname : 'this domain';

  switch (code) {
    case 'auth/unauthorized-domain':
      return `This domain (${host}) is not authorized in Firebase Auth yet. Add it in Firebase Console → Authentication → Settings → Authorized domains, then retry.`;
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google sign-in popup. Please allow popups for this site and try again.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'The Google sign-in window was closed before completing login. Please click "Sign in with Google" and select your account.';
    case 'auth/network-request-failed':
      return 'Network error while connecting to Google Sign-In. Please check your internet connection and try again.';
    case 'auth/operation-not-allowed':
      return 'Google Sign-In is not enabled for this Firebase project. Enable Google in Firebase Console → Authentication → Sign-in method.';
    default: {
      const raw = error instanceof Error ? error.message : String(error ?? '');
      return raw || 'Unable to sign in with Google. Please try again.';
    }
  }
}

/**
 * Standard Google Sign-In for app login (works for any verified Gmail account).
 * Uses signInWithPopup first and automatically falls back to signInWithRedirect
 * when popups are blocked, cancelled on mobile, or unsupported in top-level browsers.
 */
export async function signInWithGoogle(): Promise<{
  user: User | null;
  redirected: boolean;
}> {
  await persistenceReady;
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return { user: result.user, redirected: false };
  } catch (error) {
    const code = getAuthErrorCode(error);
    if (shouldFallbackToRedirect(code)) {
      await signInWithRedirect(auth, googleProvider);
      return { user: null, redirected: true };
    }
    throw error;
  }
}

/**
 * Handles pending Google signInWithRedirect results on page load.
 */
export async function resolveGoogleRedirectResult(): Promise<{
  user: User | null;
  error: unknown | null;
}> {
  await persistenceReady;
  try {
    const result = await getRedirectResult(auth);
    if (!result) {
      return { user: null, error: null };
    }
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (credential?.accessToken) {
      setGoogleSheetsAccessToken(credential.accessToken);
    }
    return { user: result.user, error: null };
  } catch (error) {
    return { user: null, error };
  }
}

/**
 * Grants Google Sheets OAuth access via popup (with redirect fallback if blocked)
 * and caches the access token strictly in memory.
 */
export async function signInWithGoogleSheets(): Promise<{
  user: User | null;
  accessToken: string | null;
  redirected?: boolean;
}> {
  await persistenceReady;
  try {
    const result = await signInWithPopup(auth, googleSheetsProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const accessToken = credential?.accessToken ?? null;
    if (accessToken) {
      setGoogleSheetsAccessToken(accessToken);
    }
    return { user: result.user, accessToken, redirected: false };
  } catch (error) {
    const code = getAuthErrorCode(error);
    if (shouldFallbackToRedirect(code)) {
      await signInWithRedirect(auth, googleSheetsProvider);
      return { user: null, accessToken: null, redirected: true };
    }
    throw error;
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.toLowerCase().includes('the client is offline')
    ) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    return true;
  }
}
