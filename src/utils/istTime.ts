import type { ScheduleTimingInfo } from '../types/client';

const INDIA_TIMEZONE = 'Asia/Kolkata';

export function getIstDateAndTimeParts(date: Date = new Date()): {
  date: string;
  time: string;
} {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: INDIA_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });

  const parts = formatter.formatToParts(date);
  const lookup: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      lookup[part.type] = part.value;
    }
  }

  return {
    date: `${lookup.year}-${lookup.month}-${lookup.day}`,
    time: `${lookup.hour}:${lookup.minute}`,
  };
}

export function istDateTimeToIso(istDate: string, istTime: string): string {
  const cleanDate = istDate.trim();
  const cleanTime = istTime.trim() || '09:00';
  const parsed = new Date(`${cleanDate}T${cleanTime}:00+05:30`);
  if (Number.isNaN(parsed.getTime())) {
    return new Date().toISOString();
  }
  return parsed.toISOString();
}

export function isoToIstDateTimeInputs(isoStr: string): {
  date: string;
  time: string;
} {
  const parsed = new Date(isoStr);
  if (Number.isNaN(parsed.getTime())) {
    return getIstDateAndTimeParts(new Date());
  }
  return getIstDateAndTimeParts(parsed);
}

export function formatCleanTime12h(isoStr: string): string {
  const parsed = new Date(isoStr);
  if (Number.isNaN(parsed.getTime())) {
    return '--:--';
  }
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: INDIA_TIMEZONE,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
    .format(parsed)
    .toUpperCase();
}

