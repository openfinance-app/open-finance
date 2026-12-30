import type { TradeExecution, TradeQuote, Transaction } from '@/types/transaction';
import { decimalField, equalDecimals, ExactDecimal } from '@/utils/exact-decimal';
import { validInvestmentQuantity } from '@/utils/investment-movement';
import { isValidDecimalString } from '@/utils/money';
import type { TransferTrade } from '@/utils/transfer-trade';

// A 44-digit amount times a 100-digit unit price must stay exact until settlement.
// The server also rounds implied prices to 48 fractional places, regardless of magnitude.
const TradeDecimal = ExactDecimal.clone({ precision: 144, rounding: ExactDecimal.ROUND_HALF_UP });

export interface TradePair extends TransferTrade {
  purchase: boolean;
}

export type TradeMode = 'linked' | 'price' | 'actual';
export type TradeField = 'sent' | 'received' | 'rate' | 'fee';
export interface TradeDraft {
  mode: TradeMode;
  sent: string;
  received: string;
  rate: string;
  fee: string;
  fixed?: 'SENT' | 'RECEIVED';
  applyEstimate?: boolean;
}

export function tradePair(transaction?: Transaction, trade?: TransferTrade): TradePair | undefined {
  if (trade) return { ...trade, purchase: false };
  if (!transaction?.investmentReceipt || transaction.type !== 'EXPENSE') return;
  const original = transaction.originalCurrency && transaction.originalAmount != null;
  return {
    purchase: true,
    swap: false,
    sent: decimalField(transaction, original ? 'originalAmount' : 'amount'),
    received: decimalField(transaction.investmentReceipt, 'quantity'),
    currency: original ? transaction.originalCurrency! : transaction.currency,
  };
}

function validFee(value: string): boolean {
  if (!isValidDecimalString(value)) return false;
  const fee = new TradeDecimal(value);
  return fee.gte(0) && fee.lt('1e26') && fee.decimalPlaces() <= 18;
}

function validPrice(value: string): boolean {
  if (!isValidDecimalString(value)) return false;
  const price = new TradeDecimal(value);
  return price.gt(0) && price.lt('1e52') && price.decimalPlaces() <= 48;
}

export function impliedRate(
  purchase: boolean,
  sent: string,
  received: string,
  fee: string
): string {
  if (!validInvestmentQuantity(sent) || !validInvestmentQuantity(received) || !validFee(fee))
    return '';
  const rate = purchase
    ? new TradeDecimal(sent).minus(fee).div(received)
    : new TradeDecimal(received).plus(fee).div(sent);
  return rate.gt(0) ? rate.toDecimalPlaces(48).toFixed() : '';
}

/** Never compound rounded previews. Recompute just the opposite side at the original rate. */
function calculate(pair: TradePair, draft: TradeDraft, cashDecimals: number) {
  const { sent, received, rate, fee, fixed } = draft;
  const fromSent = fixed === 'SENT';
  const empty = fromSent ? { sent, received: '' } : { sent: '', received };
  if (!validInvestmentQuantity(fromSent ? sent : received) || !validPrice(rate) || !validFee(fee))
    return empty;
  if (fromSent) {
    const next = pair.purchase
      ? new TradeDecimal(sent).minus(fee).div(rate).toDecimalPlaces(18)
      : new TradeDecimal(sent).times(rate).minus(fee).toDecimalPlaces(cashDecimals);
    return { sent, received: next.gt(0) ? next.toFixed() : '' };
  }
  const next = pair.purchase
    ? new TradeDecimal(received).times(rate).plus(fee).toDecimalPlaces(cashDecimals)
    : new TradeDecimal(received).plus(fee).div(rate).toDecimalPlaces(18);
  return { sent: next.gt(0) ? next.toFixed() : '', received };
}

function limitViolation(
  draft: TradeDraft,
  quote: TradeQuote
): 'maximumSent' | 'minimumReceived' | undefined {
  if (
    quote.maximumSent != null &&
    validInvestmentQuantity(draft.sent) &&
    new TradeDecimal(draft.sent).gt(decimalField(quote, 'maximumSent'))
  )
    return 'maximumSent';
  if (
    quote.minimumReceived != null &&
    validInvestmentQuantity(draft.received) &&
    new TradeDecimal(draft.received).lt(decimalField(quote, 'minimumReceived'))
  )
    return 'minimumReceived';
}

