import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Bell,
  Check,
  CheckCheck,
  CheckCircle2,
  Circle,
  Clock,
  Edit3,
  Menu,
  Minus,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  getWorkDealStatus,
  WEBSITE_CLIENT_LIMITS,
  type WebsiteClientFormValues,
  type WebsiteClientRecord,
  type WorkClientPrefill,
  type WorkDealStatus,
} from '../types/client';
import {
  formatINR,
  formatMetaAdTiming,
  formatThreeDayTiming,
  getIstDateAndTimeParts,
  isoToIstDateTimeInputs,
  istDateTimeToIso,
  ONE_DAY_MS,
} from '../utils/istTime';
import { scoreFieldMatch } from '../utils/smartSearch';

type DealCategoryFilter = 'all' | WorkDealStatus;

export type WorkAlertPhase = 'expired' | 'five_hour' | `daily:${number}`;

export function getWorkAlertKey(
  prefix: 'web' | 'mgmt' | 'meta',
  client: WebsiteClientRecord,
  phase: WorkAlertPhase
): string {
  return `${prefix}:${client.id}:${client.createdAtMs}:${phase}`;
}

export function getWebsiteAlertKey(
  client: WebsiteClientRecord,
  phase: 'expired' | 'five_hour'
): string {
  return getWorkAlertKey('web', client, phase);
}

interface UnifiedWorkTiming {
  createdStr: string;
  finalDateStr: string;
  finalDateFullStr: string;
  finalizedAtStr: string | null;
  elapsedStr: string;
  remainingStr: string;
  remainingMs: number;
  isFinalized: boolean;
  isExpiringSoon: boolean;
  isPastDeadline: boolean;
  isDailyCheckDue: boolean;
  isUrgent: boolean;
  totalDays: number;
  currentDayNumber: number;
  alertPhase: WorkAlertPhase | null;
}

interface WebsiteDevelopmentViewProps {
  sectionTitle?:
    | 'Website Development'
    | 'Management Development'
    | 'Meta Ad Development';
  alertPrefix?: 'web' | 'mgmt' | 'meta';
  timingMode?: 'fixed3d' | 'customAd';
  clients: WebsiteClientRecord[];
  loading: boolean;
  nowMs: number;
  dismissedAlertKeys: Set<string>;
  inspectClientId: string | null;
  onClearInspectClient: () => void;
  onDismissSingleAlert: (
    client: WebsiteClientRecord,
    phase: WorkAlertPhase
  ) => void;
  onClearAllAlerts: (
    urgentItems: Array<{
      client: WebsiteClientRecord;
      phase: WorkAlertPhase;
    }>
  ) => void;
  onOpenMobileMenu: () => void;
  onCreate: (values: WebsiteClientFormValues) => Promise<void>;
  onUpdate: (
    clientId: string,
    values: WebsiteClientFormValues,
    existingClient: WebsiteClientRecord
  ) => Promise<void>;
  onChangeDealStatus: (
    clientId: string,
    nextStatus: WorkDealStatus
  ) => Promise<void>;
  onDelete: (clientId: string) => Promise<void>;
  prefillDraft?: WorkClientPrefill | null;
  onClearPrefillDraft?: () => void;
  locateClient?: { id: string; nonce: number; accent?: 'amber' | 'blue' } | null;
  onClearLocateClient?: () => void;
}

