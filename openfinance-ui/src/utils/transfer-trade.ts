import type { Transaction } from '@/types/transaction';
import { getCurrencyDecimals } from '@/utils/currency';
import { decimalField, ExactDecimal } from '@/utils/exact-decimal';
import { formatExactNumber } from '@/utils/format';
import { validInvestmentQuantity } from '@/utils/investment-movement';

export interface TransferTrade {
  swap: boolean;
  sent: string;
  received: string;
  currency: string;
}

/** Amounts on the two legs of a sale can be different valuations, even in one currency. */
export function transferTrade(transaction?: Transaction): TransferTrade | undefined {
  if (
    !transaction?.transferId ||
    transaction.type !== 'EXPENSE' ||
    !transaction.assetId ||
    transaction.investmentCash ||
    transaction.investmentQuantity == null ||
    transaction.investmentQuantity >= 0 ||
    !transaction.transferCurrency ||
    transaction.transferAmount == null
  )
    return;
  const swap = transaction.transferInvestmentQuantity != null;
  const original = transaction.transferOriginalCurrency;
  const thirdCurrency =
    !swap &&
    transaction.transferOriginalAmount != null &&
    original &&
    original !== transaction.currency &&
    original !== transaction.transferCurrency;
  return {
    swap,
    sent: decimalField(transaction, 'investmentQuantity').replace(/^-/, ''),
    received: decimalField(
      transaction,
      swap
        ? 'transferInvestmentQuantity'
        : thirdCurrency
          ? 'transferOriginalAmount'
          : 'transferAmount'
    ),
    currency: thirdCurrency ? original : transaction.transferCurrency,
  };
}

/** Only flag a distinct valuation when both sides use the same currency. */
export function purchaseQuote(row: Transaction): string | undefined {
  if (!row.investmentReceipt || row.transferAmount == null || row.transferCurrency !== row.currency)
    return;
  const scale = getCurrencyDecimals(row.currency);
  const own = decimalField(row, 'amount');
  const counterpart = decimalField(row, 'transferAmount');
  if (
    new ExactDecimal(own)
      .toDecimalPlaces(scale)
      .eq(new ExactDecimal(counterpart).toDecimalPlaces(scale))
  )
    return;
  return row.type === 'INCOME' ? own : counterpart;
}

export function displayRate(rate: string, unit: string): string {
  if (!rate) return '—';
  const value = new ExactDecimal(rate);
  return `${formatExactNumber(value.gte(100) ? value.toDecimalPlaces(2).toFixed() : value.toSignificantDigits(9).toFixed())} ${unit}`;
}

/** A display-only price. The transaction always carries the complete original input strings. */
export function executionRate(
  sent: string,
  received: string,
  currency?: string
): string | undefined {
  if (!validInvestmentQuantity(sent) || !validInvestmentQuantity(received)) return;
  const price = new ExactDecimal(received).dividedBy(sent);
  if (!currency || price.lt(1)) return price.toSignificantDigits(8).toFixed();
  return price.toDecimalPlaces(getCurrencyDecimals(currency)).toFixed();
}
