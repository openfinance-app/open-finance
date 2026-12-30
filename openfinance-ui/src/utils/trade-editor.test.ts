import { describe, expect, it } from 'vitest';
import type { TradeQuote } from '@/types/transaction';
import { impliedRate, tradePreview, updateDraft } from '@/utils/trade-editor';

const quote: TradeQuote = {
  source: 'RECORDED',
  recordedSource: 'RECORDED',
  date: '2026-06-24',
  rate: 1.005,
  recordedRate: 1.005,
  fee: 0,
  discrepancy: false,
  cashDecimals: 2,
};

describe('Trade calculation precision', () => {
  it('matches the server’s 48 fractional places even when a unit price has 33 integer digits', () => {
    const cash = '1000000000000001.03';
    const units = '0.000000000000000003';
    const rate =
      '333333333333333676666666666666666.666666666666666666666666666666666666666666666667';
    expect(impliedRate(true, cash, units, '0')).toBe(rate);
    expect(impliedRate(false, units, cash, '0')).toBe(rate);
  });

  it.each([
    ['JPY', 0, '1'],
    ['EUR', 2, '1.01'],
    ['KWD', 3, '1.005'],
  ] as const)('rounds %s proceeds once, at settlement', (currency, cashDecimals, expected) => {
    const pair = { purchase: false, swap: false, currency, sent: '2', received: '2.01' };
    const terms = { ...quote, cashDecimals };
    const initial = tradePreview(pair, terms);
    const sale = tradePreview(pair, terms, updateDraft(initial.current, 'sent', '1'));
    expect(sale.current.received).toBe(expected);
    expect(sale.execution?.rate).toBe('1.005');
  });

  it('blocks purchases where rounding would leave only the fee to pay', () => {
    const pair = { purchase: true, swap: false, currency: 'EUR', sent: '100', received: '9' };
    const terms = { ...quote, rate: 10, recordedRate: 10, fee: 10 };
    const initial = tradePreview(pair, terms);
    const purchase = tradePreview(pair, terms, updateDraft(initial.current, 'received', '0.0001'));
    expect(purchase.invalidFee).toBe(true);
    expect(purchase.blocked).toBe(true);
    expect(purchase.execution).toBeUndefined();
  });
});
