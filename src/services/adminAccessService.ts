import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  isAdminEmail,
  type AppAccessControlState,
  type WorkspaceLoginStatus,
  type WorkspaceUserRecord,
  type WorkspaceUserStatus,
} from '../types/admin';

const APP_CONFIG_COLLECTION = 'appConfig';
const ACCESS_CONTROL_DOC_ID = 'accessControl';
const ACCESS_CONTROL_PATH = `${APP_CONFIG_COLLECTION}/${ACCESS_CONTROL_DOC_ID}`;
const WORKSPACE_USERS_COLLECTION = 'workspaceUsers';

const LOGIN_SESSION_KEY_PREFIX = 'wf_login_counted_';

export const STOP_APPROACHING_DENIED_MESSAGE =
  'Stop Approaching ON (Red) hai — abhi koi bhi user enter nahi kar sakta. Admin ke Green (OFF) karne ke baad try karein.';
export const BLOCKED_USER_DENIED_MESSAGE =
  'आपका जीमेल एडमिन द्वारा ब्लॉक किया गया है। आप अभी लॉगिन नहीं कर सकते।';
export const REMOVED_USER_DENIED_MESSAGE =
  'एडमिन ने आपको वर्कस्पेस से हटा दिया है (Left/Removed)। दोबारा लॉगिन करने के लिए एडमिन से संपर्क करें।';

function timestampToMs(value: unknown, fallback = Date.now()): number {
  if (value instanceof Timestamp) return value.toMillis();
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return fallback;
}

function mapWorkspaceUserDoc(
  id: string,
  data: Record<string, unknown>
): WorkspaceUserRecord {
  const email = typeof data.email === 'string' ? data.email : '';
  const role =
    data.role === 'admin' || isAdminEmail(email) ? 'admin' : 'member';
  const status: WorkspaceUserStatus =
    data.status === 'blocked' || data.status === 'removed'
      ? data.status
      : 'approved';
  const loginStatus: WorkspaceLoginStatus =
    data.loginStatus === 'first_login' ||
    data.loginStatus === 'logged_in' ||
    data.loginStatus === 'blocked' ||
    data.loginStatus === 'removed'
      ? data.loginStatus
      : status === 'blocked'
        ? 'blocked'
        : status === 'removed'
          ? 'removed'
          : 'logged_in';

  return {
    uid: typeof data.uid === 'string' && data.uid ? data.uid : id,
    email,
    displayName:
      typeof data.displayName === 'string' && data.displayName.trim()
        ? data.displayName.trim()
        : email.split('@')[0] || 'Workspace Member',
    photoURL: typeof data.photoURL === 'string' ? data.photoURL : '',
    role,
    status,
    loginStatus,
    loginCount:
      typeof data.loginCount === 'number' && data.loginCount >= 1
        ? data.loginCount
        : 1,
    firstLoginAtMs: timestampToMs(data.firstLoginAt),
    lastLoginAtMs: timestampToMs(data.lastLoginAt),
    updatedAtMs: timestampToMs(data.updatedAt),
    updatedByEmail:
      typeof data.updatedByEmail === 'string' ? data.updatedByEmail : email,
  };
}

function mapAccessControlDoc(
  data: Record<string, unknown> | undefined
): AppAccessControlState {
  if (!data) {
    return {
      stopApproaching: false,
      updatedByEmail: '',
      updatedAtMs: Date.now(),
    };
  }
  return {
    stopApproaching: data.stopApproaching === true,
    updatedByEmail:
      typeof data.updatedByEmail === 'string' ? data.updatedByEmail : '',
    updatedAtMs: timestampToMs(data.updatedAt),
  };
}

function hasCountedLoginInSession(uid: string): boolean {
  try {
    return window.sessionStorage.getItem(`${LOGIN_SESSION_KEY_PREFIX}${uid}`) === '1';
  } catch {
    return false;
  }
}

function markLoginCountedInSession(uid: string): void {
  try {
    window.sessionStorage.setItem(`${LOGIN_SESSION_KEY_PREFIX}${uid}`, '1');
  } catch {
    // Ignore storage quota issues
  }
}

export function clearLoginSessionMarker(uid: string): void {
  try {
    window.sessionStorage.removeItem(`${LOGIN_SESSION_KEY_PREFIX}${uid}`);
  } catch {
    // Ignore storage issues
  }
}

const FRESH_LOGIN_PENDING_KEY = 'wf_fresh_login_pending_any';

export function markFreshLoginPending(): void {
  try {
    window.sessionStorage.setItem(FRESH_LOGIN_PENDING_KEY, '1');
  } catch {
    // Ignore storage issues
  }
}

export function clearFreshLoginPending(): void {
  try {
    window.sessionStorage.removeItem(FRESH_LOGIN_PENDING_KEY);
  } catch {
    // Ignore storage issues
  }
}

export function consumeFreshLoginPending(): boolean {
  try {
    const isPending =
      window.sessionStorage.getItem(FRESH_LOGIN_PENDING_KEY) === '1';
    if (isPending) {
      window.sessionStorage.removeItem(FRESH_LOGIN_PENDING_KEY);
    }
    return isPending;
  } catch {
    return false;
  }
}

