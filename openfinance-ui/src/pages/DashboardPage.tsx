import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { useToday } from '@/hooks/useReportingCalendar';
import { decimalValue, ExactDecimal } from '@/utils/exact-decimal';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Plus, ChevronDown, GripVertical, SlidersHorizontal } from 'lucide-react';
import { Responsive } from 'react-grid-layout/legacy';
import {
  getBreakpointFromWidth,
  useContainerWidth,
  type Layout,
  type ResponsiveLayouts,
} from 'react-grid-layout';
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';
import { isAxiosError } from 'axios';
import { parseISO } from 'date-fns';
import { useTranslation } from 'react-i18next';
import { GRID_LAYOUT_BREAKPOINTS, GRID_LAYOUT_COLS } from '@/constants/breakpoints';
import { RESIZE_EVENT_DELAY_MS } from '@/constants/timing';

import {
  useDashboardSummary,
  useCashFlow,
  useNetWorthHistory,
  useAssetAllocation,
  usePortfolioPerformance,
  useBorrowingCapacity,
  useNetWorthAllocation,
  useEstimatedInterest,
  useTransactionsByPeriod,
} from '../hooks/useDashboard';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import AccountLiquidityCard from '@/components/dashboard/AccountLiquidityCard';
import NetWorthCard from '../components/dashboard/NetWorthCard';
import RecentTransactionsCard from '../components/dashboard/RecentTransactionsCard';
import CashFlowChart from '../components/dashboard/CashFlowChart';
import NetWorthTrendChart from '../components/dashboard/NetWorthTrendChart';
import CurrencyBreakdown from '../components/dashboard/CurrencyBreakdown';
import InstitutionBreakdown from '../components/dashboard/InstitutionBreakdown';
import AssetAllocationChart from '../components/dashboard/AssetAllocationChart';
import PortfolioPerformanceCards from '../components/dashboard/PortfolioPerformanceCards';
import InsightsCard from '../components/dashboard/InsightsCard';
import BorrowingCapacityCard from '../components/dashboard/BorrowingCapacityCard';
import NetWorthAllocationChart from '../components/dashboard/NetWorthAllocationChart';
import CashFlowCalendar from '@/components/dashboard/CashFlowCalendar';
import CashflowSankeyCard from '../components/dashboard/CashflowSankeyCard';
import EstimatedInterestCard from '../components/dashboard/EstimatedInterestCard';
import PeriodSelector from '@/components/ui/PeriodSelector';
import {
  restoreDashboardPeriod,
  resolveDashboardPeriod,
  type PeriodSelection,
} from '@/utils/dashboard-period';
import BudgetProgressCard from '../components/dashboard/BudgetProgressCard';
import RssFeedCard from '../components/dashboard/RssFeedCard';
import BalanceVariationCard from '../components/dashboard/BalanceVariationCard';
import FinancialMap from '../components/dashboard/FinancialMap';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { AnimatedNumber } from '@/components/ui/AnimatedNumber';
import { useSecondaryConversion } from '@/hooks/useSecondaryConversion';
import { percentage } from '@/utils/money';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { CreateTransactionDialog } from '@/components/transactions/CreateTransactionDialog';

type DashboardBreakpoint = keyof typeof GRID_LAYOUT_COLS;

type DashboardCardId =
  | 'netWorth'
  | 'accountLiquidity'
  | 'insights'
  | 'currency'
  | 'cashFlow'
  | 'cashflowSankey'
  | 'dailyCashFlow'
  | 'recentTransactions'
  | 'netWorthTrend'
  | 'portfolioPerformance'
  | 'assetAllocation'
  | 'borrowingCapacity'
  | 'netWorthAllocation'
  | 'estimatedInterest'
  | 'institutionBreakdown'
  | 'budgetProgress'
  | 'financeNews'
  | 'financialMap'
  | 'balanceVariation';

interface DashboardCardConfig {
  id: DashboardCardId;
  label: string;
  description: string;
  isAvailable: boolean;
  isLoading?: boolean;
  render: () => ReactNode;
}

const DEFAULT_CARD_ORDER: DashboardCardId[] = [
  'netWorth',
  'accountLiquidity',
  'insights',
  'currency',
  'institutionBreakdown',
  'budgetProgress',
  'financialMap',
  'financeNews',
  'cashFlow',
  'borrowingCapacity',
  'cashflowSankey',
  'dailyCashFlow',
  'recentTransactions',
  'netWorthTrend',
  'portfolioPerformance',
  'assetAllocation',
  'netWorthAllocation',
  'estimatedInterest',
  'balanceVariation',
];

