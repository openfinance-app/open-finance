import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Route, Routes } from 'react-router';
import { http, HttpResponse } from 'msw';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ROUTE_PATTERNS } from '@/constants/routes';
import TransactionReviewPage from '@/pages/TransactionReviewPage';
import { server } from '@/test/mocks/server';
import { mockAuthentication, renderWithProviders } from '@/test/test-utils';
import type { Transaction } from '@/types/transaction';
import type { ReviewedAssignment, TransactionReviewEntry } from '@/types/transaction-review';

const review = '/api/v1/transactions/review';
const updatedAt = '2026-04-04T12:05:12.123456Z';
const transaction: Transaction = {
  id: 8,
  userId: 1,
  accountId: 2,
  accountName: 'Household',
  type: 'EXPENSE',
  date: '2026-04-03',
  currency: 'EUR',
  amount: 12.5,
  description: 'Metro terminal',
  isReconciled: true,
  createdAt: updatedAt,
  updatedAt,
};
const matched: TransactionReviewEntry = {
  transaction,
  category: 'Travel:Rail',
  payee: 'Rail company',
  validationErrors: ['RULE_MATCH: Metro'],
};
const unknown: TransactionReviewEntry = {
  transaction: {
    ...transaction,
    id: 9,
    accountId: 3,
    accountName: 'Cash',
    description: 'Book fair',
  },
  validationErrors: [],
};
let entries: TransactionReviewEntry[];
let reads: URL[];
let saved: ReviewedAssignment[][];
const button = (name: string) => screen.getByRole('button', { name });
const select = (index: number) =>
  screen.getByRole('checkbox', { name: 'Select transaction ' + index });

function openReview(reason = 'uncategorized') {
  window.history.replaceState({}, '', '/transactions/review/' + reason);
  return renderWithProviders(
    <Routes>
      <Route path={ROUTE_PATTERNS.TRANSACTION_REVIEW} element={<TransactionReviewPage />} />
      <Route path="/transactions" element={<p>All transactions</p>} />
    </Routes>
  );
}

async function confirm(name: string) {
  await userEvent.click(button(name));
  await userEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm' })
  );
}

beforeEach(() => {
  mockAuthentication();
  Element.prototype.scrollIntoView = vi.fn();
  entries = [matched, unknown];
  reads = [];
  saved = [];
  server.use(
    http.get('/api/v1/categories', () =>
      HttpResponse.json([
        { id: 1, name: 'Travel' },
        { id: 2, name: 'Rail', parentId: 1 },
        { id: 3, name: 'Food' },
      ])
    ),
    http.get('/api/v1/categories/tree', () => HttpResponse.json([])),
    http.get('/api/v1/payees/active', () => HttpResponse.json([])),
    http.post(review + '/:reason/preview', ({ request }) => {
      const url = new URL(request.url);
      reads.push(url);
      const page = Number(url.searchParams.get('page'));
      const size = Number(url.searchParams.get('size'));
      return HttpResponse.json({
        content: entries.slice(page * size, (page + 1) * size),
        number: page,
        size,
        totalPages: Math.ceil(entries.length / size),
        totalElements: entries.length,
      });
    }),
    http.post(review + '/:reason/confirm', async ({ request }) => {
      const { rows } = (await request.json()) as { rows: ReviewedAssignment[] };
      saved.push(rows);
      entries = entries.filter(entry => !rows.some(row => row.id === entry.transaction.id));
      return new HttpResponse(null, { status: 204 });
    })
  );
});

afterEach(() => window.history.replaceState({}, '', '/'));