async function getFreshDoc(ref: ReturnType<typeof doc>) {
  try {
    return await getDocFromServer(ref);
  } catch {
    return await getDoc(ref);
  }
}

export async function getAccessControlState(): Promise<AppAccessControlState> {
  try {
    const snap = await getFreshDoc(
      doc(db, APP_CONFIG_COLLECTION, ACCESS_CONTROL_DOC_ID)
    );
    return mapAccessControlDoc(
      snap.exists() ? (snap.data() as Record<string, unknown>) : undefined
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, ACCESS_CONTROL_PATH);
  }
}

export interface WorkspaceVerificationResult {
  allowed: boolean;
  reason?: string;
  record?: WorkspaceUserRecord;
}

/**
 * Verifies whether the signed-in Google account is allowed into the app,
 * enforcing Admin allowlist, Blocked/Removed status, and the Stop Approaching lock.
 * Records/updates the user's login status in /workspaceUsers/{uid}.
 */
export async function verifyAndRegisterWorkspaceUser(
  user: User,
  isFreshLoginAttempt = false
): Promise<WorkspaceVerificationResult> {
  const email = (user.email ?? '').trim().toLowerCase();
  if (!email || !user.emailVerified) {
    return {
      allowed: false,
      reason: 'A verified Gmail account is required to access this workspace.',
    };
  }

  const adminUser = isAdminEmail(email);
  const safeDisplayName = (
    user.displayName?.trim() ||
    email.split('@')[0] ||
    'Workspace Member'
  ).slice(0, 120);
  const safePhotoUrl = (user.photoURL ?? '').trim().slice(0, 500);
  const safeEmail = email.slice(0, 160);
  const userDocPath = `${WORKSPACE_USERS_COLLECTION}/${user.uid}`;
  const userDocRef = doc(db, WORKSPACE_USERS_COLLECTION, user.uid);

  let existingSnap;
  try {
    existingSnap = await getFreshDoc(userDocRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userDocPath);
  }

  let stopApproaching = false;
  try {
    const config = await getAccessControlState();
    stopApproaching = config.stopApproaching;
  } catch {
    // Default OFF (Green — Open) if config document has not been initialized yet
    stopApproaching = false;
  }

  // Stop Approaching ON (Red) blocks ALL non-admin entry; Admins can always enter
  if (!adminUser && stopApproaching) {
    return {
      allowed: false,
      reason: STOP_APPROACHING_DENIED_MESSAGE,
    };
  }

  // Case 1: New Gmail attempting first login (Stop Approaching is OFF / Green or user is Admin)
  if (!existingSnap.exists()) {

    try {
      await setDoc(userDocRef, {
        uid: user.uid,
        email: safeEmail,
        displayName: safeDisplayName,
        photoURL: safePhotoUrl,
        role: adminUser ? 'admin' : 'member',
        status: 'approved',
        loginStatus: 'first_login',
        loginCount: 1,
        firstLoginAt: serverTimestamp(),
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        updatedByEmail: safeEmail,
      });
      markLoginCountedInSession(user.uid);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, userDocPath);
    }

    const now = Date.now();
    return {
      allowed: true,
      record: {
        uid: user.uid,
        email: safeEmail,
        displayName: safeDisplayName,
        photoURL: safePhotoUrl,
        role: adminUser ? 'admin' : 'member',
        status: 'approved',
        loginStatus: 'first_login',
        loginCount: 1,
        firstLoginAtMs: now,
        lastLoginAtMs: now,
        updatedAtMs: now,
        updatedByEmail: safeEmail,
      },
    };
  }

  const existing = mapWorkspaceUserDoc(
    existingSnap.id,
    existingSnap.data() as Record<string, unknown>
  );

  // Case 2: Blocked user (cannot re-enter regardless of Stop Approaching)
  if (!adminUser && existing.status === 'blocked') {
    return {
      allowed: false,
      reason: BLOCKED_USER_DENIED_MESSAGE,
      record: existing,
    };
  }

  // Case 3: Removed / Left user trying to log back in
  if (!adminUser && existing.status === 'removed') {
    if (stopApproaching) {
      return {
        allowed: false,
        reason: STOP_APPROACHING_DENIED_MESSAGE,
        record: existing,
      };
    }

    try {
      const nextCount = Math.min(1000000, existing.loginCount + 1);
      await updateDoc(userDocRef, {
        displayName: safeDisplayName,
        photoURL: safePhotoUrl,
        role: 'member',
        status: 'approved',
        loginStatus: 'logged_in',
        loginCount: nextCount,
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      markLoginCountedInSession(user.uid);
      return {
        allowed: true,
        record: {
          ...existing,
          displayName: safeDisplayName,
          photoURL: safePhotoUrl,
          status: 'approved',
          loginStatus: 'logged_in',
          loginCount: nextCount,
          lastLoginAtMs: Date.now(),
          updatedAtMs: Date.now(),
        },
      };
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, userDocPath);
    }
  }

  // Case 4: Approved user (or Admin)
  const alreadyCountedThisSession = hasCountedLoginInSession(user.uid);
  const shouldIncrement = isFreshLoginAttempt || !alreadyCountedThisSession;
  const nextCount = shouldIncrement
    ? Math.min(1000000, existing.loginCount + 1)
    : existing.loginCount;

  // Keep 'first_login' visible during their very first session until a new login happens
  const nextLoginStatus: WorkspaceLoginStatus =
    shouldIncrement && existing.loginCount >= 1
      ? 'logged_in'
      : existing.loginStatus === 'first_login'
        ? 'first_login'
        : 'logged_in';

  try {
    await updateDoc(userDocRef, {
      displayName: safeDisplayName,
      photoURL: safePhotoUrl,
      role: adminUser ? 'admin' : existing.role,
      loginStatus: nextLoginStatus,
      loginCount: nextCount,
      lastLoginAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    markLoginCountedInSession(user.uid);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, userDocPath);
  }

  return {
    allowed: true,
    record: {
      ...existing,
      displayName: safeDisplayName,
      photoURL: safePhotoUrl,
      role: adminUser ? 'admin' : existing.role,
      status: 'approved',
      loginStatus: nextLoginStatus,
      loginCount: nextCount,
      lastLoginAtMs: Date.now(),
      updatedAtMs: Date.now(),
    },
  };
}

export function subscribeOwnWorkspaceUser(
  uid: string,
  onChange: (record: WorkspaceUserRecord | null) => void,
  onError?: (err: Error) => void
): () => void {
  const path = `${WORKSPACE_USERS_COLLECTION}/${uid}`;
  return onSnapshot(
    doc(db, WORKSPACE_USERS_COLLECTION, uid),
    (snap) => {
      if (!snap.exists()) {
        onChange(null);
        return;
      }
      onChange(
        mapWorkspaceUserDoc(snap.id, snap.data() as Record<string, unknown>)
      );
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.GET, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(err)));
      }
    }
  );
}

