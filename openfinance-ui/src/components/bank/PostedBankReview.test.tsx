import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { createTestQueryClient, mockAuthentication, renderWithProviders } from '@/test/test-utils';
import BankConnectionsPage from '@/pages/BankConnectionsPage';
import type { PostedReviewRow } from '@/types/bank';
import type { Transaction } from '@/types/transaction';

const url = '/api/v1/bank-connections';
const search = '/api/v1/transactions/search';
const timestamp = '2026-04-04T12:05:12.123456Z';
const entry: Transaction = {
  id: 21,
  userId: 1,
  accountId: 7,
  accountName: 'Household',
  type: 'EXPENSE',
  date: '2026-04-03',
  currency: 'EUR',
  amount: 12.5,
  notes: 'Original receipt',
  description: 'Bread and coffee',
  payee: 'Bakery',
  categoryId: 2,
  tags: ['coffee'],
  isReconciled: false,
  bankReviewPending: true,
  bankSynced: true,
  createdAt: timestamp,
  updatedAt: timestamp,
};
const other: Transaction = {
  ...entry,
  id: 32,
  payee: 'City bookshop',
  type: 'INCOME',
  categoryId: undefined,
  notes: 'Refund',
  description: 'Books',
};
const button = (name: string) => screen.getByRole('button', { name });
const select = (index: number) =>
  screen.getByRole('checkbox', { name: 'Select transaction ' + index });
const written: PostedReviewRow[][] = [];
let entries: Transaction[];
let reads: URL[];

async function confirm(name: string) {
  await userEvent.click(button(name));
  const dialog = within(await screen.findByRole('dialog'));
  await userEvent.click(dialog.getByRole('button', { name: 'Confirm' }));
}

async function editNote(note: string) {
  const user = userEvent.setup();
  await user.click(screen.getAllByRole('button', { name: 'Edit transaction' })[0]);
  const field = screen.getByRole('textbox', { name: 'Notes' });
  await user.clear(field);
  await user.type(field, note);
  await user.click(screen.getByTitle('Save'));
}

beforeEach(() => {
  mockAuthentication();
  Element.prototype.scrollIntoView = vi.fn();
  window.history.replaceState({}, '', '/bank-connections?review=posted&accountId=7');
  entries = [entry, other];
  reads = [];
  written.length = 0;
  server.use(
    http.get(url, () =>
      HttpResponse.json({
        configured: true,
        connections: [],
        reviews: [],
        unconfirmedByAccount: { 7: entries.length },
      })
    ),
    http.get('/api/v1/accounts', () => HttpResponse.json([{ id: 7, name: 'Household' }])),
    http.get('/api/v1/categories', () =>
      HttpResponse.json([
        { id: 1, name: 'Meals' },
        { id: 2, parentId: 1, name: 'Lunch' },
      ])
    ),
    http.get(search, ({ request }) => {
      reads.push(new URL(request.url));
      return HttpResponse.json(entries);
    }),
    http.post(url + '/posted-review', async ({ request }) => {
      const { rows } = (await request.json()) as { rows: PostedReviewRow[] };
      written.push(rows);
      entries = entries.flatMap(row => {
        const change = rows.find(item => item.id === row.id);
        if (!change) return [row];
        if (change.confirm) return [];
        return [
          { ...row, notes: change.changes?.notes ?? row.notes, updatedAt: '2026-04-05T00:00:00Z' },
        ];
      });
      return new HttpResponse(null, { status: 204 });
    })
  );
});

afterEach(() => window.history.replaceState({}, '', '/'));

