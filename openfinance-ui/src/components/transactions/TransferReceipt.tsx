import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { PrivateAmount } from '@/components/ui/PrivateAmount';
import type { Transaction } from '@/types/transaction';
import { getCurrencyDecimals } from '@/utils/currency';
import { decimalField, equalDecimals, ExactDecimal } from '@/utils/exact-decimal';
import { formatExactNumber } from '@/utils/format';
import { decimalPlaces, isValidDecimalString } from '@/utils/money';
import { purchaseQuote } from '@/utils/transfer-trade';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';

interface ReceiptProps {
  transaction: Transaction;
  enteredAmount?: string;
  sentAmount?: string;
  proceeds?: string;
  unitsEditable?: boolean;
}

/** Match the server's 18-place booking precision. Never replace a pristine imported receipt. */
function preview({ transaction, enteredAmount, sentAmount, unitsEditable }: ReceiptProps) {
  const terms = transaction.investmentReceipt;
  if (!terms) return null;
  const amount = decimalField(
    transaction,
    transaction.transferCurrency === transaction.currency ? 'amount' : 'transferAmount'
  );
  const quantity = decimalField(terms, 'quantity');
  if (enteredAmount == null) return { amount, quantity };
  if (!isValidDecimalString(enteredAmount) || !new ExactDecimal(enteredAmount).gt(0)) return null;
  const original = transaction.originalCurrency && transaction.originalAmount != null;
  if (
    equalDecimals(enteredAmount, decimalField(transaction, original ? 'originalAmount' : 'amount'))
  )
    return { amount, quantity };
  if (!sentAmount) return null;
  const next =
    transaction.originalCurrency === transaction.transferCurrency
      ? new ExactDecimal(enteredAmount)
      : new ExactDecimal(sentAmount)
          .toDecimalPlaces(18)
          .times(decimalField(terms, 'exchangeRate'))
          .toDecimalPlaces(18);
  if (unitsEditable) return next.gt(0) ? { amount: next.toFixed(), quantity } : null;
  const perAmount = decimalField(terms, 'unitsPerAmount');
  const booked = new ExactDecimal(amount).times(perAmount);
  const adjustment = booked.toDecimalPlaces(18).eq(quantity)
    ? 0
    : new ExactDecimal(quantity).minus(booked);
  const units = next.times(perAmount).plus(adjustment).toDecimalPlaces(18);
  return units.gt(0) && next.gt(0) ? { amount: next.toFixed(), quantity: units.toFixed() } : null;
}

/** The received instruction belongs to the other posting, not to the sending amount field. */
export function TransferReceipt(props: ReceiptProps): ReactElement | null {
  const { transaction } = props;
  const { t } = useTranslation('transactions');
  const { format } = useFormatCurrency();
  const currency = transaction.transferCurrency;
  if (!currency || transaction.transferAmount == null) return null;

  if (transaction.investmentReceipt) {
    const updated = preview(props);
    const sameCurrency = currency === transaction.currency;
    const quoted = purchaseQuote(transaction);
    if (props.unitsEditable && sameCurrency && !quoted) return null;
    const formatted = updated
      ? format(updated.amount, currency, {
          showSymbol: false,
          decimals: Math.max(getCurrencyDecimals(currency), decimalPlaces(updated.amount)),
        })
      : null;
    return (
      <div className="space-y-1.5 text-sm text-text-secondary" aria-live="polite">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1">
          <dt>{t(sameCurrency ? 'trade.cost' : 'form.receivedAmount')}</dt>
          <dd className="text-right text-text-primary">
            <PrivateAmount className="break-words font-mono tabular-nums">
              {formatted ? `${formatted} ${currency}` : '—'}
            </PrivateAmount>
          </dd>
          {!props.unitsEditable && (
            <>
              <dt>{t('linkedOperation.details.unitsAdded')}</dt>
              <dd className="text-right text-text-primary">
                <PrivateAmount className="break-words font-mono tabular-nums">
                  {updated ? formatExactNumber(updated.quantity) : '—'}
                </PrivateAmount>
              </dd>
            </>
          )}
          {quoted && (
            <>
              <dt>{t('trade.quote')}</dt>
              <dd className="text-right">
                <PrivateAmount className="break-words font-mono tabular-nums">
                  {format(quoted, currency, { showSymbol: false })} {currency}
                </PrivateAmount>
              </dd>
            </>
          )}
        </dl>
        {props.unitsEditable ? (
          quoted && <p>{t('trade.importHint')}</p>
        ) : (
          <p>
            {t(
              quoted
                ? 'trade.purchaseHint'
                : sameCurrency
                  ? 'trade.sameCurrency'
                  : 'form.investmentReceiptHint'
            )}
          </p>
        )}
      </div>
    );
  }
  const converted =
    !!transaction.transferOriginalCurrency && transaction.transferOriginalAmount != null;
  const amount = decimalField(transaction, 'transferAmount');
  if (
    !converted &&
    currency === transaction.currency &&
    equalDecimals(amount, decimalField(transaction, 'amount'))
  )
    return null;

  const originalCurrency = converted ? transaction.transferOriginalCurrency! : currency;
  const originalAmount = converted ? decimalField(transaction, 'transferOriginalAmount') : amount;
  if (props.proceeds != null && !equalDecimals(props.proceeds, originalAmount)) {
    if (!isValidDecimalString(props.proceeds) || !transaction.transferConversionRate) return null;
    const deposit = new ExactDecimal(props.proceeds)
      .times(decimalField(transaction, 'transferConversionRate'))
      .toDecimalPlaces(18);
    return (
      <dl
        className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm"
        aria-live="polite"
      >
        <dt className="text-text-secondary">{t('trade.deposit')}</dt>
        <dd className="min-w-0 break-words text-text-primary">
          <PrivateAmount inline className="font-mono tabular-nums">
            {format(deposit.toFixed(), currency, { showSymbol: false })} {currency}
          </PrivateAmount>
        </dd>
      </dl>
    );
  }

  return (
    <dl className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
      <dt className="text-text-secondary">{t('form.recordedReceipt')}</dt>
      <dd className="min-w-0 break-words text-text-primary">
        <PrivateAmount inline className="font-mono tabular-nums">
          {format(originalAmount, originalCurrency, { showSymbol: false })} {originalCurrency}
          {converted && originalCurrency !== currency && (
            <span className="text-text-secondary">
              {' ≈ '}
              {format(amount, currency, { showSymbol: false })} {currency}
            </span>
          )}
        </PrivateAmount>
      </dd>
    </dl>
  );
}
