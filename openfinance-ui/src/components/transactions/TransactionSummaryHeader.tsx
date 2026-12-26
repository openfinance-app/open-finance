import { decimalValue } from '@/utils/exact-decimal';
import { QueryError } from '@/components/ui/QueryError';
import { useTranslation } from 'react-i18next';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import type { useTransactionSummary } from '@/hooks/useTransactions';

export function TransactionSummaryHeader({
  query,
}: {
  query: ReturnType<typeof useTransactionSummary>;
}) {
  const { t } = useTranslation('transactions');
  const { data, isLoading, error, refetch, isFetching } = query;
  return (
    <section
      aria-label={t('summary.title')}
      aria-busy={isLoading}
      className="mb-6 rounded-xl border border-border bg-surface p-4 shadow-plate"
    >
      <p className="mb-3 text-xs text-text-secondary">{t('summary.scope')}</p>
      {error ? (
        <QueryError message={t('summary.unavailable')} onRetry={refetch} retrying={isFetching} />
      ) : !data ? (
        <div className="h-12 animate-pulse rounded bg-surface-elevated" />
      ) : (
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-4">
          <div>
            <dt className="plate-label">{t('summary.count')}</dt>
            <dd className="mt-1 text-xl font-mono font-semibold">{data.transactionCount}</dd>
          </div>
          {(
            [
              ['income', decimalValue(data, 'incomeAmount')],
              ['expenses', decimalValue(data, 'expenseAmount')],
              ['transfers', decimalValue(data, 'transferNetAmount')],
              ['net', decimalValue(data, 'netAmount')],
            ] as const
          ).map(([label, amount]) => (
            <div key={label} className="min-w-0">
              <dt className="plate-label">{t(`summary.${label}`)}</dt>
              <dd className="mt-1 break-words text-xl font-mono font-semibold">
                {amount == null ? (
                  '—'
                ) : (
                  <ConvertedAmount amount={amount} currency={data.currency} />
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {!error && data && data.netAmount == null && (
        <p className="mt-2 text-sm text-text-secondary">{t('summary.conversionUnavailable')}</p>
      )}
    </section>
  );
}
