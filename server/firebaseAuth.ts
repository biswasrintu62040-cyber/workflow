import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseAppletConfig from '../firebase-applet-config.json' with { type: 'json' };
import { verifyWorkspaceAccessBackend } from './firestoreRest.ts';

export interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
  apiKey?: string;
}

export interface VerifiedUser {
  uid: string;
  email: string;
  name: string;
  emailVerified: boolean;
  idToken: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      verifiedUser?: VerifiedUser;
    }
  }
}

let cachedConfig: FirebaseAppletConfig | null = null;

export function getFirebaseAppletConfig(): FirebaseAppletConfig {
  if (cachedConfig) return cachedConfig;
  const parsed = firebaseAppletConfig as Partial<FirebaseAppletConfig>;
  const projectId = (
    process.env.FIREBASE_PROJECT_ID ||
    parsed.projectId ||
    ''
  ).trim();
  const firestoreDatabaseId = (
    process.env.FIREBASE_DATABASE_ID ||
    parsed.firestoreDatabaseId ||
    '(default)'
  ).trim();

  if (!projectId || projectId === 'remixed-project-id') {
    throw new Error('Firebase project configuration is missing or uninitialized.');
  }
  cachedConfig = {
    projectId,
    firestoreDatabaseId,
    apiKey: parsed.apiKey,
  };
  return cachedConfig;
}

function getAdminAuth() {
  const { projectId } = getFirebaseAppletConfig();
  const app = getApps().length
    ? getApp()
    : initializeApp({ projectId });
  return getAuth(app);
}

/**
 * Cryptographically verifies a Firebase ID token using public Google certs.
 * Requires no IAM roles and works on both Starter Tier and user-owned projects.
 */
export async function verifyFirebaseIdToken(
  idToken: string
): Promise<VerifiedUser> {
  const trimmed = idToken.trim();
  if (!trimmed || trimmed.length > 8192) {
    throw new Error('Missing or invalid authentication token.');
  }

  const decoded = await getAdminAuth().verifyIdToken(trimmed);
  if (!decoded.uid) {
    throw new Error('Authentication token did not contain a valid user ID.');
  }
  if (decoded.email_verified !== true) {
    throw new Error('A verified email account is required to access Smartest Agent.');
  }

  return {
    uid: decoded.uid,
    email: typeof decoded.email === 'string' ? decoded.email : '',
    name:
      typeof decoded.name === 'string' && decoded.name.trim()
        ? decoded.name.trim()
        : 'Workspace Member',
    emailVerified: true,
    idToken: trimmed,
  };
}

export async function requireFirebaseAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({
        error: 'Authentication required. Please sign in to use Smartest Agent.',
      });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    const verified = await verifyFirebaseIdToken(token);
    try {
      await verifyWorkspaceAccessBackend(
        verified.uid,
        verified.email,
        verified.idToken
      );
    } catch (accessErr) {
      res.status(403).json({
        error:
          accessErr instanceof Error
            ? accessErr.message
            : 'Workspace access denied by administrator.',
      });
      return;
    }
    req.verifiedUser = verified;
    next();
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Invalid or expired sign-in session.';
    res.status(401).json({ error: message });
  }
}
