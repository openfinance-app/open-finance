import { decimalValue, ExactDecimal } from '@/utils/exact-decimal';
import { TrendingUp, TrendingDown } from 'lucide-react';
import type { INetWorthSummary } from '@/types/dashboard';
import { formatDate } from '@/utils/date';
import { formatPercentage } from '@/utils/format';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { PrivateAmount } from '@/components/ui/PrivateAmount';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { cn } from '@/lib/utils';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { useUserSettings } from '@/hooks/useUserSettings';
import { useSecondaryConversion } from '@/hooks/useSecondaryConversion';
import { useTranslation } from 'react-i18next';
import PeriodLabel from '@/components/dashboard/PeriodLabel';
import type { DateRange } from '@/utils/dashboard-period';

interface NetWorthCardProps {
  netWorth: INetWorthSummary;
  /** Compact label for the selected period, e.g. "last 30d" or "31d". */
  periodLabel?: string;
  periodRange?: DateRange;
  /** Override computed from the history chart's first/last data point, takes precedence over API monthlyChange fields */
  periodChange?: { amount: number | string; percentage: number } | null;
  /** Last observation when the selected period has no closing balance yet. */
  observedThrough?: string;
}

// JetBrains Mono glyphs are 0.6em wide. Leave a little room for rounding when
// fitting a formatted amount to the width of its own column.
function amountSize(characters: number, min: string, max: string): string {
  return `clamp(${min}, 100cqi / ${characters * 0.625}, ${max})`;
}

/**
 * NetWorthCard — the master instrument plate of the vault wall.
 * Guilloché engraving behind one calibrated readout; brass delta markers;
 * hairline rule separating the asset/liability sub-plates.
 */
