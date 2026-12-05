import { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Ban,
  CheckCircle2,
  LogOut,
  Menu,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  deleteWorkspaceUserByAdmin,
  setStopApproachingEnabled,
  subscribeAccessControl,
  subscribeAllWorkspaceUsers,
  updateWorkspaceUserStatusByAdmin,
} from '../services/adminAccessService';
import {
  isAdminEmail,
  type AppAccessControlState,
  type WorkspaceUserRecord,
} from '../types/admin';

interface AdminPanelViewProps {
  user: User;
  onOpenMobileMenu: () => void;
  onShowToast: (msg: string) => void;
}

type AdminFilterTab =
  | 'all'
  | 'approved'
  | 'first_login'
  | 'blocked'
  | 'removed';

function formatAdminError(raw: unknown, fallback: string): string {
  const msg = raw instanceof Error ? raw.message : String(raw ?? '').trim();
  if (!msg) return fallback;
  if (msg.startsWith('{') && msg.endsWith('}')) {
    try {
      const parsed = JSON.parse(msg) as { error?: string; path?: string };
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        return parsed.path
          ? `${parsed.error} (${parsed.path})`
          : parsed.error;
      }
    } catch {
      // Fall through to raw message
    }
  }
  return msg;
}

function formatIstDateTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleString();
  }
}

