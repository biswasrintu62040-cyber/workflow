export const ADMIN_EMAILS = [
  'biswasrintu62040@gmail.com',
  'arise3ra@gmail.com',
] as const;

export function isAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  return (ADMIN_EMAILS as readonly string[]).includes(normalized);
}

export type WorkspaceUserStatus = 'approved' | 'blocked' | 'removed';
export type WorkspaceLoginStatus =
  | 'first_login'
  | 'logged_in'
  | 'blocked'
  | 'removed';

export interface WorkspaceUserRecord {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  role: 'admin' | 'member';
  status: WorkspaceUserStatus;
  loginStatus: WorkspaceLoginStatus;
  loginCount: number;
  firstLoginAtMs: number;
  lastLoginAtMs: number;
  updatedAtMs: number;
  updatedByEmail: string;
}

export interface AppAccessControlState {
  stopApproaching: boolean;
  updatedByEmail: string;
  updatedAtMs: number;
}