export function formatCleanSchedule(isoStr: string): string {
  const parsed = new Date(isoStr);
  if (Number.isNaN(parsed.getTime())) {
    return 'Invalid schedule';
  }

  const datePart = new Intl.DateTimeFormat('en-IN', {
    timeZone: INDIA_TIMEZONE,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(parsed);

  const timePart = formatCleanTime12h(isoStr);
  return `${datePart} · ${timePart}`;
}

export function formatCardTimeLabel(isoStr: string, nowMs: number): string {
  const parsed = new Date(isoStr);
  if (Number.isNaN(parsed.getTime())) {
    return '--:--';
  }

  const targetParts = getIstDateAndTimeParts(parsed);
  const nowParts = getIstDateAndTimeParts(new Date(nowMs));
  const timePart = formatCleanTime12h(isoStr);

  if (targetParts.date === nowParts.date) {
    return timePart;
  }

  const shortDate = new Intl.DateTimeFormat('en-IN', {
    timeZone: INDIA_TIMEZONE,
    day: 'numeric',
    month: 'short',
  }).format(parsed);

  return `${shortDate}, ${timePart}`;
}

export function formatIstTimestamp(ms: number): string {
  if (!ms) return 'Just now';
  return formatCleanSchedule(new Date(ms).toISOString());
}

export function formatOrdinalRank(rank: number): string {
  const mod100 = rank % 100;
  if (mod100 >= 11 && mod100 <= 13) {
    return `${rank}th`;
  }
  switch (rank % 10) {
    case 1:
      return `${rank}st`;
    case 2:
      return `${rank}nd`;
    case 3:
      return `${rank}rd`;
    default:
      return `${rank}th`;
  }
}

export function evaluateScheduleTiming(
  isoStr: string,
  nowMs: number
): ScheduleTimingInfo {
  const targetMs = new Date(isoStr).getTime();
  const time12h = formatCardTimeLabel(isoStr, nowMs);
  const dateTime12h = formatCleanSchedule(isoStr);

  if (Number.isNaN(targetMs)) {
    return {
      phase: 'upcoming',
      diffMs: 0,
      timerLabel: 'Scheduled',
      time12h,
      dateTime12h,
    };
  }

  const diffMs = targetMs - nowMs;
  const fiveMinMs = 5 * 60 * 1000;

  if (diffMs <= 0) {
    const elapsedMs = Math.abs(diffMs);
    const totalSecs = Math.floor(elapsedMs / 1000);
    const totalMins = Math.floor(elapsedMs / 60000);
    const totalHours = Math.floor(totalMins / 60);
    const totalDays = Math.floor(totalHours / 24);

    let timerLabel: string;
    if (totalSecs < 60) {
      timerLabel = totalSecs <= 1 ? 'Due now' : `${totalSecs}s passed`;
    } else if (totalMins < 60) {
      timerLabel = `${totalMins}m passed`;
    } else if (totalHours < 24) {
      const remMins = totalMins % 60;
      timerLabel =
        remMins > 0 ? `${totalHours}h ${remMins}m passed` : `${totalHours}h passed`;
    } else {
      const remHours = totalHours % 24;
      timerLabel =
        remHours > 0 ? `${totalDays}d ${remHours}h passed` : `${totalDays}d passed`;
    }

    return {
      phase: 'overdue',
      diffMs,
      timerLabel,
      time12h,
      dateTime12h,
    };
  }

  if (diffMs <= fiveMinMs) {
    const totalSecs = Math.ceil(diffMs / 1000);
    const mins = Math.ceil(diffMs / 60000);
    const timerLabel = totalSecs < 60 ? `${totalSecs}s left` : `${mins}m left`;

    return {
      phase: 'warning',
      diffMs,
      timerLabel,
      time12h,
      dateTime12h,
    };
  }

  const totalMins = Math.ceil(diffMs / 60000);
  const totalHours = Math.floor(totalMins / 60);
  const totalDays = Math.floor(totalHours / 24);

  let timerLabel: string;
  if (totalMins < 60) {
    timerLabel = `${totalMins}m left`;
  } else if (totalHours < 24) {
    const remMins = totalMins % 60;
    timerLabel =
      remMins > 0 ? `${totalHours}h ${remMins}m left` : `${totalHours}h left`;
  } else {
    const remHours = totalHours % 24;
    timerLabel =
      remHours > 0 ? `${totalDays}d ${remHours}h left` : `${totalDays}d left`;
  }

  return {
    phase: 'upcoming',
    diffMs,
    timerLabel,
    time12h,
    dateTime12h,
  };
}

export function getIstQuickPresets(): Array<{
  label: string;
  date: string;
  time: string;
}> {
  const now = new Date();
  const inFiveMins = new Date(now.getTime() + 5 * 60 * 1000);
  const inOneHour = new Date(now.getTime() + 60 * 60 * 1000);
  const todayParts = getIstDateAndTimeParts(now);
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const tomorrowParts = getIstDateAndTimeParts(tomorrow);
  const fiveMinParts = getIstDateAndTimeParts(inFiveMins);
  const oneHourParts = getIstDateAndTimeParts(inOneHour);

  return [
    { label: 'In 5 Mins', date: fiveMinParts.date, time: fiveMinParts.time },
    { label: 'In 1 Hour', date: oneHourParts.date, time: oneHourParts.time },
    { label: 'Today 6:00 PM', date: todayParts.date, time: '18:00' },
    { label: 'Tomorrow 10:00 AM', date: tomorrowParts.date, time: '10:00' },
  ];
}

export function formatSlashDate(ms: number): string {
  if (!ms) return '--/--/----';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: INDIA_TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(ms));
  return parts;
}

export function formatSlashDateAndTime(ms: number): string {
  if (!ms) return '--/--/----';
  const dateStr = formatSlashDate(ms);
  const timeStr = new Intl.DateTimeFormat('en-IN', {
    timeZone: INDIA_TIMEZONE,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
    .format(new Date(ms))
    .toUpperCase();
  return `${dateStr} · ${timeStr}`;
}

function formatDurationMHD(totalMinutes: number): string {
  const safeMins = Math.max(0, Math.floor(totalMinutes));
  if (safeMins < 60) {
    return `${safeMins}m`;
  }
  const totalHours = Math.floor(safeMins / 60);
  const remMins = safeMins % 60;
  if (totalHours < 24) {
    return remMins > 0 ? `${totalHours}h ${remMins}m` : `${totalHours}h`;
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

export const ONE_DAY_MS = 24 * 60 * 60 * 1000;
export const WEBSITE_THREE_DAYS_MS = 3 * ONE_DAY_MS;
export const WEBSITE_FIVE_HOURS_MS = 5 * 60 * 60 * 1000;

export function formatINR(amount: number): string {
  const safe = Number.isFinite(amount) && amount >= 0 ? amount : 0;
  return `₹${new Intl.NumberFormat('en-IN', {
    maximumFractionDigits: 2,
  }).format(safe)}`;
}

export function formatThreeDayTiming(
  createdAtMs: number,
  nowMs: number,
  dealFinalizedAtMs?: number | null
): {
  createdStr: string;
  finalDateStr: string;
  finalDateFullStr: string;
  finalizedAtStr: string | null;
  elapsedStr: string;
  remainingStr: string;
  remainingMs: number;
  isFinalized: boolean;
  isExpiringSoon: boolean;
  isPastThreeDays: boolean;
  isUrgent: boolean;
} {
  const isFinalized =
    typeof dealFinalizedAtMs === 'number' && dealFinalizedAtMs > 0;
  const effectiveNowMs = isFinalized ? dealFinalizedAtMs : nowMs;

  const finalMs = createdAtMs + WEBSITE_THREE_DAYS_MS;
  const elapsedMins = Math.max(
    0,
    Math.floor((effectiveNowMs - createdAtMs) / 60000)
  );
  const diffMs = finalMs - effectiveNowMs;

  const isPastThreeDays = !isFinalized && diffMs <= 0;
  const isExpiringSoon =
    !isFinalized && diffMs > 0 && diffMs <= WEBSITE_FIVE_HOURS_MS;
  const isUrgent = isExpiringSoon || isPastThreeDays;
  const remainingMins = Math.max(0, Math.ceil(diffMs / 60000));

  return {
    createdStr: formatSlashDateAndTime(createdAtMs),
    finalDateStr: formatSlashDate(finalMs),
    finalDateFullStr: formatSlashDateAndTime(finalMs),
    finalizedAtStr: isFinalized
      ? formatSlashDateAndTime(dealFinalizedAtMs)
      : null,
    elapsedStr: isFinalized
      ? `Stopped at ${formatDurationMHD(elapsedMins)}`
      : `${formatDurationMHD(elapsedMins)} ago`,
    remainingStr: isFinalized
      ? 'Deal Final'
      : isPastThreeDays
        ? `${formatDurationMHD(Math.abs(Math.floor(diffMs / 60000)))} over`
        : `${formatDurationMHD(remainingMins)} left`,
    remainingMs: diffMs,
    isFinalized,
    isExpiringSoon,
    isPastThreeDays,
    isUrgent,
  };
}

export interface MetaAdTimingInfo {
  createdStr: string;
  finalDateStr: string;
  finalDateFullStr: string;
  finalizedAtStr: string | null;
  elapsedStr: string;
  remainingStr: string;
  remainingMs: number;
  totalDays: number;
  currentDayNumber: number;
  dailyCycleIndex: number;
  isFinalized: boolean;
  isExpiringSoon: boolean;
  isPastDeadline: boolean;
  isDailyCheckDue: boolean;
  isUrgent: boolean;
  alertPhase: 'expired' | 'five_hour' | `daily:${number}` | null;
}

export function formatMetaAdTiming(
  createdAtMs: number,
  adEndsAtMs: number | null | undefined,
  adDurationDays: number | null | undefined,
  nowMs: number,
  dealFinalizedAtMs?: number | null
): MetaAdTimingInfo {
  const safeDays =
    typeof adDurationDays === 'number' &&
    Number.isFinite(adDurationDays) &&
    adDurationDays >= 1
      ? Math.min(365, Math.round(adDurationDays))
      : 7;

  const isFinalized =
    typeof dealFinalizedAtMs === 'number' && dealFinalizedAtMs > 0;
  const effectiveNowMs = isFinalized ? dealFinalizedAtMs : nowMs;

  const finalMs =
    typeof adEndsAtMs === 'number' && Number.isFinite(adEndsAtMs) && adEndsAtMs > 0
      ? adEndsAtMs
      : createdAtMs + safeDays * ONE_DAY_MS;

  const totalSpanDays = Math.max(
    1,
    Math.round(Math.max(ONE_DAY_MS, finalMs - createdAtMs) / ONE_DAY_MS)
  );

  const elapsedMs = Math.max(0, effectiveNowMs - createdAtMs);
  const elapsedMins = Math.floor(elapsedMs / 60000);
  const diffMs = finalMs - effectiveNowMs;

  const isPastDeadline = !isFinalized && diffMs <= 0;
  const isExpiringSoon =
    !isFinalized && diffMs > 0 && diffMs <= WEBSITE_FIVE_HOURS_MS;

  const dailyCycleIndex = Math.floor(elapsedMs / ONE_DAY_MS);
  const currentDayNumber = Math.min(totalSpanDays, dailyCycleIndex + 1);
  const isDailyCheckDue =
    !isFinalized &&
    !isPastDeadline &&
    !isExpiringSoon &&
    totalSpanDays >= 2 &&
    dailyCycleIndex >= 1;

  const isUrgent = isPastDeadline || isExpiringSoon || isDailyCheckDue;
  const alertPhase: MetaAdTimingInfo['alertPhase'] = isPastDeadline
    ? 'expired'
    : isExpiringSoon
      ? 'five_hour'
      : isDailyCheckDue
        ? `daily:${dailyCycleIndex}`
        : null;

  const remainingMins = Math.max(0, Math.ceil(diffMs / 60000));

  return {
    createdStr: formatSlashDateAndTime(createdAtMs),
    finalDateStr: formatSlashDate(finalMs),
    finalDateFullStr: formatSlashDateAndTime(finalMs),
    finalizedAtStr: isFinalized
      ? formatSlashDateAndTime(dealFinalizedAtMs)
      : null,
    elapsedStr: isFinalized
      ? `Stopped at ${formatDurationMHD(elapsedMins)}`
      : `Day ${currentDayNumber}/${totalSpanDays}`,
    remainingStr: isFinalized
      ? 'Deal Final'
      : isPastDeadline
        ? `${formatDurationMHD(Math.abs(Math.floor(diffMs / 60000)))} over`
        : `${formatDurationMHD(remainingMins)} left`,
    remainingMs: diffMs,
    totalDays: totalSpanDays,
    currentDayNumber,
    dailyCycleIndex,
    isFinalized,
    isExpiringSoon,
    isPastDeadline,
    isDailyCheckDue,
    isUrgent,
    alertPhase,
  };
}
