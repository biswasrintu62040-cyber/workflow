import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

export const GOOGLE_SHEETS_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
] as const;

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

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

/**
 * Standard Google Sign-In for app login (works for any verified Gmail account).
 */
export async function signInWithGoogle(): Promise<{ user: User }> {
  const result = await signInWithPopup(auth, googleProvider);
  return { user: result.user };
}

/**
 * Grants Google Sheets OAuth access via popup and caches the access token strictly in memory.
 */
export async function signInWithGoogleSheets(): Promise<{
  user: User;
  accessToken: string | null;
}> {
  const result = await signInWithPopup(auth, googleSheetsProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken ?? null;
  if (accessToken) {
    setGoogleSheetsAccessToken(accessToken);
  }
  return { user: result.user, accessToken };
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