const STORAGE_KEY = 'open_finance_dashboard_layouts';
const VISIBILITY_STORAGE_KEY = 'open_finance_dashboard_card_visibility';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const generateDefaultLayouts = (): Record<string, any> => ({
  lg: [
    { i: 'netWorth', x: 0, y: 0, w: 4, h: 5, minW: 3, minH: 4 },
    { i: 'accountLiquidity', x: 4, y: 0, w: 4, h: 5, minW: 3, minH: 4 },
    { i: 'currency', x: 8, y: 0, w: 4, h: 5, minW: 3, minH: 4 },

    { i: 'insights', x: 0, y: 5, w: 4, h: 7, minW: 3, minH: 4 },
    { i: 'institutionBreakdown', x: 4, y: 5, w: 4, h: 7, minW: 3, minH: 5 },
    { i: 'budgetProgress', x: 8, y: 5, w: 4, h: 7, minW: 4, minH: 5 },

    { i: 'financialMap', x: 0, y: 12, w: 8, h: 9, minW: 4, minH: 7 },
    { i: 'financeNews', x: 8, y: 12, w: 4, h: 9, minW: 3, minH: 6 },

    { i: 'cashFlow', x: 0, y: 21, w: 8, h: 9, minW: 6, minH: 6 },
    { i: 'borrowingCapacity', x: 8, y: 21, w: 4, h: 9, minW: 3, minH: 6 },

    { i: 'cashflowSankey', x: 0, y: 30, w: 12, h: 10, minW: 6, minH: 6 },

    { i: 'dailyCashFlow', x: 0, y: 40, w: 12, h: 9, minW: 6, minH: 6 },

    { i: 'recentTransactions', x: 0, y: 49, w: 4, h: 8, minW: 3, minH: 5 },
    { i: 'netWorthTrend', x: 4, y: 49, w: 8, h: 8, minW: 4, minH: 5 },

    { i: 'portfolioPerformance', x: 0, y: 57, w: 12, h: 8, minW: 6, minH: 6 },

    { i: 'assetAllocation', x: 0, y: 65, w: 4, h: 9, minW: 3, minH: 6 },
    { i: 'netWorthAllocation', x: 4, y: 65, w: 4, h: 9, minW: 3, minH: 6 },
    { i: 'estimatedInterest', x: 8, y: 65, w: 4, h: 9, minW: 3, minH: 6 },

    { i: 'balanceVariation', x: 0, y: 74, w: 12, h: 10, minW: 6, minH: 7 },
  ],
  // md (10 cols, containers 996–1200px — the common desktop width once the
  // sidebar takes its 240px): two-column rack, full-width charts below
  md: [
    { i: 'netWorth', x: 0, y: 0, w: 5, h: 5, minW: 3, minH: 4 },
    { i: 'accountLiquidity', x: 5, y: 0, w: 5, h: 5, minW: 3, minH: 4 },
    { i: 'insights', x: 0, y: 5, w: 5, h: 6, minW: 3, minH: 4 },
    { i: 'currency', x: 5, y: 5, w: 5, h: 6, minW: 3, minH: 4 },
    { i: 'institutionBreakdown', x: 0, y: 11, w: 5, h: 7, minW: 3, minH: 5 },
    { i: 'budgetProgress', x: 5, y: 11, w: 5, h: 7, minW: 4, minH: 5 },
    { i: 'financialMap', x: 0, y: 18, w: 6, h: 9, minW: 4, minH: 7 },
    { i: 'financeNews', x: 6, y: 18, w: 4, h: 9, minW: 3, minH: 6 },
    { i: 'cashFlow', x: 0, y: 27, w: 6, h: 9, minW: 6, minH: 6 },
    { i: 'borrowingCapacity', x: 6, y: 27, w: 4, h: 9, minW: 3, minH: 6 },
    { i: 'cashflowSankey', x: 0, y: 36, w: 10, h: 10, minW: 6, minH: 6 },
    { i: 'dailyCashFlow', x: 0, y: 46, w: 10, h: 9, minW: 6, minH: 6 },
    { i: 'recentTransactions', x: 0, y: 55, w: 5, h: 8, minW: 3, minH: 5 },
    { i: 'netWorthTrend', x: 5, y: 55, w: 5, h: 8, minW: 4, minH: 5 },
    { i: 'portfolioPerformance', x: 0, y: 63, w: 10, h: 8, minW: 6, minH: 6 },
    { i: 'assetAllocation', x: 0, y: 71, w: 5, h: 9, minW: 3, minH: 6 },
    { i: 'netWorthAllocation', x: 5, y: 71, w: 5, h: 9, minW: 3, minH: 6 },
    { i: 'estimatedInterest', x: 0, y: 80, w: 10, h: 9, minW: 3, minH: 6 },
    { i: 'balanceVariation', x: 0, y: 89, w: 10, h: 10, minW: 6, minH: 7 },
  ],
  // sm (6 cols): single rack, no side-by-side holes
  sm: [
    { i: 'netWorth', x: 0, y: 0, w: 6, h: 5, minW: 3, minH: 4 },
    { i: 'accountLiquidity', x: 0, y: 5, w: 6, h: 4, minW: 2, minH: 4 },
    { i: 'insights', x: 0, y: 9, w: 6, h: 5, minW: 3, minH: 4 },
    { i: 'currency', x: 0, y: 14, w: 6, h: 6, minW: 3, minH: 4 },
    { i: 'institutionBreakdown', x: 0, y: 20, w: 6, h: 7, minW: 3, minH: 5 },
    { i: 'budgetProgress', x: 0, y: 27, w: 6, h: 7, minW: 4, minH: 5 },
    { i: 'financialMap', x: 0, y: 34, w: 6, h: 9, minW: 4, minH: 7 },
    { i: 'financeNews', x: 0, y: 43, w: 6, h: 9, minW: 3, minH: 6 },
    { i: 'cashFlow', x: 0, y: 52, w: 6, h: 7, minW: 6, minH: 6 },
    { i: 'borrowingCapacity', x: 0, y: 59, w: 6, h: 9, minW: 3, minH: 6 },
    { i: 'cashflowSankey', x: 0, y: 68, w: 6, h: 10, minW: 6, minH: 6 },
    { i: 'dailyCashFlow', x: 0, y: 78, w: 6, h: 9, minW: 6, minH: 6 },
    { i: 'recentTransactions', x: 0, y: 87, w: 6, h: 8, minW: 3, minH: 5 },
    { i: 'netWorthTrend', x: 0, y: 95, w: 6, h: 8, minW: 4, minH: 5 },
    { i: 'portfolioPerformance', x: 0, y: 103, w: 6, h: 8, minW: 6, minH: 6 },
    { i: 'assetAllocation', x: 0, y: 111, w: 6, h: 9, minW: 3, minH: 6 },
    { i: 'netWorthAllocation', x: 0, y: 120, w: 6, h: 9, minW: 3, minH: 6 },
    { i: 'estimatedInterest', x: 0, y: 129, w: 6, h: 9, minW: 3, minH: 6 },
    { i: 'balanceVariation', x: 0, y: 138, w: 6, h: 10, minW: 6, minH: 7 },
  ],
});

