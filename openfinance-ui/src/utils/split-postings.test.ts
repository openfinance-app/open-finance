import { describe, expect, it } from 'vitest';
import { convertedSplitAmounts, splitError, splitNet } from './split-postings';
import type { Account } from '@/types/account';
import { splitCurrencyAmounts } from './split-currency-amounts';
import type { Transaction } from '@/types/transaction';

describe('split postings', () => {
  it('offsets refunds exactly and preserves opposite signs through rounding', () => {
    const rows = [
      { amount: '199.995' },
      { amount: '20' },
      { direction: 'INCOME' as const, amount: '40.005' },
    ];
    expect(splitNet(rows, 'EXPENSE')).toBe('179.99');
    const allocated = convertedSplitAmounts(
      '179.99',
      [{ amount: '200.00' }, { amount: '20' }, { direction: 'INCOME', amount: '40.01' }],
      'EXPENSE',
      2
    );
    expect(allocated).toEqual(['200', '20', '40.01']);
    expect(
      splitNet(
        [{ amount: '9007199254740993.25' }, { amount: '0.01', direction: 'INCOME' }],
        'EXPENSE'
      )
    ).toBe('9007199254740993.24');
  });
  it('requires an account and the foreign amount when needed', () => {
    const accounts = [
      { id: 1, currency: 'EUR' },
      { id: 2, currency: 'USD' },
    ] as Account[];
    const check = (toAccountId: number, transferAmount?: string) =>
      splitError(
        [{ toAccountId, amount: 200, transferAmount }, { amount: '182.65' }],
        'EXPENSE',
        '382.65',
        1,
        'EUR',
        accounts,
        false
      );
    expect(check(1)).toBe('splitAccount');
    expect(check(0)).toBe('splitAccount');
    expect(check(2)).toBe('splitCurrency');
    expect(check(2, '221.09')).toBeUndefined();
  });
  it('uses the exact foreign transfer rather than prorating the net paid', () => {
    const [credit, fee] = splitCurrencyAmounts(
      [
        {
          id: 1,
          transactionId: 1,
          amount: 100,
          direction: 'INCOME',
          toAccountId: 4,
          transferAmount: 88.44,
          transferCurrency: 'EUR',
        },
        { id: 2, transactionId: 1, amount: 5, direction: 'EXPENSE' },
      ],
      {
        type: 'INCOME',
        amount: 95,
        currency: 'USD',
        isConverted: true,
        baseCurrency: 'EUR',
        amountInBaseCurrency: 85.5,
      } as Transaction
    );
    expect(credit).toEqual([{ amount: '88.44', currency: 'EUR' }]);
    expect(fee).toEqual([{ amount: '4.5', currency: 'EUR' }]);
  });
});