describe('Review from the notifications menu', () => {
  it('previews suggested assignments and only confirms the ready rows on the page', async () => {
    openReview();
    expect(await screen.findByText('Rail company')).toBeVisible();
    expect(reads[0].pathname).toBe(review + '/uncategorized/preview');
    expect(screen.getByText('Travel:Rail')).toBeVisible();
    expect(screen.getByText('Book fair')).toBeVisible();
    expect(button('Needs input (1)')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    await userEvent.click(button('Confirm 1 transaction'));
    expect(saved).toEqual([]);
    const summary = within(await screen.findByRole('dialog'));
    expect(summary.getByText('Travel:Rail')).toBeVisible();
    expect(summary.getByText('Rail company')).toBeVisible();
    expect(summary.queryByText(/Book fair/)).toBeNull();
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' })
    );
    expect(saved).toEqual([]);
    await confirm('Confirm 1 transaction');
    expect(await screen.findByText('1 transaction confirmed.')).toBeVisible();
    expect(await screen.findByText('Book fair')).toBeVisible();
    expect(button('Confirm')).toBeDisabled();
    expect(saved).toEqual([
      [
        {
          id: 8,
          accountId: 2,
          updatedAt,
          category: { id: 2 },
          payee: 'Rail company',
        },
      ],
    ]);
  });

  it('preserves a manual edit on an unchecked row, even when it moves up after a partial confirmation', async () => {
    const user = userEvent.setup();
    openReview();
    await screen.findByText('Book fair');
    await user.click(screen.getAllByRole('button', { name: 'Edit transaction' })[1]);
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('No category'), 'Leisure:Books');
    await user.click(dialog.getByRole('button', { name: 'Apply' }));
    expect(await screen.findByText('Leisure:Books')).toBeVisible();
    await user.click(select(1));
    expect(screen.queryByTitle(/Remove selected/)).toBeNull();
    await confirm('Confirm 1 selected transaction');
    expect(await screen.findByText('1 transaction confirmed.')).toBeVisible();
    expect(await screen.findByText('Leisure:Books')).toBeVisible();
    expect(saved[0]).toHaveLength(1);
    expect(saved[0][0].id).toBe(8);
    await confirm('Confirm 1 transaction');
    expect(await screen.findByText('All transactions have been categorized.')).toBeVisible();
    expect(saved[1]).toEqual([
      { id: 9, accountId: 3, updatedAt, category: { path: 'Leisure:Books' } },
    ]);
  });

  it('keeps checked rows visible when the last incomplete assignment is filled', async () => {
    const user = userEvent.setup();
    openReview();
    await user.click(await screen.findByRole('button', { name: 'Needs input (1)' }));
    expect(screen.queryByText('Rail company')).toBeNull();
    await user.click(screen.getByRole('checkbox', { name: 'Select all' }));
    await user.click(button('Edit selected'));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('No category'), 'Food');
    await user.click(dialog.getByRole('button', { name: 'Apply' }));
    expect(await screen.findByText('Book fair')).toBeVisible();
    expect(select(2)).toBeChecked();
    expect(select(1)).not.toBeChecked();
    await confirm('Confirm 1 selected transaction');
    await waitFor(() =>
      expect(saved[0]).toEqual([{ id: 9, accountId: 3, updatedAt, category: { id: 3 } }])
    );
  });

  it('does not apply an unchecked draft to a different revision of the same transaction', async () => {
    const user = userEvent.setup();
    server.use(
      http.post(review + '/uncategorized/confirm', () => {
        entries = [
          {
            ...unknown,
            transaction: {
              ...unknown.transaction,
              updatedAt: '2026-04-04T13:00:00Z',
              description: 'Updated elsewhere',
            },
          },
        ];
        return new HttpResponse(null, { status: 204 });
      })
    );
    openReview();
    await screen.findByText('Book fair');
    await user.click(screen.getAllByRole('button', { name: 'Edit transaction' })[1]);
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('No category'), 'Previous draft');
    await user.click(dialog.getByRole('button', { name: 'Apply' }));
    await user.click(select(1));
    await confirm('Confirm 1 selected transaction');
    expect(await screen.findByText('Updated elsewhere')).toBeVisible();
    expect(screen.getByText('1 transaction confirmed.')).toBeVisible();
    expect(screen.getByText(/Some unchecked transactions changed/)).toBeVisible();
    expect(screen.queryByText('Previous draft')).toBeNull();
    expect(button('Confirm')).toBeDisabled();
    await user.click(button('Transactions'));
    expect(await screen.findByText('All transactions')).toBeVisible();
  });

  it('does not show a match for an unrelated rule or ask to discard unchanged suggestions', async () => {
    const user = userEvent.setup();
    entries = [{ ...unknown, validationErrors: ['RULE_MATCH: Set tags'] }];
    openReview('missing-payee');
    await screen.findByText('Book fair');
    expect(screen.queryByText('Matched')).toBeNull();
    await user.click(button('Edit transaction'));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Apply' })
    );
    await user.click(button('Transactions'));
    expect(await screen.findByText('All transactions')).toBeVisible();
    expect(saved).toEqual([]);
  });

  it('fills only missing payees in bulk and keeps categories and bank review state intact', async () => {
    const user = userEvent.setup();
    entries = [
      {
        transaction: { ...transaction, categoryId: 3, bankReviewPending: true, bankSynced: true },
        payee: 'Past merchant',
        validationErrors: ['AUTO-MATCH:'],
      },
      { ...unknown, transaction: { ...unknown.transaction, categoryId: 3 } },
    ];
    openReview('missing-payee');
    expect(await screen.findByText('Past merchant')).toBeVisible();
    expect(reads[0].pathname).toBe(review + '/missing-payee/preview');
    expect(screen.getByText('History')).toBeVisible();
    await user.click(select(1));
    await user.click(select(2));
    expect(button('Confirm 2 selected transactions')).toBeDisabled();
    await user.click(button('Edit selected'));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.queryByLabelText('No category')).toBeNull();
    await user.click(dialog.getByLabelText('Payee'));
    await user.type(screen.getByRole('combobox', { name: 'Search payee' }), 'Better merchant');
    await user.click(await screen.findByRole('option', { name: /Use.*Better merchant/ }));
    expect(dialog.getByRole('button', { name: 'Apply to 2' })).toBeEnabled();
    await user.click(dialog.getByRole('button', { name: 'Apply to 2' }));
    expect(await screen.findAllByText('Better merchant')).toHaveLength(2);
    await confirm('Confirm 2 selected transactions');
    expect(await screen.findByText('All transactions have a payee.')).toBeVisible();
    expect(saved).toEqual([
      [
        { id: 8, accountId: 2, updatedAt, payee: 'Better merchant' },
        { id: 9, accountId: 3, updatedAt, payee: 'Better merchant' },
      ],
    ]);
  });

  it('lets the user review uncategorized split lines without changing other allocations or amounts', async () => {
    const user = userEvent.setup();
    entries = [
      {
        transaction: {
          ...transaction,
          payee: 'Market',
          splits: [
            { id: 41, transactionId: 8, categoryId: 3, amount: 3 },
            { id: 42, transactionId: 8, amount: 5.5 },
            { id: 43, transactionId: 8, amount: 4, transferTransactionId: 90 },
          ],
        },
        validationErrors: [],
      },
    ];
    openReview();
    await user.click(await screen.findByRole('button', { name: 'Edit transaction' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getAllByRole('combobox')).toHaveLength(1);
    await user.type(dialog.getByLabelText('Split 2 category'), 'Food');
    await user.click(dialog.getByRole('button', { name: 'Apply' }));
    await confirm('Confirm 1 transaction');
    await waitFor(() =>
      expect(saved).toEqual([
        [{ id: 8, accountId: 2, updatedAt, splits: [{ id: 42, category: { id: 3 } }] }],
      ])
    );
  });

  it('keeps edits after a stale response and requires a deliberate reload or exit', async () => {
    const user = userEvent.setup();
    server.use(
      http.post(review + '/uncategorized/confirm', () => new HttpResponse(null, { status: 409 }))
    );
    openReview();
    await screen.findByText('Rail company');
    await user.click(screen.getAllByRole('button', { name: 'Edit transaction' })[0]);
    const dialog = within(await screen.findByRole('dialog'));
    await user.clear(dialog.getByLabelText('Payee'));
    await user.type(dialog.getByLabelText('Payee'), 'Corrected');
    await user.click(dialog.getByRole('button', { name: 'Apply' }));
    await confirm('Confirm 1 transaction');
    expect(await screen.findByRole('alert')).toHaveTextContent('These transactions changed');
    expect(screen.getByText('Corrected')).toBeVisible();
    await user.click(button('Transactions'));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' })
    );
    entries = [unknown];
    await user.click(button('Reload review'));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Discard changes' })
    );
    expect(await screen.findByText('Book fair')).toBeVisible();
    expect(screen.queryByText('Corrected')).toBeNull();
    await user.click(button('Transactions'));
    expect(await screen.findByText('All transactions')).toBeVisible();
    expect(saved).toEqual([]);
  });

  it('never widens an unknown reason to all transactions', async () => {
    openReview('unexpected');
    expect(await screen.findByRole('alert')).toHaveTextContent('unavailable');
    expect(reads).toEqual([]);
  });

  it('can cancel a page change, or discard the edits and fetch just the next page', async () => {
    const user = userEvent.setup();
    server.use(
      http.post(review + '/uncategorized/preview', ({ request }) => {
        const url = new URL(request.url);
        reads.push(url);
        const page = Number(url.searchParams.get('page'));
        return HttpResponse.json({
          content: [entries[page]],
          number: page,
          size: 1,
          totalPages: 2,
          totalElements: 2,
        });
      })
    );
    openReview();
    await user.click(await screen.findByRole('button', { name: 'Edit transaction' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Payee'), ' Central');
    await user.click(dialog.getByRole('button', { name: 'Apply' }));
    await user.click(button('Next page'));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' })
    );
    expect(screen.getByText('Rail company Central')).toBeVisible();
    expect(reads).toHaveLength(1);
    await user.click(button('Next page'));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Discard changes' })
    );
    expect(await screen.findByText('Book fair')).toBeVisible();
    expect(reads.at(-1)?.searchParams.get('page')).toEqual('1');
    expect(saved).toEqual([]);
  });
});
