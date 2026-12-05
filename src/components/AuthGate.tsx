import { useState } from 'react';
import {
  BookmarkCheck,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { FIREBASE_PROJECT_ID, signInWithGoogle } from '../firebase';
import {
  clearFreshLoginPending,
  clearLoginSessionMarker,
  markFreshLoginPending,
} from '../services/adminAccessService';

interface AuthGateProps {
  deniedMessage?: string | null;
  onClearDeniedMessage?: () => void;
}

function isUnauthorizedDomainError(error: unknown): boolean {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  return raw.toLowerCase().includes('auth/unauthorized-domain');
}

function formatGoogleSignInError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const lower = raw.toLowerCase();
  if (lower.includes('auth/popup-closed-by-user')) {
    return 'Sign-in popup was closed. Please click "Sign in with Google" and select your Gmail account.';
  }
  if (lower.includes('auth/popup-blocked')) {
    return 'Browser blocked the Google sign-in popup. Please allow popups for this site and try again.';
  }
  if (lower.includes('auth/unauthorized-domain')) {
    return `This domain (${window.location.hostname}) is not authorized in Firebase Auth yet. Add it in Firebase Console → Authentication → Settings → Authorized domains.`;
  }
  return raw || 'Unable to sign in with Google. Please try again.';
}

export function AuthGate({
  deniedMessage,
  onClearDeniedMessage,
}: AuthGateProps) {
  const [signingIn, setSigningIn] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [unauthorizedDomain, setUnauthorizedDomain] = useState(false);
  const [copiedDomain, setCopiedDomain] = useState(false);

  const visibleError = errorMsg || deniedMessage || null;
  const currentHost =
    typeof window !== 'undefined' ? window.location.hostname : '';
  const firebaseAuthSettingsUrl = `https://console.firebase.google.com/project/${encodeURIComponent(
    FIREBASE_PROJECT_ID
  )}/authentication/settings`;

  const handleCopyDomain = async () => {
    if (!currentHost) return;
    try {
      await navigator.clipboard.writeText(currentHost);
      setCopiedDomain(true);
      setTimeout(() => setCopiedDomain(false), 2000);
    } catch {
      // Ignore clipboard failure in restricted browsers
    }
  };

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setErrorMsg(null);
    setUnauthorizedDomain(false);
    onClearDeniedMessage?.();
    markFreshLoginPending();
    try {
      const { user } = await signInWithGoogle();
      clearLoginSessionMarker(user.uid);
    } catch (error) {
      clearFreshLoginPending();
      setUnauthorizedDomain(isUnauthorizedDomainError(error));
      setErrorMsg(formatGoogleSignInError(error));
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-white flex flex-col justify-between px-6 py-10">
      <header className="max-w-5xl w-full mx-auto flex items-center justify-between border-b border-slate-200 pb-5">
        <span className="text-lg font-bold tracking-tight text-slate-900 font-display whitespace-nowrap">
          WorkFlow Studio
        </span>
        <span className="text-xs text-slate-500 whitespace-nowrap">
          Client Workspace
        </span>
      </header>

      <main className="max-w-5xl w-full mx-auto py-12 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
        <div className="lg:col-span-7 space-y-6">
          <p className="text-xs font-medium text-blue-600 tracking-wide">
            Client &amp; Schedule Workspace
          </p>
          <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 leading-tight text-balance">
            Manage every client, get live schedule alerts, and find any keyword instantly.
          </h1>
          <p className="text-base text-slate-600 leading-relaxed max-w-xl">
            A crisp white workspace built for clarity. Save client details, promote due schedules to the top automatically with live timers, and search with instant YouTube-style fuzzy keyword matching.
          </p>

          <div className="pt-2 flex flex-col sm:flex-row sm:items-center gap-4">
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={signingIn}
              className="inline-flex items-center justify-center gap-3 px-5 py-2.5 rounded-lg bg-white hover:bg-slate-50 disabled:opacity-60 border border-slate-300 text-slate-800 text-sm font-medium shadow-2xs transition-colors cursor-pointer whitespace-nowrap"
            >
              <svg
                version="1.1"
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 48 48"
                className="w-4 h-4 shrink-0"
                aria-hidden="true"
              >
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                />
              </svg>
              <span>{signingIn ? 'Signing in...' : 'Sign in with Google'}</span>
            </button>
            <span className="text-xs text-slate-500">
              Synced securely to your private cloud workspace &amp; Google Sheets
            </span>
          </div>

          {visibleError && (
            <div
              role="alert"
              className="p-3.5 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700 leading-relaxed space-y-2.5"
            >
              <p>{visibleError}</p>
              {unauthorizedDomain && currentHost && (
                <div className="pt-2 border-t border-red-200/80 flex flex-wrap items-center gap-2">
                  <code className="px-2 py-1 rounded bg-white border border-red-200 text-slate-800 font-mono text-[11px] select-all">
                    {currentHost}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyDomain}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-white hover:bg-red-100/60 border border-red-200 text-red-800 font-medium text-[11px] transition-colors cursor-pointer"
                  >
                    {copiedDomain ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy domain</span>
                      </>
                    )}
                  </button>
                  <a
                    href={firebaseAuthSettingsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white font-medium text-[11px] transition-colors"
                  >
                    <span>Open Firebase Auth Settings</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 border border-slate-200 rounded-xl p-6 bg-slate-50/50 space-y-5">
          <div className="flex items-start gap-3.5">
            <div className="p-2 rounded-lg bg-white border border-slate-200 text-blue-600 shrink-0">
              <BookmarkCheck className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Compact Cards &amp; Side Bio View
              </h2>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                See name, number, and live timers upfront; click any card to inspect its bio and keywords.
              </p>
            </div>
          </div>

          <div className="border-t border-slate-200 pt-5 flex items-start gap-3.5">
            <div className="p-2 rounded-lg bg-white border border-slate-200 text-red-600 shrink-0">
              <Clock className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                5-Minute Warning &amp; Top Priority Alerts
              </h2>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                Due clients jump to 1st, 2nd, 3rd at the top with a live red dot, popup alert, and elapsed timer.
              </p>
            </div>
          </div>

          <div className="border-t border-slate-200 pt-5 flex items-start gap-3.5">
            <div className="p-2 rounded-lg bg-white border border-slate-200 text-blue-600 shrink-0">
              <Search className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Smart Fuzzy Keyword Search
              </h2>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                Type a single letter like &ldquo;a&rdquo; or &ldquo;ए&rdquo; for instant ranked keyword and client suggestions.
              </p>
            </div>
          </div>

          <div className="border-t border-slate-200 pt-4 flex items-center gap-2 text-xs text-slate-500">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>Private account-isolated Firebase storage</span>
          </div>
        </div>
      </main>

      <footer className="max-w-5xl w-full mx-auto border-t border-slate-200 pt-5 flex items-center justify-between text-xs text-slate-400">
        <span>WorkFlow Studio</span>
        <span>Multi-device Cloud Sync</span>
      </footer>
    </div>
  );
}
