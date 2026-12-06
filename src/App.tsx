import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  CheckCircle2,
  Menu,
  Plus,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  auth,
  formatFirebaseAuthError,
  resolveGoogleRedirectResult,
  testFirestoreConnection,
} from './firebase';
import {
  createClientRecord,
  deleteClientRecord,
  subscribeClients,
  updateClientRecord,
} from './services/clientService';
import {
  createManagementClientRecord,
  createMetaAdClientRecord,
  createWebsiteClientRecord,
  deleteManagementClientRecord,
  deleteMetaAdClientRecord,
  deleteWebsiteClientRecord,
  setManagementClientDealStatus,
  setMetaAdClientDealStatus,
  setWebsiteClientDealStatus,
  subscribeManagementClients,
  subscribeMetaAdClients,
  subscribeWebsiteClients,
  updateManagementClientRecord,
  updateMetaAdClientRecord,
  updateWebsiteClientRecord,
} from './services/websiteClientService';
import {
  WEBSITE_CLIENT_LIMITS,
  type ActivePopupAlert,
  type ActiveWorkspaceSection,
  type ClientFormValues,
  type ClientRecord,
  type RankedClient,
  type WebsiteClientFormValues,
  type WebsiteClientRecord,
  type WorkClientPrefill,
  type WorkDealStatus,
  type WorkSectionTarget,
} from './types/client';
import {
  evaluateScheduleTiming,
  formatCleanSchedule,
  formatCleanTime12h,
  formatMetaAdTiming,
  formatThreeDayTiming,
  ONE_DAY_MS,
} from './utils/istTime';
import { getKeywordIndex, rankClients } from './utils/smartSearch';
import { playNotificationChime } from './utils/soundChime';
import { AuthGate } from './components/AuthGate';
import { Sidebar } from './components/Sidebar';
import { SmartSearchBar } from './components/SmartSearchBar';
import { ClientCard } from './components/ClientCard';
import { SideDetailPanel } from './components/SideDetailPanel';
import { AddClientModal } from './components/AddClientModal';
import {
  getWebsiteAlertKey,
  getWorkAlertKey,
  type WorkAlertPhase,
  WebsiteDevelopmentView,
} from './components/WebsiteDevelopmentView';
import {
  NotificationBellMenu,
  PopupAlertStack,
} from './components/NotificationAlerts';
import { DashboardView } from './components/DashboardView';
import { SmartestAgentView } from './components/agent/SmartestAgentView';
import { AdminPanelView } from './components/AdminPanelView';
import { syncCompanySearchIndex } from './services/companyIndexService';
import {
  BLOCKED_USER_DENIED_MESSAGE,
  clearLoginSessionMarker,
  consumeFreshLoginPending,
  REMOVED_USER_DENIED_MESSAGE,
  subscribeOwnWorkspaceUser,
  verifyAndRegisterWorkspaceUser,
} from './services/adminAccessService';
import { isAdminEmail } from './types/admin';

const CHIME_STORAGE_KEY = 'workflow_studio_chime_enabled';
const DISMISSED_ALERTS_STORAGE_KEY = 'workflow_studio_dismissed_alerts';