export function AdminPanelView({
  user,
  onOpenMobileMenu,
  onShowToast,
}: AdminPanelViewProps) {
  const adminAuthorized = isAdminEmail(user.email);

  const [accessControl, setAccessControl] = useState<AppAccessControlState>({
    stopApproaching: false,
    updatedByEmail: '',
    updatedAtMs: 0,
  });
  const [users, setUsers] = useState<WorkspaceUserRecord[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [togglingStop, setTogglingStop] = useState(false);
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [confirmDeleteUid, setConfirmDeleteUid] = useState<string | null>(null);
  const [filterTab, setFilterTab] = useState<AdminFilterTab>('all');
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    if (!adminAuthorized) return;
    setLoadingUsers(true);
    setErrorMsg(null);

    const unsubConfig = subscribeAccessControl(
      (state) => setAccessControl(state),
      (err) =>
        setErrorMsg(
          formatAdminError(err, 'Unable to load Stop Approaching status.')
        )
    );

    const unsubUsers = subscribeAllWorkspaceUsers(
      (list) => {
        setUsers(list);
        setLoadingUsers(false);
        setErrorMsg(null);
      },
      (err) => {
        setErrorMsg(
          formatAdminError(err, 'Unable to load signed-in Gmail records.')
        );
        setLoadingUsers(false);
      }
    );

    return () => {
      unsubConfig();
      unsubUsers();
    };
  }, [adminAuthorized]);

  const counts = useMemo(() => {
    let approved = 0;
    let firstLogin = 0;
    let blocked = 0;
    let removed = 0;
    for (const u of users) {
      if (u.status === 'blocked') blocked += 1;
      else if (u.status === 'removed') removed += 1;
      else approved += 1;

      if (u.status === 'approved' && u.loginStatus === 'first_login') {
        firstLogin += 1;
      }
    }
    return {
      total: users.length,
      approved,
      firstLogin,
      blocked,
      removed,
    };
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return users.filter((u) => {
      if (filterTab === 'approved' && u.status !== 'approved') return false;
      if (
        filterTab === 'first_login' &&
        !(u.status === 'approved' && u.loginStatus === 'first_login')
      ) {
        return false;
      }
      if (filterTab === 'blocked' && u.status !== 'blocked') return false;
      if (filterTab === 'removed' && u.status !== 'removed') return false;

      if (!q) return true;
      return (
        u.email.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q)
      );
    });
  }, [users, filterTab, searchTerm]);

  if (!adminAuthorized) {
    return null;
  }

  const handleToggleStopApproaching = async () => {
    if (!user.email || togglingStop) return;
    const nextEnabled = !accessControl.stopApproaching;
    setTogglingStop(true);
    setErrorMsg(null);
    try {
      await setStopApproachingEnabled(user.email, nextEnabled);
      onShowToast(
        nextEnabled
          ? 'Stop Approaching ON (Red): Ab koi bhi non-admin enter nahi kar sakta.'
          : 'Stop Approaching OFF (Green): Ab koi bhi verified Gmail enter kar sakta hai.'
      );
    } catch (err) {
      setErrorMsg(
        formatAdminError(err, 'Failed to update Stop Approaching setting.')
      );
    } finally {
      setTogglingStop(false);
    }
  };

  const handleUpdateStatus = async (
    target: WorkspaceUserRecord,
    nextStatus: 'approved' | 'blocked' | 'removed'
  ) => {
    if (!user.email || busyUid) return;
    if (isAdminEmail(target.email) && nextStatus !== 'approved') {
      return;
    }
    setBusyUid(target.uid);
    setErrorMsg(null);
    try {
      await updateWorkspaceUserStatusByAdmin(target.uid, user.email, nextStatus);
      onShowToast(
        nextStatus === 'blocked'
          ? `${target.email} को ब्लॉक कर दिया गया है।`
          : nextStatus === 'removed'
            ? `${target.email} को वर्कस्पेस से हटा (Leave/Remove) दिया गया है।`
            : `${target.email} को फिर से अनुमति (Restore) दे दी गई है।`
      );
    } catch (err) {
      setErrorMsg(formatAdminError(err, 'Unable to update user status.'));
    } finally {
      setBusyUid(null);
    }
  };

  const handleDeleteLog = async (target: WorkspaceUserRecord) => {
    if (!user.email || busyUid || target.uid === user.uid) return;
    setBusyUid(target.uid);
    setErrorMsg(null);
    try {
      await deleteWorkspaceUserByAdmin(target.uid, user.email);
      setConfirmDeleteUid(null);
      onShowToast(`${target.email} का लॉगिन रिकॉर्ड हटा दिया गया है।`);
    } catch (err) {
      setErrorMsg(formatAdminError(err, 'Unable to delete user record.'));
    } finally {
      setBusyUid(null);
    }
  };

  const isLocked = accessControl.stopApproaching;

  return (
    <div className="flex-1 min-w-0 flex flex-col bg-white">
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-4 sm:px-8 py-3.5">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onOpenMobileMenu}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div>
                <h1 className="text-base font-bold text-slate-900 tracking-tight">
                  Admin Panel
                </h1>
                <p className="text-[11px] text-slate-500 truncate">
                  Login Tracker, Gmail Access Control &amp; Stop Approaching
                </p>
              </div>
            </div>
          </div>

          <span className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-slate-100 border border-slate-200 text-xs font-medium text-slate-700">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>{user.email}</span>
          </span>
        </div>
      </header>

      <main className="flex-1 px-4 sm:px-8 py-6">
        <div className="max-w-6xl mx-auto space-y-6">
          {errorMsg && (
            <div
              role="alert"
              className="p-3.5 rounded-xl border border-red-200 bg-red-50 text-xs text-red-800 flex items-start justify-between gap-3"
            >
              <span className="leading-relaxed break-words">{errorMsg}</span>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                aria-label="Dismiss alert"
                className="p-1 -m-1 text-red-600 hover:text-red-800 rounded-md cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Top Stop Approaching Control: Green = OFF (Open, koi bhi aa sakta hai), Red = ON (Locked, koi nahi aa sakta) */}
          <section
            aria-label="Stop Approaching Gate"
            className={`rounded-2xl border-2 p-5 sm:p-6 transition-colors ${
              isLocked
                ? 'border-red-300 bg-red-50/75'
                : 'border-emerald-300 bg-emerald-50/75'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  {isLocked ? (
                    <ShieldAlert className="w-5 h-5 text-red-600 shrink-0" />
                  ) : (
                    <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
                  )}
                  <h2 className="text-base font-bold text-slate-900">
                    Stop Approaching
                  </h2>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-bold ${
                      isLocked
                        ? 'bg-red-600 text-white'
                        : 'bg-emerald-600 text-white'
                    }`}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-white" />
                    {isLocked ? 'ON · RED (Locked)' : 'OFF · GREEN (Open)'}
                  </span>
                </div>
                <p
                  className={`text-xs sm:text-sm font-medium leading-relaxed max-w-2xl ${
                    isLocked ? 'text-red-900' : 'text-emerald-950'
                  }`}
                >
                  {isLocked
                    ? 'Red (ON) — Koi nahi aa sakta. Sirf Admin Gmails hi login kar sakte hain.'
                    : 'Green (OFF) — Koi bhi verified Gmail login karke andar aa sakta hai (sirf Blocked users ko chhodkar).'}
                </p>
                {accessControl.updatedByEmail && (
                  <p className="text-[11px] text-slate-600">
                    Last updated by {accessControl.updatedByEmail} ·{' '}
                    {formatIstDateTime(accessControl.updatedAtMs)}
                  </p>
                )}
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={isLocked}
                onClick={handleToggleStopApproaching}
                disabled={togglingStop}
                className={`inline-flex items-center justify-between gap-3 px-4 py-3 rounded-xl text-left text-white font-semibold shadow-xs transition-colors cursor-pointer shrink-0 disabled:opacity-60 min-w-[230px] ${
                  isLocked
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                <span className="flex flex-col">
                  <span className="text-sm font-bold leading-tight">
                    {togglingStop
                      ? 'Updating...'
                      : isLocked
                        ? 'ON (Red) · Locked'
                        : 'OFF (Green) · Open'}
                  </span>
                  <span className="text-[11px] text-white/90 font-normal mt-0.5">
                    {isLocked
                      ? 'Tap to switch Green (Open)'
                      : 'Tap to switch Red (Lock)'}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className="w-11 h-6 rounded-full bg-black/25 p-0.5 flex items-center shrink-0 transition-all"
                >
                  <span
                    className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                      isLocked ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>
            </div>
          </section>

          {/* Summary KPI Cards */}
          <section className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Total Gmails</p>
              <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                {counts.total}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">First-Time Logins</p>
              <p className="text-2xl font-bold text-blue-600 mt-1 tabular-nums">
                {counts.firstLogin}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Logged In</p>
              <p className="text-2xl font-bold text-emerald-600 mt-1 tabular-nums">
                {counts.approved}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Blocked</p>
              <p className="text-2xl font-bold text-red-600 mt-1 tabular-nums">
                {counts.blocked}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 col-span-2 sm:col-span-1">
              <p className="text-xs text-slate-500">Left / Removed</p>
              <p className="text-2xl font-bold text-amber-600 mt-1 tabular-nums">
                {counts.removed}
              </p>
            </div>
          </section>

          {/* Filter & Search Bar */}
          <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: `All (${counts.total})` },
                    { id: 'approved', label: `Logged In (${counts.approved})` },
                    {
                      id: 'first_login',
                      label: `First Login (${counts.firstLogin})`,
                    },
                    { id: 'blocked', label: `Blocked (${counts.blocked})` },
                    {
                      id: 'removed',
                      label: `Left / Removed (${counts.removed})`,
                    },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilterTab(tab.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                      filterTab === tab.id
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full md:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search Gmail or name..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            {loadingUsers ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Loading user login records...
              </div>
            ) : filteredUsers.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <Users className="w-7 h-7 text-slate-300 mx-auto" />
                <p className="text-sm font-medium text-slate-700">
                  No Gmail records found
                </p>
                <p className="text-xs text-slate-500">
                  Signed-in Gmail accounts and their login status appear here automatically.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {filteredUsers.map((entry) => {
                  const isEntryAdmin =
                    entry.role === 'admin' || isAdminEmail(entry.email);
                  const isBusy = busyUid === entry.uid;
                  const isSelf = entry.uid === user.uid;

                  return (
                    <div
                      key={entry.uid}
                      className="p-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-xs font-bold text-slate-700 shrink-0">
                          {(entry.displayName || entry.email || 'U')
                            .charAt(0)
                            .toUpperCase()}
                        </div>

                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-slate-900 truncate">
                              {entry.displayName}
                            </span>
                            {isEntryAdmin && (
                              <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white text-[10px] font-semibold">
                                Admin
                              </span>
                            )}
                            {entry.status === 'blocked' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-100 text-red-700 text-[11px] font-semibold">
                                <Ban className="w-3 h-3" />
                                Blocked
                              </span>
                            ) : entry.status === 'removed' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[11px] font-semibold">
                                <LogOut className="w-3 h-3" />
                                Left / Removed
                              </span>
                            ) : entry.loginStatus === 'first_login' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-100 text-blue-700 text-[11px] font-semibold">
                                <UserCheck className="w-3 h-3" />
                                First-time Login
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-700 text-[11px] font-semibold">
                                <CheckCircle2 className="w-3 h-3" />
                                Logged In
                              </span>
                            )}
                          </div>

                          <p className="text-xs font-mono text-slate-700 break-all">
                            {entry.email}
                          </p>

                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                            <span>
                              Logins:{' '}
                              <strong className="text-slate-700 tabular-nums">
                                {entry.loginCount}
                              </strong>
                            </span>
                            <span>
                              First: {formatIstDateTime(entry.firstLoginAtMs)}
                            </span>
                            <span>
                              Last: {formatIstDateTime(entry.lastLoginAtMs)}
                            </span>
                          </div>
                        </div>
                      </div>

                      {!isEntryAdmin && !isSelf && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {entry.status === 'approved' ? (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  handleUpdateStatus(entry, 'removed')
                                }
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                              >
                                <LogOut className="w-3.5 h-3.5" />
                                <span>Leave / Remove</span>
                              </button>

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  handleUpdateStatus(entry, 'blocked')
                                }
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                              >
                                <Ban className="w-3.5 h-3.5" />
                                <span>Block</span>
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                handleUpdateStatus(entry, 'approved')
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Unblock / Restore</span>
                            </button>
                          )}

                          {confirmDeleteUid === entry.uid ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleDeleteLog(entry)}
                                className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium cursor-pointer"
                              >
                                Confirm Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUid(null)}
                                className="px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 text-xs cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteUid(entry.uid)}
                              title="Delete login record"
                              aria-label={`Delete ${entry.email}`}
                              className="p-1.5 rounded-lg border border-slate-200 text-slate-400 hover:text-red-600 hover:border-red-200 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
