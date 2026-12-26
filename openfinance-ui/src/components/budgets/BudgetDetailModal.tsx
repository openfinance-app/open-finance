import { QueryError } from '@/components/ui/QueryError';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import {
  DetailPanel,
  detailTitleClass,
  DetailFooter,
  detailBodyClass,
} from '@/components/ui/DetailPanel';
import { decimalValue, decimalField, ExactDecimal } from '@/utils/exact-decimal';
import { useAnimatedClose } from '@/hooks/useAnimatedClose';
import { formatDecimal } from '@/utils/format';
/**
 * BudgetDetailModal Component
 *
 * Modal displaying detailed budget history with tabbed sections:
 * - Overview: summary strip + bar chart + period breakdown table
 *
 * Follows the same hand-rolled overlay pattern as AssetDetailModal /
 * AccountDetailModal.
 */
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TrendingUp, TrendingDown, Calendar, ChevronDown } from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import { Card } from '@/components/ui/Card';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { LoadingSkeleton } from '@/components/LoadingComponents';
import { AlertSettings } from '@/components/alerts/AlertSettings';
import { useBudget, useBudgetHistory } from '@/hooks/useBudgets';
import { useVisibility } from '@/context/VisibilityContext';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { useSecondaryConversion } from '@/hooks/useSecondaryConversion';
import { cn } from '@/lib/utils';
import { add, percentage } from '@/utils/money';
import type { BudgetHistoryEntry } from '@/types/budget';

function PeriodResult({ entry, currency }: { entry: BudgetHistoryEntry; currency: string }) {
  const { t } = useTranslation('budgets');
  const {
    convert: convertNumber,
    convertExact: convert = convertNumber,
    secondaryCurrency,
    secondaryExchangeRate,
  } = useSecondaryConversion(currency);
  const amount = new ExactDecimal(decimalValue(entry, 'remaining') ?? 0).abs().toFixed();
  const exceeded = entry.remaining < 0;
  const available = entry.available ?? add(entry.budgeted, entry.carryover ?? 0);
  const resultLabel = exceeded
    ? available > 0
      ? t('detail.overBudgetPercent', {
          percent: formatDecimal(percentage(amount, available, 1), 1),
        })
      : t('detail.overBudget')
    : t('card.remaining');
  return (
    <span
      className={cn(
        'inline-flex flex-col items-end gap-0.5 whitespace-nowrap',
        exceeded ? 'text-error' : 'text-success'
      )}
    >
      <span className="font-mono text-sm font-semibold tabular-nums">
        <ConvertedAmount
          amount={amount}
          currency={currency}
          isConverted={false}
          secondaryAmount={convert(amount)}
          secondaryCurrency={secondaryCurrency}
          secondaryExchangeRate={secondaryExchangeRate}
          inline
        />
      </span>
      <span className="max-w-32 whitespace-normal text-right text-xs">{resultLabel}</span>
    </span>
  );
}

// ─── Custom chart tooltip ────────────────────────────────────────────────────

interface TooltipPayloadItem {
  name: string;
  value: number;
  color: string;
  dataKey?: string;
  payload?: { period: BudgetHistoryEntry; exactValues?: Record<string, string> };
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  label?: string;
  currency: string;
}

