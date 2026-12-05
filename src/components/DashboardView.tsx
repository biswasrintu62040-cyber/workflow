import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  Circle,
  Clock,
  Menu,
  TrendingUp,
  X,
} from 'lucide-react';
import type { WebsiteClientRecord, WorkSectionTarget } from '../types/client';
import {
  computeDashboardAnalytics,
  formatCompactINR,
  type DashboardDateRange,
  type DashboardServiceFilter,
  type ProfitTrendBucket,
  type ServiceBreakdownMetrics,
  type TaggedDealRecord,
} from '../utils/dashboardAnalytics';
import { formatINR, formatSlashDate } from '../utils/istTime';

interface DashboardViewProps {
  metaAdClients: WebsiteClientRecord[];
  websiteClients: WebsiteClientRecord[];
  managementClients: WebsiteClientRecord[];
  loading: boolean;
  nowMs: number;
  onOpenMobileMenu: () => void;
  onNavigateService: (target: WorkSectionTarget) => void;
  onInspectDeal: (target: WorkSectionTarget, clientId: string) => void;
  onLocateDeal: (
    target: WorkSectionTarget,
    clientId: string,
    accent: 'amber' | 'blue'
  ) => void;
}

type ExpandedDealPanel = 'none' | 'pending_payment' | 'not_final';

const DATE_RANGE_OPTIONS: Array<{
  value: DashboardDateRange;
  label: string;
}> = [
  { value: 'all', label: 'All Time' },
  { value: '30d', label: 'Last 30 Days' },
  { value: '7d', label: 'Last 7 Days' },
  { value: 'today', label: 'Today' },
];

const SERVICE_FILTER_OPTIONS: Array<{
  value: DashboardServiceFilter;
  label: string;
}> = [
  { value: 'all', label: 'All Services' },
  { value: 'Meta Ad Development', label: 'Meta Ad' },
  { value: 'Website Development', label: 'Website' },
  { value: 'Management Development', label: 'Management' },
];

function getNiceUpperBound(maxVal: number): number {
  if (maxVal <= 0) return 10000;
  const magnitude = Math.pow(10, Math.floor(Math.log10(maxVal)));
  const normalized = maxVal / magnitude;
  let step: number;
  if (normalized <= 1.2) step = 1.2;
  else if (normalized <= 1.5) step = 1.5;
  else if (normalized <= 2) step = 2;
  else if (normalized <= 2.5) step = 2.5;
  else if (normalized <= 5) step = 5;
  else if (normalized <= 7.5) step = 7.5;
  else step = 10;
  return step * magnitude;
}

function buildSmoothLinePath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let path = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const curr = points[i];
    const next = points[i + 1];
    const midX = (curr.x + next.x) / 2;
    path += ` C ${midX} ${curr.y}, ${midX} ${next.y}, ${next.x} ${next.y}`;
  }
  return path;
}

function buildSmoothAreaPath(
  points: Array<{ x: number; y: number }>,
  baselineY: number
): string {
  if (points.length === 0) return '';
  const line = buildSmoothLinePath(points);
  const last = points[points.length - 1];
  const first = points[0];
  return `${line} L ${last.x} ${baselineY} L ${first.x} ${baselineY} Z`;
}

