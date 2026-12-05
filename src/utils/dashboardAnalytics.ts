import {
  getWorkDealStatus,
  type WebsiteClientRecord,
  type WorkDealStatus,
  type WorkSectionTarget,
} from '../types/client';
import { getIstDateAndTimeParts, ONE_DAY_MS } from './istTime';

export type DashboardDateRange = 'all' | '30d' | '7d' | 'today';
export type DashboardServiceFilter = 'all' | WorkSectionTarget;

export interface TaggedDealRecord {
  service: WorkSectionTarget;
  client: WebsiteClientRecord;
  status: WorkDealStatus;
  effectiveTimestampMs: number;
  safePrice: number;
}

export interface ServiceBreakdownMetrics {
  service: WorkSectionTarget;
  shortLabel: string;
  profitAmount: number;
  pendingPaymentAmount: number;
  notFinalAmount: number;
  totalPipelineAmount: number;
  paidFinalCount: number;
  paymentPendingCount: number;
  totalFinalizedCount: number;
  notFinalCount: number;
  totalCount: number;
  closeRatePct: number;
}

export interface ProfitTrendBucket {
  key: string;
  label: string;
  fullLabel: string;
  profitAmount: number;
  pendingPaymentAmount: number;
  notFinalAmount: number;
  paidFinalCount: number;
  paymentPendingCount: number;
  notFinalCount: number;
}

export interface DashboardSummaryMetrics {
  totalProfit: number;
  pendingPaymentValue: number;
  notFinalValue: number;
  totalPipelineValue: number;
  paidFinalCount: number;
  paymentPendingCount: number;
  totalFinalizedCount: number;
  notFinalCount: number;
  totalDeals: number;
  closeRatePct: number;
  profitSharePct: number;
}

export interface DashboardAnalyticsResult {
  summary: DashboardSummaryMetrics;
  services: ServiceBreakdownMetrics[];
  trendBuckets: ProfitTrendBucket[];
  recentDeals: TaggedDealRecord[];
  pendingPaymentDeals: TaggedDealRecord[];
  notFinalDeals: TaggedDealRecord[];
  rangeStartMs: number | null;
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function getIstStartOfDayMs(utcMs: number): number {
  const istShifted = utcMs + IST_OFFSET_MS;
  const startOfIstDayShifted = Math.floor(istShifted / ONE_DAY_MS) * ONE_DAY_MS;
  return startOfIstDayShifted - IST_OFFSET_MS;
}

function getEffectiveDealTimestamp(client: WebsiteClientRecord): number {
  if (client.dealFinal) {
    if (
      typeof client.dealFinalizedAtMs === 'number' &&
      Number.isFinite(client.dealFinalizedAtMs) &&
      client.dealFinalizedAtMs > 0
    ) {
      return client.dealFinalizedAtMs;
    }
    if (
      typeof client.updatedAtMs === 'number' &&
      Number.isFinite(client.updatedAtMs) &&
      client.updatedAtMs > 0
    ) {
      return client.updatedAtMs;
    }
  }
  return client.createdAtMs > 0 ? client.createdAtMs : Date.now();
}

function sanitizePrice(rawPrice: number): number {
  if (typeof rawPrice !== 'number' || !Number.isFinite(rawPrice) || rawPrice < 0) {
    return 0;
  }
  return Math.round(rawPrice * 100) / 100;
}

function formatShortIstDate(ms: number): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
  }).format(new Date(ms));
}

function formatMonthYearIst(ms: number): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    month: 'short',
    year: '2-digit',
  }).format(new Date(ms));
}

export function formatCompactINR(amount: number): string {
  const safe = Number.isFinite(amount) && amount >= 0 ? amount : 0;
  if (safe >= 10000000) {
    const val = (safe / 10000000).toFixed(safe % 10000000 === 0 ? 0 : 1);
    return `₹${val}Cr`;
  }
  if (safe >= 100000) {
    const val = (safe / 100000).toFixed(safe % 100000 === 0 ? 0 : 1);
    return `₹${val}L`;
  }
  if (safe >= 1000) {
    const val = (safe / 1000).toFixed(safe >= 10000 || safe % 1000 === 0 ? 0 : 1);
    return `₹${val}k`;
  }
  return `₹${Math.round(safe)}`;
}