export function subscribeAccessControl(
  onChange: (state: AppAccessControlState) => void,
  onError?: (err: Error) => void
): () => void {
  return onSnapshot(
    doc(db, APP_CONFIG_COLLECTION, ACCESS_CONTROL_DOC_ID),
    (snap) => {
      onChange(
        mapAccessControlDoc(
          snap.exists() ? (snap.data() as Record<string, unknown>) : undefined
        )
      );
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.GET, ACCESS_CONTROL_PATH);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(err)));
      }
    }
  );
}

export function subscribeAllWorkspaceUsers(
  onChange: (users: WorkspaceUserRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  const q = query(
    collection(db, WORKSPACE_USERS_COLLECTION),
    where('role', 'in', ['admin', 'member']),
    limit(200)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const rows = snapshot.docs
        .map((d) =>
          mapWorkspaceUserDoc(d.id, d.data() as Record<string, unknown>)
        )
        .sort((a, b) => b.lastLoginAtMs - a.lastLoginAtMs);
      onChange(rows);
    },
    (err) => {
      try {
        handleFirestoreError(
          err,
          OperationType.LIST,
          WORKSPACE_USERS_COLLECTION
        );
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(err)));
      }
    }
  );
}

export async function setStopApproachingEnabled(
  adminEmail: string,
  enabled: boolean
): Promise<void> {
  if (!isAdminEmail(adminEmail)) {
    throw new Error('Only authorized administrators can change this setting.');
  }
  const ref = doc(db, APP_CONFIG_COLLECTION, ACCESS_CONTROL_DOC_ID);
  const payload = {
    stopApproaching: enabled,
    updatedByEmail: adminEmail.trim().toLowerCase().slice(0, 160),
    updatedAt: serverTimestamp(),
  };

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, payload);
    } else {
      await updateDoc(ref, payload);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, ACCESS_CONTROL_PATH);
  }
}

export async function updateWorkspaceUserStatusByAdmin(
  targetUid: string,
  adminEmail: string,
  nextStatus: WorkspaceUserStatus
): Promise<void> {
  if (!isAdminEmail(adminEmail)) {
    throw new Error('Only authorized administrators can manage users.');
  }

  const nextLoginStatus: WorkspaceLoginStatus =
    nextStatus === 'blocked'
      ? 'blocked'
      : nextStatus === 'removed'
        ? 'removed'
        : 'logged_in';

  const path = `${WORKSPACE_USERS_COLLECTION}/${targetUid}`;
  try {
    await updateDoc(doc(db, WORKSPACE_USERS_COLLECTION, targetUid), {
      status: nextStatus,
      loginStatus: nextLoginStatus,
      updatedByEmail: adminEmail.trim().toLowerCase().slice(0, 160),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteWorkspaceUserByAdmin(
  targetUid: string,
  adminEmail: string
): Promise<void> {
  if (!isAdminEmail(adminEmail)) {
    throw new Error('Only authorized administrators can remove user logs.');
  }
  const path = `${WORKSPACE_USERS_COLLECTION}/${targetUid}`;
  try {
    await deleteDoc(doc(db, WORKSPACE_USERS_COLLECTION, targetUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
