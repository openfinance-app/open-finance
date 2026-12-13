import { describe, expect, it } from 'vitest';
import type { Transaction } from '@/types/transaction';
import { postedReviewRows, postedReviewUpdates } from '@/utils/posted-bank-review';

const transaction: Transaction = {
  id: 11,
  userId: 7,
  accountId: 9,
  accountName: 'Household',
  type: 'EXPENSE',
  date: '2026-04-03',
  currency: 'EUR',
  amount: 35.01,
  exactValues: { amount: '35.010000000000000123' },
  notes: 'Airport shuttle',
  description: 'Travel',
  tags: ['Work', 'Abroad'],
  categoryId: 3,
  isReconciled: true,
  bankReviewPending: true,
  bankSynced: true,
  createdAt: '2026-04-04T14:00:00Z',
  updatedAt: '2026-04-04T14:12:07.083912Z',
};

const categories = [
  { id: 1, name: 'Voyage', canonicalName: 'Travel' },
  { id: 2, name: 'Transport' },
  { id: 3, name: 'Transport', parentId: 1 },
];

describe('Posted bank review adapter', () => {
  it('uses the exact signed amount and localized category path without rewriting unedited fields', () => {
    const source = [transaction, { ...transaction, id: 12, type: 'INCOME' as const }];
    const original = postedReviewRows(source, categories);
    expect(original[0]).toMatchObject({
      category: 'Voyage:Transport',
      amount: '-35.010000000000000123',
      tags: ['Work', 'Abroad'],
      memo: 'Airport shuttle',
    });
    expect(original[1].amount).toBe('35.010000000000000123');
    expect(postedReviewUpdates(source, original, original, {}, [])).toEqual([]);
    const edited = [
      { ...original[0], memo: null, tags: [], category: null, description: '' },
      original[1],
    ];
    expect(postedReviewUpdates(source, original, edited, {}, [1])).toEqual([
      {
        id: 11,
        accountId: 9,
        updatedAt: transaction.updatedAt,
        confirm: false,
        changes: { notes: '', tags: '', category: {}, description: '' },
      },
      { id: 12, accountId: 9, updatedAt: transaction.updatedAt, confirm: true },
    ]);
  });

  it('keeps split IDs, labels, tags and decimals when a date changes and maps new categories separately', () => {
    const source = [
      {
        ...transaction,
        categoryId: undefined,
        hasSplits: true,
        splits: [
          {
            id: 2,
            transactionId: 11,
            categoryId: 3,
            amount: 30.01,
            exactValues: { amount: '30.010000000000000123' },
            description: 'First leg',
            tags: ['Ride'],
          },
          { id: 3, transactionId: 11, categoryId: 2, amount: 5 },
        ],
      },
    ];
    const original = postedReviewRows(source, categories);
    const edited = [
      {
        ...original[0],
        transactionDate: '2026-04-02',
        splits: [original[0].splits[0], { category: 'New:Tickets', amount: '5.00', memo: 'Bus' }],
      },
    ];
    const updates = postedReviewUpdates(source, original, edited, { Transport: 2 }, [0]);
    expect(updates[0].changes).toEqual({
      booking: {
        date: '2026-04-02',
        amount: '-35.010000000000000123',
        splits: [
          {
            category: { id: 3 },
            amount: '30.010000000000000123',
            description: 'First leg',
            tags: 'Ride',
          },
          { category: { path: 'New:Tickets' }, amount: '5', description: 'Bus', tags: '' },
        ],
      },
    });
  });

  it('keeps the existing ledger identity on a sign change and only sends changed metadata', () => {
    const source = [transaction];
    const original = postedReviewRows(source, categories);
    const updates = postedReviewUpdates(
      source,
      original,
      [{ ...original[0], amount: '9.97', category: 'Transport', payee: 'Refund' }],
      { Transport: 2 },
      [0]
    );
    expect(updates[0]).toEqual({
      id: 11,
      accountId: 9,
      updatedAt: transaction.updatedAt,
      confirm: true,
      changes: {
        payee: 'Refund',
        category: { id: 2 },
        booking: { date: '2026-04-03', amount: '9.97', splits: [] },
      },
    });
  });
});