export default function NetWorthCard({
  netWorth,
  periodLabel = 'last month',
  periodRange,
  periodChange,
  observedThrough,
}: NetWorthCardProps) {
  const { t } = useTranslation('dashboard');
  const { format } = useFormatCurrency();
  const { data: settings } = useUserSettings();
  const {
    convert: convertNumber,
    convertExact: convert = convertNumber,
    secondaryCurrency: secCurrency,
    secondaryExchangeRate,
  } = useSecondaryConversion(netWorth.currency);
  // When periodChange is explicitly null, no comparison data exists for this period — don't fall back to monthly.
  // Only use monthly fallback when periodChange is undefined (prop not passed).
  const changeAmount =
    periodChange === null
      ? null
      : (periodChange?.amount ?? decimalValue(netWorth, 'monthlyChangeAmount'));
  const changePercentage =
    periodChange === null ? null : (periodChange?.percentage ?? netWorth.monthlyChangePercentage);
  const hasComparison = changeAmount != null && changePercentage != null;
  const isPositiveChange = hasComparison && new ExactDecimal(changeAmount ?? 0).gte(0);
  const changeColor = isPositiveChange ? 'gain-positive' : 'gain-negative';
  const ChangeIcon = isPositiveChange ? TrendingUp : TrendingDown;

  const worth = decimalValue(netWorth, 'netWorth') ?? netWorth.netWorth;
  const totals = [
    {
      label: t('metrics.totalAssets'),
      help: t('metrics.totalAssetsTooltip'),
      amount: decimalValue(netWorth, 'totalAssets') ?? netWorth.totalAssets,
      color: 'text-text-primary',
    },
    {
      label: t('metrics.totalLiabilities'),
      help: t('metrics.totalLiabilitiesTooltip'),
      amount: decimalValue(netWorth, 'totalLiabilities') ?? netWorth.totalLiabilities,
      color: netWorth.totalLiabilities > 0 ? 'gain-negative' : 'text-text-primary',
    },
  ];

  // Both totals use the same size, set by the longer formatted amount.
  const characterCount = (amount: number | string): number =>
    format(amount, netWorth.currency).length;
  const totalCharacters = Math.max(...totals.map(({ amount }) => characterCount(amount)));

  return (
    <section aria-label={t('metrics.netWorth')} className="h-full [container-type:size]">
      <div
        className={cn(
          '@container relative flex h-full flex-col justify-between',
          'rounded-[var(--radius-card)] border border-border bg-surface shadow-plate transition-colors hover:border-border-strong',
          'p-6 @max-[23rem]:px-4 [@container(height<14rem)]:py-3'
        )}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-clip rounded-[inherit]"
        >
          <div className="bg-guilloche absolute -right-10 -top-10 size-64 opacity-70" />
        </div>

        {/* In a four-row card the date and label share the first line. */}
        <div
          className={cn(
            'relative grid items-center gap-x-4 gap-y-1 [@container(height<14rem)]:grid-cols-[auto_1fr]',
            '[--readout:32px] sm:@xs:[--readout:44px] [@container(height<14rem)]:[--readout:28px]'
          )}
          style={{ fontSize: amountSize(characterCount(worth), '1.25rem', 'var(--readout)') }}
        >
          <div className="plate-label">{formatDate(netWorth.date, settings?.dateFormat)}</div>
          <ConvertedAmount
            amount={worth}
            currency={netWorth.currency}
            isConverted={false}
            secondaryAmount={convert(worth)}
            secondaryCurrency={secCurrency}
            secondaryExchangeRate={secondaryExchangeRate}
            animate
            className={cn(
              'justify-self-start font-mono leading-none font-bold tracking-[-0.02em] wrap-anywhere text-text-primary',
              '[@container(height<14rem)]:col-span-2 [@container(height<14rem)]:row-start-2'
            )}
          />
          <div className="flex items-center gap-1 text-sm text-text-secondary">
            {t('metrics.netWorth')}
            <HelpTooltip text={t('metrics.netWorthTooltip')} side="right" />
          </div>
        </div>

        {/* Change Indicator */}
        {hasComparison ? (
          <div
            className={`relative flex flex-wrap items-center gap-x-2 text-sm @[22rem]:text-base ${changeColor}`}
          >
            <ChangeIcon className="h-5 w-5 shrink-0" />
            <span className="font-semibold font-mono inline-flex items-baseline gap-0">
              {isPositiveChange ? '+' : ''}
              <ConvertedAmount
                amount={changeAmount!}
                currency={netWorth.currency}
                isConverted={false}
                secondaryAmount={convert(changeAmount!)}
                secondaryCurrency={secCurrency}
                secondaryExchangeRate={secondaryExchangeRate}
                inline
              />
            </span>
            <PrivateAmount inline className="font-semibold">
              ({isPositiveChange ? '+' : ''}
              {formatPercentage(changePercentage!)})
            </PrivateAmount>
            <span className="text-text-secondary text-sm @xs:ml-auto">
              <PeriodLabel range={periodRange}>
                {t('metrics.vsPeriod', { period: periodLabel })}
              </PeriodLabel>
            </span>
          </div>
        ) : (
          <div className="relative flex items-center gap-2 text-text-muted text-sm">
            <span>
              {t(periodChange === null ? 'metrics.noPeriodComparison' : 'metrics.noComparisonData')}
            </span>
          </div>
        )}
        {observedThrough && (
          <p className="relative text-xs text-text-secondary">
            {t('period.dataThrough', { date: formatDate(observedThrough, settings?.dateFormat) })}
          </p>
        )}

        <dl
          className={cn(
            'relative grid grid-cols-2 gap-x-1 gap-y-2 border-t border-border pt-2 @xs:gap-x-4 @xs:pt-3',
            '[@container(height>20rem)_and_(width<22rem)]:grid-cols-1'
          )}
        >
          {totals.map(({ label, help, amount, color }) => (
            <div key={label} className="@container flex flex-col justify-between gap-0.5">
              <dt className="plate-label flex items-center gap-1 @max-[10.75rem]:tracking-[0.1em]">
                {label}
                <HelpTooltip text={help} />
              </dt>
              <dd
                className="leading-snug @max-[8rem]:tracking-tight"
                style={{ fontSize: amountSize(totalCharacters, '0.75rem', '1.125rem') }}
              >
                <ConvertedAmount
                  amount={amount}
                  currency={netWorth.currency}
                  isConverted={false}
                  secondaryAmount={convert(amount)}
                  secondaryCurrency={secCurrency}
                  secondaryExchangeRate={secondaryExchangeRate}
                  className={cn('number-display font-semibold wrap-anywhere', color)}
                />
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
