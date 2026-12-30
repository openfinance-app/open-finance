import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { NumberInput } from '@/components/ui/NumberInput';
import { PrivateAmount } from '@/components/ui/PrivateAmount';
import { TradeComparison } from '@/components/transactions/TradeComparison';
import { displayRate } from '@/utils/transfer-trade';
import type { TradeEditor } from '@/hooks/useTradeEditor';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { decimalField } from '@/utils/exact-decimal';
import { formatExactNumber } from '@/utils/format';
import { validInvestmentQuantity } from '@/utils/investment-movement';
import type { TradeField, TradeMode } from '@/utils/trade-editor';

interface Props {
  editor: TradeEditor;
  onRestore?: () => void;
  from?: string;
  to?: string;
  disabled?: boolean;
}

export function TradeFields({ editor, from, to, disabled, onRestore }: Props): ReactElement {
  const { t } = useTranslation('transactions');
  const { date } = useDateFormatter();
  const { pair, quote, current, change, limit } = editor;
  const { purchase, swap, currency } = pair;
  const sold = from || t('investment.linkedHolding');
  const bought = to || t('investment.linkedHolding');
  const unit = swap ? bought : currency;
  const rateLabel = purchase
    ? t('trade.execution')
    : t(swap ? 'trade.rate' : 'trade.price', { name: sold });
  const { suggested } = editor;
  const source = !editor.edited
    ? quote.recordedSource
    : current.mode === 'linked'
      ? quote.source
      : 'MANUAL';
  const pricedOn = !editor.edited && quote.recordedDate ? quote.recordedDate : quote.date;
  const control = (field: TradeField, id: string, label: string, cash = false) => {
    const value = current[field];
    const error =
      field === 'fee'
        ? editor.invalidFee && t('trade.invalidFee')
        : field === 'rate'
          ? editor.invalidRate && t('trade.invalidRate')
          : !validInvestmentQuantity(value) &&
            t(cash ? 'form.validation.amountPositive' : 'investment.quantityInvalid');
    return (
      <div className="grid min-w-0 content-start gap-1.5">
        <label htmlFor={id} className="break-words text-sm font-medium text-text-primary">
          {label} <span aria-hidden="true">*</span>
        </label>
        <NumberInput
          id={id}
          value={value}
          required
          min="0"
          maxFractionDigits={field === 'rate' ? 48 : 18}
          calculable={cash}
          showCalculationExample={false}
          onChange={value => change(field, value)}
          disabled={disabled}
          className="font-mono text-base tabular-nums sm:text-sm"
          error={error || undefined}
        />
      </div>
    );
  };

  return (
    <div className="space-y-3">
      <div className="grid gap-4 sm:grid-cols-2">
        {control(
          'sent',
          purchase ? 'amount' : 'sentQuantity',
          purchase
            ? `${t('form.sentAmount')} (${currency})`
            : t(swap ? 'trade.sent' : 'trade.sold', { name: sold }),
          purchase
        )}
        {control(
          'received',
          purchase || swap ? 'receivedQuantity' : 'receivedAmount',
          t(purchase || swap ? 'trade.received' : 'trade.proceeds', {
            name: purchase || swap ? bought : currency,
          }),
          !purchase && !swap
        )}
      </div>
      {limit && (
        <p role="alert" className="break-words text-sm text-error">
          <PrivateAmount>
            {t(`trade.${limit}`, {
              amount: formatExactNumber(decimalField(quote, limit)),
              name: limit === 'maximumSent' ? sold : bought,
            })}
          </PrivateAmount>
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div aria-live="polite" className="min-w-0 space-y-0.5 text-sm text-text-secondary">
          <div className="flex flex-wrap gap-x-2">
            <span>{rateLabel}</span>
            <PrivateAmount inline className="break-words font-mono tabular-nums text-text-primary">
              {displayRate(current.rate, unit)}
            </PrivateAmount>
          </div>
          <div className="flex flex-wrap gap-x-2">
            <span>{t(`trade.source.${source}`, { date: date(pricedOn) })}</span>
            {current.mode === 'linked' && quote.fee > 0 && (
              <PrivateAmount inline>
                {t('trade.includedFee', { fee: formatExactNumber(current.fee), unit })}
              </PrivateAmount>
            )}
          </div>
        </div>
        <select
          aria-label={t('trade.calculation')}
          disabled={disabled}
          value={current.mode}
          className="h-10 max-w-full rounded-lg border border-border bg-surface px-3 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
          onChange={event => editor.select(event.target.value as TradeMode)}
        >
          {(['linked', 'price', 'actual'] as const).map(mode => (
            <option key={mode} value={mode}>
              {t(`trade.modes.${mode}`)}
            </option>
          ))}
        </select>
      </div>
      {current.mode !== 'linked' && (
        <div className="space-y-2">
          <div className="grid gap-4 sm:grid-cols-2">
            {current.mode === 'price' && control('rate', 'tradePrice', t('trade.gross', { unit }))}
            {control('fee', 'tradeFee', t('trade.fee', { unit }), !swap)}
          </div>
          <p className="text-sm text-text-secondary">
            {current.mode === 'actual' && t('trade.actualHint')}{' '}
            {t(purchase ? 'trade.buyFee' : swap ? 'trade.swapFee' : 'trade.saleFee')}
          </p>
        </div>
      )}
      <TradeComparison
        quote={quote}
        unit={unit}
        disabled={disabled}
        entered={editor.edited && current.mode !== 'linked' ? current.rate : undefined}
        estimate={
          suggested
            ? {
                value: suggested,
                unit: purchase || swap ? bought : currency,
                apply: editor.applyEstimate,
              }
            : undefined
        }
      />
      {(editor.edited || onRestore) && (
        <button
          className="text-sm text-link"
          type="button"
          disabled={disabled}
          onClick={() => {
            editor.reset();
            onRestore?.();
          }}
        >
          {t('trade.reset')}
        </button>
      )}
    </div>
  );
}