function loadDismissedAlertKeys(): Set<string> {
  try {
    const raw = window.localStorage.getItem(DISMISSED_ALERTS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function getAlertKey(
  client: ClientRecord,
  phase: 'overdue' | 'warning'
): string {
  return `${client.id}:${client.scheduledAt}:${phase}`;
}

function getInitialNotificationPermission():
  | NotificationPermission
  | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

function buildWorkPrefillFromDetails(
  target: WorkSectionTarget,
  source: {
    name: string;
    phone: string;
    bio: string;
    scheduledIso: string;
    keywords: string[];
  }
): WorkClientPrefill {
  const rawBio = source.bio.trim();
  const emailMatch = rawBio.match(
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/
  );
  const extractedGmail = emailMatch ? emailMatch[0] : '';

  let extractedPrice: number | undefined;
  const priceMatch = rawBio.match(
    /(?:₹|rs\.?|inr|price|rent|amount|budget|fee|charge)\s*[:=-]?\s*(\d[\d,]*(?:\.\d{1,2})?)/i
  );
  if (priceMatch) {
    const parsed = Number(priceMatch[1].replace(/,/g, ''));
    if (
      Number.isFinite(parsed) &&
      parsed >= 0 &&
      parsed <= WEBSITE_CLIENT_LIMITS.PRICE_MAX
    ) {
      extractedPrice = Math.round(parsed * 100) / 100;
    }
  }

  const noteLines: string[] = [];
  if (rawBio) {
    noteLines.push(rawBio);
  }
  if (source.keywords.length > 0) {
    noteLines.push(
      `Keywords: ${source.keywords.map((k) => `#${k}`).join(', ')}`
    );
  }
  if (source.scheduledIso) {
    const cleanSched = formatCleanSchedule(source.scheduledIso);
    if (cleanSched !== 'Invalid schedule') {
      noteLines.push(`Details Schedule: ${cleanSched}`);
    }
  }

  const combinedBio = noteLines
    .join('\n')
    .slice(0, WEBSITE_CLIENT_LIMITS.BIO_MAX);

  let adDurationDays: number | undefined;
  let adEndsAtMs: number | null = null;
  if (target === 'Meta Ad Development' && source.scheduledIso) {
    const targetMs = new Date(source.scheduledIso).getTime();
    const now = Date.now();
    if (Number.isFinite(targetMs) && targetMs > now + 60 * 60 * 1000) {
      adEndsAtMs = targetMs;
      adDurationDays = Math.max(
        WEBSITE_CLIENT_LIMITS.AD_DURATION_MIN,
        Math.min(
          WEBSITE_CLIENT_LIMITS.AD_DURATION_MAX,
          Math.max(1, Math.round((targetMs - now) / ONE_DAY_MS))
        )
      );
    }
  }

  return {
    nonce: Date.now(),
    name: source.name.trim(),
    phone: source.phone.trim(),
    gmail: extractedGmail,
    bio: combinedBio,
    price: extractedPrice,
    adDurationDays,
    adEndsAtMs,
  };
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [workspaceAccess, setWorkspaceAccess] = useState<
    'idle' | 'checking' | 'allowed' | 'denied'
  >('idle');
  const [authDeniedMessage, setAuthDeniedMessage] = useState<string | null>(
    null
  );

  const [activeSection, setActiveSection] =
    useState<ActiveWorkspaceSection>('dashboard');

  const isAdmin = Boolean(user && isAdminEmail(user.email));

  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [loadingClients, setLoadingClients] = useState(true);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [websiteClients, setWebsiteClients] = useState<WebsiteClientRecord[]>(
    []
  );
  const [loadingWebsiteClients, setLoadingWebsiteClients] = useState(true);

  const [managementClients, setManagementClients] = useState<
    WebsiteClientRecord[]
  >([]);
  const [loadingManagementClients, setLoadingManagementClients] =
    useState(true);

  const [metaAdClients, setMetaAdClients] = useState<WebsiteClientRecord[]>([]);
  const [loadingMetaAdClients, setLoadingMetaAdClients] = useState(true);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [chimeEnabled, setChimeEnabled] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(CHIME_STORAGE_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [browserPermission, setBrowserPermission] = useState<
    NotificationPermission | 'unsupported'
  >(getInitialNotificationPermission);

  const [searchQuery, setSearchQuery] = useState('');
  const [activeKeyword, setActiveKeyword] = useState<string | null>(null);
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  const [isEditingDetail, setIsEditingDetail] = useState(false);
  const [isDraftingNewClient, setIsDraftingNewClient] = useState(false);
  const [saveSignal, setSaveSignal] = useState(0);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [popups, setPopups] = useState<ActivePopupAlert[]>([]);
  const [dismissedAlertKeys, setDismissedAlertKeys] = useState<Set<string>>(
    loadDismissedAlertKeys
  );
  const [inspectWebsiteClientId, setInspectWebsiteClientId] = useState<
    string | null
  >(null);
  const [inspectManagementClientId, setInspectManagementClientId] = useState<
    string | null
  >(null);
  const [inspectMetaAdClientId, setInspectMetaAdClientId] = useState<
    string | null
  >(null);
  const [workPrefill, setWorkPrefill] = useState<{
    target: WorkSectionTarget;
    data: WorkClientPrefill;
  } | null>(null);
  const [locateWorkClient, setLocateWorkClient] = useState<{
    target: WorkSectionTarget;
    id: string;
    nonce: number;
    accent: 'amber' | 'blue';
  } | null>(null);
  const firedMilestonesRef = useRef<Set<string>>(new Set());
  const initialSweepDoneRef = useRef(false);
  const websiteInitialSweepDoneRef = useRef(false);
  const managementInitialSweepDoneRef = useRef(false);
  const metaAdInitialSweepDoneRef = useRef(false);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 2800);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(CHIME_STORAGE_KEY, String(chimeEnabled));
    } catch {
      // Ignore storage errors
    }
  }, [chimeEnabled]);

  useEffect(() => {
    let active = true;
    void testFirestoreConnection();

    void resolveGoogleRedirectResult().then(({ user: redirectUser, error }) => {
      if (!active) return;
      if (redirectUser) {
        clearLoginSessionMarker(redirectUser.uid);
      } else if (error) {
        setAuthDeniedMessage(formatFirebaseAuthError(error));
      }
    });

    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        setWorkspaceAccess('idle');
        setActiveSection((prev) =>
          prev === 'admin-panel' ? 'dashboard' : prev
        );
        setClients([]);
        setWebsiteClients([]);
        setManagementClients([]);
        setMetaAdClients([]);
        setSelectedClientId(null);
        setLoadingClients(false);
        setLoadingWebsiteClients(false);
        setLoadingManagementClients(false);
        setLoadingMetaAdClients(false);
        firedMilestonesRef.current.clear();
        initialSweepDoneRef.current = false;
        websiteInitialSweepDoneRef.current = false;
        managementInitialSweepDoneRef.current = false;
        metaAdInitialSweepDoneRef.current = false;
        setPopups([]);
      } else {
        setWorkspaceAccess('checking');
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!authReady || !user) return;
    let cancelled = false;
    setWorkspaceAccess('checking');

    void (async () => {
      try {
        const isFresh = consumeFreshLoginPending();
        const res = await verifyAndRegisterWorkspaceUser(user, isFresh);
        if (cancelled) return;
        if (!res.allowed) {
          setAuthDeniedMessage(
            res.reason || 'Your Gmail account does not have access right now.'
          );
          clearLoginSessionMarker(user.uid);
          setWorkspaceAccess('denied');
          await signOut(auth);
          return;
        }
        setAuthDeniedMessage(null);
        setWorkspaceAccess('allowed');
      } catch (err) {
        if (cancelled) return;
        let friendlyMessage =
          'Unable to verify workspace access. Please sign in again.';
        if (err instanceof Error && err.message) {
          friendlyMessage = err.message;
          if (
            friendlyMessage.startsWith('{') &&
            friendlyMessage.endsWith('}')
          ) {
            try {
              const parsed = JSON.parse(friendlyMessage) as { error?: string };
              if (typeof parsed.error === 'string' && parsed.error.trim()) {
                friendlyMessage = parsed.error.trim();
              }
            } catch {
              // Keep original message
            }
          }
        }
        setAuthDeniedMessage(friendlyMessage);
        clearLoginSessionMarker(user.uid);
        setWorkspaceAccess('denied');
        await signOut(auth).catch(() => undefined);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  useEffect(() => {
    if (!authReady || !user || workspaceAccess !== 'allowed' || isAdmin) {
      return;
    }
    return subscribeOwnWorkspaceUser(
      user.uid,
      (record) => {
        if (!record) return;
        if (record.status === 'blocked' || record.status === 'removed') {
          setAuthDeniedMessage(
            record.status === 'blocked'
              ? BLOCKED_USER_DENIED_MESSAGE
              : REMOVED_USER_DENIED_MESSAGE
          );
          clearLoginSessionMarker(user.uid);
          setWorkspaceAccess('denied');
          void signOut(auth);
        }
      },
      () => {
        // Non-fatal listener warning
      }
    );
  }, [authReady, user, workspaceAccess, isAdmin]);

  useEffect(() => {
    if (!isAdmin && activeSection === 'admin-panel') {
      setActiveSection('dashboard');
    }
  }, [isAdmin, activeSection]);

  useEffect(() => {
    if (!authReady || !user || workspaceAccess !== 'allowed') return;
    setLoadingClients(true);
    setLoadingWebsiteClients(true);
    setLoadingManagementClients(true);
    setLoadingMetaAdClients(true);
    setSyncError(null);

    const unsubscribeClients = subscribeClients(
      user.uid,
      (records) => {
        setClients(records);
        setLoadingClients(false);
        setSelectedClientId((prev) => {
          if (prev && records.some((r) => r.id === prev)) return prev;
          return records[0]?.id ?? null;
        });
      },
      (err) => {
        setSyncError(err.message);
        setLoadingClients(false);
      }
    );

    const unsubscribeWebsiteClients = subscribeWebsiteClients(
      user.uid,
      (records) => {
        setWebsiteClients(records);
        setLoadingWebsiteClients(false);
      },
      (err) => {
        setSyncError(err.message);
        setLoadingWebsiteClients(false);
      }
    );

    const unsubscribeManagementClients = subscribeManagementClients(
      user.uid,
      (records) => {
        setManagementClients(records);
        setLoadingManagementClients(false);
      },
      (err) => {
        setSyncError(err.message);
        setLoadingManagementClients(false);
      }
    );

    const unsubscribeMetaAdClients = subscribeMetaAdClients(
      user.uid,
      (records) => {
        setMetaAdClients(records);
        setLoadingMetaAdClients(false);
      },
      (err) => {
        setSyncError(err.message);
        setLoadingMetaAdClients(false);
      }
    );

    return () => {
      unsubscribeClients();
      unsubscribeWebsiteClients();
      unsubscribeManagementClients();
      unsubscribeMetaAdClients();
    };
  }, [authReady, user, workspaceAccess]);

  // Incremental + periodic company search index sync for Smartest Agent retrieval
  const allWorkCollectionsReady =
    !loadingClients &&
    !loadingWebsiteClients &&
    !loadingManagementClients &&
    !loadingMetaAdClients;

  useEffect(() => {
    if (
      !authReady ||
      !user ||
      workspaceAccess !== 'allowed' ||
      !allWorkCollectionsReady
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void syncCompanySearchIndex(user.uid, {
        detailsClients: clients,
        websiteClients,
        managementClients,
        metaAdClients,
      }).catch(() => {
        // Silent background retry on next update or periodic sync
      });
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [
    authReady,
    user,
    workspaceAccess,
    allWorkCollectionsReady,
    clients,
    websiteClients,
    managementClients,
    metaAdClients,
  ]);

  useEffect(() => {
    if (
      !authReady ||
      !user ||
      workspaceAccess !== 'allowed' ||
      !allWorkCollectionsReady
    ) {
      return;
    }
    const interval = window.setInterval(() => {
      void syncCompanySearchIndex(user.uid, {
        detailsClients: clients,
        websiteClients,
        managementClients,
        metaAdClients,
      }).catch(() => {
        // Silent periodic retry
      });
    }, 5 * 60 * 1000);
    return () => window.clearInterval(interval);
  }, [
    authReady,
    user,
    workspaceAccess,
    allWorkCollectionsReady,
    clients,
    websiteClients,
    managementClients,
    metaAdClients,
  ]);

  const handleSyncCompanyIndexNow = useCallback(async () => {
    if (!user) return;
    const result = await syncCompanySearchIndex(
      user.uid,
      {
        detailsClients: clients,
        websiteClients,
        managementClients,
        metaAdClients,
      },
      true
    );
    showToast(
      `Company index synced (${result.total} records, ${result.upserted} updated).`
    );
  }, [
    user,
    clients,
    websiteClients,
    managementClients,
    metaAdClients,
    showToast,
  ]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        DISMISSED_ALERTS_STORAGE_KEY,
        JSON.stringify(Array.from(dismissedAlertKeys).slice(-200))
      );
    } catch {
      // Ignore storage errors
    }
  }, [dismissedAlertKeys]);

  const handleRequestBrowserPermission = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const result = await Notification.requestPermission();
      setBrowserPermission(result);
      if (result === 'granted') {
        showToast('Display popups enabled.');
      } else {
        showToast('Browser popups blocked — using in-app popups.');
      }
    } catch {
      showToast('Using in-app display popups.');
    }
  }, [showToast]);

  // Classify overdue, 5-minute warning, and upcoming clients
  const { overdueClients, warningClients, upcomingClients, overdueRankMap } =
    useMemo(() => {
      const overdue: ClientRecord[] = [];
      const warning: ClientRecord[] = [];
      const upcoming: ClientRecord[] = [];

      for (const client of clients) {
        const timing = evaluateScheduleTiming(client.scheduledAt, nowMs);
        if (timing.phase === 'overdue') {
          overdue.push(client);
        } else if (timing.phase === 'warning') {
          warning.push(client);
        } else {
          upcoming.push(client);
        }
      }

      overdue.sort(
        (a, b) =>
          new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime()
      );
      warning.sort(
        (a, b) =>
          new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime()
      );
      upcoming.sort(
        (a, b) =>
          new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime()
      );

      const rankMap = new Map<string, number>();
      overdue.forEach((c, idx) => {
        rankMap.set(c.id, idx + 1);
      });

      return {
        overdueClients: overdue,
        warningClients: warning,
        upcomingClients: upcoming,
        overdueRankMap: rankMap,
      };
    }, [clients, nowMs]);

  // Active notifications excluding items explicitly cleared by the user
  const visibleOverdueAlerts = useMemo(
    () =>
      overdueClients.filter(
        (c) => !dismissedAlertKeys.has(getAlertKey(c, 'overdue'))
      ),
    [overdueClients, dismissedAlertKeys]
  );

  const visibleWarningAlerts = useMemo(
    () =>
      warningClients.filter(
        (c) => !dismissedAlertKeys.has(getAlertKey(c, 'warning'))
      ),
    [warningClients, dismissedAlertKeys]
  );

  const handleDismissSingleAlert = useCallback(
    (client: ClientRecord, phase: 'overdue' | 'warning') => {
      const key = getAlertKey(client, phase);
      const popupKey = `${client.id}:${client.scheduledAt}:${
        phase === 'overdue' ? 'due' : 'warning'
      }`;
      setDismissedAlertKeys((prev) => {
        const next = new Set(prev);
        next.add(key);
        return next;
      });
      setPopups((prev) => prev.filter((p) => p.key !== popupKey));
    },
    []
  );

  const handleClearAllAlerts = useCallback(() => {
    setDismissedAlertKeys((prev) => {
      const next = new Set(prev);
      for (const c of overdueClients) {
        next.add(getAlertKey(c, 'overdue'));
      }
      for (const c of warningClients) {
        next.add(getAlertKey(c, 'warning'));
      }
      return next;
    });
    setPopups([]);
    showToast('Notifications cleared.');
  }, [overdueClients, warningClients, showToast]);

  // Monitor 5-minute warning and due milestones for popup toast + display popup + chime
  useEffect(() => {
    if (loadingClients) return;
    if (clients.length === 0) {
      initialSweepDoneRef.current = true;
      return;
    }

    const newPopups: ActivePopupAlert[] = [];
    let shouldPlayChime: 'warning' | 'due' | null = null;
    const isInitialSweep = !initialSweepDoneRef.current;

    for (const client of [...overdueClients, ...warningClients]) {
      const timing = evaluateScheduleTiming(client.scheduledAt, nowMs);

      if (timing.phase === 'overdue') {
        const dueKey = `${client.id}:${client.scheduledAt}:due`;
        const isCleared = dismissedAlertKeys.has(getAlertKey(client, 'overdue'));
        if (!firedMilestonesRef.current.has(dueKey)) {
          firedMilestonesRef.current.add(dueKey);
          firedMilestonesRef.current.add(
            `${client.id}:${client.scheduledAt}:warning`
          );

          if (!isCleared && (!isInitialSweep || newPopups.length < 2)) {
            const displayTitle =
              client.name.trim() || client.phone.trim() || 'Saved Client';
            const alertObj: ActivePopupAlert = {
              key: dueKey,
              clientId: client.id,
              clientName: displayTitle,
              clientPhone: client.phone,
              milestone: 'due',
              message: 'Time reached — Due now',
              time12h: formatCleanTime12h(client.scheduledAt),
            };
            newPopups.push(alertObj);
            shouldPlayChime = 'due';

            if (!isInitialSweep && browserPermission === 'granted') {
              try {
                const n = new Notification(`Due Now: ${displayTitle}`, {
                  body: `${client.phone ? `${client.phone} · ` : ''}Scheduled for ${alertObj.time12h}`,
                  tag: dueKey,
                });
                n.onclick = () => {
                  window.focus();
                  setSelectedClientId(client.id);
                };
              } catch {
                // Ignore browser notification errors
              }
            }
          }
        }
      } else if (timing.phase === 'warning') {
        const warnKey = `${client.id}:${client.scheduledAt}:warning`;
        const isCleared = dismissedAlertKeys.has(getAlertKey(client, 'warning'));
        if (!firedMilestonesRef.current.has(warnKey)) {
          firedMilestonesRef.current.add(warnKey);
          if (!isCleared && (!isInitialSweep || newPopups.length < 2)) {
            const displayTitle =
              client.name.trim() || client.phone.trim() || 'Saved Client';
            const alertObj: ActivePopupAlert = {
              key: warnKey,
              clientId: client.id,
              clientName: displayTitle,
              clientPhone: client.phone,
              milestone: 'warning',
              message: `Starting soon (${timing.timerLabel})`,
              time12h: formatCleanTime12h(client.scheduledAt),
            };
            newPopups.push(alertObj);
            if (!shouldPlayChime) shouldPlayChime = 'warning';

            if (!isInitialSweep && browserPermission === 'granted') {
              try {
                const n = new Notification(`Starting Soon: ${displayTitle}`, {
                  body: `${timing.timerLabel}${client.phone ? ` · ${client.phone}` : ''} (${alertObj.time12h})`,
                  tag: warnKey,
                });
                n.onclick = () => {
                  window.focus();
                  setSelectedClientId(client.id);
                };
              } catch {
                // Ignore browser notification errors
              }
            }
          }
        }
      }
    }

    initialSweepDoneRef.current = true;

    if (newPopups.length > 0) {
      setPopups((prev) => {
        const existingKeys = new Set(prev.map((p) => p.key));
        const merged = [
          ...newPopups.filter((p) => !existingKeys.has(p.key)),
          ...prev,
        ];
        return merged.slice(0, 4);
      });
      if (chimeEnabled && shouldPlayChime && !isInitialSweep) {
        playNotificationChime(shouldPlayChime);
      }
    }
  }, [
    loadingClients,
    clients.length,
    overdueClients,
    warningClients,
    nowMs,
    chimeEnabled,
    browserPermission,
    dismissedAlertKeys,
  ]);

  // Monitor Website Development non-final clients for 5-hour before 3-day expiry & expiry popups
  useEffect(() => {
    if (loadingWebsiteClients) return;
    if (websiteClients.length === 0) {
      websiteInitialSweepDoneRef.current = true;
      return;
    }

    const newPopups: ActivePopupAlert[] = [];
    let shouldPlayChime: 'warning' | 'due' | null = null;
    const isInitialSweep = !websiteInitialSweepDoneRef.current;

    for (const client of websiteClients) {
      if (client.dealFinal) continue;
      const timing = formatThreeDayTiming(client.createdAtMs, nowMs, null);
      if (!timing.isUrgent) continue;

      const phase: 'expired' | 'five_hour' = timing.isPastThreeDays
        ? 'expired'
        : 'five_hour';
      const key = getWebsiteAlertKey(client, phase);
      const isCleared = dismissedAlertKeys.has(key);

      if (!firedMilestonesRef.current.has(key)) {
        firedMilestonesRef.current.add(key);
        if (phase === 'expired') {
          firedMilestonesRef.current.add(
            getWebsiteAlertKey(client, 'five_hour')
          );
        }

        if (!isCleared && (!isInitialSweep || newPopups.length < 2)) {
          const displayTitle =
            client.name.trim() ||
            client.phone.trim() ||
            client.gmail.trim() ||
            'Saved Client';
          const milestone: 'due' | 'warning' =
            phase === 'expired' ? 'due' : 'warning';
          const alertObj: ActivePopupAlert = {
            key,
            clientId: client.id,
            clientName: `${displayTitle} (Website)`,
            clientPhone: client.phone,
            milestone,
            message:
              phase === 'expired'
                ? 'Website 3-day deadline reached'
                : `Website deadline soon (${timing.remainingStr})`,
            time12h: `Final ${timing.finalDateStr}`,
          };
          newPopups.push(alertObj);
          shouldPlayChime =
            phase === 'expired' ? 'due' : shouldPlayChime ?? 'warning';

          if (!isInitialSweep && browserPermission === 'granted') {
            try {
              const n = new Notification(
                phase === 'expired'
                  ? `Website Deadline Reached: ${displayTitle}`
                  : `Website Ending Soon: ${displayTitle}`,
                {
                  body: `${timing.remainingStr}${client.phone ? ` · ${client.phone}` : ''}`,
                  tag: key,
                }
              );
              n.onclick = () => {
                window.focus();
                setActiveSection('Website Development');
                setInspectWebsiteClientId(client.id);
              };
            } catch {
              // Ignore browser notification errors
            }
          }
        }
      }
    }

    websiteInitialSweepDoneRef.current = true;

    if (newPopups.length > 0) {
      setPopups((prev) => {
        const existingKeys = new Set(prev.map((p) => p.key));
        const merged = [
          ...newPopups.filter((p) => !existingKeys.has(p.key)),
          ...prev,
        ];
        return merged.slice(0, 4);
      });
      if (chimeEnabled && shouldPlayChime && !isInitialSweep) {
        playNotificationChime(shouldPlayChime);
      }
    }
  }, [
    loadingWebsiteClients,
    websiteClients,
    nowMs,
    chimeEnabled,
    browserPermission,
    dismissedAlertKeys,
  ]);

  // Monitor Management Development non-final clients for 5-hour before 3-day expiry & expiry popups
  useEffect(() => {
    if (loadingManagementClients) return;
    if (managementClients.length === 0) {
      managementInitialSweepDoneRef.current = true;
      return;
    }

    const newPopups: ActivePopupAlert[] = [];
    let shouldPlayChime: 'warning' | 'due' | null = null;
    const isInitialSweep = !managementInitialSweepDoneRef.current;

    for (const client of managementClients) {
      if (client.dealFinal) continue;
      const timing = formatThreeDayTiming(client.createdAtMs, nowMs, null);
      if (!timing.isUrgent) continue;

      const phase: 'expired' | 'five_hour' = timing.isPastThreeDays
        ? 'expired'
        : 'five_hour';
      const key = getWorkAlertKey('mgmt', client, phase);
      const isCleared = dismissedAlertKeys.has(key);

      if (!firedMilestonesRef.current.has(key)) {
        firedMilestonesRef.current.add(key);
        if (phase === 'expired') {
          firedMilestonesRef.current.add(
            getWorkAlertKey('mgmt', client, 'five_hour')
          );
        }

        if (!isCleared && (!isInitialSweep || newPopups.length < 2)) {
          const displayTitle =
            client.name.trim() ||
            client.phone.trim() ||
            client.gmail.trim() ||
            'Saved Client';
          const milestone: 'due' | 'warning' =
            phase === 'expired' ? 'due' : 'warning';
          const alertObj: ActivePopupAlert = {
            key,
            clientId: client.id,
            clientName: `${displayTitle} (Management)`,
            clientPhone: client.phone,
            milestone,
            message:
              phase === 'expired'
                ? 'Management 3-day deadline reached'
                : `Management deadline soon (${timing.remainingStr})`,
            time12h: `Final ${timing.finalDateStr}`,
          };
          newPopups.push(alertObj);
          shouldPlayChime =
            phase === 'expired' ? 'due' : shouldPlayChime ?? 'warning';

          if (!isInitialSweep && browserPermission === 'granted') {
            try {
              const n = new Notification(
                phase === 'expired'
                  ? `Management Deadline Reached: ${displayTitle}`
                  : `Management Ending Soon: ${displayTitle}`,
                {
                  body: `${timing.remainingStr}${client.phone ? ` · ${client.phone}` : ''}`,
                  tag: key,
                }
              );
              n.onclick = () => {
                window.focus();
                setActiveSection('Management Development');
                setInspectManagementClientId(client.id);
              };
            } catch {
              // Ignore browser notification errors
            }
          }
        }
      }
    }

    managementInitialSweepDoneRef.current = true;

    if (newPopups.length > 0) {
      setPopups((prev) => {
        const existingKeys = new Set(prev.map((p) => p.key));
        const merged = [
          ...newPopups.filter((p) => !existingKeys.has(p.key)),
          ...prev,
        ];
        return merged.slice(0, 4);
      });
      if (chimeEnabled && shouldPlayChime && !isInitialSweep) {
        playNotificationChime(shouldPlayChime);
      }
    }
  }, [
    loadingManagementClients,
    managementClients,
    nowMs,
    chimeEnabled,
    browserPermission,
    dismissedAlertKeys,
  ]);

  // Monitor Meta Ad Development non-final campaigns for 24h daily reminders, 5h warning & expiry
  useEffect(() => {
    if (loadingMetaAdClients) return;
    if (metaAdClients.length === 0) {
      metaAdInitialSweepDoneRef.current = true;
      return;
    }

    const newPopups: ActivePopupAlert[] = [];
    let shouldPlayChime: 'warning' | 'due' | null = null;
    const isInitialSweep = !metaAdInitialSweepDoneRef.current;

    for (const client of metaAdClients) {
      if (client.dealFinal) continue;
      const timing = formatMetaAdTiming(
        client.createdAtMs,
        client.adEndsAtMs,
        client.adDurationDays,
        nowMs,
        null
      );
      if (!timing.alertPhase) continue;

      const phase = timing.alertPhase;
      const key = getWorkAlertKey('meta', client, phase);
      const isCleared = dismissedAlertKeys.has(key);

      if (!firedMilestonesRef.current.has(key)) {
        firedMilestonesRef.current.add(key);
        if (phase === 'expired') {
          firedMilestonesRef.current.add(
            getWorkAlertKey('meta', client, 'five_hour')
          );
        }

        if (!isCleared && (!isInitialSweep || newPopups.length < 2)) {
          const displayTitle =
            client.name.trim() ||
            client.phone.trim() ||
            client.gmail.trim() ||
            'Saved Client';
          const isDaily = phase.startsWith('daily:');
          const milestone: 'due' | 'warning' =
            phase === 'expired' ? 'due' : 'warning';
          const alertObj: ActivePopupAlert = {
            key,
            clientId: client.id,
            clientName: `${displayTitle} (Meta Ad)`,
            clientPhone: client.phone,
            milestone,
            message:
              phase === 'expired'
                ? 'Meta Ad deadline reached'
                : isDaily
                  ? `Daily Work Due · Day ${timing.currentDayNumber}/${timing.totalDays}`
                  : `Meta Ad ending soon (${timing.remainingStr})`,
            time12h: isDaily
              ? `Ends ${timing.finalDateStr}`
              : `Ends ${timing.finalDateFullStr}`,
          };
          newPopups.push(alertObj);
          shouldPlayChime =
            phase === 'expired' ? 'due' : shouldPlayChime ?? 'warning';

          if (!isInitialSweep && browserPermission === 'granted') {
            try {
              const notifTitle =
                phase === 'expired'
                  ? `Meta Ad Expired: ${displayTitle}`
                  : isDaily
                    ? `Meta Ad Daily Work (Day ${timing.currentDayNumber}/${timing.totalDays}): ${displayTitle}`
                    : `Meta Ad Ending Soon: ${displayTitle}`;
              const n = new Notification(notifTitle, {
                body: `${timing.remainingStr}${client.phone ? ` · ${client.phone}` : ''}`,
                tag: key,
              });
              n.onclick = () => {
                window.focus();
                setActiveSection('Meta Ad Development');
                setInspectMetaAdClientId(client.id);
              };
            } catch {
              // Ignore browser notification errors
            }
          }
        }
      }
    }

    metaAdInitialSweepDoneRef.current = true;

    if (newPopups.length > 0) {
      setPopups((prev) => {
        const existingKeys = new Set(prev.map((p) => p.key));
        const merged = [
          ...newPopups.filter((p) => !existingKeys.has(p.key)),
          ...prev,
        ];
        return merged.slice(0, 4);
      });
      if (chimeEnabled && shouldPlayChime && !isInitialSweep) {
        playNotificationChime(shouldPlayChime);
      }
    }
  }, [
    loadingMetaAdClients,
    metaAdClients,
    nowMs,
    chimeEnabled,
    browserPermission,
    dismissedAlertKeys,
  ]);

  const keywordIndex = useMemo(() => getKeywordIndex(clients), [clients]);
  const existingKeywordNames = useMemo(
    () => keywordIndex.map((k) => k.keyword),
    [keywordIndex]
  );

  // Order: Overdue at the very top (1st, 2nd, 3rd...), then newest added below
  const orderedClients = useMemo<RankedClient[]>(() => {
    const filtered = rankClients(clients, searchQuery, activeKeyword);
    if (searchQuery.trim()) {
      return filtered;
    }

    const overdueItems: RankedClient[] = [];
    const nonDueItems: RankedClient[] = [];

    for (const item of filtered) {
      if (overdueRankMap.has(item.client.id)) {
        overdueItems.push(item);
      } else {
        nonDueItems.push(item);
      }
    }

    overdueItems.sort(
      (a, b) =>
        (overdueRankMap.get(a.client.id) ?? 9999) -
        (overdueRankMap.get(b.client.id) ?? 9999)
    );
    nonDueItems.sort((a, b) => b.client.createdAtMs - a.client.createdAtMs);

    return [...overdueItems, ...nonDueItems];
  }, [clients, searchQuery, activeKeyword, overdueRankMap]);

  const selectedClient = useMemo(
    () => clients.find((c) => c.id === selectedClientId) ?? null,
    [clients, selectedClientId]
  );

  const handleCreateClient = async (values: ClientFormValues) => {
    if (!user) return;
    const newId = await createClientRecord(user.uid, values);
    setSelectedClientId(newId);
    setSearchQuery('');
    setActiveKeyword(null);
    showToast('Client saved to Details.');
  };

  const handleUpdateClient = async (
    clientId: string,
    values: ClientFormValues
  ) => {
    if (!user) return;
    await updateClientRecord(user.uid, clientId, values);
    showToast('Details saved.');
  };

  const handleDeleteClient = async (clientId: string) => {
    if (!user) return;
    await deleteClientRecord(user.uid, clientId);
    setPopups((prev) => prev.filter((p) => p.clientId !== clientId));
    showToast('Client removed.');
  };

  const handleDetailsIconSave = () => {
    if (isAddModalOpen || isEditingDetail) {
      setSaveSignal((prev) => prev + 1);
    } else if (clients.length === 0) {
      setIsAddModalOpen(true);
    } else {
      showToast('All Details are saved and synced.');
    }
  };

  const handleCreateWebsiteClient = async (values: WebsiteClientFormValues) => {
    if (!user) return;
    await createWebsiteClientRecord(user.uid, values);
    showToast('Website client saved.');
  };

  const handleUpdateWebsiteClient = async (
    clientId: string,
    values: WebsiteClientFormValues,
    existingClient: WebsiteClientRecord
  ) => {
    if (!user) return;
    await updateWebsiteClientRecord(user.uid, clientId, values, existingClient);
    if (values.dealFinal) {
      setPopups((prev) =>
        prev.filter((p) => !(p.key.startsWith('web:') && p.clientId === clientId))
      );
    }
    showToast('Website client updated.');
  };

  const handleDeleteWebsiteClient = async (clientId: string) => {
    if (!user) return;
    await deleteWebsiteClientRecord(user.uid, clientId);
    setPopups((prev) =>
      prev.filter((p) => !(p.key.startsWith('web:') && p.clientId === clientId))
    );
    showToast('Website client removed.');
  };

  const handleChangeWebsiteDealStatus = async (
    clientId: string,
    nextStatus: WorkDealStatus
  ) => {
    if (!user) return;
    await setWebsiteClientDealStatus(user.uid, clientId, nextStatus);
    if (nextStatus !== 'not_final') {
      setPopups((prev) =>
        prev.filter((p) => !(p.key.startsWith('web:') && p.clientId === clientId))
      );
    }
    showToast(
      nextStatus === 'final_paid'
        ? 'Marked as Deal Final (Paid).'
        : nextStatus === 'final_unpaid'
          ? 'Marked as Deal Final · Payment Pending.'
          : 'Marked as Deal Not Final.'
    );
  };

  const handleDismissWebsiteSingleAlert = useCallback(
    (client: WebsiteClientRecord, phase: WorkAlertPhase) => {
      const key =
        phase === 'expired' || phase === 'five_hour'
          ? getWebsiteAlertKey(client, phase)
          : getWorkAlertKey('web', client, phase);
      setDismissedAlertKeys((prev) => {
        const next = new Set(prev);
        next.add(key);
        return next;
      });
      setPopups((prev) => prev.filter((p) => p.key !== key));
    },
    []
  );

  const handleClearWebsiteAlerts = useCallback(
    (
      urgentItems: Array<{
        client: WebsiteClientRecord;
        phase: WorkAlertPhase;
      }>
    ) => {
      setDismissedAlertKeys((prev) => {
        const next = new Set(prev);
        for (const item of urgentItems) {
          next.add(getWorkAlertKey('web', item.client, item.phase));
        }
        return next;
      });
      setPopups((prev) => prev.filter((p) => !p.key.startsWith('web:')));
      showToast('Website alerts cleared.');
    },
    [showToast]
  );

  const handleCreateManagementClient = async (
    values: WebsiteClientFormValues
  ) => {
    if (!user) return;
    await createManagementClientRecord(user.uid, values);
    showToast('Management client saved.');
  };

  const handleUpdateManagementClient = async (
    clientId: string,
    values: WebsiteClientFormValues,
    existingClient: WebsiteClientRecord
  ) => {
    if (!user) return;
    await updateManagementClientRecord(
      user.uid,
      clientId,
      values,
      existingClient
    );
    if (values.dealFinal) {
      setPopups((prev) =>
        prev.filter((p) => !(p.key.startsWith('mgmt:') && p.clientId === clientId))
      );
    }
    showToast('Management client updated.');
  };

  const handleDeleteManagementClient = async (clientId: string) => {
    if (!user) return;
    await deleteManagementClientRecord(user.uid, clientId);
    setPopups((prev) =>
      prev.filter((p) => !(p.key.startsWith('mgmt:') && p.clientId === clientId))
    );
    showToast('Management client removed.');
  };

  const handleChangeManagementDealStatus = async (
    clientId: string,
    nextStatus: WorkDealStatus
  ) => {
    if (!user) return;
    await setManagementClientDealStatus(user.uid, clientId, nextStatus);
    if (nextStatus !== 'not_final') {
      setPopups((prev) =>
        prev.filter((p) => !(p.key.startsWith('mgmt:') && p.clientId === clientId))
      );
    }
    showToast(
      nextStatus === 'final_paid'
        ? 'Marked as Deal Final (Paid).'
        : nextStatus === 'final_unpaid'
          ? 'Marked as Deal Final · Payment Pending.'
          : 'Marked as Deal Not Final.'
    );
  };

  const handleDismissManagementSingleAlert = useCallback(
    (client: WebsiteClientRecord, phase: WorkAlertPhase) => {
      const key = getWorkAlertKey('mgmt', client, phase);
      setDismissedAlertKeys((prev) => {
        const next = new Set(prev);
        next.add(key);
        return next;
      });
      setPopups((prev) => prev.filter((p) => p.key !== key));
    },
    []
  );

  const handleClearManagementAlerts = useCallback(
    (
      urgentItems: Array<{
        client: WebsiteClientRecord;
        phase: WorkAlertPhase;
      }>
    ) => {
      setDismissedAlertKeys((prev) => {
        const next = new Set(prev);
        for (const item of urgentItems) {
          next.add(getWorkAlertKey('mgmt', item.client, item.phase));
        }
        return next;
      });
      setPopups((prev) => prev.filter((p) => !p.key.startsWith('mgmt:')));
      showToast('Management alerts cleared.');
    },
    [showToast]
  );

  const handleCreateMetaAdClient = async (values: WebsiteClientFormValues) => {
    if (!user) return;
    await createMetaAdClientRecord(user.uid, values);
    showToast('Meta Ad client saved.');
  };

  const handleUpdateMetaAdClient = async (
    clientId: string,
    values: WebsiteClientFormValues,
    existingClient: WebsiteClientRecord
  ) => {
    if (!user) return;
    await updateMetaAdClientRecord(user.uid, clientId, values, existingClient);
    if (values.dealFinal) {
      setPopups((prev) =>
        prev.filter((p) => !(p.key.startsWith('meta:') && p.clientId === clientId))
      );
    }
    showToast('Meta Ad client updated.');
  };

  const handleDeleteMetaAdClient = async (clientId: string) => {
    if (!user) return;
    await deleteMetaAdClientRecord(user.uid, clientId);
    setPopups((prev) =>
      prev.filter((p) => !(p.key.startsWith('meta:') && p.clientId === clientId))
    );
    showToast('Meta Ad client removed.');
  };

  const handleChangeMetaAdDealStatus = async (
    clientId: string,
    nextStatus: WorkDealStatus
  ) => {
    if (!user) return;
    await setMetaAdClientDealStatus(user.uid, clientId, nextStatus);
    if (nextStatus !== 'not_final') {
      setPopups((prev) =>
        prev.filter((p) => !(p.key.startsWith('meta:') && p.clientId === clientId))
      );
    }
    showToast(
      nextStatus === 'final_paid'
        ? 'Marked as Deal Final (Paid).'
        : nextStatus === 'final_unpaid'
          ? 'Marked as Deal Final · Payment Pending.'
          : 'Marked as Deal Not Final.'
    );
  };

  const handleDismissMetaAdSingleAlert = useCallback(
    (client: WebsiteClientRecord, phase: WorkAlertPhase) => {
      const key = getWorkAlertKey('meta', client, phase);
      setDismissedAlertKeys((prev) => {
        const next = new Set(prev);
        next.add(key);
        return next;
      });
      setPopups((prev) => prev.filter((p) => p.key !== key));
    },
    []
  );

  const handleClearMetaAdAlerts = useCallback(
    (
      urgentItems: Array<{
        client: WebsiteClientRecord;
        phase: WorkAlertPhase;
      }>
    ) => {
      setDismissedAlertKeys((prev) => {
        const next = new Set(prev);
        for (const item of urgentItems) {
          next.add(getWorkAlertKey('meta', item.client, item.phase));
        }
        return next;
      });
      setPopups((prev) => prev.filter((p) => !p.key.startsWith('meta:')));
      showToast('Meta Ad alerts cleared.');
    },
    [showToast]
  );

  const handleTransferToWork = useCallback(
    (
      target: WorkSectionTarget,
      source: {
        name: string;
        phone: string;
        bio: string;
        scheduledIso: string;
        keywords: string[];
      }
    ) => {
      const prefill = buildWorkPrefillFromDetails(target, source);
      setWorkPrefill({ target, data: prefill });
      setMobileDetailOpen(false);
      setActiveSection(target);
    },
    []
  );

  const handleClearWorkPrefill = useCallback(() => {
    setWorkPrefill(null);
  }, []);

  const handleInspectDashboardDeal = useCallback(
    (target: WorkSectionTarget, clientId: string) => {
      setActiveSection(target);
      if (target === 'Website Development') {
        setInspectWebsiteClientId(clientId);
      } else if (target === 'Management Development') {
        setInspectManagementClientId(clientId);
      } else {
        setInspectMetaAdClientId(clientId);
      }
    },
    []
  );

  const handleLocateDashboardDeal = useCallback(
    (
      target: WorkSectionTarget,
      clientId: string,
      accent: 'amber' | 'blue'
    ) => {
      setLocateWorkClient({
        target,
        id: clientId,
        nonce: Date.now(),
        accent,
      });
      setMobileSidebarOpen(false);
      setActiveSection(target);
    },
    []
  );

  const handleClearLocateWorkClient = useCallback(() => {
    setLocateWorkClient(null);
  }, []);

  const handleSignOut = async () => {
    if (user) {
      clearLoginSessionMarker(user.uid);
    }
    setAuthDeniedMessage(null);
    await signOut(auth);
  };

  if (!authReady || (user && workspaceAccess === 'checking')) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <div className="space-y-3 text-center">
          <div className="w-8 h-8 border-2 border-slate-200 border-t-blue-600 rounded-full animate-spin mx-auto" />
          <p className="text-xs text-slate-500">
            {user ? 'Verifying workspace access...' : 'Loading workspace...'}
          </p>
        </div>
      </div>
    );
  }

  if (!user || workspaceAccess !== 'allowed') {
    return (
      <AuthGate
        deniedMessage={authDeniedMessage}
        onClearDeniedMessage={() => setAuthDeniedMessage(null)}
      />
    );
  }

  const hasUnsavedDraft = isEditingDetail || isDraftingNewClient;

  return (
    <div className="min-h-screen bg-white text-slate-900 flex">
      <Sidebar
        user={user}
        isAdmin={isAdmin}
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        totalClients={clients.length}
        overdueCount={overdueClients.length}
        keywordIndex={keywordIndex}
        activeKeyword={activeKeyword}
        hasUnsavedDraft={hasUnsavedDraft}
        onSelectKeyword={setActiveKeyword}
        onDetailsIconSave={handleDetailsIconSave}
        onSignOut={handleSignOut}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
      />

      {isAdmin && activeSection === 'admin-panel' ? (
        <AdminPanelView
          user={user}
          onOpenMobileMenu={() => setMobileSidebarOpen(true)}
          onShowToast={showToast}
        />
      ) : activeSection === 'dashboard' ? (
        <DashboardView
          metaAdClients={metaAdClients}
          websiteClients={websiteClients}
          managementClients={managementClients}
          loading={
            loadingMetaAdClients ||
            loadingWebsiteClients ||
            loadingManagementClients
          }
          nowMs={nowMs}
          onOpenMobileMenu={() => setMobileSidebarOpen(true)}
          onNavigateService={(target) => setActiveSection(target)}
          onInspectDeal={handleInspectDashboardDeal}
          onLocateDeal={handleLocateDashboardDeal}
        />
      ) : activeSection === 'smartest-agent' ? (
        <SmartestAgentView
          user={user}
          indexedRecordsCount={
            clients.length +
            websiteClients.length +
            managementClients.length +
            metaAdClients.length
          }
          onSyncIndexNow={handleSyncCompanyIndexNow}
          onOpenWorkspaceMenu={() => setMobileSidebarOpen(true)}
          onShowToast={showToast}
        />
      ) : activeSection === 'Website Development' ? (
        <WebsiteDevelopmentView
          key="website-dev"
          sectionTitle="Website Development"
          alertPrefix="web"
          clients={websiteClients}
          loading={loadingWebsiteClients}
          nowMs={nowMs}
          dismissedAlertKeys={dismissedAlertKeys}
          inspectClientId={inspectWebsiteClientId}
          onClearInspectClient={() => setInspectWebsiteClientId(null)}
          onDismissSingleAlert={handleDismissWebsiteSingleAlert}
          onClearAllAlerts={handleClearWebsiteAlerts}
          onOpenMobileMenu={() => setMobileSidebarOpen(true)}
          onCreate={handleCreateWebsiteClient}
          onUpdate={handleUpdateWebsiteClient}
          onChangeDealStatus={handleChangeWebsiteDealStatus}
          onDelete={handleDeleteWebsiteClient}
          prefillDraft={
            workPrefill?.target === 'Website Development'
              ? workPrefill.data
              : null
          }
          onClearPrefillDraft={handleClearWorkPrefill}
          locateClient={
            locateWorkClient?.target === 'Website Development'
              ? {
                  id: locateWorkClient.id,
                  nonce: locateWorkClient.nonce,
                  accent: locateWorkClient.accent,
                }
              : null
          }
          onClearLocateClient={handleClearLocateWorkClient}
        />
      ) : activeSection === 'Management Development' ? (
        <WebsiteDevelopmentView
          key="management-dev"
          sectionTitle="Management Development"
          alertPrefix="mgmt"
          clients={managementClients}
          loading={loadingManagementClients}
          nowMs={nowMs}
          dismissedAlertKeys={dismissedAlertKeys}
          inspectClientId={inspectManagementClientId}
          onClearInspectClient={() => setInspectManagementClientId(null)}
          onDismissSingleAlert={handleDismissManagementSingleAlert}
          onClearAllAlerts={handleClearManagementAlerts}
          onOpenMobileMenu={() => setMobileSidebarOpen(true)}
          onCreate={handleCreateManagementClient}
          onUpdate={handleUpdateManagementClient}
          onChangeDealStatus={handleChangeManagementDealStatus}
          onDelete={handleDeleteManagementClient}
          prefillDraft={
            workPrefill?.target === 'Management Development'
              ? workPrefill.data
              : null
          }
          onClearPrefillDraft={handleClearWorkPrefill}
          locateClient={
            locateWorkClient?.target === 'Management Development'
              ? {
                  id: locateWorkClient.id,
                  nonce: locateWorkClient.nonce,
                  accent: locateWorkClient.accent,
                }
              : null
          }
          onClearLocateClient={handleClearLocateWorkClient}
        />
      ) : activeSection === 'Meta Ad Development' ? (
        <WebsiteDevelopmentView
          key="meta-ad-dev"
          sectionTitle="Meta Ad Development"
          alertPrefix="meta"
          timingMode="customAd"
          clients={metaAdClients}
          loading={loadingMetaAdClients}
          nowMs={nowMs}
          dismissedAlertKeys={dismissedAlertKeys}
          inspectClientId={inspectMetaAdClientId}
          onClearInspectClient={() => setInspectMetaAdClientId(null)}
          onDismissSingleAlert={handleDismissMetaAdSingleAlert}
          onClearAllAlerts={handleClearMetaAdAlerts}
          onOpenMobileMenu={() => setMobileSidebarOpen(true)}
          onCreate={handleCreateMetaAdClient}
          onUpdate={handleUpdateMetaAdClient}
          onChangeDealStatus={handleChangeMetaAdDealStatus}
          onDelete={handleDeleteMetaAdClient}
          prefillDraft={
            workPrefill?.target === 'Meta Ad Development'
              ? workPrefill.data
              : null
          }
          onClearPrefillDraft={handleClearWorkPrefill}
          locateClient={
            locateWorkClient?.target === 'Meta Ad Development'
              ? {
                  id: locateWorkClient.id,
                  nonce: locateWorkClient.nonce,
                  accent: locateWorkClient.accent,
                }
              : null
          }
          onClearLocateClient={handleClearLocateWorkClient}
        />
      ) : (
        <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-4 sm:px-8 py-3.5">
          <div className="max-w-6xl mx-auto flex items-center justify-between gap-3 sm:gap-4">
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setMobileSidebarOpen(true)}
                className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
                aria-label="Open menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="hidden sm:block">
                <h1 className="text-base font-bold text-slate-900 tracking-tight whitespace-nowrap">
                  Details
                </h1>
              </div>
            </div>

            <SmartSearchBar
              clients={clients}
              query={searchQuery}
              onQueryChange={setSearchQuery}
              activeKeyword={activeKeyword}
              onSelectKeyword={setActiveKeyword}
              onSelectClient={(clientId) => {
                setSelectedClientId(clientId);
                setMobileDetailOpen(true);
              }}
            />

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setIsAddModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>Add Client</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const next = !chimeEnabled;
                  setChimeEnabled(next);
                  if (next) {
                    playNotificationChime('warning');
                    showToast('Alert chime enabled.');
                  } else {
                    showToast('Alert chime muted.');
                  }
                }}
                title={
                  chimeEnabled ? 'Mute alert chime' : 'Enable alert chime'
                }
                aria-label={
                  chimeEnabled ? 'Mute alert chime' : 'Enable alert chime'
                }
                className={`p-2 rounded-xl border transition-colors cursor-pointer ${
                  chimeEnabled
                    ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    : 'border-slate-200 bg-slate-50 text-slate-400 hover:text-slate-700'
                }`}
              >
                {chimeEnabled ? (
                  <Volume2 className="w-4 h-4" />
                ) : (
                  <VolumeX className="w-4 h-4" />
                )}
              </button>

              <NotificationBellMenu
                overdueClients={visibleOverdueAlerts}
                warningClients={visibleWarningAlerts}
                upcomingClients={upcomingClients}
                nowMs={nowMs}
                browserPermission={browserPermission}
                onRequestBrowserPermission={handleRequestBrowserPermission}
                onInspectClient={(clientId) => {
                  setSelectedClientId(clientId);
                  setMobileDetailOpen(true);
                }}
                onDismissSingle={handleDismissSingleAlert}
                onClearAll={handleClearAllAlerts}
              />
            </div>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-8 py-6">
          <div className="max-w-6xl mx-auto space-y-5">
            {syncError && (
              <div
                role="alert"
                className="p-4 rounded-xl border border-red-200 bg-red-50 text-xs text-red-700"
              >
                Sync issue: {syncError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span className="font-medium text-slate-800">
                  {orderedClients.length}{' '}
                  {orderedClients.length === 1 ? 'member' : 'members'}
                </span>
              </div>

              {(searchQuery || activeKeyword) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setActiveKeyword(null);
                  }}
                  className="text-xs font-medium text-blue-600 hover:text-blue-700 cursor-pointer"
                >
                  Clear filters
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <section
                aria-label="Saved members list"
                className="lg:col-span-7 space-y-2.5"
              >
                {loadingClients ? (
                  <div className="space-y-2.5">
                    {[1, 2, 3].map((n) => (
                      <div
                        key={n}
                        className="rounded-xl border border-slate-200 bg-white px-4 py-3.5 flex items-center justify-between animate-pulse"
                      >
                        <div className="space-y-2">
                          <div className="h-4 w-36 bg-slate-100 rounded" />
                          <div className="h-3 w-28 bg-slate-100 rounded" />
                        </div>
                        <div className="space-y-2 text-right">
                          <div className="h-3.5 w-16 bg-slate-100 rounded ml-auto" />
                          <div className="h-3 w-12 bg-slate-100 rounded ml-auto" />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : clients.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/40 p-10 text-center space-y-3">
                    <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 flex items-center justify-center mx-auto text-blue-600">
                      <Sparkles className="w-5 h-5" />
                    </div>
                    <h2 className="text-base font-semibold text-slate-900">
                      No clients saved yet
                    </h2>
                    <p className="text-sm text-slate-500 max-w-sm mx-auto leading-relaxed">
                      Add your first client with their name, bio, number, schedule, and searchable keywords.
                    </p>
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => setIsAddModalOpen(true)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Add First Client</span>
                      </button>
                    </div>
                  </div>
                ) : orderedClients.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-white p-8 text-center space-y-2.5">
                    <h2 className="text-sm font-semibold text-slate-900">
                      No matching clients or keywords
                    </h2>
                    <p className="text-xs text-slate-500">
                      Try a different letter, keyword, name, or number.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setActiveKeyword(null);
                      }}
                      className="px-3.5 py-1.5 text-xs font-medium text-blue-600 bg-blue-50 hover:bg-blue-100 rounded-lg cursor-pointer"
                    >
                      Show all members
                    </button>
                  </div>
                ) : (
                  orderedClients.map((item) => (
                    <ClientCard
                      key={item.client.id}
                      item={item}
                      overdueRank={overdueRankMap.get(item.client.id) ?? null}
                      nowMs={nowMs}
                      selected={item.client.id === selectedClientId}
                      searchQuery={searchQuery}
                      onSelect={() => {
                        setSelectedClientId(item.client.id);
                        setMobileDetailOpen(true);
                      }}
                      onDelete={handleDeleteClient}
                    />
                  ))
                )}
              </section>

              <aside className="hidden lg:block lg:col-span-5 sticky top-24">
                <SideDetailPanel
                  client={selectedClient}
                  nowMs={nowMs}
                  existingKeywords={existingKeywordNames}
                  saveSignal={saveSignal}
                  onEditingChange={setIsEditingDetail}
                  onSaveClient={handleUpdateClient}
                  onDeleteClient={handleDeleteClient}
                  onKeywordClick={(kw) => setActiveKeyword(kw)}
                  onTransferToWork={handleTransferToWork}
                />
              </aside>
            </div>
          </div>
        </main>
        </div>
      )}

      {mobileDetailOpen && selectedClient && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex justify-end bg-slate-900/25 backdrop-blur-[1px]"
          onClick={() => setMobileDetailOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white h-full overflow-y-auto p-4"
          >
            <SideDetailPanel
              client={selectedClient}
              nowMs={nowMs}
              existingKeywords={existingKeywordNames}
              saveSignal={saveSignal}
              onEditingChange={setIsEditingDetail}
              onSaveClient={handleUpdateClient}
              onDeleteClient={handleDeleteClient}
              onKeywordClick={(kw) => {
                setActiveKeyword(kw);
                setMobileDetailOpen(false);
              }}
              onTransferToWork={handleTransferToWork}
              onCloseMobile={() => setMobileDetailOpen(false)}
            />
          </div>
        </div>
      )}

      <AddClientModal
        open={isAddModalOpen}
        existingKeywords={existingKeywordNames}
        saveSignal={saveSignal}
        onDraftActiveChange={setIsDraftingNewClient}
        onClose={() => setIsAddModalOpen(false)}
        onCreate={handleCreateClient}
      />

      <PopupAlertStack
        popups={popups}
        onInspectClient={(clientId, popupKey) => {
          const matchingPopup =
            (popupKey
              ? popups.find((p) => p.key === popupKey)
              : undefined) ?? popups.find((p) => p.clientId === clientId);
          if (matchingPopup?.key.startsWith('web:')) {
            setActiveSection('Website Development');
            setInspectWebsiteClientId(clientId);
          } else if (matchingPopup?.key.startsWith('mgmt:')) {
            setActiveSection('Management Development');
            setInspectManagementClientId(clientId);
          } else if (matchingPopup?.key.startsWith('meta:')) {
            setActiveSection('Meta Ad Development');
            setInspectMetaAdClientId(clientId);
          } else {
            setActiveSection('details');
            setSelectedClientId(clientId);
            setMobileDetailOpen(true);
          }
        }}
        onDismissPopup={(key) => {
          const targetPopup = popups.find((p) => p.key === key);
          setPopups((prev) => prev.filter((p) => p.key !== key));
          if (targetPopup) {
            if (
              targetPopup.key.startsWith('web:') ||
              targetPopup.key.startsWith('mgmt:') ||
              targetPopup.key.startsWith('meta:')
            ) {
              setDismissedAlertKeys((prev) => {
                const next = new Set(prev);
                next.add(targetPopup.key);
                return next;
              });
            } else {
              const clientObj = clients.find(
                (c) => c.id === targetPopup.clientId
              );
              if (clientObj) {
                const phase =
                  targetPopup.milestone === 'due' ? 'overdue' : 'warning';
                setDismissedAlertKeys((prev) => {
                  const next = new Set(prev);
                  next.add(getAlertKey(clientObj, phase));
                  return next;
                });
              }
            }
          }
        }}
      />

      {toastMessage && popups.length === 0 && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-medium shadow-lg"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
