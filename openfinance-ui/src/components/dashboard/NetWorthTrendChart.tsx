import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { decimalValue, ExactDecimal } from '@/utils/exact-decimal';
import { formatDecimal } from '@/utils/format';
/**
 * NetWorthTrendChart Component
 * Task 4.3.7: Create NetWorthTrendChart component
 *
 * Line chart showing net worth trend over time with gold stroke
 */
import {
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Area,
  AreaChart,
} from 'recharts';
import type { INetWorthSummary } from '@/types/dashboard';
import { TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { useVisibility } from '@/context/VisibilityContext';
import { useUserSettings } from '@/hooks/useUserSettings';
import { formatDate as globalFormatDate } from '@/utils/date';
import { percentage } from '@/utils/money';
import { useTranslation } from 'react-i18next';
import { addDays, differenceInCalendarDays, parseISO } from 'date-fns';
import type { DateRange } from '@/utils/dashboard-period';
import PeriodLabel from '@/components/dashboard/PeriodLabel';

interface NetWorthTrendChartProps {
  data: INetWorthSummary[];
  currency: string;
  /** Compact label for the selected period, e.g. "last 30d" or "31d". */
  periodLabel?: string;
  /** Reporting boundaries, including any future portion with no observations. */
  dateRange?: DateRange;
}

interface CustomTooltipProps {
  active?: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload?: any[];
  /** Base currency to use for formatting — passed from the chart component */
  currency: string;
}

/**
 * Custom tooltip for the net worth trend chart.
 * The history API converts every point to the reporting currency using dated exchange rates.
 * Requirement REQ-5.1: amounts are always displayed in the user's base currency.
 */
const CustomTooltip = ({
  active,
  payload,
  currency,
  dateFormat,
}: CustomTooltipProps & { dateFormat?: string }) => {
  if (active && payload && payload.length) {
    const data = payload[0].payload;
    const change = new ExactDecimal(decimalValue(data, 'netWorth') ?? 0).minus(
      data.previousNetWorth ?? decimalValue(data, 'netWorth') ?? 0
    );
    const changePercent = data.previousNetWorth
      ? formatDecimal(percentage(change.toFixed(), data.previousNetWorth), 2)
      : formatDecimal(0, 2);

    return (
      <div className="bg-surface rounded-lg shadow-lg p-4 border border-border">
        <p className="text-sm font-semibold text-text-primary mb-2">
          {globalFormatDate(data.date, dateFormat)}
        </p>
        <p className="text-lg font-bold text-text-primary mb-1">
          <ConvertedAmount
            conversionDate={data.date}
            showComparisons
            amount={decimalValue(data, 'netWorth') ?? data.netWorth}
            currency={currency}
            inline
          />
        </p>
        {data.previousNetWorth && (
          <p className={`text-sm ${change.gte(0) ? 'text-success' : 'text-error'}`}>
            {change.gte(0) ? '+' : '-'}
            <ConvertedAmount
              amount={change.abs().toFixed()}
              currency={currency}
              conversionDate={data.date}
              showComparisons
              inline
            />{' '}
            ({change.gte(0) ? '+' : ''}
            {changePercent}%)
          </p>
        )}
      </div>
    );
  }
  return null;
};

/**
 * Format currency for Y-axis
 */

export default function NetWorthTrendChart({
  data,
  currency,
  periodLabel,
  dateRange,
}: NetWorthTrendChartProps) {
  const { isAmountsVisible } = useVisibility();
  const { formatCompact } = useFormatCurrency();
  const formatYAxis = (value: number, visible: boolean) =>
    visible ? formatCompact(value, currency, { showSymbol: false }) : '••••';
  const { data: settings } = useUserSettings();
  const { t } = useTranslation('dashboard');
  // Add previousNetWorth for change calculation in tooltip
  const chartData = data.map((point, index) => ({
    ...point,
    timestamp: parseISO(point.date).getTime(),
    previousNetWorth: index > 0 ? decimalValue(data[index - 1], 'netWorth') : null,
  }));
  const lastDate = data.at(-1)?.date;
  const observedThrough = dateRange && lastDate && lastDate < dateRange.to ? lastDate : undefined;
  // Keep the selected dates for the caption, but omit the unobserved tail from the axis.
  const chartRange = dateRange && { ...dateRange, to: observedThrough ?? dateRange.to };
  const domain = chartRange
    ? [parseISO(chartRange.from).getTime(), parseISO(chartRange.to).getTime()]
    : ['dataMin', 'dataMax'];
  const span = chartRange
    ? differenceInCalendarDays(parseISO(chartRange.to), parseISO(chartRange.from))
    : 0;
  const ticks = chartRange
    ? Array.from(new Set([0, 0.25, 0.5, 0.75, 1].map(fraction => Math.round(span * fraction)))).map(
        days => addDays(parseISO(chartRange.from), days).getTime()
      )
    : undefined;

  if (data.length === 0) {
    return (
      <div className="bg-surface rounded-lg p-6 border border-border h-full flex flex-col">
        <h3 className="plate-label  mb-4">{t('netWorthTrend.title')}</h3>
        {periodLabel && (
          <p className="text-sm text-text-secondary">
            <PeriodLabel range={dateRange}>{periodLabel}</PeriodLabel>
          </p>
        )}
        <div className="flex items-center justify-center flex-1 min-h-0 text-text-secondary">
          <p>{t('netWorthTrend.noHistory')}</p>
        </div>
      </div>
    );
  }

  // Calculate overall trend
  const firstValue = decimalValue(data[0], 'netWorth') ?? 0;
  const lastValue = decimalValue(data.at(-1), 'netWorth') ?? 0;
  const overallChange = new ExactDecimal(lastValue).minus(firstValue);
  const overallChangePercent = !new ExactDecimal(firstValue).isZero()
    ? formatDecimal(
        percentage(overallChange.toFixed(), new ExactDecimal(firstValue).abs().toFixed()),
        2
      )
    : formatDecimal(0, 2);

  const getTrendIcon = () => {
    if (overallChange.gt(0)) return <TrendingUp className="h-5 w-5 text-success" />;
    if (overallChange.lt(0)) return <TrendingDown className="h-5 w-5 text-error" />;
    return <Minus className="h-5 w-5 text-text-muted" />;
  };

  // Calculate days covered for subtitle
  const daysCovered =
    data.length > 0
      ? Math.ceil(
          (new Date(data[data.length - 1]?.date).getTime() - new Date(data[0]?.date).getTime()) /
            (1000 * 60 * 60 * 24)
        )
      : 0;

  return (
    <div className="bg-surface rounded-lg p-6 border border-border h-full flex flex-col">
      {/* Header */}
      <div className="flex flex-wrap gap-2 items-center justify-between mb-6">
        <div>
          <h3 className="plate-label  mb-1">{t('netWorthTrend.title')}</h3>
          <p className="text-sm text-text-secondary">
            {periodLabel ? (
              <PeriodLabel range={dateRange}>
                {t('netWorthTrend.periodTrend', { period: periodLabel })}
              </PeriodLabel>
            ) : (
              t('netWorthTrend.dataPointsDays', { count: data.length, days: daysCovered })
            )}
          </p>
          {observedThrough && (
            <p className="text-xs text-text-secondary mt-1">
              {t('period.dataThrough', {
                date: globalFormatDate(observedThrough, settings?.dateFormat),
              })}
            </p>
          )}
        </div>

        {/* Overall Change */}
        {data.length > 1 ? (
          <div className="ms-auto flex min-w-0 items-center gap-2">
            {getTrendIcon()}
            <div className="min-w-0 text-right">
              <p
                className={`text-sm font-semibold ${overallChange.gte(0) ? 'text-success' : 'text-error'}`}
              >
                {overallChange.gte(0) ? '+' : '-'}
                <ConvertedAmount
                  amount={overallChange.abs().toFixed()}
                  currency={currency}
                  inline
                />
              </p>
              <p className={`text-xs ${overallChange.gte(0) ? 'text-success' : 'text-error'}`}>
                {overallChange.gte(0) ? '+' : ''}
                {overallChangePercent}%
              </p>
            </div>
          </div>
        ) : (
          <p className="text-sm text-text-secondary">{t('netWorthTrend.noComparison')}</p>
        )}
      </div>

      {/* Chart */}
      <div className="w-full h-[300px]" aria-hidden={!isAmountsVisible}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={50}>
          <AreaChart
            accessibilityLayer={isAmountsVisible}
            data={chartData}
            margin={{ top: 10, right: 10, left: 0, bottom: 0 }}
          >
            <defs>
              <linearGradient id="colorNetWorth" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="var(--color-primary)" stopOpacity={0.3} />
                <stop offset="95%" stopColor="var(--color-primary)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
            <XAxis
              dataKey="timestamp"
              type="number"
              scale="time"
              domain={domain}
              ticks={ticks}
              allowDataOverflow
              interval="preserveStartEnd"
              tickFormatter={value => globalFormatDate(new Date(value), settings?.dateFormat)}
              stroke="var(--color-text-secondary)"
              style={{ fontSize: '12px' }}
              tickLine={false}
            />
            <YAxis
              tickFormatter={value => formatYAxis(value, isAmountsVisible)}
              stroke="var(--color-text-secondary)"
              style={{ fontSize: '12px' }}
              tickLine={false}
              axisLine={false}
            />
            {isAmountsVisible && (
              <Tooltip
                content={<CustomTooltip currency={currency} dateFormat={settings?.dateFormat} />}
              />
            )}
            <Area
              type="monotone"
              dataKey="netWorth"
              stroke="var(--color-primary)"
              strokeWidth={2}
              fill="url(#colorNetWorth)"
              dot={data.length === 1 ? { r: 4, fill: 'var(--color-primary)' } : false}
              activeDot={{ r: 6, fill: 'var(--color-primary)' }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