export function getRangeStartMs(
  dateRange: DashboardDateRange,
  nowMs: number
): number | null {
  const todayStart = getIstStartOfDayMs(nowMs);
  if (dateRange === 'today') return todayStart;
  if (dateRange === '7d') return todayStart - 6 * ONE_DAY_MS;
  if (dateRange === '30d') return todayStart - 29 * ONE_DAY_MS;
  return null;
}

function addRecordToBucket(bucket: ProfitTrendBucket, item: TaggedDealRecord) {
  if (item.status === 'final_paid') {
    bucket.profitAmount += item.safePrice;
    bucket.paidFinalCount += 1;
  } else if (item.status === 'final_unpaid') {
    bucket.pendingPaymentAmount += item.safePrice;
    bucket.paymentPendingCount += 1;
  } else {
    bucket.notFinalAmount += item.safePrice;
    bucket.notFinalCount += 1;
  }
}

function createEmptyBucket(
  key: string,
  label: string,
  fullLabel: string
): ProfitTrendBucket {
  return {
    key,
    label,
    fullLabel,
    profitAmount: 0,
    pendingPaymentAmount: 0,
    notFinalAmount: 0,
    paidFinalCount: 0,
    paymentPendingCount: 0,
    notFinalCount: 0,
  };
}

function buildTrendBuckets(
  records: TaggedDealRecord[],
  dateRange: DashboardDateRange,
  nowMs: number
): ProfitTrendBucket[] {
  const todayStart = getIstStartOfDayMs(nowMs);

  if (dateRange === 'today') {
    const slotLabels = ['12 AM', '4 AM', '8 AM', '12 PM', '4 PM', '8 PM'];
    const slotFullLabels = [
      '12:00 AM – 4:00 AM',
      '4:00 AM – 8:00 AM',
      '8:00 AM – 12:00 PM',
      '12:00 PM – 4:00 PM',
      '4:00 PM – 8:00 PM',
      '8:00 PM – 12:00 AM',
    ];
    const fourHoursMs = 4 * 60 * 60 * 1000;
    const buckets = slotLabels.map((label, idx) =>
      createEmptyBucket(`today-${idx}`, label, `Today · ${slotFullLabels[idx]}`)
    );

    for (const item of records) {
      const offset = item.effectiveTimestampMs - todayStart;
      if (offset < 0 || offset >= ONE_DAY_MS) continue;
      const slotIdx = Math.min(5, Math.max(0, Math.floor(offset / fourHoursMs)));
      addRecordToBucket(buckets[slotIdx], item);
    }
    return buckets;
  }

  if (dateRange === '7d') {
    const startMs = todayStart - 6 * ONE_DAY_MS;
    const buckets = Array.from({ length: 7 }, (_, idx) => {
      const dayStart = startMs + idx * ONE_DAY_MS;
      const dateStr = formatShortIstDate(dayStart);
      return createEmptyBucket(
        `7d-${idx}`,
        dateStr,
        idx === 6 ? `Today (${dateStr})` : dateStr
      );
    });

    for (const item of records) {
      const idx = Math.floor((item.effectiveTimestampMs - startMs) / ONE_DAY_MS);
      if (idx < 0 || idx > 6) continue;
      addRecordToBucket(buckets[idx], item);
    }
    return buckets;
  }

  if (dateRange === '30d') {
    const startMs = todayStart - 29 * ONE_DAY_MS;
    const bucketSpanMs = 3 * ONE_DAY_MS;
    const buckets = Array.from({ length: 10 }, (_, idx) => {
      const bStart = startMs + idx * bucketSpanMs;
      const bEnd = Math.min(todayStart, bStart + 2 * ONE_DAY_MS);
      const startLabel = formatShortIstDate(bStart);
      const endLabel = formatShortIstDate(bEnd);
      return createEmptyBucket(
        `30d-${idx}`,
        startLabel,
        startLabel === endLabel ? startLabel : `${startLabel} – ${endLabel}`
      );
    });

    for (const item of records) {
      const idx = Math.min(
        9,
        Math.floor((item.effectiveTimestampMs - startMs) / bucketSpanMs)
      );
      if (idx < 0) continue;
      addRecordToBucket(buckets[idx], item);
    }
    return buckets;
  }

  if (records.length === 0) {
    return Array.from({ length: 6 }, (_, idx) => {
      const dayStart = todayStart - (5 - idx) * ONE_DAY_MS;
      const label = formatShortIstDate(dayStart);
      return createEmptyBucket(`empty-${idx}`, label, label);
    });
  }

  let minTs = records[0].effectiveTimestampMs;
  for (const r of records) {
    if (r.effectiveTimestampMs < minTs) minTs = r.effectiveTimestampMs;
  }
  const minDayStart = getIstStartOfDayMs(minTs);
  const spanDays = Math.max(
    1,
    Math.round((todayStart - minDayStart) / ONE_DAY_MS) + 1
  );

  if (spanDays <= 14) {
    const totalDays = Math.max(6, spanDays);
    const startMs = todayStart - (totalDays - 1) * ONE_DAY_MS;
    const buckets = Array.from({ length: totalDays }, (_, idx) => {
      const dStart = startMs + idx * ONE_DAY_MS;
      const label = formatShortIstDate(dStart);
      return createEmptyBucket(
        `all-d-${idx}`,
        label,
        idx === totalDays - 1 ? `Today (${label})` : label
      );
    });

    for (const item of records) {
      const idx = Math.min(
        totalDays - 1,
        Math.max(0, Math.floor((item.effectiveTimestampMs - startMs) / ONE_DAY_MS))
      );
      addRecordToBucket(buckets[idx], item);
    }
    return buckets;
  }

  if (spanDays <= 90) {
    const weekSpanMs = 7 * ONE_DAY_MS;
    const numWeeks = Math.max(6, Math.ceil(spanDays / 7));
    const startMs = todayStart - (numWeeks * 7 - 1) * ONE_DAY_MS;
    const buckets = Array.from({ length: numWeeks }, (_, idx) => {
      const wStart = startMs + idx * weekSpanMs;
      const wEnd = Math.min(todayStart, wStart + 6 * ONE_DAY_MS);
      const startLabel = formatShortIstDate(wStart);
      const endLabel = formatShortIstDate(wEnd);
      return createEmptyBucket(
        `all-w-${idx}`,
        startLabel,
        `${startLabel} – ${endLabel}`
      );
    });

    for (const item of records) {
      const idx = Math.min(
        numWeeks - 1,
        Math.max(0, Math.floor((item.effectiveTimestampMs - startMs) / weekSpanMs))
      );
      addRecordToBucket(buckets[idx], item);
    }
    return buckets;
  }

  const monthMap = new Map<string, ProfitTrendBucket>();
  const startParts = getIstDateAndTimeParts(new Date(minTs));
  const nowParts = getIstDateAndTimeParts(new Date(nowMs));
  let curYear = Number(startParts.date.slice(0, 4));
  let curMonth = Number(startParts.date.slice(5, 7));
  const endYear = Number(nowParts.date.slice(0, 4));
  const endMonth = Number(nowParts.date.slice(5, 7));

  while (curYear < endYear || (curYear === endYear && curMonth <= endMonth)) {
    const key = `${curYear}-${String(curMonth).padStart(2, '0')}`;
    const sampleDate = new Date(`${key}-15T12:00:00+05:30`).getTime();
    const label = formatMonthYearIst(sampleDate);
    monthMap.set(key, createEmptyBucket(key, label, label));
    curMonth += 1;
    if (curMonth > 12) {
      curMonth = 1;
      curYear += 1;
    }
  }

  for (const item of records) {
    const parts = getIstDateAndTimeParts(new Date(item.effectiveTimestampMs));
    const key = parts.date.slice(0, 7);
    const bucket = monthMap.get(key);
    if (!bucket) continue;
    addRecordToBucket(bucket, item);
  }

  return Array.from(monthMap.values());
}