export function WebsiteDevelopmentView({
  sectionTitle = 'Website Development',
  alertPrefix = 'web',
  timingMode = 'fixed3d',
  clients,
  loading,
  nowMs,
  dismissedAlertKeys,
  inspectClientId,
  onClearInspectClient,
  onDismissSingleAlert,
  onClearAllAlerts,
  onOpenMobileMenu,
  onCreate,
  onUpdate,
  onChangeDealStatus,
  onDelete,
  prefillDraft,
  onClearPrefillDraft,
  locateClient,
  onClearLocateClient,
}: WebsiteDevelopmentViewProps) {
  const isCustomAd = timingMode === 'customAd';

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] =
    useState<DealCategoryFilter>('all');
  const [bellOpen, setBellOpen] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Map<string, HTMLElement>>(new Map());
  const [highlightedClientId, setHighlightedClientId] = useState<string | null>(
    null
  );
  const [highlightAccent, setHighlightAccent] = useState<'amber' | 'blue'>(
    'amber'
  );
  const [highlightRunKey, setHighlightRunKey] = useState(0);
  const lastLocateNonceRef = useRef<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingClient, setEditingClient] =
    useState<WebsiteClientRecord | null>(null);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [gmail, setGmail] = useState('');
  const [bio, setBio] = useState('');
  const [priceInput, setPriceInput] = useState(
    String(WEBSITE_CLIENT_LIMITS.PRICE_DEFAULT)
  );
  const [adDaysInput, setAdDaysInput] = useState(
    String(WEBSITE_CLIENT_LIMITS.AD_DURATION_DEFAULT)
  );
  const [adEndDate, setAdEndDate] = useState(
    () =>
      getIstDateAndTimeParts(
        new Date(Date.now() + WEBSITE_CLIENT_LIMITS.AD_DURATION_DEFAULT * ONE_DAY_MS)
      ).date
  );
  const [adEndTime, setAdEndTime] = useState(
    () =>
      getIstDateAndTimeParts(
        new Date(Date.now() + WEBSITE_CLIENT_LIMITS.AD_DURATION_DEFAULT * ONE_DAY_MS)
      ).time
  );
  const [dealStatus, setDealStatus] = useState<WorkDealStatus>('not_final');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) {
        setBellOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const syncEndDateTimeFromDays = (daysCount: number, baseMs: number) => {
    const clampedDays = Math.max(
      WEBSITE_CLIENT_LIMITS.AD_DURATION_MIN,
      Math.min(WEBSITE_CLIENT_LIMITS.AD_DURATION_MAX, Math.round(daysCount))
    );
    const parts = getIstDateAndTimeParts(
      new Date(baseMs + clampedDays * ONE_DAY_MS)
    );
    setAdEndDate(parts.date);
    setAdEndTime(parts.time);
  };

  const openAddModal = () => {
    setEditingClient(null);
    setName('');
    setPhone('');
    setGmail('');
    setBio('');
    setPriceInput(String(WEBSITE_CLIENT_LIMITS.PRICE_DEFAULT));
    const defaultDays = WEBSITE_CLIENT_LIMITS.AD_DURATION_DEFAULT;
    setAdDaysInput(String(defaultDays));
    syncEndDateTimeFromDays(defaultDays, Date.now());
    setDealStatus('not_final');
    setErrorMsg(null);
    setModalOpen(true);
  };

  const openEditModal = (client: WebsiteClientRecord) => {
    setEditingClient(client);
    setName(client.name);
    setPhone(client.phone);
    setGmail(client.gmail);
    setBio(client.bio);
    setPriceInput(String(client.price ?? 0));
    const days = client.adDurationDays ?? WEBSITE_CLIENT_LIMITS.AD_DURATION_DEFAULT;
    setAdDaysInput(String(days));
    if (client.adEndsAtMs && Number.isFinite(client.adEndsAtMs)) {
      const parts = isoToIstDateTimeInputs(
        new Date(client.adEndsAtMs).toISOString()
      );
      setAdEndDate(parts.date);
      setAdEndTime(parts.time);
    } else {
      syncEndDateTimeFromDays(days, client.createdAtMs);
    }
    setDealStatus(getWorkDealStatus(client));
    setErrorMsg(null);
    setModalOpen(true);
  };

  // Support opening edit modal directly from popup / notification click
  useEffect(() => {
    if (!inspectClientId) return;
    const match = clients.find((c) => c.id === inspectClientId);
    if (match) {
      openEditModal(match);
    }
    onClearInspectClient();
  }, [inspectClientId, clients, onClearInspectClient]);

  const lastPrefillNonceRef = useRef<number | null>(null);

  // Support opening Add Client modal prefilled when redirected from Details
  useEffect(() => {
    if (!prefillDraft) return;
    if (lastPrefillNonceRef.current === prefillDraft.nonce) return;
    lastPrefillNonceRef.current = prefillDraft.nonce;

    setEditingClient(null);
    setName(prefillDraft.name);
    setPhone(prefillDraft.phone);
    setGmail(prefillDraft.gmail);
    setBio(prefillDraft.bio);
    setPriceInput(
      String(prefillDraft.price ?? WEBSITE_CLIENT_LIMITS.PRICE_DEFAULT)
    );

    const now = Date.now();
    if (
      typeof prefillDraft.adEndsAtMs === 'number' &&
      Number.isFinite(prefillDraft.adEndsAtMs) &&
      prefillDraft.adEndsAtMs > now
    ) {
      const parts = isoToIstDateTimeInputs(
        new Date(prefillDraft.adEndsAtMs).toISOString()
      );
      setAdEndDate(parts.date);
      setAdEndTime(parts.time);
      const days =
        prefillDraft.adDurationDays ??
        Math.max(
          WEBSITE_CLIENT_LIMITS.AD_DURATION_MIN,
          Math.min(
            WEBSITE_CLIENT_LIMITS.AD_DURATION_MAX,
            Math.round((prefillDraft.adEndsAtMs - now) / ONE_DAY_MS)
          )
        );
      setAdDaysInput(String(days));
    } else {
      const defaultDays =
        prefillDraft.adDurationDays ??
        WEBSITE_CLIENT_LIMITS.AD_DURATION_DEFAULT;
      setAdDaysInput(String(defaultDays));
      syncEndDateTimeFromDays(defaultDays, now);
    }

    setDealStatus('not_final');
    setErrorMsg(null);
    setModalOpen(true);
    onClearPrefillDraft?.();
  }, [prefillDraft, onClearPrefillDraft]);

  // Support scrolling directly to a client and highlighting it with motion graphics
  useEffect(() => {
    if (!locateClient) return;
    if (lastLocateNonceRef.current === locateClient.nonce) return;
    lastLocateNonceRef.current = locateClient.nonce;

    setSearchQuery('');
    setCategoryFilter('all');
    setHighlightAccent(locateClient.accent ?? 'amber');
    setHighlightedClientId(locateClient.id);
    setHighlightRunKey((prev) => prev + 1);
    onClearLocateClient?.();

    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedClientId(null);
      highlightTimerRef.current = null;
    }, 3800);
  }, [locateClient, onClearLocateClient]);

  useEffect(() => {
    if (!highlightedClientId || loading) return;
    const scrollTimer = window.setTimeout(() => {
      const targetEl = cardRefs.current.get(highlightedClientId);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 90);
    return () => window.clearTimeout(scrollTimer);
  }, [highlightedClientId, highlightRunKey, loading, clients.length]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const parsedPrice = useMemo(() => {
    const trimmed = priceInput.trim();
    if (!trimmed) return 0;
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 0) return NaN;
    return Math.min(WEBSITE_CLIENT_LIMITS.PRICE_MAX, Math.round(num * 100) / 100);
  }, [priceInput]);

  const parsedAdDays = useMemo(() => {
    const trimmed = adDaysInput.trim();
    if (!trimmed) return NaN;
    const num = Number(trimmed);
    if (
      !Number.isFinite(num) ||
      num < WEBSITE_CLIENT_LIMITS.AD_DURATION_MIN ||
      num > WEBSITE_CLIENT_LIMITS.AD_DURATION_MAX
    ) {
      return NaN;
    }
    return Math.round(num);
  }, [adDaysInput]);

  const adjustPrice = (delta: number) => {
    const current = Number(priceInput.trim());
    const base = Number.isFinite(current) && current >= 0 ? current : 0;
    const next = Math.max(
      0,
      Math.min(WEBSITE_CLIENT_LIMITS.PRICE_MAX, base + delta)
    );
    setPriceInput(String(next));
  };

  const handleSelectPresetDays = (days: number) => {
    setAdDaysInput(String(days));
    const baseMs = editingClient ? editingClient.createdAtMs : Date.now();
    syncEndDateTimeFromDays(days, baseMs);
  };

  const handleDaysInputChange = (val: string) => {
    setAdDaysInput(val);
    const num = Number(val.trim());
    if (
      Number.isFinite(num) &&
      num >= WEBSITE_CLIENT_LIMITS.AD_DURATION_MIN &&
      num <= WEBSITE_CLIENT_LIMITS.AD_DURATION_MAX
    ) {
      const baseMs = editingClient ? editingClient.createdAtMs : Date.now();
      syncEndDateTimeFromDays(num, baseMs);
    }
  };

  const handleManualEndDateTimeChange = (nextDate: string, nextTime: string) => {
    setAdEndDate(nextDate);
    setAdEndTime(nextTime);
    if (!nextDate) return;
    const iso = istDateTimeToIso(nextDate, nextTime || '18:00');
    const targetMs = new Date(iso).getTime();
    const baseMs = editingClient ? editingClient.createdAtMs : Date.now();
    if (Number.isFinite(targetMs)) {
      const computedDays = Math.max(
        WEBSITE_CLIENT_LIMITS.AD_DURATION_MIN,
        Math.min(
          WEBSITE_CLIENT_LIMITS.AD_DURATION_MAX,
          Math.max(1, Math.round((targetMs - baseMs) / ONE_DAY_MS))
        )
      );
      setAdDaysInput(String(computedDays));
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (Number.isNaN(parsedPrice)) {
      setErrorMsg('Please enter a valid non-negative price.');
      return;
    }
    if (isCustomAd && (Number.isNaN(parsedAdDays) || !adEndDate.trim())) {
      setErrorMsg(
        'Please choose valid run days (1–365) and a valid end date & time.'
      );
      return;
    }
    const hasAnyField =
      Boolean(name.trim()) ||
      Boolean(phone.trim()) ||
      Boolean(gmail.trim()) ||
      Boolean(bio.trim()) ||
      parsedPrice > 0;
    if (!hasAnyField) {
      setErrorMsg(
        'Please enter at least one detail (name, number, Gmail, bio, or pricing).'
      );
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const payload: WebsiteClientFormValues = {
        name,
        phone,
        gmail,
        bio,
        price: parsedPrice,
        dealFinal: dealStatus !== 'not_final',
        paymentPending: dealStatus === 'final_unpaid',
        ...(isCustomAd
          ? {
              adDurationDays: parsedAdDays,
              adEndsAt: istDateTimeToIso(adEndDate, adEndTime || '18:00'),
            }
          : {}),
      };
      if (editingClient) {
        await onUpdate(editingClient.id, payload, editingClient);
      } else {
        await onCreate(payload);
      }
      setModalOpen(false);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to save client.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (clientId: string) => {
    setDeletingId(clientId);
    try {
      await onDelete(clientId);
    } finally {
      setDeletingId(null);
      setConfirmDeleteId(null);
    }
  };

  const handleStatusChange = async (
    client: WebsiteClientRecord,
    nextStatus: WorkDealStatus
  ) => {
    if (getWorkDealStatus(client) === nextStatus) return;
    setTogglingId(client.id);
    try {
      await onChangeDealStatus(client.id, nextStatus);
    } finally {
      setTogglingId(null);
    }
  };

  const computeTiming = (
    client: WebsiteClientRecord,
    respectFinalized: boolean
  ): UnifiedWorkTiming => {
    const finalizedMs =
      respectFinalized && client.dealFinal ? client.dealFinalizedAtMs : null;

    if (isCustomAd) {
      const t = formatMetaAdTiming(
        client.createdAtMs,
        client.adEndsAtMs,
        client.adDurationDays,
        nowMs,
        finalizedMs
      );
      return {
        createdStr: t.createdStr,
        finalDateStr: t.finalDateStr,
        finalDateFullStr: t.finalDateFullStr,
        finalizedAtStr: t.finalizedAtStr,
        elapsedStr: t.elapsedStr,
        remainingStr: t.remainingStr,
        remainingMs: t.remainingMs,
        isFinalized: t.isFinalized,
        isExpiringSoon: t.isExpiringSoon,
        isPastDeadline: t.isPastDeadline,
        isDailyCheckDue: t.isDailyCheckDue,
        isUrgent: t.isUrgent,
        totalDays: t.totalDays,
        currentDayNumber: t.currentDayNumber,
        alertPhase: t.alertPhase,
      };
    }

    const t = formatThreeDayTiming(client.createdAtMs, nowMs, finalizedMs);
    return {
      createdStr: t.createdStr,
      finalDateStr: t.finalDateStr,
      finalDateFullStr: t.finalDateFullStr,
      finalizedAtStr: t.finalizedAtStr,
      elapsedStr: t.elapsedStr,
      remainingStr: t.remainingStr,
      remainingMs: t.remainingMs,
      isFinalized: t.isFinalized,
      isExpiringSoon: t.isExpiringSoon,
      isPastDeadline: t.isPastThreeDays,
      isDailyCheckDue: false,
      isUrgent: t.isUrgent,
      totalDays: 3,
      currentDayNumber: 1,
      alertPhase: t.isPastThreeDays
        ? 'expired'
        : t.isExpiringSoon
          ? 'five_hour'
          : null,
    };
  };

  // Urgent clients: expired, <=5h remaining, or (for Meta Ad) un-cleared 24h daily check-in
  const urgentItemsAll = useMemo(() => {
    const list: Array<{
      client: WebsiteClientRecord;
      phase: WorkAlertPhase;
      timing: UnifiedWorkTiming;
    }> = [];

    for (const client of clients) {
      if (client.dealFinal) continue;
      const timing = computeTiming(client, false);
      if (timing.alertPhase) {
        list.push({ client, phase: timing.alertPhase, timing });
      }
    }

    // Expired/5h alerts first, then daily check-ins ordered by least remaining time
    list.sort((a, b) => a.timing.remainingMs - b.timing.remainingMs);
    return list;
  }, [clients, nowMs, isCustomAd]);

  const visibleUrgentAlerts = useMemo(
    () =>
      urgentItemsAll.filter(
        (item) =>
          !dismissedAlertKeys.has(
            getWorkAlertKey(alertPrefix, item.client, item.phase)
          )
      ),
    [urgentItemsAll, dismissedAlertKeys, alertPrefix]
  );

  const visibleUrgentClientIds = useMemo(
    () => new Set(visibleUrgentAlerts.map((u) => u.client.id)),
    [visibleUrgentAlerts]
  );

  const pricingSummary = useMemo(() => {
    let paidFinalCount = 0;
    let paymentPendingCount = 0;
    let notFinalCount = 0;
    for (const c of clients) {
      const st = getWorkDealStatus(c);
      if (st === 'final_paid') paidFinalCount += 1;
      else if (st === 'final_unpaid') paymentPendingCount += 1;
      else notFinalCount += 1;
    }
    return {
      paidFinalCount,
      paymentPendingCount,
      notFinalCount,
    };
  }, [clients]);

  // Filter by category + keyword/date/deal-category search.
  // Order: Active urgent / un-cleared daily alerts at top, then Recent -> Oldest.
  const filteredClients = useMemo(() => {
    const q = searchQuery.trim();
    const qLower = q.toLowerCase();

    const list = clients.filter((client) => {
      const status = getWorkDealStatus(client);
      if (categoryFilter !== 'all' && status !== categoryFilter) return false;

      if (!q) return true;

      const timing = computeTiming(client, true);
      const categoryKeywords =
        status === 'final_paid'
          ? 'deal final paid profit finalized completed'
          : status === 'final_unpaid'
            ? 'deal final payment pending unpaid payment not final pending payment'
            : 'deal not final in progress not final';
      const durationKeywords = isCustomAd
        ? `${timing.totalDays} day ${timing.totalDays} days ${timing.totalDays}d day ${timing.currentDayNumber}`
        : '';

      const searchableText = [
        client.name,
        client.phone,
        client.gmail,
        client.bio,
        timing.createdStr,
        timing.finalDateStr,
        timing.finalDateFullStr,
        categoryKeywords,
        durationKeywords,
      ].join(' ');

      if (searchableText.toLowerCase().includes(qLower)) return true;

      const tokens = q.split(/\s+/).filter(Boolean);
      return tokens.every(
        (tok) =>
          scoreFieldMatch(client.name, tok) > 0 ||
          scoreFieldMatch(client.phone, tok) > 0 ||
          scoreFieldMatch(client.gmail, tok) > 0 ||
          scoreFieldMatch(client.bio, tok) > 0 ||
          scoreFieldMatch(timing.createdStr, tok) > 0 ||
          scoreFieldMatch(timing.finalDateStr, tok) > 0 ||
          scoreFieldMatch(categoryKeywords, tok) > 0 ||
          (durationKeywords ? scoreFieldMatch(durationKeywords, tok) > 0 : false)
      );
    });

    const urgentList: Array<{
      client: WebsiteClientRecord;
      remainingMs: number;
    }> = [];
    const regularList: WebsiteClientRecord[] = [];

    for (const client of list) {
      if (!client.dealFinal) {
        const timing = computeTiming(client, false);
        const isDeadlineUrgent = timing.isPastDeadline || timing.isExpiringSoon;
        const isUnClearedAlert = visibleUrgentClientIds.has(client.id);
        if (isDeadlineUrgent || isUnClearedAlert) {
          urgentList.push({ client, remainingMs: timing.remainingMs });
          continue;
        }
      }
      regularList.push(client);
    }

    urgentList.sort((a, b) => a.remainingMs - b.remainingMs);
    regularList.sort((a, b) => b.createdAtMs - a.createdAtMs);

    return [...urgentList.map((u) => u.client), ...regularList];
  }, [
    clients,
    categoryFilter,
    searchQuery,
    nowMs,
    isCustomAd,
    visibleUrgentClientIds,
  ]);

  const editingTiming = editingClient
    ? computeTiming(editingClient, true)
    : null;

  const hasExpiredAlert = visibleUrgentAlerts.some(
    (item) => item.phase === 'expired'
  );

  return (
    <div className="flex-1 min-w-0 flex flex-col">
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-4 sm:px-8 py-3.5">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onOpenMobileMenu}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-base font-bold text-slate-900 tracking-tight whitespace-nowrap">
              {sectionTitle}
            </h1>
          </div>

          <div className="flex-1 min-w-[200px] max-w-md flex items-center gap-2 px-3 py-2 bg-white border border-slate-200 rounded-xl focus-within:border-blue-600 focus-within:ring-2 focus-within:ring-blue-600/10">
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, date (14/11/2026), Deal Final..."
              aria-label={`Search ${sectionTitle} clients`}
              className="w-full text-sm text-slate-900 placeholder:text-slate-400 bg-transparent focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Add Client</span>
            </button>

            <div ref={bellRef} className="relative">
              <button
                type="button"
                onClick={() => setBellOpen((prev) => !prev)}
                aria-label={`${sectionTitle} notifications`}
                aria-expanded={bellOpen}
                title={
                  isCustomAd
                    ? 'Daily check-in & expiry notifications'
                    : '5-hour deadline notifications'
                }
                className={`relative p-2 rounded-xl border transition-colors cursor-pointer ${
                  bellOpen
                    ? 'border-blue-600 bg-blue-50 text-blue-700'
                    : hasExpiredAlert
                      ? 'border-red-200 bg-red-50/70 text-red-700 hover:bg-red-100/70'
                      : visibleUrgentAlerts.length > 0
                        ? 'border-amber-200 bg-amber-50/70 text-amber-700 hover:bg-amber-100/70'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Bell className="w-4 h-4" />
                {visibleUrgentAlerts.length > 0 && (
                  <span
                    className={`absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-mono font-bold text-white flex items-center justify-center tabular-nums shadow-xs ${
                      hasExpiredAlert ? 'bg-red-600' : 'bg-amber-600'
                    }`}
                  >
                    {visibleUrgentAlerts.length}
                  </span>
                )}
              </button>

              {bellOpen && (
                <div
                  role="dialog"
                  aria-label={`${sectionTitle} notification menu`}
                  className="absolute right-0 top-full mt-2 w-80 sm:w-96 bg-white border border-slate-200 rounded-2xl shadow-xl shadow-slate-900/10 overflow-hidden z-50"
                >
                  <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">
                        {isCustomAd ? 'Meta Ad Alerts' : '5-Hour Expiry Alerts'}
                      </span>
                      <span className="text-xs font-mono text-slate-400 tabular-nums">
                        {visibleUrgentAlerts.length}
                      </span>
                    </div>

                    {visibleUrgentAlerts.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          onClearAllAlerts(
                            visibleUrgentAlerts.map((u) => ({
                              client: u.client,
                              phase: u.phase,
                            }))
                          )
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-blue-600 hover:text-blue-700 hover:bg-blue-50 transition-colors cursor-pointer"
                      >
                        <CheckCheck className="w-3.5 h-3.5" />
                        <span>Clear all</span>
                      </button>
                    )}
                  </div>

                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                    {visibleUrgentAlerts.length === 0 ? (
                      <div className="p-5 text-center">
                        <p className="text-xs font-medium text-slate-700">
                          {isCustomAd
                            ? 'No daily check-ins or expiries right now'
                            : 'No urgent expiries right now'}
                        </p>
                      </div>
                    ) : (
                      visibleUrgentAlerts.map(({ client, phase, timing }) => {
                        const isExpired = phase === 'expired';
                        const isDaily = phase.startsWith('daily:');
                        const displayName =
                          client.name.trim() ||
                          client.phone.trim() ||
                          client.gmail.trim() ||
                          'Saved Client';
                        return (
                          <div
                            key={`${client.id}:${phase}`}
                            role="button"
                            tabIndex={0}
                            onClick={() => {
                              openEditModal(client);
                              setBellOpen(false);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                openEditModal(client);
                                setBellOpen(false);
                              }
                            }}
                            className="px-4 py-3 hover:bg-slate-50 transition-colors flex items-center justify-between gap-2 cursor-pointer focus-visible:outline-none focus-visible:bg-blue-50/60"
                          >
                            <div className="flex-1 min-w-0 text-left">
                              <div className="text-xs font-semibold text-slate-900 truncate">
                                {displayName}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500 tabular-nums mt-0.5">
                                {isDaily
                                  ? `Day ${timing.currentDayNumber}/${timing.totalDays} work due · Ends ${timing.finalDateStr}`
                                  : `${client.phone ? `${client.phone} · ` : ''}${isCustomAd ? 'Ends' : 'Final'} ${timing.finalDateStr}`}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <span
                                className={`text-xs font-mono font-semibold tabular-nums ${
                                  isExpired ? 'text-red-600' : 'text-amber-600'
                                }`}
                              >
                                {isDaily
                                  ? `Day ${timing.currentDayNumber}/${timing.totalDays}`
                                  : timing.remainingStr}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDismissSingleAlert(client, phase);
                                }}
                                title="Clear alert"
                                aria-label={`Clear alert for ${displayName}`}
                                className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 rounded-md cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 px-4 sm:px-8 py-6">
        <div className="max-w-5xl mx-auto space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl">
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  categoryFilter === 'all'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All ({clients.length})
              </button>
              <button
                type="button"
                onClick={() => setCategoryFilter('final_paid')}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  categoryFilter === 'final_paid'
                    ? 'bg-white text-emerald-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Deal Final ({pricingSummary.paidFinalCount})
              </button>
              <button
                type="button"
                onClick={() => setCategoryFilter('final_unpaid')}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  categoryFilter === 'final_unpaid'
                    ? 'bg-white text-amber-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Payment Pending ({pricingSummary.paymentPendingCount})
              </button>
              <button
                type="button"
                onClick={() => setCategoryFilter('not_final')}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  categoryFilter === 'not_final'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Deal Not Final ({pricingSummary.notFinalCount})
              </button>
            </div>

            <span className="text-xs text-slate-500">
              Expiring soon at top · Recent to Oldest
            </span>
          </div>

          {loading ? (
            <div className="space-y-2">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-3 flex items-center justify-between animate-pulse"
                >
                  <div className="h-4 w-44 bg-slate-100 rounded" />
                  <div className="h-4 w-32 bg-slate-100 rounded" />
                </div>
              ))}
            </div>
          ) : clients.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50/40 p-10 text-center space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">
                No {sectionTitle} clients yet
              </h2>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                {isCustomAd
                  ? 'Click + Add Client to save a Meta Ad campaign with pricing, run days (1D / 3D / 7D / custom), and fixed end date-time.'
                  : 'Click + Add Client to save a client with pricing, current date, and 3-day final countdown.'}
              </p>
              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Client</span>
              </button>
            </div>
          ) : filteredClients.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center space-y-2">
              <p className="text-sm font-medium text-slate-900">
                No matching clients found
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setCategoryFilter('all');
                }}
                className="px-3 py-1.5 text-xs font-medium text-blue-600 bg-blue-50 hover:bg-blue-100 rounded-lg cursor-pointer"
              >
                Show All Clients
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredClients.map((client) => {
                const status = getWorkDealStatus(client);
                const timing = computeTiming(client, true);
                const isToggling = togglingId === client.id;
                const hasVisibleDailyAlert =
                  isCustomAd &&
                  timing.alertPhase?.startsWith('daily:') &&
                  visibleUrgentClientIds.has(client.id);
                const showAlertHighlight =
                  !client.dealFinal &&
                  (timing.isPastDeadline ||
                    timing.isExpiringSoon ||
                    hasVisibleDailyAlert);
                const isLocated = highlightedClientId === client.id;
                const locatedClasses =
                  highlightAccent === 'blue'
                    ? 'border-blue-400 bg-blue-50/45 ring-2 ring-blue-400/50 shadow-md shadow-blue-500/10'
                    : 'border-amber-400 bg-amber-50/45 ring-2 ring-amber-400/50 shadow-md shadow-amber-500/10';
                const sweepGradientClass =
                  highlightAccent === 'blue'
                    ? 'via-blue-200/65'
                    : 'via-amber-200/60';

                return (
                  <motion.article
                    key={client.id}
                    ref={(el) => {
                      if (el) {
                        cardRefs.current.set(client.id, el);
                      } else {
                        cardRefs.current.delete(client.id);
                      }
                    }}
                    animate={
                      isLocated
                        ? {
                            scale: [1, 1.018, 0.998, 1.008, 1],
                            y: [0, -3, 0],
                          }
                        : { scale: 1, y: 0 }
                    }
                    transition={{
                      duration: 0.72,
                      ease: [0.16, 1, 0.3, 1],
                    }}
                    className={`relative overflow-hidden rounded-xl border bg-white px-4 py-2.5 transition-colors flex flex-col md:flex-row md:items-center md:justify-between gap-2.5 ${
                      isLocated
                        ? locatedClasses
                        : status === 'final_paid'
                          ? 'border-emerald-200 hover:border-emerald-300'
                          : status === 'final_unpaid'
                            ? 'border-amber-200 bg-amber-50/15 hover:border-amber-300'
                            : timing.isPastDeadline
                              ? 'border-red-300 bg-red-50/20 hover:border-red-400'
                              : timing.isExpiringSoon || hasVisibleDailyAlert
                                ? 'border-amber-300 bg-amber-50/20 hover:border-amber-400'
                                : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <AnimatePresence>
                      {isLocated && (
                        <motion.div
                          key={`sweep-${highlightRunKey}`}
                          aria-hidden="true"
                          initial={{ x: '-115%', opacity: 0.95 }}
                          animate={{ x: '135%', opacity: 0 }}
                          exit={{ opacity: 0 }}
                          transition={{
                            duration: 1.15,
                            repeat: 1,
                            repeatDelay: 0.35,
                            ease: [0.22, 1, 0.36, 1],
                          }}
                          className={`pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent ${sweepGradientClass} to-transparent`}
                        />
                      )}
                    </AnimatePresence>

                    <div className="relative z-10 min-w-0 flex-1">
                      <div className="flex items-center gap-2 min-w-0">
                        {showAlertHighlight && (
                          <span
                            title={
                              timing.isPastDeadline
                                ? 'Campaign deadline reached'
                                : hasVisibleDailyAlert
                                  ? 'Daily check-in due today'
                                  : 'Expiring within 5 hours'
                            }
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              timing.isPastDeadline
                                ? 'bg-red-600'
                                : 'bg-amber-500'
                            }`}
                          />
                        )}
                        <h3 className="text-sm font-semibold text-slate-900 truncate">
                          {client.name.trim() ||
                            client.phone.trim() ||
                            client.gmail.trim() ||
                            client.bio.trim().slice(0, 40) ||
                            'Saved Client'}
                        </h3>
                        {client.name.trim() && client.phone.trim() && (
                          <span className="text-xs font-mono text-slate-500 tabular-nums shrink-0">
                            {client.phone}
                          </span>
                        )}
                        {isLocated && (
                          <motion.span
                            initial={{ opacity: 0, x: -4 }}
                            animate={{ opacity: 1, x: 0 }}
                            className={`text-[11px] font-mono font-semibold shrink-0 ${
                              highlightAccent === 'blue'
                                ? 'text-blue-700'
                                : 'text-amber-700'
                            }`}
                          >
                            · Located
                          </motion.span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-500 mt-0.5">
                        {client.gmail.trim() && (
                          <>
                            <span className="truncate max-w-[190px]">
                              {client.gmail}
                            </span>
                            <span aria-hidden="true">·</span>
                          </>
                        )}
                        <span className="font-mono tabular-nums">
                          {timing.createdStr}
                        </span>
                      </div>
                    </div>

                    <div className="relative z-10 flex flex-wrap items-center gap-3 shrink-0">
                      <div className="text-left md:text-right font-mono tabular-nums">
                        <div className="text-[11px] text-slate-500">
                          {timing.isFinalized && timing.finalizedAtStr
                            ? `Finalized: ${timing.finalizedAtStr}`
                            : isCustomAd
                              ? `Ends: ${timing.finalDateFullStr}`
                              : `Final: ${timing.finalDateStr}`}
                        </div>
                        <div
                          className={`text-xs font-semibold ${
                            status === 'final_paid'
                              ? 'text-emerald-700'
                              : status === 'final_unpaid'
                                ? 'text-amber-700'
                                : timing.isPastDeadline
                                  ? 'text-red-600'
                                  : timing.isExpiringSoon || hasVisibleDailyAlert
                                    ? 'text-amber-700'
                                    : 'text-blue-700'
                          }`}
                        >
                          {status === 'final_unpaid'
                            ? `${timing.elapsedStr} · Payment Pending`
                            : `${timing.elapsedStr} · ${timing.remainingStr}`}
                        </div>
                      </div>

                      <div
                        role="group"
                        aria-label={`Deal status for ${client.name || 'client'}`}
                        className="inline-flex items-center p-0.5 rounded-lg border border-slate-200 bg-slate-50/90"
                      >
                        <button
                          type="button"
                          onClick={() => handleStatusChange(client, 'final_paid')}
                          disabled={isToggling}
                          title="Deal Final (Paid — counts in Business Profit)"
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60 ${
                            status === 'final_paid'
                              ? 'bg-emerald-600 text-white shadow-2xs'
                              : 'text-slate-600 hover:text-emerald-700 hover:bg-white'
                          }`}
                        >
                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                          <span>Deal Final</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleStatusChange(client, 'final_unpaid')
                          }
                          disabled={isToggling}
                          title="Deal Final but Payment Pending"
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60 ${
                            status === 'final_unpaid'
                              ? 'bg-amber-500 text-white shadow-2xs'
                              : 'text-slate-600 hover:text-amber-700 hover:bg-white'
                          }`}
                        >
                          <Clock className="w-3 h-3 shrink-0" />
                          <span>Payment Pending</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStatusChange(client, 'not_final')}
                          disabled={isToggling}
                          title="Deal Not Final (In Progress)"
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60 ${
                            status === 'not_final'
                              ? 'bg-slate-800 text-white shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                          }`}
                        >
                          <Circle className="w-3 h-3 shrink-0" />
                          <span>Not Final</span>
                        </button>
                      </div>

                      <div className="flex items-center gap-1 pl-2 border-l border-slate-100">
                        {confirmDeleteId === client.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDelete(client.id)}
                              disabled={deletingId === client.id}
                              className="px-2 py-1 text-[11px] font-medium text-white bg-red-600 hover:bg-red-700 rounded-md cursor-pointer"
                            >
                              {deletingId === client.id ? '...' : 'Delete'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-1.5 py-1 text-[11px] font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditModal(client)}
                              title="View full details, price & Edit"
                              aria-label={`Edit ${client.name}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(client.id)}
                              title="Delete client"
                              aria-label={`Delete ${client.name}`}
                              className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </motion.article>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/25 backdrop-blur-[1px]"
          onClick={() => setModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="website-client-modal-title"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden max-h-[92vh] flex flex-col"
          >
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h2
                  id="website-client-modal-title"
                  className="text-base font-bold text-slate-900"
                >
                  {editingClient ? 'Client Full Details & Edit' : 'Add Client'}
                </h2>
                {editingTiming && (
                  <p className="text-[11px] font-mono text-slate-500 tabular-nums mt-0.5">
                    Added: {editingTiming.createdStr} ·{' '}
                    {editingTiming.isFinalized && editingTiming.finalizedAtStr
                      ? `Stopped: ${editingTiming.finalizedAtStr}`
                      : `Final: ${editingTiming.finalDateStr}`}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSubmit}
              className="p-6 space-y-4 overflow-y-auto"
            >
              {errorMsg && (
                <div
                  role="alert"
                  className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700"
                >
                  {errorMsg}
                </div>
              )}

              <div>
                <label
                  htmlFor="web-client-name"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Client Name
                </label>
                <input
                  id="web-client-name"
                  type="text"
                  autoFocus
                  maxLength={WEBSITE_CLIENT_LIMITS.NAME_MAX}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Enter client name (optional)"
                  className="w-full px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/10"
                />
              </div>

              <div>
                <label
                  htmlFor="web-client-phone"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Number
                </label>
                <input
                  id="web-client-phone"
                  type="tel"
                  maxLength={WEBSITE_CLIENT_LIMITS.PHONE_MAX}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98765 43210 (optional)"
                  className="w-full px-3.5 py-2 text-sm font-mono bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/10"
                />
              </div>

              <div>
                <label
                  htmlFor="web-client-gmail"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Gmail
                </label>
                <input
                  id="web-client-gmail"
                  type="text"
                  inputMode="email"
                  maxLength={WEBSITE_CLIENT_LIMITS.GMAIL_MAX}
                  value={gmail}
                  onChange={(e) => setGmail(e.target.value)}
                  placeholder="client@gmail.com (optional)"
                  className="w-full px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/10"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="web-client-price"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Order Pricing (₹)
                  </label>
                  <span className="text-xs font-mono font-semibold text-blue-700 tabular-nums">
                    {Number.isNaN(parsedPrice)
                      ? 'Invalid'
                      : formatINR(parsedPrice)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => adjustPrice(-500)}
                    title="Decrease by ₹500"
                    className="px-2.5 py-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-mono font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Minus className="w-3 h-3" />
                    <span>500</span>
                  </button>
                  <input
                    id="web-client-price"
                    type="number"
                    min={0}
                    max={WEBSITE_CLIENT_LIMITS.PRICE_MAX}
                    step="any"
                    value={priceInput}
                    onChange={(e) => setPriceInput(e.target.value)}
                    placeholder="Enter price"
                    className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/10"
                  />
                  <button
                    type="button"
                    onClick={() => adjustPrice(500)}
                    title="Increase by ₹500"
                    className="px-2.5 py-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-mono font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3 h-3" />
                    <span>500</span>
                  </button>
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Pre-filled amount — adjust with +/- or clear and type any price. Hidden on the main list and only shown here.
                </p>
              </div>

              <div>
                <label
                  htmlFor="web-client-bio"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Bio
                </label>
                <textarea
                  id="web-client-bio"
                  rows={4}
                  maxLength={WEBSITE_CLIENT_LIMITS.BIO_MAX}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder={
                    isCustomAd
                      ? 'Write client bio or Meta Ad campaign notes...'
                      : 'Write client bio or website notes...'
                  }
                  className="w-full px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/10 resize-y"
                />
              </div>

              {isCustomAd && (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800">
                      Campaign Duration &amp; Fixed End Date-Time
                    </span>
                    <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                      IST (Asia/Kolkata)
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {[1, 3, 7].map((presetDays) => {
                      const active = parsedAdDays === presetDays;
                      return (
                        <button
                          key={presetDays}
                          type="button"
                          onClick={() => handleSelectPresetDays(presetDays)}
                          className={`px-3 py-1.5 text-xs font-mono font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-blue-600 border-blue-600 text-white'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {presetDays} {presetDays === 1 ? 'Day' : 'Days'}
                        </button>
                      );
                    })}
                    <div className="flex items-center gap-1.5 ml-auto">
                      <label
                        htmlFor="meta-ad-days"
                        className="text-[11px] font-medium text-slate-600 whitespace-nowrap"
                      >
                        Days:
                      </label>
                      <input
                        id="meta-ad-days"
                        type="number"
                        min={WEBSITE_CLIENT_LIMITS.AD_DURATION_MIN}
                        max={WEBSITE_CLIENT_LIMITS.AD_DURATION_MAX}
                        value={adDaysInput}
                        onChange={(e) => handleDaysInputChange(e.target.value)}
                        className="w-16 px-2 py-1 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="meta-ad-end-date"
                        className="block text-[11px] font-medium text-slate-600 mb-1"
                      >
                        End Date
                      </label>
                      <input
                        id="meta-ad-end-date"
                        type="date"
                        value={adEndDate}
                        onChange={(e) =>
                          handleManualEndDateTimeChange(
                            e.target.value,
                            adEndTime
                          )
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="meta-ad-end-time"
                        className="block text-[11px] font-medium text-slate-600 mb-1"
                      >
                        End Time
                      </label>
                      <input
                        id="meta-ad-end-time"
                        type="time"
                        value={adEndTime}
                        onChange={(e) =>
                          handleManualEndDateTimeChange(
                            adEndDate,
                            e.target.value
                          )
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600"
                      />
                    </div>
                  </div>

                  <p className="text-[11px] text-slate-500">
                    Multi-day campaigns send a daily check-in alert every 24h plus a 5-hour expiry warning.
                  </p>
                </div>
              )}

              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700">
                    Deal &amp; Payment Status
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {dealStatus === 'final_paid'
                      ? 'Counts in Business Profit'
                      : dealStatus === 'final_unpaid'
                        ? 'Counts in Pending Payment'
                        : 'Deal in progress'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setDealStatus('final_paid')}
                    className={`inline-flex items-center justify-center gap-1 px-2 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      dealStatus === 'final_paid'
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : 'bg-white border-slate-200 text-slate-600 hover:text-emerald-700'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Deal Final</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDealStatus('final_unpaid')}
                    className={`inline-flex items-center justify-center gap-1 px-2 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      dealStatus === 'final_unpaid'
                        ? 'bg-amber-500 border-amber-500 text-white'
                        : 'bg-white border-slate-200 text-slate-600 hover:text-amber-700'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    <span>Pay Pending</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDealStatus('not_final')}
                    className={`inline-flex items-center justify-center gap-1 px-2 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      dealStatus === 'not_final'
                        ? 'bg-slate-800 border-slate-800 text-white'
                        : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Circle className="w-3.5 h-3.5 shrink-0" />
                    <span>Not Final</span>
                  </button>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Check className="w-4 h-4" />
                  <span>{submitting ? 'Saving...' : 'Save Client'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
