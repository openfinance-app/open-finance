import { useDateFormatter } from '@/hooks/useDateFormatter';
/**
 * ExchangeRateDisplay component
 * Sprint 6 - Task 6.2.14: Display exchange rates
 *
 * Shows currency conversion information with exchange rates.
 * Used for displaying foreign currency account balances in base currency.
 */

import { useLatestExchangeRate } from '@/hooks/useCurrency';
import { formatExchangeRate } from '@/utils/currency';
import { multiply } from '@/utils/money';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HelpTooltip } from '@/components/ui/HelpTooltip';

interface ExchangeRateDisplayProps {
  /** Source currency code (e.g., "USD") */
  from: string;
  /** Target currency code (e.g., "EUR") */
  to: string;
  /** Optional amount to convert and display */
  amount?: number;
  /** Show refresh button to manually fetch latest rate */
  showRefresh?: boolean;
  /** Compact mode - single line display */
  compact?: boolean;
  /** Additional CSS classes */
  className?: string;
}

/**
 * ExchangeRateDisplay component
 *
 * Displays exchange rate information between two currencies.
 * Optionally shows converted amount and refresh functionality.
 *
 * @example
 * // Basic rate display
 * <ExchangeRateDisplay from="USD" to="EUR" />
 *
 * @example
 * // With amount conversion
 * <ExchangeRateDisplay from="USD" to="EUR" amount={100} />
 * // Shows: "100 USD ≈ 85.00 EUR (1 USD = 0.85 EUR)"
 *
 * @example
 * // Compact mode with refresh
 * <ExchangeRateDisplay
 *   from="GBP"
 *   to="USD"
 *   amount={500}
 *   compact
 *   showRefresh
 * />
 */
export function ExchangeRateDisplay({
  from,
  to,
  amount,
  showRefresh = false,
  compact = false,
  className = '',
}: ExchangeRateDisplayProps) {
  const { t } = useTranslation('common');
  const { date: formatDate } = useDateFormatter();
  const [refreshKey, setRefreshKey] = useState(0);
  const {
    data: exchangeRate,
    isLoading,
    isError,
    refetch,
    isFetching,
  } = useLatestExchangeRate(from, to, refreshKey);

  // Handle same currency
  if (from === to) {
    return <div className={`text-sm text-text-muted ${className}`}>{t('exchangeRate.same')}</div>;
  }

  // Loading state
  if (isLoading) {
    return (
      <div className={`flex items-center gap-2 text-sm text-text-muted ${className}`}>
        <RefreshCw className="h-3 w-3 animate-spin" />
        <span>{t('exchangeRate.loading')}</span>
      </div>
    );
  }

  // Error state
  if (isError || !exchangeRate) {
    return (
      <div className={`flex items-center gap-2 text-sm text-error ${className}`}>
        <TrendingDown className="h-3 w-3" />
        <span>{t('exchangeRate.error')}</span>
        {showRefresh && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => refetch()}
            className="gap-1"
          >
            {t('exchangeRate.retry')}
          </Button>
        )}
      </div>
    );
  }

  const { rate, inverseRate, rateDate, source } = exchangeRate;

  // Calculate converted amount if provided
  const convertedAmount = amount ? multiply(amount, rate) : undefined;

  // Format date
  const formattedDate = formatDate(rateDate);

  // Handle refresh
  const handleRefresh = async () => {
    setRefreshKey(prev => prev + 1);
    await refetch();
  };

  // Compact mode - single line
  if (compact) {
    return (
      <div className={`flex flex-wrap items-center gap-2 text-sm ${className}`}>
        {amount !== undefined && convertedAmount !== undefined ? (
          <>
            <span className="text-text-secondary">
              <ConvertedAmount
                amount={amount}
                currency={from}
                convertedAmount={convertedAmount}
                baseCurrency={to}
                exchangeRate={rate}
                isConverted
                inline
                compact
              />
            </span>
            <span className="text-text-muted">
              (1 {from} = {formatExchangeRate(rate)} {to})
            </span>
          </>
        ) : (
          <span className="text-text-secondary">
            1 {from} = {formatExchangeRate(rate)} {to}
          </span>
        )}
        {showRefresh && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={handleRefresh}
            disabled={isFetching}
            aria-label={t('exchangeRate.refresh')}
            title={t('exchangeRate.refresh')}
          >
            <RefreshCw className={`h-3 w-3 ${isFetching ? 'animate-spin' : ''}`} />
          </Button>
        )}
      </div>
    );
  }

  // Full mode - multi-line display
  return (
    <div className={`rounded-lg border border-border bg-surface p-3 ${className}`}>
      {/* Header with title and refresh button */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TrendingUp className="h-4 w-4 text-primary" />
          <span className="text-sm font-medium text-text-primary">{t('exchangeRate.title')}</span>
        </div>
        {showRefresh && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleRefresh}
            disabled={isFetching}
            className="gap-1"
          >
            <RefreshCw className={`h-3 w-3 ${isFetching ? 'animate-spin' : ''}`} />
            {t('refresh')}
          </Button>
        )}
      </div>

      {/* Conversion display */}
      {amount !== undefined && convertedAmount !== undefined && (
        <div className="mb-2">
          <ConvertedAmount
            className="font-mono text-lg font-semibold text-text-primary"
            amount={amount}
            currency={from}
            convertedAmount={convertedAmount}
            baseCurrency={to}
            exchangeRate={rate}
            isConverted
            inline
          />
        </div>
      )}

      {/* Rate information */}
      <div className="space-y-1 text-sm">
        <div className="flex items-center justify-between">
          <span className="text-text-muted">{t('exchangeRate.pair', { from, to })}</span>
          <span className="font-mono text-text-primary">{formatExchangeRate(rate)}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-text-muted">{t('exchangeRate.pair', { from: to, to: from })}</span>
          <span className="font-mono text-text-primary">{formatExchangeRate(inverseRate)}</span>
        </div>
      </div>

      {/* Metadata */}
      <div className="mt-2 flex items-center justify-between border-t border-border pt-2 text-xs text-text-muted">
        <span>{t('exchangeRate.updated', { date: formattedDate })}</span>
        <span>{t('exchangeRate.source', { source })}</span>
      </div>
    </div>
  );
}