// Default geometry per card, used as the react-grid-layout `data-grid` fallback so
// cards whose data loads late (or that appear in a lazily-generated breakpoint) are
// placed at their intended size instead of RGL's collapsed 1x1 default.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const DEFAULT_LAYOUT_BY_ID: Record<string, any> = generateDefaultLayouts().lg.reduce(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (acc: Record<string, any>, item: any) => {
    acc[item.i] = item;
    return acc;
  },
  {}
);

function DashboardGrid({
  cards,
  layouts,
  onCommit,
}: {
  cards: DashboardCardConfig[];
  layouts: ResponsiveLayouts<DashboardBreakpoint>;
  onCommit: (breakpoint: DashboardBreakpoint, layout: Layout) => void;
}) {
  const { width, mounted, containerRef } = useContainerWidth({ measureBeforeMount: true });
  const activeBreakpoint = getBreakpointFromWidth(GRID_LAYOUT_BREAKPOINTS, width);
  const waiting = cards.some(card => card.isLoading);
  const available = cards.filter(card => card.isAvailable).map(card => card.id);
  // Compact once the visible card set is known. Keep its slots during period changes.
  const [settledIds, setSettledIds] = useState<DashboardCardId[] | null>(null);
  if (
    !waiting &&
    (settledIds?.length !== available.length ||
      available.some((id, index) => settledIds?.[index] !== id))
  ) {
    setSettledIds(available);
  }
  const visibleIds = waiting ? settledIds : available;
  return (
    <div ref={containerRef} className="-mx-2" aria-busy={waiting}>
      {mounted && visibleIds ? (
        <Responsive
          width={width}
          breakpoint={activeBreakpoint}
          className="layout"
          compactType="vertical"
          layouts={layouts}
          breakpoints={GRID_LAYOUT_BREAKPOINTS}
          cols={GRID_LAYOUT_COLS}
          rowHeight={40}
          onDragStop={layout => onCommit(activeBreakpoint, layout)}
          onResizeStop={layout => onCommit(activeBreakpoint, layout)}
          draggableHandle=".drag-handle"
          margin={[16, 16]}
        >
          {cards
            .filter(card => visibleIds.includes(card.id))
            .map(card => {
              const savedPosition = layouts[activeBreakpoint]?.find(
                (item: { i: string }) => item.i === card.id
              );
              const position = savedPosition ?? DEFAULT_LAYOUT_BY_ID[card.id];
              const mobileNetWorth =
                card.id === 'netWorth' && ['xs', 'xxs'].includes(activeBreakpoint);
              return (
                <div
                  key={card.id}
                  data-grid={
                    mobileNetWorth ? { ...position, h: Math.max(position.h, 7), minH: 7 } : position
                  }
                  className="relative group flex flex-col h-full rounded-[var(--radius-card)] overflow-hidden"
                >
                  <div className="drag-handle absolute right-3 top-3 z-10 p-1 bg-surface/80 rounded cursor-grab active:cursor-grabbing text-text-secondary opacity-0 group-hover:opacity-100 transition-opacity hover:text-primary">
                    <GripVertical className="h-4 w-4" />
                  </div>
                  <div className="flex-1 h-full w-full min-h-0 min-w-0">
                    {card.isLoading ? (
                      <div className="h-full animate-pulse rounded-lg bg-surface-elevated" />
                    ) : (
                      card.render()
                    )}
                  </div>
                </div>
              );
            })}
        </Responsive>
      ) : (
        <div
          className="grid grid-cols-1 gap-4 px-2 sm:grid-cols-2 xl:grid-cols-3"
          aria-hidden="true"
        >
          {[0, 1, 2].map(index => (
            <div key={index} className="h-64 animate-pulse rounded-lg bg-surface-elevated" />
          ))}
        </div>
      )}
    </div>
  );
}

function requestErrorMessage(error: unknown, fallback: string): string {
  if (isAxiosError<{ message?: unknown }>(error)) {
    const message = error.response?.data?.message;
    if (typeof message === 'string') return message;
  }
  return error instanceof Error ? error.message : fallback;
}

