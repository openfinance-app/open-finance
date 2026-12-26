import { useEffect } from 'react';
import {
  addMonths,
  addYears,
  format,
  isSameMonth,
  isSameYear,
  parseISO,
  startOfMonth,
} from 'date-fns';
import { enUS, fr } from 'date-fns/locale';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { Skeleton } from '@/components/ui/Skeleton';
import DailyCashFlowGrid from '@/components/dashboard/DailyCashFlowGrid';
import CashFlowPeriodView from '@/components/dashboard/CashFlowPeriodView';
import { useAuthContext } from '@/context/AuthContext';
import { useCashFlowHistory } from '@/hooks/useDashboard';
import { useReportingCalendar } from '@/hooks/useReportingCalendar';
import { useViewState } from '@/hooks/useViewState';
import type { CashFlowGranularity } from '@/types/dashboard';
import { DEFAULT_CURRENCY } from '@/utils/currency';
import { cn } from '@/lib/utils';

const granularities = ['DAY', 'MONTH', 'YEAR'] as const;
const cashFlowView = z
  .object({
    granularity: z.enum(granularities),
    // Store a calendar month without a timezone. A null month follows Today.
    month: z
      .string()
      .regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/)
      .nullable(),
  })
  // The ten-year window must start in year 1 or later.
  .refine(({ granularity, month }) => granularity !== 'YEAR' || !month || month >= '0010-01');

function restoreCashFlowView(key: string | null): z.infer<typeof cashFlowView> {
  try {
    const saved = key && sessionStorage.getItem(key);
    if (saved) return cashFlowView.parse(JSON.parse(saved));
  } catch {
    // Missing storage or an invalid preference should leave the calendar usable.
  }
  return { granularity: 'DAY', month: null };
}

interface CashFlowCalendarProps {
  className?: string;
  baseCurrency?: string;
}

export default function CashFlowCalendar({
  className,
  baseCurrency = DEFAULT_CURRENCY,
}: CashFlowCalendarProps) {
  const { date: today } = useReportingCalendar();
  const { t, i18n } = useTranslation('dashboard');
  const { user } = useAuthContext();
  const key = user ? `dashboard_cash_flow_history:${user.id}` : null;
  const [view, setView] = useViewState(key ?? 'cashFlow', () => restoreCashFlowView(key));
  useEffect(() => {
    if (!key) return;
    try {
      sessionStorage.setItem(key, JSON.stringify(view));
    } catch {
      // History navigation still works in memory if the browser blocks storage.
    }
  }, [key, view]);

  const { granularity, month } = view;
  const currentDate = month ? parseISO(`${month}-01`) : startOfMonth(today);
  const year = currentDate.getFullYear();
  const {
    data = [],
    isLoading,
    isError,
    refetch,
  } = useCashFlowHistory(granularity, year, currentDate.getMonth() + 1);
  const locale = i18n.language.startsWith('fr') ? fr : enUS;
  const periodLabel =
    granularity === 'DAY'
      ? format(currentDate, 'MMMM yyyy', { locale })
      : granularity === 'MONTH'
        ? String(year)
        : `${year - 9}–${year}`;
  const isCurrentPeriod =
    granularity === 'DAY' ? isSameMonth(currentDate, today) : isSameYear(currentDate, today);

  function navigatePeriod(direction: number): void {
    const next =
      granularity === 'DAY'
        ? addMonths(currentDate, direction)
        : addYears(currentDate, direction * (granularity === 'YEAR' ? 10 : 1));
    setView({ granularity, month: isSameMonth(next, today) ? null : format(next, 'yyyy-MM') });
  }

  return (
    <Card className={cn('flex h-full min-h-0 flex-col bg-surface shadow-sm border', className)}>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
        <div className="flex min-w-0 items-center gap-1">
          <CardTitle className="flex items-center gap-2 text-base font-semibold text-text-primary">
            <Calendar className="h-4 w-4 text-primary" />
            {t('calendar.title')}
          </CardTitle>
          <HelpTooltip text={t(`calendar.subtitles.${granularity}`)} />
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          <select
            aria-label={t('calendar.groupBy')}
            value={granularity}
            onChange={event =>
              setView({ granularity: event.target.value as CashFlowGranularity, month })
            }
            className="min-h-11 md:min-h-8 max-w-full rounded-lg border border-border bg-surface px-2 text-sm text-text-primary focus-visible:outline-primary"
          >
            {granularities.map(value => (
              <option key={value} value={value}>
                {t(`calendar.granularity.${value}`)}
              </option>
            ))}
          </select>
          <div className="flex max-w-full flex-wrap items-center gap-1 @max-[19rem]:grid @max-[19rem]:w-full @max-[19rem]:grid-cols-[auto_1fr_auto]">
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-text-secondary"
              aria-label={t(`calendar.previous.${granularity}`)}
              disabled={year <= (granularity === 'YEAR' ? 19 : 1)}
              onClick={() => navigatePeriod(-1)}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span
              aria-live="polite"
              className={cn(
                'text-center text-sm font-medium capitalize text-text-primary',
                '@max-[19rem]:col-span-full @max-[19rem]:row-start-1',
                granularity === 'DAY' ? 'min-w-28' : 'min-w-20'
              )}
            >
              {periodLabel}
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-text-secondary @max-[19rem]:col-start-3"
              aria-label={t(`calendar.next.${granularity}`)}
              disabled={year >= (granularity === 'YEAR' ? 9990 : 9999)}
              onClick={() => navigatePeriod(1)}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
            {!isCurrentPeriod && (
              <Button
                variant="ghost"
                size="sm"
                className="px-2 text-xs text-primary @max-[19rem]:col-start-2 @max-[19rem]:row-start-2"
                onClick={() => setView({ granularity, month: null })}
              >
                {t('calendar.today')}
              </Button>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent className="@container flex min-h-0 flex-1 flex-col overflow-auto pt-2">
        <div className="mb-2 flex flex-wrap items-center gap-3 text-xs text-text-secondary">
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm bg-success/80" />
            {t('calendar.income')}
          </span>
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-sm bg-error/80" />
            {t('calendar.expense')}
          </span>
          {granularity !== 'DAY' && (
            <span className="flex items-center gap-1">
              <span className="h-0.5 w-3 bg-primary" />
              {t('calendar.netTrend')}
            </span>
          )}
        </div>
        {isError ? (
          <div
            role="alert"
            className="flex flex-1 flex-col items-center justify-center gap-2 text-sm text-error"
          >
            {t('calendar.loadError')}
            <Button variant="outline" size="sm" onClick={() => void refetch()}>
              {t('calendar.retry')}
            </Button>
          </div>
        ) : isLoading ? (
          <div
            role="status"
            aria-label={t('calendar.loading')}
            className="grid flex-1 grid-cols-7 gap-1"
          >
            {Array.from({ length: 35 }, (_, index) => (
              <Skeleton key={index} className="min-h-12 rounded-sm" />
            ))}
          </div>
        ) : granularity === 'DAY' ? (
          <DailyCashFlowGrid
            currentDate={currentDate}
            dailyData={data}
            baseCurrency={baseCurrency}
          />
        ) : (
          <CashFlowPeriodView data={data} granularity={granularity} baseCurrency={baseCurrency} />
        )}
      </CardContent>
    </Card>
  );
}