/**
 * ExchangeRateInline - Inline rate display for tight spaces
 *
 * @example
 * <ExchangeRateInline from="USD" to="EUR" />
 * // Shows: "1 USD = 0.85 EUR"
 */
export function ExchangeRateInline({
  from,
  to,
  rate,
  fetchRate = true,
  hint,
  className = '',
}: Pick<ExchangeRateDisplayProps, 'from' | 'to' | 'className'> & {
  /** When provided, render this fixed rate instead of fetching the latest one. */
  rate?: number | string;
  /** Disable independent fetching when the caller supplies a dated or booked rate. */
  fetchRate?: boolean;
  /** Additional context for the quoted rate, e.g. "(rate at time of transaction)". */
  hint?: string;
}) {
  const { t } = useTranslation('common');
  const hintId = useId();
  const hasFixedRate = rate !== undefined;
  const {
    data: exchangeRate,
    isLoading,
    isError,
  } = useLatestExchangeRate(from, to, undefined, fetchRate && !hasFixedRate);

  if (from === to) return null;

  const effectiveRate = hasFixedRate ? rate : fetchRate ? exchangeRate?.rate : undefined;

  if (fetchRate && !hasFixedRate && isLoading) {
    return (
      <span className={`text-xs text-text-muted ${className}`}>
        {t('exchangeRate.loadingShort')}
      </span>
    );
  }
  if (effectiveRate === undefined || (fetchRate && !hasFixedRate && isError)) {
    return (
      <span className={`text-xs text-error ${className}`}>{t('exchangeRate.unavailable')}</span>
    );
  }

  return (
    <span className={`text-xs text-text-muted ${className}`}>
      <span aria-describedby={hint ? hintId : undefined}>
        1 {from} = {formatExchangeRate(effectiveRate)} {to}
      </span>
      {hint && <HelpTooltip text={hint} descriptionId={hintId} className="ml-1" />}
    </span>
  );
}