function CustomTooltip({ active, payload, label, currency }: CustomTooltipProps) {
  const { t } = useTranslation('budgets');
  const {
    convert: convertNumber,
    convertExact: convert = convertNumber,
    secondaryCurrency: secCurrency,
    secondaryExchangeRate,
  } = useSecondaryConversion(currency);
  if (!active || !payload || payload.length === 0) return null;
  const period = payload[0].payload?.period;
  return (
    <div
      role="tooltip"
      className="max-w-[min(16rem,calc(100vw-10rem))] whitespace-normal [overflow-wrap:anywhere] rounded-lg border border-border bg-surface-elevated p-2 text-sm shadow-lg sm:p-3"
    >
      <p className="font-semibold text-text-primary mb-2">{label}</p>
      {payload.map(entry => (
        <p key={entry.name} style={{ color: entry.color }} className="mb-0.5">
          {entry.name}:{' '}
          <ConvertedAmount
            amount={entry.payload?.exactValues?.[entry.dataKey ?? entry.name] ?? entry.value}
            currency={currency}
            isConverted={false}
            secondaryAmount={convert(
              entry.payload?.exactValues?.[entry.dataKey ?? entry.name] ?? entry.value
            )}
            secondaryCurrency={secCurrency}
            secondaryExchangeRate={secondaryExchangeRate}
            inline
          />
        </p>
      ))}
      {period && !period.future && (
        <>
          {(period.carryover ?? 0) !== 0 && (
            <p className="text-text-secondary">
              {t('card.carryover')}:{' '}
              <ConvertedAmount
                amount={decimalValue(period, 'carryover') ?? period.carryover ?? 0}
                currency={currency}
                inline
              />
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
            <span className="text-text-secondary">{t('detail.columns.result')}</span>
            <PeriodResult entry={period} currency={currency} />
          </div>
        </>
      )}
      {period?.future && <p className="mt-2 text-text-muted">{t('detail.future')}</p>}
    </div>
  );
}

// ─── History table row ────────────────────────────────────────────────────────

function HistoryRow({ entry, currency }: { entry: BudgetHistoryEntry; currency: string }) {
  const { date } = useDateFormatter();
  const { t } = useTranslation('budgets');
  const {
    convert: convertNumber,
    convertExact: convert = convertNumber,
    secondaryCurrency: secCurrency,
    secondaryExchangeRate,
  } = useSecondaryConversion(currency);
  const isExceeded = !entry.future && entry.remaining < 0;

  return (
    <tr
      className={cn(
        'border-b border-border/50 last:border-0 transition-colors hover:bg-surface/50',
        isExceeded && 'bg-error/5'
      )}
    >
      <td className="min-w-28 px-3 py-3 text-sm font-medium text-text-primary sm:px-4">
        <span className="whitespace-nowrap">{entry.label}</span>
        <span className="mt-1 block text-xs font-normal text-text-secondary">
          <time dateTime={entry.periodStart}>{date(entry.periodStart)}</time>
          <span className="hidden sm:inline"> – </span>
          <time className="block sm:inline" dateTime={entry.periodEnd}>
            {date(entry.periodEnd)}
          </time>
        </span>
      </td>
      <td className="min-w-28 px-3 py-3 text-right sm:px-4">
        {entry.future ? (
          <span className="inline-flex flex-col gap-0.5 text-text-muted">
            <span>—</span>
            <span className="text-xs">{t('detail.future')}</span>
          </span>
        ) : (
          <PeriodResult entry={entry} currency={currency} />
        )}
      </td>
      <td className="py-3 px-4 text-sm text-right text-text-primary font-mono tabular-nums">
        <ConvertedAmount
          amount={decimalValue(entry, 'budgeted') ?? entry.budgeted}
          currency={currency}
          isConverted={false}
          secondaryAmount={convert(decimalValue(entry, 'budgeted') ?? entry.budgeted)}
          secondaryCurrency={secCurrency}
          secondaryExchangeRate={secondaryExchangeRate}
          inline
        />
      </td>
      <td className="py-3 px-4 text-sm text-right font-mono tabular-nums">
        {entry.future ? (
          '—'
        ) : (
          <ConvertedAmount
            amount={decimalValue(entry, 'carryover') ?? entry.carryover ?? 0}
            currency={currency}
            inline
          />
        )}
      </td>
      <td className="py-3 px-4 text-sm text-right text-text-primary font-mono tabular-nums">
        {entry.future ? (
          '—'
        ) : (
          <ConvertedAmount
            amount={decimalValue(entry, 'spent') ?? entry.spent}
            currency={currency}
            isConverted={false}
            secondaryAmount={convert(decimalValue(entry, 'spent') ?? entry.spent)}
            secondaryCurrency={secCurrency}
            secondaryExchangeRate={secondaryExchangeRate}
            inline
          />
        )}
      </td>
    </tr>
  );
}

// ─── Props ────────────────────────────────────────────────────────────────────

interface BudgetDetailModalProps {
  budgetId: number;
  onDelete?: (budgetId: number) => void;
  onEdit?: (budgetId: number) => void;
  onClose: () => void;
}

// ─── Component ────────────────────────────────────────────────────────────────

export function BudgetDetailModal({
  budgetId,
  onEdit,
  onDelete,
  onClose: onClosed,
}: BudgetDetailModalProps) {
  const { onClose, closing, onAnimationEnd } = useAnimatedClose(onClosed);
  const [isBreakdownExpanded, setIsBreakdownExpanded] = useState(false);
  const breakdownId = useId();
  const { isAmountsVisible } = useVisibility();
  const { format: formatCurrency } = useFormatCurrency();
  const { date } = useDateFormatter();
  const { t } = useTranslation('budgets');

  const budgetQuery = useBudget(budgetId);
  const historyQuery = useBudgetHistory(budgetId);
  const budget = budgetQuery.data;
  const historyData = historyQuery.data;
  const historyFailed = !!historyQuery.error || !historyData;
  const currency = historyData?.currency ?? budget?.currency;
  const {
    convert: convertNumber,
    convertExact: convert = convertNumber,
    secondaryCurrency: secCurrency,
    secondaryExchangeRate,
  } = useSecondaryConversion(currency);

  const isLoading = budgetQuery.isLoading || historyQuery.isLoading;

  // Chart data
  const chartBudgetedKey = t('card.budgeted');
  const chartSpentKey = t('card.spent');
  const chartData = (historyData?.history ?? []).map(entry => ({
    name: entry.label,
    period: entry,
    exactValues: {
      [chartBudgetedKey]: decimalField(entry, 'budgeted'),
      [chartSpentKey]: decimalField(entry, 'spent'),
    },
    [chartBudgetedKey]: entry.budgeted,
    [chartSpentKey]: entry.future ? null : entry.spent,
  }));

  const totalAvailable = new ExactDecimal(decimalValue(historyData, 'totalBudgeted') ?? 0).plus(
    decimalValue(historyData, 'initialCarryover') ?? 0
  );
  const totalSpent = new ExactDecimal(decimalValue(historyData, 'totalSpent') ?? 0);
  const overallPercentage = totalAvailable.gt(0)
    ? totalSpent.div(totalAvailable).times(100).toNumber()
    : 0;
  const isOverBudget = totalSpent.gt(totalAvailable);

  return (
    <DetailPanel
      label={t('detail.historyTitle', {
        category: historyData?.categoryName ?? budget?.categoryName ?? '',
      })}
      closing={closing}
      onAnimationEnd={onAnimationEnd}
      onClose={onClose}
      header={
        <div className="flex min-w-0 items-center gap-3">
          <div className="hidden min-[480px]:flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary shrink-0">
            <Calendar className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            {isLoading ? (
              <LoadingSkeleton className="h-6 w-48" />
            ) : (
              <>
                <h2 className={detailTitleClass}>
                  {t('detail.historyTitle', {
                    category: historyData?.categoryName ?? budget?.categoryName ?? '',
                  })}
                </h2>
                {historyData && (
                  <p className="text-sm text-muted-foreground">
                    {t('detail.periodLabel', {
                      period: t('form.periods.' + historyData.period),
                      startDate: date(historyData.startDate),
                      endDate: date(historyData.endDate),
                    })}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      }
    >
      {/* ── Content ── */}
      <div className={detailBodyClass}>
        {!isLoading && (historyFailed || budgetQuery.error) && (
          <QueryError
            message={historyFailed ? t('detail.loadError') : t('editUnavailable')}
            onRetry={() => {
              if (historyFailed) void historyQuery.refetch();
              if (budgetQuery.error) void budgetQuery.refetch();
            }}
            retrying={historyQuery.isFetching || budgetQuery.isFetching}
          />
        )}
        {isLoading ? (
          <div className="space-y-4">
            <LoadingSkeleton className="h-32 w-full" />
            <LoadingSkeleton className="h-64 w-full" />
            <LoadingSkeleton className="h-80 w-full" />
          </div>
        ) : !historyData || historyQuery.error ? null : (
          <>
            {/* Summary strip */}
            <div className="mb-6 grid grid-cols-2 gap-2 sm:gap-4 md:grid-cols-4">
              <Card className="min-w-0 p-2.5 [overflow-wrap:anywhere] sm:p-4">
                <p className="text-xs text-text-muted mb-1 uppercase tracking-wide">
                  {t('summary.totalBudgeted')}
                </p>
                <p className="text-base font-bold sm:text-xl text-text-primary font-mono">
                  <ConvertedAmount
                    amount={decimalValue(historyData, 'totalBudgeted') ?? historyData.totalBudgeted}
                    currency={historyData.currency}
                    isConverted={false}
                    secondaryAmount={convert(
                      decimalValue(historyData, 'totalBudgeted') ?? historyData.totalBudgeted
                    )}
                    secondaryCurrency={secCurrency}
                    secondaryExchangeRate={secondaryExchangeRate}
                    inline
                  />
                </p>
              </Card>
              <Card className="min-w-0 p-2.5 [overflow-wrap:anywhere] sm:p-4">
                <p className="text-xs text-text-muted mb-1 uppercase tracking-wide">
                  {t('summary.totalSpent')}
                </p>
                <p
                  className={cn(
                    'text-base font-bold sm:text-xl font-mono',
                    isOverBudget ? 'text-error' : 'text-text-primary'
                  )}
                >
                  <ConvertedAmount
                    amount={decimalValue(historyData, 'totalSpent') ?? historyData.totalSpent}
                    currency={historyData.currency}
                    isConverted={false}
                    secondaryAmount={convert(
                      decimalValue(historyData, 'totalSpent') ?? historyData.totalSpent
                    )}
                    secondaryCurrency={secCurrency}
                    secondaryExchangeRate={secondaryExchangeRate}
                    inline
                  />
                </p>
              </Card>
              <Card className="min-w-0 p-2.5 [overflow-wrap:anywhere] sm:p-4">
                <p className="text-xs text-text-muted mb-1 uppercase tracking-wide">
                  {t('summary.remaining')}
                </p>
                <p
                  className={cn(
                    'text-base font-bold sm:text-xl font-mono',
                    isOverBudget ? 'text-error' : 'text-success'
                  )}
                >
                  <ConvertedAmount
                    amount={new ExactDecimal(decimalValue(historyData, 'totalBudgeted') ?? 0)
                      .plus(decimalValue(historyData, 'initialCarryover') ?? 0)
                      .minus(decimalValue(historyData, 'totalSpent') ?? 0)
                      .toFixed()}
                    currency={historyData.currency}
                    isConverted={false}
                    secondaryAmount={convert(
                      new ExactDecimal(decimalValue(historyData, 'totalBudgeted') ?? 0)
                        .plus(decimalValue(historyData, 'initialCarryover') ?? 0)
                        .minus(decimalValue(historyData, 'totalSpent') ?? 0)
                        .toFixed()
                    )}
                    secondaryCurrency={secCurrency}
                    secondaryExchangeRate={secondaryExchangeRate}
                    inline
                  />
                </p>
              </Card>
              <Card className="min-w-0 p-2.5 [overflow-wrap:anywhere] sm:p-4">
                <p className="text-xs text-text-muted mb-1 uppercase tracking-wide">
                  {t('detail.overallUsage')}
                </p>
                <div className="flex items-center gap-2">
                  {isOverBudget ? (
                    <TrendingUp className="h-5 w-5 text-error" />
                  ) : (
                    <TrendingDown className="h-5 w-5 text-success" />
                  )}
                  <p
                    className={cn(
                      'text-base font-bold sm:text-xl font-mono',
                      isOverBudget ? 'text-error' : 'text-success'
                    )}
                  >
                    {formatDecimal(overallPercentage, 1)}%
                  </p>
                </div>
              </Card>
            </div>

            {/* Bar chart */}
            {chartData.length > 0 && (
              <Card className="mb-6 overflow-x-clip p-4" aria-hidden={!isAmountsVisible}>
                <h2 className="text-sm font-semibold text-text-primary mb-4">
                  {t('detail.spendingByPeriod')}
                </h2>
                <ResponsiveContainer width="100%" height={240} minWidth={0}>
                  <BarChart
                    accessibilityLayer={isAmountsVisible}
                    data={chartData}
                    margin={{ top: 4, right: 16, left: 0, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                    <XAxis
                      dataKey="name"
                      tick={{ fill: 'var(--color-text-secondary)', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fill: 'var(--color-text-secondary)', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v: number) =>
                        isAmountsVisible
                          ? formatCurrency(v, historyData.currency, { compact: true })
                          : '••••••'
                      }
                    />
                    {isAmountsVisible && (
                      <Tooltip content={<CustomTooltip currency={historyData.currency} />} />
                    )}
                    <Legend
                      wrapperStyle={{
                        fontSize: 12,
                        color: 'var(--color-text-secondary)',
                      }}
                    />
                    <Bar
                      dataKey={chartBudgetedKey}
                      fill="#c8881a"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={40}
                    />
                    <Bar
                      dataKey={chartSpentKey}
                      fill="#c5a254"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={40}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </Card>
            )}

            {/* History table */}
            <Card padding="none" className="mb-6 overflow-hidden">
              <div className="flex items-center gap-2 px-4 py-3">
                <h2 className="min-w-0 flex-1 text-sm font-semibold text-text-primary">
                  <button
                    type="button"
                    aria-expanded={isBreakdownExpanded}
                    aria-controls={breakdownId}
                    onClick={() => setIsBreakdownExpanded(expanded => !expanded)}
                    className="flex w-full items-center gap-2 rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <ChevronDown
                      aria-hidden="true"
                      className={cn(
                        'h-4 w-4 shrink-0 transition-transform',
                        !isBreakdownExpanded && '-rotate-90'
                      )}
                    />
                    {t('detail.periodBreakdown', { count: historyData.history.length })}
                  </button>
                </h2>
                <HelpTooltip text={t('detail.allowanceExplanation')} />
              </div>

              <div
                id={breakdownId}
                hidden={!isBreakdownExpanded}
                className="border-t border-border"
              >
                {(historyData.initialCarryover ?? 0) !== 0 && (
                  <p className="px-4 py-3 text-sm text-text-secondary">
                    {t('detail.initialCarry')}{' '}
                    <ConvertedAmount
                      amount={
                        decimalValue(historyData, 'initialCarryover') ??
                        historyData.initialCarryover ??
                        0
                      }
                      currency={historyData.currency}
                      inline
                    />
                  </p>
                )}
                {historyData.history.length === 0 ? (
                  <div className="p-8 text-center text-text-muted text-sm">
                    {t('detail.noHistory')}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="finance-table w-full min-w-[640px]">
                      <thead>
                        <tr className="border-b border-border bg-surface-elevated">
                          <th scope="col" className="px-3 sm:px-4 text-left">
                            {t('detail.columns.period')}
                          </th>
                          <th scope="col" className="px-3 sm:px-4 text-right">
                            {t('detail.columns.result')}
                          </th>
                          <th scope="col" className="px-4 text-right">
                            {t('card.budgeted')}
                          </th>
                          <th scope="col" className="px-4 text-right">
                            {t('card.carryover')}
                          </th>
                          <th scope="col" className="px-4 text-right">
                            {t('card.spent')}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {historyData.history.map((entry, idx) => (
                          <HistoryRow
                            key={`${entry.periodStart}-${idx}`}
                            entry={entry}
                            currency={historyData.currency}
                          />
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </Card>
            <Card className="p-4 sm:p-6">
              <AlertSettings budgetId={budgetId} />
            </Card>
          </>
        )}
      </div>
      <DetailFooter
        onClose={onClose}
        onEdit={
          budget && onEdit
            ? () => {
                onClosed();
                onEdit(budgetId);
              }
            : undefined
        }
        onDelete={
          budget && onDelete
            ? () => {
                onClosed();
                onDelete(budgetId);
              }
            : undefined
        }
      />
    </DetailPanel>
  );
}