describe('Review after automatic posting', () => {
  it('saves in-place edits without confirming or adding, then confirms only checked IDs', async () => {
    const user = userEvent.setup();
    renderWithProviders(<BankConnectionsPage />);
    expect(await screen.findByText('Original receipt')).toBeVisible();
    expect(reads[0].searchParams.get('accountId')).toBe('7');
    expect(reads[0].searchParams.get('bankReviewPending')).toBe('true');
    expect(screen.getByText('Meals:Lunch')).toBeVisible();
    expect(button('Save changes')).toBeDisabled();
    expect(
      screen.queryByRole('button', { name: /^Post \d+ transactions?|Dismiss all/ })
    ).not.toBeInTheDocument();
    await editNote('New receipt');
    await user.click(button('Save changes'));
    expect(
      await screen.findByText('Changes saved. These transactions still need confirmation.')
    ).toBeVisible();
    await waitFor(() => expect(button('Save changes')).toBeDisabled());
    expect(written).toEqual([
      [
        {
          id: 21,
          accountId: 7,
          updatedAt: timestamp,
          confirm: false,
          changes: { notes: 'New receipt' },
        },
      ],
    ]);
    await user.click(select(1));
    expect(screen.queryByTitle(/Remove selected/)).not.toBeInTheDocument();
    await confirm('Confirm 1 selected transaction');
    await waitFor(() => expect(screen.queryByText('New receipt')).not.toBeInTheDocument());
    expect(await screen.findByText('Refund')).toBeVisible();
    expect(written[1]).toEqual([
      { id: 21, accountId: 7, updatedAt: '2026-04-05T00:00:00Z', confirm: true },
    ]);
    expect(select(1)).not.toBeChecked();
    await confirm('Confirm 1 transaction');
    expect(await screen.findByText('No posted transactions left to review.')).toBeVisible();
    expect(written[2]).toEqual([{ id: 32, accountId: 7, updatedAt: timestamp, confirm: true }]);
    await user.click(button('View synced transactions'));
    expect(window.location.pathname + window.location.search).toBe(
      '/transactions?bankSynced=true&accountId=7'
    );
  });

  it('uses the account column and retains selection after a bulk edit across accounts', async () => {
    const user = userEvent.setup();
    entries = [
      entry,
      { ...other, accountId: 8, accountName: 'Travel fund' },
      { ...other, id: 90, payee: 'Untouched' },
    ];
    window.history.replaceState({}, '', '/bank-connections?review=posted');
    renderWithProviders(<BankConnectionsPage />);
    expect(await screen.findByText('Travel fund')).toBeVisible();
    expect(reads[0].searchParams.has('accountId')).toBe(false);
    await user.click(select(1));
    await user.click(select(2));
    await user.click(screen.getByRole('checkbox', { name: 'Clear notes' }));
    expect(button('Confirm 2 selected transactions')).toBeDisabled();
    await user.click(button('Apply to 2'));
    await confirm('Confirm 2 selected transactions');
    expect(await screen.findByText('2 transactions confirmed.')).toBeVisible();
    expect(written[0]).toEqual([
      { id: 21, accountId: 7, updatedAt: timestamp, confirm: true, changes: { notes: '' } },
      { id: 32, accountId: 8, updatedAt: timestamp, confirm: true, changes: { notes: '' } },
    ]);
    expect(await screen.findByText('Untouched')).toBeVisible();
  });

  it('does not silently replace an edit when a later sync changes the query or the server rejects it', async () => {
    const user = userEvent.setup();
    const queryClient = createTestQueryClient();
    const sent = vi.fn();
    server.use(
      http.post(url + '/posted-review', async ({ request }) => {
        sent(await request.json());
        return HttpResponse.json({ error: 'REVIEW_CHANGED' }, { status: 409 });
      })
    );
    renderWithProviders(<BankConnectionsPage />, { queryClient });
    await screen.findByText('Original receipt');
    await editNote('Keep my edit');
    entries = [other, { ...entry, notes: 'Newer notes', updatedAt: '2026-04-05T00:00:00Z' }];
    await queryClient.invalidateQueries({ queryKey: ['transactions'] });
    await user.click(button('Save changes'));
    expect(await screen.findByRole('alert')).toHaveTextContent('These transactions changed');
    expect(screen.getByText('Keep my edit')).toBeVisible();
    expect(sent).toHaveBeenCalledWith({
      rows: [
        {
          id: 21,
          accountId: 7,
          updatedAt: timestamp,
          confirm: false,
          changes: { notes: 'Keep my edit' },
        },
      ],
    });
    await user.click(button('Reload review'));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Discard changes' })
    );
    expect(await screen.findByText('Newer notes')).toBeVisible();
    expect(screen.queryByText('Keep my edit')).not.toBeInTheDocument();
  });

  it('preserves the full category path before saving even if its leaf has a translation', async () => {
    const user = userEvent.setup();
    renderWithProviders(<BankConnectionsPage />);
    await screen.findByText('Original receipt');
    await user.click(screen.getAllByRole('button', { name: 'Edit transaction' })[0]);
    const category = screen.getByLabelText('No category');
    await user.clear(category);
    await user.type(category, 'Home:Groceries');
    await user.click(screen.getByTitle('Save'));
    expect(await screen.findByText('Home:Groceries')).toBeVisible();
    await user.click(button('Save changes'));
    await waitFor(() =>
      expect(written[0]).toEqual([
        {
          id: 21,
          accountId: 7,
          updatedAt: timestamp,
          confirm: false,
          changes: { category: { path: 'Home:Groceries' } },
        },
      ])
    );
  });

  it('confirms only the filtered rows and leaves hidden entries untouched', async () => {
    const user = userEvent.setup();
    renderWithProviders(<BankConnectionsPage />);
    await user.click(await screen.findByRole('button', { name: 'Uncategorized (1)' }));
    expect(screen.queryByText('Original receipt')).not.toBeInTheDocument();
    await confirm('Confirm 1 transaction');
    expect(await screen.findByText('Original receipt')).toBeVisible();
    expect(written[0]).toEqual([{ id: 32, accountId: 7, updatedAt: timestamp, confirm: true }]);
  });

  it('confirms only the active page and returns to a remaining page when the last one empties', async () => {
    const user = userEvent.setup();
    server.use(
      http.get(search, ({ request }) => {
        const params = new URL(request.url).searchParams;
        const page = Number(params.get('page'));
        expect(params.get('sort')).toBe('date,desc');
        return HttpResponse.json({
          content: entries.slice(page, page + 1),
          number: page,
          totalElements: entries.length,
          size: 1,
          totalPages: entries.length,
        });
      })
    );
    renderWithProviders(<BankConnectionsPage />);
    expect(await screen.findByText('Original receipt')).toBeVisible();
    await user.click(button('Next page'));
    expect(await screen.findByText('Refund')).toBeVisible();
    expect(screen.getByText(/2 bank transactions to review · Page 2 of 2/)).toBeVisible();
    await confirm('Confirm 1 transaction');
    expect(await screen.findByText('Original receipt')).toBeVisible();
    expect(written).toEqual([[{ id: 32, accountId: 7, updatedAt: timestamp, confirm: true }]]);
  });

  it('requires an explicit choice to abandon unsaved changes without deleting a ledger row', async () => {
    const user = userEvent.setup();
    renderWithProviders(<BankConnectionsPage />);
    await screen.findByText('Original receipt');
    await editNote('New details');
    await user.click(button('Bank connections'));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('New details')).toBeVisible();
    await user.click(button('Bank connections'));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Discard changes' })
    );
    expect(window.location.search).toBe('');
    expect(written).toEqual([]);
  });

  it('never widens an invalid account scope to all accounts or presents unrelated rows', async () => {
    window.history.replaceState({}, '', '/bank-connections?review=posted&accountId=0');
    const invalid = renderWithProviders(<BankConnectionsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('unavailable');
    expect(reads).toEqual([]);
    invalid.unmount();
    window.history.replaceState({}, '', '/bank-connections?review=posted&accountId=8');
    renderWithProviders(<BankConnectionsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('load');
    expect(screen.queryByText('Original receipt')).not.toBeInTheDocument();
  });
});