export default function DashboardPage() {
  const { date: formatDate } = useDateFormatter();
  const { t } = useTranslation('dashboard');
  useDocumentTitle(t('title'));

  // Persist the choice; resolve dates again on navigation, reload and local midnight.
  const today = useToday();
  const [periodState, setPeriodState] = useState<PeriodSelection>(() =>
    restoreDashboardPeriod(sessionStorage.getItem('dashboard_period'))
  );
  useEffect(() => {
    // Persist migrated choices too, so a restored This month keeps following the calendar.
    sessionStorage.setItem('dashboard_period', JSON.stringify(periodState));
  }, [periodState]);
  const selectedPeriod = periodState.period;
  const resolvedPeriod = useMemo(
    () => resolveDashboardPeriod(periodState, parseISO(today)),
    [periodState, today]
  );
  const { days: periodDays, range: navDateRange, comparisonRange } = resolvedPeriod;
  const activeDateRange = selectedPeriod === 'ALL' ? undefined : navDateRange;

  // ── Layout / UI state ───────────────────────────────────────────────────────
  const [isCardMenuOpen, setIsCardMenuOpen] = useState(false);
  const [isTransactionFormOpen, setIsTransactionFormOpen] = useState(false);
  const transactionButtonRef = useRef<HTMLButtonElement>(null);
  const cardMenuRef = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [layouts, setLayouts] = useState<Record<string, any>>(() => {
    const defaultLayouts = generateDefaultLayouts();
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (
          parsed === null ||
          typeof parsed !== 'object' ||
          Array.isArray(parsed) ||
          !Array.isArray(parsed.lg)
        )
          return defaultLayouts;
        let repaired = false;

        for (const breakpoint of Object.keys(parsed)) {
          if (breakpoint !== 'lg' && !Array.isArray(parsed[breakpoint])) {
            delete parsed[breakpoint];
            repaired = true;
          }
        }

        // Keep customized card positions when adding liquidity to an existing layout.
        for (const [breakpoint, items] of Object.entries(parsed)) {
          const cols = GRID_LAYOUT_COLS[breakpoint as keyof typeof GRID_LAYOUT_COLS];
          if (
            !cols ||
            !Array.isArray(items) ||
            !items.length ||
            items.some(item => item.i === 'accountLiquidity')
          )
            continue;
          const defaults = defaultLayouts[breakpoint] ?? defaultLayouts.sm;
          const card = defaults.find((item: { i: string }) => item.i === 'accountLiquidity');
          const bottom = items.reduce((end, item) => Math.max(end, item.y + item.h), 0);
          items.push({
            ...card,
            x: 0,
            y: bottom,
            w: Math.min(cols, card.w),
            minW: Math.min(cols, card.minW),
          });
        }

        if (parsed.lg && Array.isArray(parsed.lg)) {
          const defaultLg = defaultLayouts.lg;
          const map = new Map<string, any>(parsed.lg.map((item: any) => [item.i, item]));

          defaultLg.forEach((defItem: any) => {
            const existing = map.get(defItem.i);
            if (!existing || (existing.w === 1 && existing.h === 1)) {
              map.set(defItem.i, defItem);
              repaired = true;
            } else {
              existing.minW = defItem.minW;
              existing.minH = defItem.minH;
              if (existing.w < defItem.minW) existing.w = defItem.minW;
              if (existing.h < defItem.minH) existing.h = defItem.minH;
            }
          });

          parsed.lg = Array.from(map.values());
        }

        // A collapsed (1x1) card in ANY non-lg breakpoint means that breakpoint was
        // generated before a late-loading card mounted. Flag it so those breakpoints
        // are dropped and regenerated from the repaired lg (data-grid keeps late
        // cards correctly sized during regeneration).
        if (!repaired) {
          repaired = Object.keys(parsed).some(
            k =>
              k !== 'lg' &&
              Array.isArray(parsed[k]) &&
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              parsed[k].some((it: any) => it.w === 1 && it.h === 1)
          );
        }

        if (repaired) {
          // If we repaired items, clear other breakpoints so they regenerate based on lg
          Object.keys(parsed).forEach(k => {
            if (k !== 'lg') delete parsed[k];
          });
          localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
        }

        return parsed;
      } catch {
        return defaultLayouts;
      }
    }
    return defaultLayouts;
  });

  // Explicit phone layouts also repair saved layouts; generated RGL breakpoints otherwise
  // inherit the desktop height and clip the wrapped net-worth values.
  const gridLayouts = useMemo(() => {
    const next = { ...layouts };
    for (const breakpoint of ['xs', 'xxs'] as const) {
      const cols = GRID_LAYOUT_COLS[breakpoint];
      let y = 0;
      const existing = layouts[breakpoint];
      next[breakpoint] = (existing ?? layouts.sm ?? layouts.lg).map(
        (item: {
          i: string;
          x: number;
          y: number;
          w: number;
          h: number;
          minW?: number;
          minH?: number;
        }) => {
          const h = item.i === 'netWorth' ? Math.max(item.h, 7) : item.h;
          const placed = {
            ...item,
            h,
            minH: item.i === 'netWorth' ? 7 : item.minH,
            ...(existing ? {} : { x: 0, y, w: cols, minW: Math.min(item.minW ?? 1, cols) }),
          };
          y += h;
          return placed;
        }
      );
    }
    return next;
  }, [layouts]);

  const [cardVisibility, setCardVisibility] = useState<Record<DashboardCardId, boolean>>(() => {
    const defaults = DEFAULT_CARD_ORDER.reduce(
      (acc, cardId) => {
        acc[cardId] = true;
        return acc;
      },
      {} as Record<DashboardCardId, boolean>
    );
    const saved = localStorage.getItem(VISIBILITY_STORAGE_KEY);
    if (saved) {
      try {
        return { ...defaults, ...(JSON.parse(saved) as Record<DashboardCardId, boolean>) };
      } catch {
        // ignore malformed persisted visibility
      }
    }
    return defaults;
  });

  const handlePeriodChange = (selection: PeriodSelection): void => {
    setPeriodState(selection);
  };
  const periodLabel = useMemo(
    () =>
      selectedPeriod === 'ALL'
        ? t('period.allTime')
        : t(selectedPeriod === 'CUSTOM' ? 'period.days' : 'period.lastNDays', {
            days: periodDays,
          }),
    [selectedPeriod, periodDays, t]
  );

  // ── Data fetching ───────────────────────────────────────────────────────────
  // All period-aware hooks receive both `periodDays` and the optional `activeDateRange`.
  // When activeDateRange is set the hooks send startDate/endDate; otherwise they send `period`.
  // React Query will automatically re-fetch when either parameter changes.
  //
  // No manual refetch needed — React Query invalidates the ['dashboard'] key whenever
  // the user creates/updates/deletes accounts or transactions (see useAccounts &
  // useTransactions mutation hooks).
  const { data: summary, isLoading: summaryLoading, error: summaryError } = useDashboardSummary();
  const {
    convert: convertNumber,
    convertExact: convert = convertNumber,
    secondaryCurrency: secCurrency,
    secondaryExchangeRate,
  } = useSecondaryConversion(summary?.baseCurrency);
  const { data: cashFlow, isLoading: cashFlowLoading } = useCashFlow(periodDays, activeDateRange);
  const {
    data: history,
    isLoading: historyLoading,
    error: historyError,
  } = useNetWorthHistory(periodDays, activeDateRange);
  const netWorthHistory = useMemo(
    () =>
      history?.filter(
        point =>
          point.date <= today && point.date >= navDateRange.from && point.date <= navDateRange.to
      ),
    [history, today, navDateRange]
  );
  const lastObservation = netWorthHistory?.at(-1);
  const observedThrough =
    lastObservation && lastObservation.date < navDateRange.to ? lastObservation.date : undefined;
  const { data: assetAllocations, isLoading: allocationLoading } = useAssetAllocation();
  const { data: portfolioPerformances, isLoading: performanceLoading } = usePortfolioPerformance(
    periodDays,
    activeDateRange
  );
  const { data: borrowingCapacity, isLoading: borrowingLoading } = useBorrowingCapacity();
  const { data: netWorthAllocations, isLoading: netWorthAllocationLoading } =
    useNetWorthAllocation();
  const { data: estimatedInterest, isLoading: interestLoading } = useEstimatedInterest(
    String(periodDays),
    activeDateRange
  );
  const { data: periodTransactions, isLoading: transactionsLoading } = useTransactionsByPeriod(
    periodDays,
    activeDateRange
  );

  // Future reporting dates have no closing balance. Use the latest observation in
  // the window and disclose its date; never substitute a projected closing value.
  const periodChange = useMemo(() => {
    if (historyError || !netWorthHistory || !lastObservation) return null;
    const closingDate = navDateRange.to > today ? lastObservation.date : navDateRange.to;
    if (navDateRange.from >= closingDate) return null;
    const openingValue = decimalValue(
      netWorthHistory.find(point => point.date === navDateRange.from),
      'netWorth'
    );
    const closingValue = decimalValue(
      netWorthHistory.find(point => point.date === closingDate),
      'netWorth'
    );
    if (openingValue == null || new ExactDecimal(openingValue).isZero() || closingValue == null)
      return null;
    const changeAmount = new ExactDecimal(closingValue).minus(openingValue).toFixed();
    const changePercent = percentage(changeAmount, new ExactDecimal(openingValue).abs().toFixed());
    return { amount: changeAmount, percentage: changePercent };
  }, [netWorthHistory, historyError, today, navDateRange, lastObservation]);

  // ── Close card menu on outside click ───────────────────────────────────────
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (cardMenuRef.current && !cardMenuRef.current.contains(event.target as Node)) {
        setIsCardMenuOpen(false);
      }
    };
    if (isCardMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [isCardMenuOpen]);

  // ── Dashboard card configurations ──────────────────────────────────────────
  const dashboardCards: DashboardCardConfig[] = useMemo(() => {
    if (!summary) return [];
    return [
      {
        id: 'netWorth',
        label: t('cards.netWorth.label'),
        description: t('cards.netWorth.description'),
        isAvailable: true,
        render: () => (
          <NetWorthCard
            netWorth={summary.netWorth}
            periodLabel={periodLabel}
            periodRange={activeDateRange}
            periodChange={periodChange}
            observedThrough={observedThrough}
          />
        ),
      },
      {
        id: 'accountLiquidity',
        label: t('cards.accountLiquidity.label'),
        description: t('cards.accountLiquidity.description'),
        isAvailable: true,
        render: () => <AccountLiquidityCard baseCurrency={summary.baseCurrency} />,
      },
      {
        id: 'insights',
        label: t('cards.insights.label'),
        description: t('cards.insights.description'),
        isAvailable: true,
        render: () => <InsightsCard />,
      },
      {
        id: 'currency',
        label: t('cards.currency.label'),
        description: t('cards.currency.description'),
        isAvailable: true,
        render: () => <CurrencyBreakdown baseCurrency={summary.baseCurrency} />,
      },
      {
        id: 'institutionBreakdown',
        label: t('cards.institutionBreakdown.label'),
        description: t('cards.institutionBreakdown.description'),
        isAvailable: true,
        render: () => <InstitutionBreakdown baseCurrency={summary.baseCurrency} />,
      },
      {
        id: 'budgetProgress',
        label: t('cards.budgetProgress.label'),
        description: t('cards.budgetProgress.description'),
        isAvailable: true,
        render: () => <BudgetProgressCard />,
      },
      {
        id: 'financialMap',
        label: t('cards.financialMap.label'),
        description: t('cards.financialMap.description'),
        isAvailable: true,
        render: () => <FinancialMap baseCurrency={summary.baseCurrency} />,
      },
      {
        id: 'cashFlow',
        isLoading: cashFlowLoading,
        label: t('cards.cashFlow.label'),
        description: t('cards.cashFlow.description'),
        isAvailable: Boolean(cashFlow),
        render: () =>
          cashFlow ? (
            <CashFlowChart
              cashFlow={cashFlow}
              periodLabel={periodLabel}
              periodRange={activeDateRange}
              period={periodDays}
              currency={summary.baseCurrency}
              navDateRange={navDateRange}
            />
          ) : null,
      },
      {
        id: 'cashflowSankey',
        label: t('cards.cashflowSankey.label'),
        description: t('cards.cashflowSankey.description'),
        isAvailable: true,
        render: () => (
          <CashflowSankeyCard
            currency={summary.baseCurrency}
            period={periodDays}
            periodLabel={periodLabel}
            isAllTime={selectedPeriod === 'ALL'}
            dateRange={activeDateRange}
            comparisonDateRange={comparisonRange}
            navDateRange={navDateRange}
          />
        ),
      },
      {
        id: 'dailyCashFlow',
        label: t('cards.dailyCashFlow.label'),
        description: t('cards.dailyCashFlow.description'),
        isAvailable: true,
        render: () => <CashFlowCalendar baseCurrency={summary.baseCurrency} />,
      },
      {
        id: 'recentTransactions',
        label: t('cards.recentTransactions.label'),
        description: t('cards.recentTransactions.description'),
        isAvailable: true,
        render: () => (
          <RecentTransactionsCard
            transactions={periodTransactions ?? []}
            periodLabel={periodLabel}
            periodRange={activeDateRange}
            isLoading={transactionsLoading}
          />
        ),
      },
      {
        id: 'netWorthTrend',
        isLoading: historyLoading,
        label: t('cards.netWorthTrend.label'),
        description: t('cards.netWorthTrend.description'),
        isAvailable: Boolean(historyError || netWorthHistory),
        render: () =>
          historyError ? (
            <p role="alert" className="text-red-500 p-4">
              {requestErrorMessage(historyError, t('errors.loadFailed'))}
            </p>
          ) : netWorthHistory ? (
            <NetWorthTrendChart
              data={netWorthHistory}
              currency={summary.baseCurrency}
              periodLabel={periodLabel}
              dateRange={activeDateRange}
            />
          ) : null,
      },
      {
        id: 'portfolioPerformance',
        isLoading: performanceLoading,
        label: t('cards.portfolioPerformance.label'),
        description: t('cards.portfolioPerformance.description'),
        isAvailable: Boolean(portfolioPerformances && portfolioPerformances.length > 0),
        render: () =>
          portfolioPerformances && portfolioPerformances.length > 0 ? (
            <PortfolioPerformanceCards
              performances={portfolioPerformances}
              periodLabel={periodLabel}
              periodRange={activeDateRange}
            />
          ) : null,
      },
      {
        id: 'assetAllocation',
        isLoading: allocationLoading,
        label: t('cards.assetAllocation.label'),
        description: t('cards.assetAllocation.description'),
        isAvailable: Boolean(assetAllocations && assetAllocations.length > 0),
        render: () =>
          assetAllocations && assetAllocations.length > 0 ? (
            <AssetAllocationChart allocations={assetAllocations} currency={summary.baseCurrency} />
          ) : null,
      },
      {
        id: 'borrowingCapacity',
        isLoading: borrowingLoading,
        label: t('cards.borrowingCapacity.label'),
        description: t('cards.borrowingCapacity.description'),
        isAvailable: Boolean(borrowingCapacity),
        render: () =>
          borrowingCapacity ? <BorrowingCapacityCard capacity={borrowingCapacity} /> : null,
      },
      {
        id: 'netWorthAllocation',
        isLoading: netWorthAllocationLoading,
        label: t('cards.netWorthAllocation.label'),
        description: t('cards.netWorthAllocation.description'),
        isAvailable: Boolean(netWorthAllocations && netWorthAllocations.length > 0),
        render: () =>
          netWorthAllocations && netWorthAllocations.length > 0 ? (
            <NetWorthAllocationChart
              allocations={netWorthAllocations}
              currency={summary.baseCurrency}
            />
          ) : null,
      },
      {
        id: 'estimatedInterest',
        isLoading: interestLoading,
        label: t('cards.estimatedInterest.label'),
        description: t('cards.estimatedInterest.description'),
        isAvailable: Boolean(estimatedInterest && estimatedInterest.accounts?.length > 0),
        render: () =>
          estimatedInterest ? (
            <EstimatedInterestCard
              summary={estimatedInterest}
              period={selectedPeriod}
              periodLabel={periodLabel}
              periodRange={activeDateRange}
            />
          ) : null,
      },
      {
        id: 'financeNews',
        label: 'Finance News',
        description: t('cards.rssFeed.description'),
        isAvailable: true,
        render: () => <RssFeedCard />,
      },
      {
        id: 'balanceVariation',
        label: t('cards.balanceVariation.label'),
        description: t('cards.balanceVariation.description'),
        isAvailable: true,
        render: () => <BalanceVariationCard currency={summary.baseCurrency} />,
      },
    ];
  }, [
    summary,
    cashFlow,
    periodDays,
    activeDateRange,
    netWorthHistory,
    historyError,
    portfolioPerformances,
    assetAllocations,
    borrowingCapacity,
    netWorthAllocations,
    estimatedInterest,
    selectedPeriod,
    periodLabel,
    periodChange,
    observedThrough,
    periodTransactions,
    transactionsLoading,
    cashFlowLoading,
    historyLoading,
    allocationLoading,
    performanceLoading,
    borrowingLoading,
    netWorthAllocationLoading,
    interestLoading,
    t,
    navDateRange,
    comparisonRange,
  ]);

  const cardById = useMemo(
    () =>
      dashboardCards.reduce(
        (acc, card) => {
          acc[card.id] = card;
          return acc;
        },
        {} as Record<DashboardCardId, DashboardCardConfig>
      ),
    [dashboardCards]
  );

  // ── Layout handlers ─────────────────────────────────────────────────────────
  // react-grid-layout reports only the currently-rendered cards. Cards that are
  // hidden, unavailable for the selected period, or absent during loading are
  // omitted from `allLayouts`. Merge incoming positions onto the previously saved
  // layout so those absent cards keep their slots instead of being auto-placed at
  // the bottom when they reappear (fixes layout loss on navigation & period change).
  const handleLayoutChange = (breakpoint: DashboardBreakpoint, layout: Layout) => {
    if (!layout.length) return;
    setLayouts(prev => {
      const previous: Layout = prev[breakpoint] ?? gridLayouts[breakpoint] ?? [];
      const positions = new Map(layout.map(item => [item.i, item]));
      const merged = previous.map(item => {
        const updated = positions.get(item.i);
        positions.delete(item.i);
        return updated ?? item;
      });
      merged.push(...positions.values());
      if (JSON.stringify(merged) === JSON.stringify(previous)) return prev;
      const next = { ...prev, [breakpoint]: merged };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  };

  const handleResetLayout = () => {
    const defaultLayout = generateDefaultLayouts();
    setLayouts(defaultLayout);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(defaultLayout));
    const allVisible = DEFAULT_CARD_ORDER.reduce(
      (acc, cardId) => {
        acc[cardId] = true;
        return acc;
      },
      {} as Record<DashboardCardId, boolean>
    );
    setCardVisibility(allVisible);
    localStorage.removeItem(VISIBILITY_STORAGE_KEY);
  };

  // ── Loading skeleton ────────────────────────────────────────────────────────
  if (
    !summary &&
    !summaryError &&
    (summaryLoading ||
      cashFlowLoading ||
      historyLoading ||
      allocationLoading ||
      performanceLoading ||
      borrowingLoading ||
      netWorthAllocationLoading)
  ) {
    return (
      <div className="animate-pulse space-y-6">
        <div className="h-8 bg-surface-elevated rounded w-48"></div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          <div className="h-64 bg-surface-elevated rounded-lg"></div>
          <div className="h-64 bg-surface-elevated rounded-lg"></div>
          <div className="h-64 bg-surface-elevated rounded-lg"></div>
          <div className="lg:col-span-2 h-96 bg-surface-elevated rounded-lg"></div>
          <div className="h-96 bg-surface-elevated rounded-lg"></div>
        </div>
      </div>
    );
  }

  // ── Error states ────────────────────────────────────────────────────────────
  if (summaryError) {
    const message = requestErrorMessage(summaryError, t('errors.unexpected'));
    const isDecryptionError =
      isAxiosError(summaryError) &&
      summaryError.response?.status === 400 &&
      message.includes('Decryption failed');

    if (isDecryptionError) {
      return (
        <div className="bg-red-500/10 border border-red-500/50 rounded-lg p-6">
          <h3 className="text-xl font-semibold text-red-500 mb-2">
            {t('errors.cannotDecrypt.title')}
          </h3>
          <p className="text-text-secondary mb-4">{t('errors.cannotDecrypt.description')}</p>
          <Button
            type="button"
            variant="danger"
            onClick={() => {
              sessionStorage.clear();
              localStorage.clear();
              window.location.href = '/login';
            }}
          >
            {t('logoutAndTryAgain', { ns: 'common' })}
          </Button>
        </div>
      );
    }
    return (
      <div className="bg-red-500/10 border border-red-500/50 rounded-lg p-6 text-center">
        <p className="text-red-500 font-semibold mb-2">{t('errors.loadFailed')}</p>
        <p className="text-text-secondary text-sm mb-4">{message}</p>
      </div>
    );
  }

  if (!summary) return null;

  return (
    <>
      {/* ── Page header ──────────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-6 gap-4">
        <div>
          <h1 className="font-display text-[22px] leading-7 lg:text-[26px] lg:leading-8 uppercase tracking-[0.08em] text-text-primary mb-1 [text-wrap:balance]">
            {t('title')}
          </h1>
          <p className="text-text-secondary text-sm">
            {t('subtitle', { date: formatDate(summary.snapshotDate) })}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Cards visibility menu */}
          <div className="relative" ref={cardMenuRef}>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setIsCardMenuOpen(prev => !prev)}
              aria-label={t('cardsButton')}
              aria-expanded={isCardMenuOpen}
              className="gap-2 px-3"
            >
              <SlidersHorizontal className="h-4 w-4" />
              <span className="hidden sm:inline text-sm">{t('cardsButton')}</span>
              <ChevronDown
                className={cn('h-4 w-4 transition-transform', isCardMenuOpen && 'rotate-180')}
              />
            </Button>

            {isCardMenuOpen && (
              <div className="absolute left-0 sm:left-auto sm:right-0 mt-2 w-72 max-w-[calc(100vw-2rem)] bg-surface border border-border rounded-lg shadow-plate-lift p-3 z-50 pop-enter">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <p className="text-xs uppercase tracking-wide text-text-secondary">
                    {t('showCards')}
                  </p>
                  <button
                    onClick={handleResetLayout}
                    type="button"
                    className="text-link min-h-6 text-xs"
                  >
                    {t('resetLayout')}
                  </button>
                </div>
                <div className="space-y-0.5 max-h-64 overflow-y-auto scrollbar-thin pr-1">
                  {dashboardCards.map(card => (
                    <div key={card.id} className="flex items-center gap-1">
                      <label
                        className={cn(
                          'flex flex-1 items-center gap-2 rounded-lg px-2 py-1.5 min-h-11 md:min-h-8',
                          card.isAvailable
                            ? 'cursor-pointer hover:bg-surface-elevated'
                            : 'cursor-not-allowed opacity-60'
                        )}
                      >
                        <input
                          type="checkbox"
                          aria-describedby={`card-help-${card.id}`}
                          checked={cardVisibility[card.id]}
                          onChange={() => {
                            setCardVisibility(prev => {
                              const next = { ...prev, [card.id]: !prev[card.id] };
                              localStorage.setItem(VISIBILITY_STORAGE_KEY, JSON.stringify(next));
                              return next;
                            });
                            setTimeout(
                              () => window.dispatchEvent(new Event('resize')),
                              RESIZE_EVENT_DELAY_MS
                            );
                          }}
                          disabled={!card.isAvailable}
                        />
                        <span className="text-sm text-text-primary">{card.label}</span>
                      </label>
                      <HelpTooltip descriptionId={`card-help-${card.id}`} text={card.description} />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <Button
            ref={transactionButtonRef}
            variant="primary"
            size="icon"
            onClick={() => setIsTransactionFormOpen(true)}
            aria-label={t('addTransaction')}
            title={t('addTransaction')}
          >
            <Plus className="h-5 w-5" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {isTransactionFormOpen && (
        <CreateTransactionDialog
          onClose={() => setIsTransactionFormOpen(false)}
          onCloseAutoFocus={() => transactionButtonRef.current?.focus()}
        />
      )}

      {/* ── Global period selector ────────────────────────────────────────── */}
      <div className="mb-6 flex justify-center">
        <PeriodSelector selection={periodState} today={today} onPeriodChange={handlePeriodChange} />
      </div>

      {/* ── Cards grid ───────────────────────────────────────────────────── */}
      <DashboardGrid
        cards={DEFAULT_CARD_ORDER.filter(id => cardVisibility[id]).map(id => cardById[id])}
        layouts={gridLayouts}
        onCommit={handleLayoutChange}
      />

      {/* ── Summary stats strip — engraved register of the vault's contents ── */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] lg:grid-cols-4 gap-4 mt-6">
        <div className="min-w-0 bg-surface rounded-[var(--radius-card)] p-4 border border-border shadow-plate">
          <div className="plate-label mb-1.5">{t('stats.totalAccounts')}</div>
          <div className="text-lg sm:text-xl xl:text-2xl font-bold text-text-primary font-mono">
            <AnimatedNumber value={summary.totalAccounts} format={v => Math.round(v).toString()} />
          </div>
        </div>
        <div className="min-w-0 bg-surface rounded-[var(--radius-card)] p-4 border border-border shadow-plate">
          <div className="plate-label mb-1.5">{t('stats.totalTransactions')}</div>
          <div className="text-lg sm:text-xl xl:text-2xl font-bold text-text-primary font-mono">
            <AnimatedNumber
              value={summary.totalTransactions}
              format={v => Math.round(v).toString()}
            />
          </div>
        </div>
        <div className="min-w-0 bg-surface rounded-[var(--radius-card)] p-4 border border-border shadow-plate">
          <div className="plate-label mb-1.5">{t('stats.totalAssets')}</div>
          <ConvertedAmount
            amount={decimalValue(summary.netWorth, 'totalAssets') ?? summary.netWorth.totalAssets}
            currency={summary.baseCurrency}
            isConverted={false}
            secondaryAmount={convert(
              decimalValue(summary.netWorth, 'totalAssets') ?? summary.netWorth.totalAssets
            )}
            secondaryCurrency={secCurrency}
            secondaryExchangeRate={secondaryExchangeRate}
            animate
            className="text-lg sm:text-xl xl:text-2xl font-bold gain-positive font-mono"
          />
        </div>
        <div className="min-w-0 bg-surface rounded-[var(--radius-card)] p-4 border border-border shadow-plate">
          <div className="plate-label mb-1.5">{t('stats.totalLiabilities')}</div>
          <ConvertedAmount
            amount={
              decimalValue(summary.netWorth, 'totalLiabilities') ??
              summary.netWorth.totalLiabilities
            }
            currency={summary.baseCurrency}
            isConverted={false}
            secondaryAmount={convert(
              decimalValue(summary.netWorth, 'totalLiabilities') ??
                summary.netWorth.totalLiabilities
            )}
            secondaryCurrency={secCurrency}
            secondaryExchangeRate={secondaryExchangeRate}
            animate
            className="text-lg sm:text-xl xl:text-2xl font-bold gain-negative font-mono"
          />
        </div>
      </div>
    </>
  );
}