const SERVICE_META: Array<{
  service: WorkSectionTarget;
  shortLabel: string;
}> = [
  { service: 'Meta Ad Development', shortLabel: 'Meta Ad' },
  { service: 'Website Development', shortLabel: 'Website' },
  { service: 'Management Development', shortLabel: 'Management' },
];

export function computeDashboardAnalytics(params: {
  metaAdClients: WebsiteClientRecord[];
  websiteClients: WebsiteClientRecord[];
  managementClients: WebsiteClientRecord[];
  dateRange: DashboardDateRange;
  serviceFilter: DashboardServiceFilter;
  nowMs: number;
}): DashboardAnalyticsResult {
  const {
    metaAdClients,
    websiteClients,
    managementClients,
    dateRange,
    serviceFilter,
    nowMs,
  } = params;

  const rangeStartMs = getRangeStartMs(dateRange, nowMs);

  const tagRecord = (
    service: WorkSectionTarget,
    client: WebsiteClientRecord
  ): TaggedDealRecord => ({
    service,
    client,
    status: getWorkDealStatus(client),
    effectiveTimestampMs: getEffectiveDealTimestamp(client),
    safePrice: sanitizePrice(client.price),
  });

  const allTagged: TaggedDealRecord[] = [
    ...metaAdClients.map((c) => tagRecord('Meta Ad Development', c)),
    ...websiteClients.map((c) => tagRecord('Website Development', c)),
    ...managementClients.map((c) => tagRecord('Management Development', c)),
  ];

  const dateFiltered = rangeStartMs
    ? allTagged.filter((r) => r.effectiveTimestampMs >= rangeStartMs)
    : allTagged;

  const services: ServiceBreakdownMetrics[] = SERVICE_META.map(
    ({ service, shortLabel }) => {
      const items = dateFiltered.filter((r) => r.service === service);
      let profitAmount = 0;
      let pendingPaymentAmount = 0;
      let notFinalAmount = 0;
      let paidFinalCount = 0;
      let paymentPendingCount = 0;
      let notFinalCount = 0;

      for (const item of items) {
        if (item.status === 'final_paid') {
          profitAmount += item.safePrice;
          paidFinalCount += 1;
        } else if (item.status === 'final_unpaid') {
          pendingPaymentAmount += item.safePrice;
          paymentPendingCount += 1;
        } else {
          notFinalAmount += item.safePrice;
          notFinalCount += 1;
        }
      }

      const totalFinalizedCount = paidFinalCount + paymentPendingCount;
      const totalCount = totalFinalizedCount + notFinalCount;
      const totalPipelineAmount =
        profitAmount + pendingPaymentAmount + notFinalAmount;
      const closeRatePct =
        totalCount > 0
          ? Math.round((totalFinalizedCount / totalCount) * 100)
          : 0;

      return {
        service,
        shortLabel,
        profitAmount,
        pendingPaymentAmount,
        notFinalAmount,
        totalPipelineAmount,
        paidFinalCount,
        paymentPendingCount,
        totalFinalizedCount,
        notFinalCount,
        totalCount,
        closeRatePct,
      };
    }
  );

  const scopedRecords =
    serviceFilter === 'all'
      ? dateFiltered
      : dateFiltered.filter((r) => r.service === serviceFilter);

  let totalProfit = 0;
  let pendingPaymentValue = 0;
  let notFinalValue = 0;
  let paidFinalCount = 0;
  let paymentPendingCount = 0;
  let notFinalCount = 0;

  for (const item of scopedRecords) {
    if (item.status === 'final_paid') {
      totalProfit += item.safePrice;
      paidFinalCount += 1;
    } else if (item.status === 'final_unpaid') {
      pendingPaymentValue += item.safePrice;
      paymentPendingCount += 1;
    } else {
      notFinalValue += item.safePrice;
      notFinalCount += 1;
    }
  }

  const totalFinalizedCount = paidFinalCount + paymentPendingCount;
  const totalDeals = totalFinalizedCount + notFinalCount;
  const totalPipelineValue = totalProfit + pendingPaymentValue + notFinalValue;
  const closeRatePct =
    totalDeals > 0 ? Math.round((totalFinalizedCount / totalDeals) * 100) : 0;
  const profitSharePct =
    totalPipelineValue > 0
      ? Math.round((totalProfit / totalPipelineValue) * 100)
      : 0;

  const trendBuckets = buildTrendBuckets(scopedRecords, dateRange, nowMs);

  const recentDeals = [...scopedRecords]
    .sort((a, b) => b.effectiveTimestampMs - a.effectiveTimestampMs)
    .slice(0, 12);

  const pendingPaymentDeals = scopedRecords
    .filter((r) => r.status === 'final_unpaid')
    .sort((a, b) => b.effectiveTimestampMs - a.effectiveTimestampMs);

  const notFinalDeals = scopedRecords
    .filter((r) => r.status === 'not_final')
    .sort((a, b) => b.effectiveTimestampMs - a.effectiveTimestampMs);

  return {
    summary: {
      totalProfit,
      pendingPaymentValue,
      notFinalValue,
      totalPipelineValue,
      paidFinalCount,
      paymentPendingCount,
      totalFinalizedCount,
      notFinalCount,
      totalDeals,
      closeRatePct,
      profitSharePct,
    },
    services,
    trendBuckets,
    recentDeals,
    pendingPaymentDeals,
    notFinalDeals,
    rangeStartMs,
  };
}
