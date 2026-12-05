import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Bell,
  BellRing,
  CheckCheck,
  MonitorSmartphone,
  X,
} from 'lucide-react';
import type { ActivePopupAlert, ClientRecord } from '../types/client';
import { evaluateScheduleTiming, formatOrdinalRank } from '../utils/istTime';

interface NotificationBellMenuProps {
  overdueClients: ClientRecord[];
  warningClients: ClientRecord[];
  upcomingClients: ClientRecord[];
  nowMs: number;
  browserPermission: NotificationPermission | 'unsupported';
  onRequestBrowserPermission: () => void;
  onInspectClient: (clientId: string) => void;
  onDismissSingle: (client: ClientRecord, phase: 'overdue' | 'warning') => void;
  onClearAll: () => void;
}

export function NotificationBellMenu({
  overdueClients,
  warningClients,
  upcomingClients,
  nowMs,
  browserPermission,
  onRequestBrowserPermission,
  onInspectClient,
  onDismissSingle,
  onClearAll,
}: NotificationBellMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const urgentCount = overdueClients.length + warningClients.length;
  const hasOverdue = overdueClients.length > 0;

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const urgentList = [
    ...overdueClients.map((client, idx) => ({
      client,
      phase: 'overdue' as const,
      rank: idx + 1,
    })),
    ...warningClients.map((client) => ({
      client,
      phase: 'warning' as const,
      rank: null,
    })),
  ];
  const nextUpcoming = upcomingClients[0] ?? null;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label="Notifications"
        aria-expanded={open}
        title="Notifications"
        className={`relative p-2 rounded-xl border transition-colors cursor-pointer ${
          open
            ? 'border-blue-600 bg-blue-50 text-blue-700'
            : hasOverdue
              ? 'border-red-200 bg-red-50/70 text-red-700 hover:bg-red-100/70'
              : urgentCount > 0
                ? 'border-amber-200 bg-amber-50/70 text-amber-700 hover:bg-amber-100/70'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
        }`}
      >
        <Bell className="w-4 h-4" />

        {urgentCount > 0 && (
          <span
            className={`absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-mono font-bold text-white flex items-center justify-center tabular-nums shadow-xs ${
              hasOverdue ? 'bg-red-600' : 'bg-amber-600'
            }`}
          >
            {urgentCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications panel"
          className="absolute right-0 top-full mt-2 w-80 sm:w-96 bg-white border border-slate-200 rounded-2xl shadow-xl shadow-slate-900/10 overflow-hidden z-50"
        >
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-slate-900">
                Notifications
              </span>
              <span className="text-xs font-mono text-slate-400 tabular-nums">
                {urgentCount}
              </span>
            </div>

            {urgentCount > 0 && (
              <button
                type="button"
                onClick={onClearAll}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-blue-600 hover:text-blue-700 hover:bg-blue-50 transition-colors cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>Clear all</span>
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
            {urgentList.length === 0 ? (
              <div className="p-5 text-center space-y-2">
                <p className="text-xs font-medium text-slate-700">
                  All notifications cleared
                </p>
                {nextUpcoming ? (
                  <button
                    type="button"
                    onClick={() => {
                      onInspectClient(nextUpcoming.id);
                      setOpen(false);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs text-blue-600 hover:text-blue-700 cursor-pointer"
                  >
                    <span className="truncate max-w-[230px]">
                      Next:{' '}
                      {nextUpcoming.name.trim() ||
                        nextUpcoming.phone.trim() ||
                        'Saved Client'}{' '}
                      (
                      {
                        evaluateScheduleTiming(nextUpcoming.scheduledAt, nowMs)
                          .timerLabel
                      }
                      )
                    </span>
                    <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                  </button>
                ) : (
                  <p className="text-[11px] text-slate-400">
                    Scheduled reminders will appear here automatically.
                  </p>
                )}
              </div>
            ) : (
              urgentList.map(({ client, phase, rank }) => {
                const timing = evaluateScheduleTiming(client.scheduledAt, nowMs);
                const isOverdue = phase === 'overdue';
                const displayName =
                  client.name.trim() || client.phone.trim() || 'Saved Client';

                return (
                  <div
                    key={`${client.id}:${phase}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      onInspectClient(client.id);
                      setOpen(false);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onInspectClient(client.id);
                        setOpen(false);
                      }
                    }}
                    className="px-4 py-3 hover:bg-slate-50 transition-colors flex items-center justify-between gap-2 cursor-pointer focus-visible:outline-none focus-visible:bg-blue-50/60"
                  >
                    <div className="flex-1 min-w-0 text-left flex items-start gap-2.5">
                      <span
                        className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                          isOverdue ? 'bg-red-600' : 'bg-amber-500'
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          {isOverdue && rank !== null && (
                            <span className="text-[11px] font-mono font-bold text-red-700 tabular-nums">
                              {formatOrdinalRank(rank)}
                            </span>
                          )}
                          <span className="text-xs font-semibold text-slate-900 truncate">
                            {displayName}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 tabular-nums mt-0.5">
                          {client.phone ? `${client.phone} · ` : ''}
                          {timing.time12h}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`text-xs font-mono font-semibold tabular-nums ${
                          isOverdue ? 'text-red-600' : 'text-amber-600'
                        }`}
                      >
                        {timing.timerLabel}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDismissSingle(client, phase);
                        }}
                        title="Clear notification"
                        aria-label={`Clear notification for ${displayName}`}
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

          {browserPermission !== 'unsupported' && (
            <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-600">
                <MonitorSmartphone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>
                  {browserPermission === 'granted'
                    ? 'Display popups enabled'
                    : browserPermission === 'denied'
                      ? 'Browser popups blocked — using in-app popups'
                      : 'Allow popups anywhere on display'}
                </span>
              </div>
              {browserPermission === 'default' && (
                <button
                  type="button"
                  onClick={onRequestBrowserPermission}
                  className="px-2.5 py-1 text-[11px] font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer shrink-0"
                >
                  Enable
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface PinnedNotificationBarProps {
  overdueClients: ClientRecord[];
  warningClients: ClientRecord[];
  nextUpcoming: ClientRecord | null;
  nowMs: number;
  browserPermission: NotificationPermission | 'unsupported';
  onRequestBrowserPermission: () => void;
  onInspectClient: (clientId: string) => void;
  onClearAll: () => void;
}

export function PinnedNotificationBar({
  overdueClients,
  warningClients,
  nextUpcoming,
  nowMs,
  browserPermission,
  onRequestBrowserPermission,
  onInspectClient,
  onClearAll,
}: PinnedNotificationBarProps) {
  const hasOverdue = overdueClients.length > 0;
  const hasWarning = warningClients.length > 0;
  const featured = [...overdueClients, ...warningClients].slice(0, 3);

  if (!hasOverdue && !hasWarning) {
    const nextTiming = nextUpcoming
      ? evaluateScheduleTiming(nextUpcoming.scheduledAt, nowMs)
      : null;

    return (
      <div
        role="region"
        aria-label="Notification bar"
        className="rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3"
      >
        <div className="flex items-center gap-2.5 min-w-0 text-xs text-slate-600">
          <Bell className="w-3.5 h-3.5 text-blue-600 shrink-0" />
          <span className="font-medium text-slate-800">Notification Bar</span>
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          {nextUpcoming && nextTiming ? (
            <button
              type="button"
              onClick={() => onInspectClient(nextUpcoming.id)}
              className="truncate hover:text-slate-900 cursor-pointer"
            >
              Next: <strong className="font-medium">{nextUpcoming.name}</strong>{' '}
              at {nextTiming.time12h} ({nextTiming.timerLabel})
            </button>
          ) : (
            <span className="truncate">
              All clear · 5-min warning &amp; due popups are active
            </span>
          )}
        </div>

        {browserPermission === 'default' && (
          <button
            type="button"
            onClick={onRequestBrowserPermission}
            className="text-xs font-medium text-blue-600 hover:text-blue-700 cursor-pointer whitespace-nowrap"
          >
            Enable Display Popups
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label="Notification bar"
      className={`rounded-xl border px-4 py-3 transition-colors ${
        hasOverdue
          ? 'bg-red-50/70 border-red-200'
          : 'bg-amber-50/70 border-amber-200'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          {hasOverdue ? (
            <span
              aria-hidden="true"
              className="w-2.5 h-2.5 rounded-full bg-red-600 shrink-0"
            />
          ) : (
            <BellRing className="w-4 h-4 text-amber-600 shrink-0" />
          )}
          <div className="text-xs font-semibold text-slate-900 truncate">
            {overdueClients.length > 0 && (
              <span className="text-red-700">
                {overdueClients.length} Due Now
              </span>
            )}
            {overdueClients.length > 0 && warningClients.length > 0 && (
              <span className="text-slate-400 mx-1.5">·</span>
            )}
            {warningClients.length > 0 && (
              <span className="text-amber-700">
                {warningClients.length} Starting Within 5m
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {browserPermission === 'default' && (
            <button
              type="button"
              onClick={onRequestBrowserPermission}
              className="text-xs font-medium text-blue-700 hover:underline cursor-pointer whitespace-nowrap"
            >
              Enable Display Popups
            </button>
          )}
          <button
            type="button"
            onClick={onClearAll}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/90 hover:bg-white border border-slate-200 text-xs font-medium text-slate-700 cursor-pointer"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            <span>Clear</span>
          </button>
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap gap-2">
        {featured.map((client) => {
          const timing = evaluateScheduleTiming(client.scheduledAt, nowMs);
          const overdueIdx = overdueClients.findIndex((c) => c.id === client.id);
          const isOverdue = overdueIdx !== -1;

          return (
            <button
              key={client.id}
              type="button"
              onClick={() => onInspectClient(client.id)}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-slate-300 text-xs transition-colors cursor-pointer"
            >
              {isOverdue && (
                <span className="inline-flex items-center gap-1.5 font-semibold text-red-700">
                  <span className="w-2 h-2 rounded-full bg-red-600" />
                  <span>{formatOrdinalRank(overdueIdx + 1)}</span>
                </span>
              )}
              <span className="font-medium text-slate-900 truncate max-w-[140px]">
                {client.name}
              </span>
              <span
                className={`font-mono tabular-nums ${
                  isOverdue
                    ? 'text-red-600 font-medium'
                    : 'text-amber-700 font-medium'
                }`}
              >
                {timing.timerLabel}
              </span>
              <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface PopupAlertStackProps {
  popups: ActivePopupAlert[];
  onInspectClient: (clientId: string, popupKey?: string) => void;
  onDismissPopup: (key: string) => void;
}

export function PopupAlertStack({
  popups,
  onInspectClient,
  onDismissPopup,
}: PopupAlertStackProps) {
  if (popups.length === 0) return null;

  return (
    <div
      aria-live="assertive"
      className="fixed bottom-5 right-5 z-50 flex flex-col gap-2.5 w-full max-w-xs sm:max-w-sm pointer-events-none px-4 sm:px-0"
    >
      {popups.map((popup) => {
        const isDue = popup.milestone === 'due';
        const openPopupTarget = () => {
          onInspectClient(popup.clientId, popup.key);
          onDismissPopup(popup.key);
        };
        return (
          <div
            key={popup.key}
            role="button"
            tabIndex={0}
            onClick={openPopupTarget}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openPopupTarget();
              }
            }}
            className={`pointer-events-auto rounded-xl border bg-white p-4 shadow-lg shadow-slate-900/10 hover:shadow-xl transition-shadow cursor-pointer text-left ${
              isDue
                ? 'border-red-300 hover:border-red-400'
                : 'border-amber-300 hover:border-amber-400'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <span
                  aria-hidden="true"
                  className={`mt-1 w-2.5 h-2.5 rounded-full shrink-0 ${
                    isDue ? 'bg-red-600' : 'bg-amber-500'
                  }`}
                />
                <div className="min-w-0">
                  <div
                    className={`text-[11px] font-semibold ${
                      isDue ? 'text-red-700' : 'text-amber-700'
                    }`}
                  >
                    {popup.message} · {popup.time12h}
                  </div>
                  <div className="text-sm font-bold text-slate-900 truncate mt-0.5">
                    {popup.clientName}
                  </div>
                  {popup.clientPhone && (
                    <div className="text-xs font-mono text-slate-500 tabular-nums">
                      {popup.clientPhone}
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDismissPopup(popup.key);
                }}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer shrink-0"
                aria-label="Close popup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDismissPopup(popup.key);
                }}
                className="px-2.5 py-1 text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openPopupTarget();
                }}
                className="px-3 py-1 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                View Details
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