function ProfitTrendChart({
  buckets,
  dateRange,
}: {
  buckets: ProfitTrendBucket[];
  dateRange: DashboardDateRange;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const width = 640;
  const height = 264;
  const padLeft = 56;
  const padRight = 18;
  const padTop = 18;
  const padBottom = 34;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const baselineY = padTop + plotH;

  const maxDataValue = Math.max(
    0,
    ...buckets.map((b) =>
      Math.max(b.profitAmount, b.pendingPaymentAmount, b.notFinalAmount)
    )
  );
  const yMax = getNiceUpperBound(maxDataValue);
  const yTicks = [0, 0.25, 0.5, 0.75, 1];

  const getPointX = (i: number) =>
    buckets.length === 1
      ? padLeft + plotW / 2
      : padLeft + (i / (buckets.length - 1)) * plotW;

  const profitPoints = buckets.map((b, i) => ({
    x: getPointX(i),
    y: baselineY - (b.profitAmount / yMax) * plotH,
  }));

  const pendingPayPoints = buckets.map((b, i) => ({
    x: getPointX(i),
    y: baselineY - (b.pendingPaymentAmount / yMax) * plotH,
  }));

  const notFinalPoints = buckets.map((b, i) => ({
    x: getPointX(i),
    y: baselineY - (b.notFinalAmount / yMax) * plotH,
  }));

  const profitLinePath = buildSmoothLinePath(profitPoints);
  const profitAreaPath = buildSmoothAreaPath(profitPoints, baselineY);
  const pendingPayLinePath = buildSmoothLinePath(pendingPayPoints);
  const notFinalLinePath = buildSmoothLinePath(notFinalPoints);

  const activeBucket =
    hoveredIdx !== null && buckets[hoveredIdx] ? buckets[hoveredIdx] : null;
  const activePoint =
    hoveredIdx !== null && profitPoints[hoveredIdx]
      ? profitPoints[hoveredIdx]
      : null;

  const xLabelStride = buckets.length > 10 ? Math.ceil(buckets.length / 6) : 1;

  return (
    <div className="border border-slate-200 rounded-xl bg-white p-5 flex flex-col justify-between gap-4 h-full">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            Profit &amp; Payment Trend
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {dateRange === 'today'
              ? 'Today in 4-hour IST intervals'
              : dateRange === '7d'
                ? 'Daily performance across the last 7 days'
                : dateRange === '30d'
                  ? '3-day revenue intervals across the last 30 days'
                  : 'Received profit vs. pending payment & deals in progress'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3.5 text-xs text-slate-600 shrink-0">
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-emerald-600 rounded-full" />
            <span>Profit (Paid)</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 border-t-2 border-dashed border-amber-500" />
            <span>Pending Payment</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 border-t-2 border-dotted border-slate-400" />
            <span>Not Final</span>
          </div>
        </div>
      </div>

      <div className="relative">
        {activeBucket && activePoint && (
          <div className="mb-2 sm:mb-0 sm:absolute sm:top-2 sm:right-3 z-10 pointer-events-none border border-slate-200 bg-white/95 backdrop-blur-xs rounded-lg px-3 py-2 shadow-sm text-xs space-y-1 min-w-[215px]">
            <div className="font-semibold text-slate-900">
              {activeBucket.fullLabel}
            </div>
            <div className="flex items-center justify-between gap-4 font-mono tabular-nums">
              <span className="text-emerald-700">
                Profit ({activeBucket.paidFinalCount})
              </span>
              <span className="font-semibold text-emerald-700">
                {formatINR(activeBucket.profitAmount)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4 font-mono tabular-nums">
              <span className="text-amber-700">
                Pending Pay ({activeBucket.paymentPendingCount})
              </span>
              <span className="font-semibold text-amber-700">
                {formatINR(activeBucket.pendingPaymentAmount)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4 font-mono tabular-nums">
              <span className="text-slate-600">
                Not Final ({activeBucket.notFinalCount})
              </span>
              <span className="font-semibold text-slate-700">
                {formatINR(activeBucket.notFinalAmount)}
              </span>
            </div>
          </div>
        )}

        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="Profit, pending payment, and not final deals trend chart"
          className="w-full h-auto overflow-visible select-none"
          onMouseLeave={() => setHoveredIdx(null)}
        >
          <defs>
            <linearGradient
              id="profitAreaGradient"
              x1="0"
              y1="0"
              x2="0"
              y2="1"
            >
              <stop offset="0%" stopColor="#16A34A" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#16A34A" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {yTicks.map((ratio) => {
            const y = baselineY - ratio * plotH;
            const val = yMax * ratio;
            return (
              <g key={ratio}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke={ratio === 0 ? '#CBD5E1' : '#E2E8F0'}
                  strokeDasharray={ratio === 0 ? undefined : '3 3'}
                  strokeWidth="1"
                />
                <text
                  x={padLeft - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  className="fill-slate-400 text-[10px] font-mono tabular-nums"
                >
                  {formatCompactINR(val)}
                </text>
              </g>
            );
          })}

          {profitAreaPath && (
            <path d={profitAreaPath} fill="url(#profitAreaGradient)" />
          )}

          {notFinalLinePath && (
            <path
              d={notFinalLinePath}
              fill="none"
              stroke="#94A3B8"
              strokeWidth="1.75"
              strokeDasharray="2 4"
              strokeLinecap="round"
            />
          )}

          {pendingPayLinePath && (
            <path
              d={pendingPayLinePath}
              fill="none"
              stroke="#D97706"
              strokeWidth="2"
              strokeDasharray="5 4"
              strokeLinecap="round"
            />
          )}

          {profitLinePath && (
            <path
              d={profitLinePath}
              fill="none"
              stroke="#16A34A"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
          )}

          {hoveredIdx !== null && activePoint && (
            <line
              x1={activePoint.x}
              y1={padTop}
              x2={activePoint.x}
              y2={baselineY}
              stroke="#94A3B8"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
          )}

          {buckets.map((b, i) => {
            const pPt = profitPoints[i];
            const pendPt = pendingPayPoints[i];
            const nfPt = notFinalPoints[i];
            const isActive = hoveredIdx === i;
            const showLabel =
              i === 0 || i === buckets.length - 1 || i % xLabelStride === 0;
            const sliceW =
              buckets.length <= 1
                ? plotW
                : plotW / Math.max(1, buckets.length - 1);

            return (
              <g key={b.key}>
                <circle
                  cx={nfPt.x}
                  cy={nfPt.y}
                  r={isActive ? 4 : 2}
                  fill="#FFFFFF"
                  stroke="#94A3B8"
                  strokeWidth={isActive ? 2 : 1.5}
                />
                <circle
                  cx={pendPt.x}
                  cy={pendPt.y}
                  r={isActive ? 4.5 : 2.5}
                  fill="#FFFFFF"
                  stroke="#D97706"
                  strokeWidth={isActive ? 2.5 : 1.75}
                />
                <circle
                  cx={pPt.x}
                  cy={pPt.y}
                  r={isActive ? 5 : 3}
                  fill={isActive ? '#16A34A' : '#FFFFFF'}
                  stroke="#16A34A"
                  strokeWidth={isActive ? 2.5 : 2}
                />

                {showLabel && (
                  <text
                    x={pPt.x}
                    y={height - 10}
                    textAnchor="middle"
                    className={`text-[10px] font-mono tabular-nums ${
                      isActive ? 'fill-slate-900 font-semibold' : 'fill-slate-400'
                    }`}
                  >
                    {b.label}
                  </text>
                )}

                <rect
                  x={Math.max(padLeft, pPt.x - sliceW / 2)}
                  y={padTop}
                  width={sliceW}
                  height={plotH + padBottom}
                  fill="transparent"
                  className="cursor-pointer"
                  onMouseEnter={() => setHoveredIdx(i)}
                  onFocus={() => setHoveredIdx(i)}
                  tabIndex={0}
                  aria-label={`${b.fullLabel}: Profit ${formatINR(b.profitAmount)}, Pending Payment ${formatINR(b.pendingPaymentAmount)}, Not Final ${formatINR(b.notFinalAmount)}`}
                />
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

function DealBreakdownChart({
  services,
  paidFinalCount,
  paymentPendingCount,
  notFinalCount,
  totalProfit,
  pendingPaymentValue,
  notFinalValue,
  closeRatePct,
  activeServiceFilter,
  onSelectService,
}: {
  services: ServiceBreakdownMetrics[];
  paidFinalCount: number;
  paymentPendingCount: number;
  notFinalCount: number;
  totalProfit: number;
  pendingPaymentValue: number;
  notFinalValue: number;
  closeRatePct: number;
  activeServiceFilter: DashboardServiceFilter;
  onSelectService: (target: WorkSectionTarget) => void;
}) {
  const [hoveredService, setHoveredService] =
    useState<WorkSectionTarget | null>(null);

  const totalDeals = paidFinalCount + paymentPendingCount + notFinalCount;
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const paidStroke =
    totalDeals > 0 ? (paidFinalCount / totalDeals) * circumference : 0;
  const unpaidStroke =
    totalDeals > 0 ? (paymentPendingCount / totalDeals) * circumference : 0;

  const width = 420;
  const height = 190;
  const padLeft = 50;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 32;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const baselineY = padTop + plotH;

  const maxAmount = Math.max(
    0,
    ...services.map((s) =>
      Math.max(s.profitAmount, s.pendingPaymentAmount, s.notFinalAmount)
    )
  );
  const yMax = getNiceUpperBound(maxAmount);
  const yTicks = [0, 0.5, 1];

  const hoveredItem = hoveredService
    ? services.find((s) => s.service === hoveredService) ?? null
    : null;

  return (
    <div className="border border-slate-200 rounded-xl bg-white p-5 flex flex-col justify-between gap-4 h-full">
      <div>
        <h2 className="text-sm font-bold text-slate-900">
          Deal &amp; Payment Breakdown
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Paid profit, pending payment &amp; deals in progress by service
        </p>
      </div>

      {/* 3-State Donut Ring */}
      <div className="flex items-center gap-5 pb-4 border-b border-slate-100">
        <div className="relative w-24 h-24 shrink-0">
          <svg
            viewBox="0 0 88 88"
            className="w-full h-full -rotate-90"
            role="img"
            aria-label={`Deal conversion rate ${closeRatePct}%`}
          >
            <circle
              cx="44"
              cy="44"
              r={radius}
              fill="none"
              stroke="#E2E8F0"
              strokeWidth="9"
            />
            {unpaidStroke > 0 && (
              <circle
                cx="44"
                cy="44"
                r={radius}
                fill="none"
                stroke="#F59E0B"
                strokeWidth="9"
                strokeDasharray={`${unpaidStroke} ${circumference}`}
                strokeDashoffset={-paidStroke}
              />
            )}
            {paidStroke > 0 && (
              <circle
                cx="44"
                cy="44"
                r={radius}
                fill="none"
                stroke="#16A34A"
                strokeWidth="9"
                strokeDasharray={`${paidStroke} ${circumference}`}
              />
            )}
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-base font-bold font-mono tabular-nums text-slate-900">
              {closeRatePct}%
            </span>
            <span className="text-[10px] text-slate-500">Final</span>
          </div>
        </div>

        <div className="flex-1 min-w-0 space-y-1.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-slate-700">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 shrink-0" />
              <span>Deal Final ({paidFinalCount})</span>
            </div>
            <span className="font-mono font-semibold tabular-nums text-emerald-700">
              {formatINR(totalProfit)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-slate-700">
              <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 shrink-0" />
              <span>Pay Pending ({paymentPendingCount})</span>
            </div>
            <span className="font-mono font-semibold tabular-nums text-amber-700">
              {formatINR(pendingPaymentValue)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-slate-700">
              <span className="w-2.5 h-2.5 rounded-xs bg-slate-300 shrink-0" />
              <span>Not Final ({notFinalCount})</span>
            </div>
            <span className="font-mono font-semibold tabular-nums text-slate-600">
              {formatINR(notFinalValue)}
            </span>
          </div>
        </div>
      </div>

      {/* Service-wise 3-Bar Comparison Chart */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-[11px] text-slate-500 min-h-[18px]">
          {hoveredItem ? (
            <span className="font-medium text-slate-800 truncate">
              {hoveredItem.shortLabel}:{' '}
              <span className="font-mono tabular-nums text-emerald-700">
                {formatINR(hoveredItem.profitAmount)} Paid
              </span>{' '}
              ·{' '}
              <span className="font-mono tabular-nums text-amber-700">
                {formatINR(hoveredItem.pendingPaymentAmount)} Unpaid
              </span>{' '}
              ·{' '}
              <span className="font-mono tabular-nums text-slate-600">
                {hoveredItem.notFinalCount} In Progress
              </span>
            </span>
          ) : (
            <span>Service revenue comparison (click bar to open)</span>
          )}
        </div>

        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="Service profit, pending payment, and not final comparison chart"
          className="w-full h-auto overflow-visible select-none"
          onMouseLeave={() => setHoveredService(null)}
        >
          {yTicks.map((ratio) => {
            const y = baselineY - ratio * plotH;
            return (
              <g key={ratio}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke={ratio === 0 ? '#CBD5E1' : '#E2E8F0'}
                  strokeDasharray={ratio === 0 ? undefined : '3 3'}
                  strokeWidth="1"
                />
                <text
                  x={padLeft - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  className="fill-slate-400 text-[10px] font-mono tabular-nums"
                >
                  {formatCompactINR(yMax * ratio)}
                </text>
              </g>
            );
          })}

          {services.map((svc, idx) => {
            const groupW = plotW / services.length;
            const groupCenterX = padLeft + groupW * idx + groupW / 2;
            const barW = 16;
            const gap = 5;
            const totalBarsW = barW * 3 + gap * 2;
            const startX = groupCenterX - totalBarsW / 2;

            const profitH = Math.max(
              svc.profitAmount > 0 ? 3 : 0,
              (svc.profitAmount / yMax) * plotH
            );
            const unpaidH = Math.max(
              svc.pendingPaymentAmount > 0 ? 3 : 0,
              (svc.pendingPaymentAmount / yMax) * plotH
            );
            const notFinalH = Math.max(
              svc.notFinalAmount > 0 ? 3 : 0,
              (svc.notFinalAmount / yMax) * plotH
            );

            const isDimmed =
              activeServiceFilter !== 'all' &&
              activeServiceFilter !== svc.service;
            const isHovered = hoveredService === svc.service;

            return (
              <g
                key={svc.service}
                className="cursor-pointer"
                opacity={isDimmed ? 0.35 : 1}
                onMouseEnter={() => setHoveredService(svc.service)}
                onClick={() => onSelectService(svc.service)}
              >
                {isHovered && (
                  <rect
                    x={startX - 7}
                    y={padTop}
                    width={totalBarsW + 14}
                    height={plotH}
                    rx={6}
                    fill="#F8FAFC"
                  />
                )}

                <rect
                  x={startX}
                  y={baselineY - profitH}
                  width={barW}
                  height={profitH}
                  rx={3.5}
                  fill="#16A34A"
                />

                <rect
                  x={startX + barW + gap}
                  y={baselineY - unpaidH}
                  width={barW}
                  height={unpaidH}
                  rx={3.5}
                  fill="#F59E0B"
                />

                <rect
                  x={startX + (barW + gap) * 2}
                  y={baselineY - notFinalH}
                  width={barW}
                  height={notFinalH}
                  rx={3.5}
                  fill="#94A3B8"
                />

                <text
                  x={groupCenterX}
                  y={height - 10}
                  textAnchor="middle"
                  className={`text-[11px] font-medium ${
                    isHovered || activeServiceFilter === svc.service
                      ? 'fill-slate-900 font-semibold'
                      : 'fill-slate-600'
                  }`}
                >
                  {svc.shortLabel}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

function ExpandableDealsListRow({
  panelKey,
  title,
  emptyText,
  deals,
  totalAmount,
  accent,
  onClose,
  onLocateDeal,
}: {
  panelKey: string;
  title: string;
  emptyText: string;
  deals: TaggedDealRecord[];
  totalAmount: number;
  accent: 'amber' | 'blue';
  onClose: () => void;
  onLocateDeal: (
    target: WorkSectionTarget,
    clientId: string,
    accent: 'amber' | 'blue'
  ) => void;
}) {
  const isAmber = accent === 'amber';

  return (
    <motion.section
      key={panelKey}
      aria-label={title}
      initial={{ opacity: 0, height: 0, y: -8 }}
      animate={{ opacity: 1, height: 'auto', y: 0 }}
      exit={{ opacity: 0, height: 0, y: -6 }}
      transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
      className="overflow-hidden"
    >
      <div
        className={`border rounded-xl bg-white overflow-hidden ${
          isAmber ? 'border-amber-200' : 'border-blue-200'
        }`}
      >
        <div
          className={`px-5 py-3.5 border-b flex flex-wrap items-center justify-between gap-2 ${
            isAmber
              ? 'border-amber-100 bg-amber-50/40'
              : 'border-blue-100 bg-blue-50/35'
          }`}
        >
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
            <h2 className="text-sm font-bold text-slate-900">{title}</h2>
            <span
              className={`text-xs font-mono font-semibold tabular-nums ${
                isAmber ? 'text-amber-700' : 'text-blue-700'
              }`}
            >
              {deals.length} {deals.length === 1 ? 'client' : 'clients'} ·{' '}
              {formatINR(totalAmount)}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden sm:inline text-xs text-slate-500">
              Click any client to jump to their section
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label={`Close ${title}`}
              className={`p-1 text-slate-400 hover:text-slate-700 rounded-lg transition-colors cursor-pointer ${
                isAmber ? 'hover:bg-amber-100/60' : 'hover:bg-blue-100/60'
              }`}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {deals.length === 0 ? (
          <div className="px-5 py-6 text-center text-xs text-slate-500">
            {emptyText}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
            {deals.map((item, idx) => {
              const displayName =
                item.client.name.trim() ||
                item.client.phone.trim() ||
                item.client.gmail.trim() ||
                'Saved Client';
              return (
                <motion.button
                  key={`${item.service}:${item.client.id}`}
                  type="button"
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{
                    duration: 0.2,
                    delay: Math.min(idx * 0.03, 0.24),
                    ease: [0.16, 1, 0.3, 1],
                  }}
                  onClick={() =>
                    onLocateDeal(item.service, item.client.id, accent)
                  }
                  className={`w-full px-5 py-3 text-left transition-colors flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 cursor-pointer group focus-visible:outline-none ${
                    isAmber
                      ? 'hover:bg-amber-50/45 focus-visible:bg-amber-50/70'
                      : 'hover:bg-blue-50/40 focus-visible:bg-blue-50/60'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-sm font-semibold text-slate-900 group-hover:text-blue-700 transition-colors truncate">
                        {displayName}
                      </span>
                      {item.client.name.trim() && item.client.phone.trim() && (
                        <span className="text-xs font-mono text-slate-500 tabular-nums shrink-0">
                          {item.client.phone}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 mt-0.5">
                      <span className="font-medium text-slate-700">
                        {item.service}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatSlashDate(item.effectiveTimestampMs)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                    <span
                      className={`text-sm font-mono font-semibold tabular-nums ${
                        isAmber ? 'text-amber-700' : 'text-slate-700'
                      }`}
                    >
                      {formatINR(item.safePrice)}
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 group-hover:text-blue-700 whitespace-nowrap">
                      <span>Go to client</span>
                      <ArrowUpRight className="w-3.5 h-3.5 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                    </span>
                  </div>
                </motion.button>
              );
            })}
          </div>
        )}
      </div>
    </motion.section>
  );
}

export function DashboardView({
  metaAdClients,
  websiteClients,
  managementClients,
  loading,
  nowMs,
  onOpenMobileMenu,
  onNavigateService,
  onInspectDeal,
  onLocateDeal,
}: DashboardViewProps) {
  const [dateRange, setDateRange] = useState<DashboardDateRange>('all');
  const [serviceFilter, setServiceFilter] =
    useState<DashboardServiceFilter>('all');
  const [expandedPanel, setExpandedPanel] =
    useState<ExpandedDealPanel>('none');

  const analytics = useMemo(
    () =>
      computeDashboardAnalytics({
        metaAdClients,
        websiteClients,
        managementClients,
        dateRange,
        serviceFilter,
        nowMs,
      }),
    [
      metaAdClients,
      websiteClients,
      managementClients,
      dateRange,
      serviceFilter,
      nowMs,
    ]
  );

  const {
    summary,
    services,
    trendBuckets,
    recentDeals,
    pendingPaymentDeals,
    notFinalDeals,
  } = analytics;

  const totalAllServicesCount =
    metaAdClients.length + websiteClients.length + managementClients.length;

  const togglePanel = (panel: Exclude<ExpandedDealPanel, 'none'>) => {
    setExpandedPanel((prev) => (prev === panel ? 'none' : panel));
  };

  return (
    <div className="flex-1 min-w-0 flex flex-col">
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-4 sm:px-8 py-3.5">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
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
              Dashboard
            </h1>
          </div>

          <div
            role="group"
            aria-label="Dashboard date range"
            className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto max-w-full"
          >
            {DATE_RANGE_OPTIONS.map((opt) => {
              const active = dateRange === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setDateRange(opt.value)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      <main className="flex-1 px-4 sm:px-8 py-6">
        <div className="max-w-6xl mx-auto space-y-6">
          {/* Service Focus Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="group"
              aria-label="Filter dashboard by service"
              className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto max-w-full"
            >
              {SERVICE_FILTER_OPTIONS.map((opt) => {
                const active = serviceFilter === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setServiceFilter(opt.value)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white text-blue-700 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
              <span>
                Total Pipeline: {formatINR(summary.totalPipelineValue)}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {summary.totalDeals} {summary.totalDeals === 1 ? 'deal' : 'deals'}
              </span>
            </div>
          </div>

          {loading ? (
            <div className="space-y-6 animate-pulse">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="h-28 rounded-xl border border-slate-200 bg-white p-5 space-y-3"
                  >
                    <div className="h-3 w-28 bg-slate-100 rounded" />
                    <div className="h-7 w-32 bg-slate-100 rounded" />
                    <div className="h-3 w-36 bg-slate-100 rounded" />
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {[1, 2, 3].map((n) => (
                  <div
                    key={n}
                    className="h-36 rounded-xl border border-slate-200 bg-white p-5 space-y-3"
                  >
                    <div className="h-4 w-40 bg-slate-100 rounded" />
                    <div className="h-6 w-28 bg-slate-100 rounded" />
                    <div className="h-2 w-full bg-slate-100 rounded" />
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <div className="lg:col-span-7 h-80 rounded-xl border border-slate-200 bg-white" />
                <div className="lg:col-span-5 h-80 rounded-xl border border-slate-200 bg-white" />
              </div>
            </div>
          ) : (
            <>
              {/* 4-Box KPI Summary Strip */}
              <section
                aria-label="Business profit and deal summary"
                className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4"
              >
                <div className="border border-slate-200 rounded-xl bg-white p-5 space-y-2">
                  <div className="text-xs font-medium text-slate-500">
                    Business Profit (Paid)
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700">
                    {formatINR(summary.totalProfit)}
                  </div>
                  <div className="text-xs text-slate-500 font-mono tabular-nums">
                    {summary.paidFinalCount} paid deals · {summary.profitSharePct}% of pipeline
                  </div>
                </div>

                <div
                  role="button"
                  tabIndex={0}
                  aria-expanded={expandedPanel === 'pending_payment'}
                  onClick={() => togglePanel('pending_payment')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      togglePanel('pending_payment');
                    }
                  }}
                  className={`border rounded-xl p-5 space-y-2 transition-colors cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40 ${
                    expandedPanel === 'pending_payment'
                      ? 'border-amber-400 bg-amber-50/35'
                      : 'border-slate-200 bg-white hover:border-amber-300 hover:bg-amber-50/15'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-500">
                      Pending Payment
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-amber-600 shrink-0 transition-transform duration-200 ${
                        expandedPanel === 'pending_payment' ? 'rotate-180' : ''
                      }`}
                    />
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-amber-700">
                    {formatINR(summary.pendingPaymentValue)}
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
                    <span className="text-slate-500">
                      {summary.paymentPendingCount} deal final, unpaid
                    </span>
                    <span className="text-amber-700 font-sans font-medium whitespace-nowrap">
                      {expandedPanel === 'pending_payment'
                        ? 'Hide list'
                        : 'View clients'}
                    </span>
                  </div>
                </div>

                <div
                  role="button"
                  tabIndex={0}
                  aria-expanded={expandedPanel === 'not_final'}
                  onClick={() => togglePanel('not_final')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      togglePanel('not_final');
                    }
                  }}
                  className={`border rounded-xl p-5 space-y-2 transition-colors cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 ${
                    expandedPanel === 'not_final'
                      ? 'border-blue-400 bg-blue-50/35'
                      : 'border-slate-200 bg-white hover:border-blue-300 hover:bg-blue-50/15'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-500">
                      Deal Not Final
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-blue-600 shrink-0 transition-transform duration-200 ${
                        expandedPanel === 'not_final' ? 'rotate-180' : ''
                      }`}
                    />
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-blue-700">
                    {summary.notFinalCount}
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
                    <span className="text-slate-500">
                      {formatINR(summary.notFinalValue)} in progress
                    </span>
                    <span className="text-blue-700 font-sans font-medium whitespace-nowrap">
                      {expandedPanel === 'not_final'
                        ? 'Hide list'
                        : 'View clients'}
                    </span>
                  </div>
                </div>

                <div className="border border-slate-200 rounded-xl bg-white p-5 space-y-2">
                  <div className="text-xs font-medium text-slate-500">
                    Deals Finalized
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                    {summary.totalFinalizedCount}
                  </div>
                  <div className="text-xs text-slate-500 font-mono tabular-nums">
                    <span className="text-emerald-700 font-medium">
                      {summary.paidFinalCount} paid
                    </span>{' '}
                    ·{' '}
                    <span className="text-amber-700 font-medium">
                      {summary.paymentPendingCount} unpaid
                    </span>
                  </div>
                </div>
              </section>

              {/* Expandable Client List Row for Pending Payment OR Deals Not Final */}
              <AnimatePresence mode="wait" initial={false}>
                {expandedPanel === 'pending_payment' && (
                  <ExpandableDealsListRow
                    panelKey="pending-payment-panel"
                    title="Pending Payment Clients (Deal Final · Unpaid)"
                    emptyText="No unpaid finalized deals in this filter — all finalized deals are paid."
                    deals={pendingPaymentDeals}
                    totalAmount={summary.pendingPaymentValue}
                    accent="amber"
                    onClose={() => setExpandedPanel('none')}
                    onLocateDeal={onLocateDeal}
                  />
                )}
                {expandedPanel === 'not_final' && (
                  <ExpandableDealsListRow
                    panelKey="not-final-panel"
                    title="Deals Not Final (In Progress Clients)"
                    emptyText="No deals in progress in this filter — all tracked deals are finalized."
                    deals={notFinalDeals}
                    totalAmount={summary.notFinalValue}
                    accent="blue"
                    onClose={() => setExpandedPanel('none')}
                    onLocateDeal={onLocateDeal}
                  />
                )}
              </AnimatePresence>

              {/* 3 Service Boxes: Meta Ad, Website, Management */}
              <section
                aria-label="Service breakdown boxes"
                className="grid grid-cols-1 md:grid-cols-3 gap-4"
              >
                {services.map((svc) => {
                  const isFocused = serviceFilter === svc.service;
                  return (
                    <button
                      key={svc.service}
                      type="button"
                      onClick={() => onNavigateService(svc.service)}
                      className={`text-left border rounded-xl bg-white p-5 space-y-3.5 transition-colors cursor-pointer group ${
                        isFocused
                          ? 'border-blue-400 bg-blue-50/15'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-slate-900 truncate">
                          {svc.service}
                        </span>
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 group-hover:text-blue-700 shrink-0">
                          <span>Open</span>
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </span>
                      </div>

                      <div className="flex items-baseline justify-between gap-2">
                        <div>
                          <div className="text-[11px] text-slate-400">
                            Profit (Paid)
                          </div>
                          <div className="text-xl font-bold font-mono tabular-nums text-emerald-700">
                            {formatINR(svc.profitAmount)}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[11px] text-slate-400">
                            Pending Payment
                          </div>
                          <div className="text-sm font-semibold font-mono tabular-nums text-amber-700">
                            {formatINR(svc.pendingPaymentAmount)}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-1.5 pt-1 border-t border-slate-100">
                        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                          <span className="text-slate-600">
                            Paid: {svc.paidFinalCount} · Unpaid:{' '}
                            {svc.paymentPendingCount} · Progress:{' '}
                            {svc.notFinalCount}
                          </span>
                          <span className="font-semibold text-slate-900">
                            {svc.closeRatePct}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
                          {svc.totalCount > 0 && (
                            <>
                              <div
                                className="h-full bg-emerald-600"
                                style={{
                                  width: `${(svc.paidFinalCount / svc.totalCount) * 100}%`,
                                }}
                              />
                              <div
                                className="h-full bg-amber-400"
                                style={{
                                  width: `${(svc.paymentPendingCount / svc.totalCount) * 100}%`,
                                }}
                              />
                              <div
                                className="h-full bg-slate-300"
                                style={{
                                  width: `${(svc.notFinalCount / svc.totalCount) * 100}%`,
                                }}
                              />
                            </>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </section>

              {summary.totalDeals === 0 ? (
                <section className="border border-slate-200 rounded-xl bg-slate-50/40 p-10 text-center space-y-3">
                  <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 flex items-center justify-center mx-auto text-blue-600">
                    <TrendingUp className="w-5 h-5" />
                  </div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    {totalAllServicesCount === 0
                      ? 'No work deals recorded yet'
                      : 'No deals found in this date range or service filter'}
                  </h2>
                  <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                    {totalAllServicesCount === 0
                      ? 'Add clients in Meta Ad Development, Website Development, or Management Development to track real-time profit, pending payments, and Deal Final charts.'
                      : 'Try switching back to All Time or All Services to view your full profit and deal history.'}
                  </p>
                  <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                    {(dateRange !== 'all' || serviceFilter !== 'all') && (
                      <button
                        type="button"
                        onClick={() => {
                          setDateRange('all');
                          setServiceFilter('all');
                        }}
                        className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
                      >
                        Show All Time
                      </button>
                    )}
                    {totalAllServicesCount === 0 && (
                      <button
                        type="button"
                        onClick={() => onNavigateService('Meta Ad Development')}
                        className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
                      >
                        Open Meta Ad Development
                      </button>
                    )}
                  </div>
                </section>
              ) : (
                <>
                  {/* Charts Workspace */}
                  <section
                    aria-label="Profit and deal analytics charts"
                    className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch"
                  >
                    <div className="lg:col-span-7 flex flex-col">
                      <ProfitTrendChart
                        buckets={trendBuckets}
                        dateRange={dateRange}
                      />
                    </div>
                    <div className="lg:col-span-5 flex flex-col">
                      <DealBreakdownChart
                        services={services}
                        paidFinalCount={summary.paidFinalCount}
                        paymentPendingCount={summary.paymentPendingCount}
                        notFinalCount={summary.notFinalCount}
                        totalProfit={summary.totalProfit}
                        pendingPaymentValue={summary.pendingPaymentValue}
                        notFinalValue={summary.notFinalValue}
                        closeRatePct={summary.closeRatePct}
                        activeServiceFilter={serviceFilter}
                        onSelectService={onNavigateService}
                      />
                    </div>
                  </section>

                  {/* Recent Deals Ledger */}
                  <section className="border border-slate-200 rounded-xl bg-white overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-bold text-slate-900">
                          Recent Deals Ledger
                        </h2>
                        <p className="text-xs text-slate-500">
                          Click any deal to open and update it directly
                        </p>
                      </div>
                      <span className="text-xs font-mono text-slate-400 tabular-nums">
                        Showing {recentDeals.length} of {summary.totalDeals}
                      </span>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-400 bg-slate-50/50">
                            <th className="py-2.5 px-5">Client</th>
                            <th className="py-2.5 px-4">Service</th>
                            <th className="py-2.5 px-4">Status</th>
                            <th className="py-2.5 px-4">Date</th>
                            <th className="py-2.5 px-5 text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-xs">
                          {recentDeals.map((item) => {
                            const displayName =
                              item.client.name.trim() ||
                              item.client.phone.trim() ||
                              item.client.gmail.trim() ||
                              'Saved Client';
                            return (
                              <tr
                                key={`${item.service}:${item.client.id}`}
                                onClick={() =>
                                  onInspectDeal(item.service, item.client.id)
                                }
                                className="hover:bg-slate-50 transition-colors cursor-pointer"
                              >
                                <td className="py-3 px-5 font-medium text-slate-900 max-w-[200px] truncate">
                                  {displayName}
                                </td>
                                <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                                  {item.service}
                                </td>
                                <td className="py-3 px-4 whitespace-nowrap">
                                  <span
                                    className={`inline-flex items-center gap-1.5 font-medium ${
                                      item.status === 'final_paid'
                                        ? 'text-emerald-700'
                                        : item.status === 'final_unpaid'
                                          ? 'text-amber-700'
                                          : 'text-slate-600'
                                    }`}
                                  >
                                    {item.status === 'final_paid' ? (
                                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                    ) : item.status === 'final_unpaid' ? (
                                      <Clock className="w-3.5 h-3.5 shrink-0" />
                                    ) : (
                                      <Circle className="w-3.5 h-3.5 shrink-0" />
                                    )}
                                    <span>
                                      {item.status === 'final_paid'
                                        ? 'Deal Final'
                                        : item.status === 'final_unpaid'
                                          ? 'Payment Pending'
                                          : 'Not Final'}
                                    </span>
                                  </span>
                                </td>
                                <td className="py-3 px-4 font-mono text-slate-500 tabular-nums whitespace-nowrap">
                                  {formatSlashDate(item.effectiveTimestampMs)}
                                </td>
                                <td className="py-3 px-5 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                                  {formatINR(item.safePrice)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
