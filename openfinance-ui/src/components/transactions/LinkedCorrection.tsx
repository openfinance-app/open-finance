import { useId, type ReactElement } from 'react';
import { ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { PrivateAmount } from '@/components/ui/PrivateAmount';
import type { useTransactionCorrection } from '@/hooks/useTransactionCorrection';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import type { CorrectionAction } from '@/types/transaction';
import { decimalField } from '@/utils/exact-decimal';

interface Props {
  state: ReturnType<typeof useTransactionCorrection>;
  disabled?: boolean;
  failed?: boolean;
}

export function LinkedCorrection({ state, disabled, failed }: Props): ReactElement | null {
  const { t } = useTranslation('transactions');
  const name = useId();
  const { format } = useFormatCurrency();
  const { review, action, select } = state;
  if (state.locked) return <p className="text-sm text-text-secondary">{t('correction.locked')}</p>;
  if (!state.needed && !(state.converted && state.readOnly)) return null;
  if (state.fetching)
    return (
      <p role="status" className="text-sm text-text-secondary">
        {t('correction.loading')}
      </p>
    );
  if (state.unavailable || !review || state.stale)
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-2 text-sm text-error"
      >
        {t(state.stale ? 'correction.stale' : 'correction.failed')}
        {!state.stale && (
          <Button variant="secondary" size="sm" type="button" onClick={state.refresh}>
            {t('correction.retry')}
          </Button>
        )}
      </div>
    );

  function amounts(field: 'amount' | 'purchasePrice' | 'balance' | 'draw', next?: string) {
    if (!review || review[field] == null || next == null) return null;
    return (
      <PrivateAmount
        inline
        className="flex flex-wrap items-center gap-x-2 break-all font-mono tabular-nums"
      >
        <span className="text-text-secondary">
          {format(decimalField(review, field), review.currency)}
        </span>
        <ArrowRight className="size-3.5 text-text-secondary" aria-hidden="true" />
        <span className="sr-only">{t('correction.becomes')}</span>
        <span className="text-text-primary">{format(next, review.currency)}</span>
      </PrivateAmount>
    );
  }

  const option = (value: CorrectionAction, allowed: boolean, projected?: ReactElement | null) => (
    <label
      key={value}
      className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-text-secondary hover:bg-surface-hover has-checked:border-primary has-checked:bg-primary/10 has-checked:text-text-primary has-focus-visible:ring-2 has-focus-visible:ring-primary has-disabled:cursor-not-allowed"
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={action === value}
        onChange={() => select(value)}
        disabled={disabled || !allowed}
        className="size-4 shrink-0 accent-primary"
      />
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span>{t(`correction.${value}`)}</span>
        {allowed ? (
          projected
        ) : (
          <span>{t(value === 'PRICE' ? 'correction.invalidPrice' : 'correction.limit')}</span>
        )}
      </span>
    </label>
  );

  return (
    <div className="space-y-2 border-y border-border py-3 text-sm">
      <div
        className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"
        aria-live="polite"
      >
        <span className="font-medium text-text-primary">
          {t(state.converted ? 'correction.loanBalance' : 'correction.payment')}
        </span>
        {state.converted ? amounts('balance', state.balance) : amounts('amount', state.current)}
      </div>
      {state.converted ? (
        state.financingAllowed ? (
          <label className="flex min-h-11 cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              className="size-4 shrink-0 accent-primary"
              checked={action === 'FINANCING'}
              onChange={event => select(event.target.checked ? 'FINANCING' : undefined)}
              disabled={disabled}
            />
            {t('correction.confirmDraw')}
          </label>
        ) : (
          <p role="alert" className="text-error">
            {t('correction.limits')}
          </p>
        )
      ) : (
        <fieldset className="min-w-0 space-y-2">
          <legend className="text-text-secondary">{t('correction.choose')}</legend>
          {review.purchasePrice != null &&
            option('PRICE', state.priceAllowed, amounts('purchasePrice', state.price))}
          {review.loanId != null &&
            option('FINANCING', state.financingAllowed, amounts('balance', state.balance))}
          {option('PAYMENT', true)}
          {action === 'PRICE' && (
            <p className="text-text-secondary">{t('correction.appraisals')}</p>
          )}
          {action === 'FINANCING' && (
            <p className="text-text-secondary">{t('correction.direct')}</p>
          )}
        </fieldset>
      )}
      {failed && (
        <Button type="button" size="sm" variant="secondary" onClick={state.refresh}>
          {t('correction.refresh')}
        </Button>
      )}
    </div>
  );
}