export function tradePreview(pair: TradePair, quote: TradeQuote, draft?: TradeDraft) {
  const original: TradeDraft = {
    mode: 'linked',
    sent: pair.sent,
    received: pair.received,
    rate: decimalField(quote, 'rate'),
    fee: decimalField(quote, 'fee'),
  };
  const current = draft ? { ...draft } : { ...original };
  if (current.mode === 'linked') {
    current.rate = original.rate;
    current.fee = original.fee;
    // Returning the edited field to its recorded value restores the other exact fill too.
    if (
      current.fixed &&
      !current.applyEstimate &&
      (current.fixed === 'SENT'
        ? equalDecimals(current.sent, pair.sent)
        : equalDecimals(current.received, pair.received))
    )
      Object.assign(current, original, { fixed: undefined });
  }
  if (current.mode === 'actual') {
    current.rate = impliedRate(pair.purchase, current.sent, current.received, current.fee);
  } else if (current.fixed) {
    Object.assign(current, calculate(pair, current, quote.cashDecimals));
  }
  const recordedRate = decimalField(quote, 'recordedRate');
  const edited =
    (current.mode === 'linked' &&
      !!current.applyEstimate &&
      !equalDecimals(original.rate, recordedRate)) ||
    !equalDecimals(current.sent, pair.sent) ||
    !equalDecimals(current.received, pair.received) ||
    (current.fixed != null &&
      current.mode !== 'linked' &&
      (!equalDecimals(current.fee, original.fee) ||
        (current.mode === 'price' && !equalDecimals(current.rate, recordedRate))));
  // A rounded settlement can imply a different price. Switching modes alone must preserve
  // the actual execution price, even when an estimate is available for the next edit.
  if (!edited) {
    current.rate = recordedRate;
    current.fixed = undefined;
  }
  const invalidFee =
    !validFee(current.fee) ||
    (pair.purchase &&
      validInvestmentQuantity(current.sent) &&
      new TradeDecimal(current.fee).gte(current.sent));
  const invalidRate = !validPrice(current.rate);
  const limit = edited ? limitViolation(current, quote) : undefined;
  const blocked =
    edited &&
    (!!limit ||
      invalidRate ||
      invalidFee ||
      !validInvestmentQuantity(current.sent) ||
      !validInvestmentQuantity(current.received));
  const suggested =
    current.mode === 'linked' &&
    !edited &&
    quote.source === 'HISTORICAL' &&
    !equalDecimals(recordedRate, original.rate)
      ? calculate(pair, { ...original, fixed: 'SENT' }, quote.cashDecimals).received
      : undefined;
  const execution: TradeExecution | undefined =
    edited && !blocked
      ? {
          source: current.mode === 'linked' ? quote.source : 'MANUAL',
          fixed: current.mode === 'actual' ? 'BOTH' : (current.fixed ?? 'SENT'),
          rate: current.rate,
          fee: current.fee,
        }
      : undefined;
  return { current, execution, edited, blocked, limit, invalidFee, invalidRate, suggested };
}

/** A linked swap initially keeps the original carrying value per unit sent. */
export function swapValue(
  transaction: Transaction | undefined,
  trade: TransferTrade | undefined,
  sent?: string
): string | undefined {
  if (
    !transaction ||
    !trade?.swap ||
    transaction.originalCurrency ||
    !sent ||
    !validInvestmentQuantity(sent) ||
    equalDecimals(sent, trade.sent)
  )
    return;
  return new TradeDecimal(decimalField(transaction, 'amount'))
    .times(sent)
    .div(trade.sent)
    .toDecimalPlaces(18)
    .toFixed();
}

export function updateDraft(current: TradeDraft, field: TradeField, value: string): TradeDraft {
  const fixed =
    field === 'received' ? 'RECEIVED' : field === 'sent' ? 'SENT' : (current.fixed ?? 'SENT');
  return { ...current, fixed, applyEstimate: false, [field]: value };
}
