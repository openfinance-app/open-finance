import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { mockAuthentication, renderWithProviders, userEvent } from '@/test/test-utils';
import { AccountDetailModal } from '@/components/accounts/AccountDetailModal';
import RecentTransactionsCard from '@/components/dashboard/RecentTransactionsCard';
import RecurringTransactionsPage from '@/pages/RecurringTransactionsPage';
import TransactionsPage from '@/pages/TransactionsPage';
import type { Transaction } from '@/types/transaction';

const categories = [
  { id: 1, name: 'Maison', canonicalName: 'Home' },
  { id: 2, name: 'Jardin', parentId: 1 },
  { id: 3, name: 'Entretien', parentId: 2 },
  { id: 4, name: 'Automobile', canonicalName: 'Car' },
  { id: 5, name: 'Entretien', parentId: 4 },
];

const repair: Transaction = {
  id: 10,
  userId: 1,
  accountId: 1,
  type: 'EXPENSE',
  amount: 39.83,
  currency: 'EUR',
  date: '2020-02-04',
  description: 'Garage',
  categoryId: 5,
  categoryName: 'Entretien',
  categoryIcon: '📁',
  isReconciled: false,
  createdAt: '2020-02-04T10:00:00Z',
};

describe('Transaction category paths', () => {
  const search = vi.fn();

  beforeEach(() => {
    mockAuthentication();
    Element.prototype.scrollIntoView = vi.fn();
    search.mockClear();
    server.use(
      http.get('/api/v1/categories', () => HttpResponse.json(categories)),
      http.get('/api/v1/transactions/search', ({ request }) => {
        search(new URL(request.url).searchParams.get('categoryId'));
        return HttpResponse.json([
          repair,
          { ...repair, id: 11, description: 'Paysagiste', categoryId: 3 },
        ]);
      }),
      http.get('/api/v1/transactions/summary', () =>
        HttpResponse.json({
          transactionCount: 2,
          currency: 'EUR',
          incomeAmount: 0,
          expenseAmount: 79.66,
          transferNetAmount: 0,
          netAmount: -79.66,
        })
      )
    );
  });

  it('distinguishes identical leaf names and filters by the selected child ID', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TransactionsPage />);
    const label = await screen.findByRole('button', {
      name: 'Filter transactions by Automobile > Entretien',
    });
    expect(label).toHaveTextContent('Automobile > Entretien');
    expect(screen.getByText('Maison > Jardin > Entretien')).toBeVisible();
    await user.click(label);
    await waitFor(() => expect(search).toHaveBeenCalledWith('5'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows the same localized path in transaction details', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TransactionsPage />);
    await user.click(await screen.findByRole('button', { name: 'Garage' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(await dialog.findByText('Automobile > Entretien')).toBeVisible();
  });

  it('leaves roots unprefixed and never guesses a parent for an unknown ID', async () => {
    server.use(
      http.get('/api/v1/transactions/search', () =>
        HttpResponse.json([
          { ...repair, categoryId: 1, categoryName: 'Home' },
          { ...repair, id: 11, categoryId: 99 },
        ])
      )
    );
    renderWithProviders(<TransactionsPage />);
    expect(await screen.findByText('Maison')).toBeVisible();
    expect(screen.getByText('Entretien')).toBeVisible();
  });

  it('keeps dashboard rows compact and exposes the full category path on hover', async () => {
    const row = {
      ...repair,
      payee: 'Garage',
      categoryId: undefined,
      category: { id: 5, userId: 1, name: 'Entretien' },
    };
    const garden = {
      ...repair,
      id: 11,
      description: 'Jardinage',
      payee: 'Paysagiste',
      categoryId: 3,
    };
    renderWithProviders(<RecentTransactionsCard transactions={[row, garden]} />);
    expect(await screen.findByTitle('Automobile > Entretien')).toHaveTextContent(/^Entretien$/);
    expect(screen.getByTitle('Maison > Jardin > Entretien')).toHaveTextContent(/^Entretien$/);
    expect(screen.getByText('Garage')).toBeVisible();
    expect(screen.getByText('Paysagiste')).toBeVisible();
  });

  it('includes the path in the recent transaction link in account details', async () => {
    server.use(http.get('/api/v1/accounts/1/balance-history', () => HttpResponse.json([])));
    renderWithProviders(<AccountDetailModal accountId={1} onClose={vi.fn()} />);
    expect(
      await screen.findByRole('link', { name: /Garage.*Automobile > Entretien/ })
    ).toBeVisible();
  });

  it('keeps recurring transaction cards and their dialogs consistent', async () => {
    const user = userEvent.setup();
    const schedule = {
      ...repair,
      currency: 'USD',
      isActive: true,
      frequency: 'MONTHLY',
      nextOccurrence: '2099-12-01',
    };
    server.use(
      http.get('/api/v1/recurring-transactions/counts', () =>
        HttpResponse.json({ active: 1, paused: 0, ended: 0, due: 0 })
      ),
      http.get('/api/v1/recurring-transactions/paged', () =>
        HttpResponse.json({
          content: [schedule],
          totalElements: 1,
          totalPages: 1,
          number: 0,
          size: 20,
        })
      )
    );
    renderWithProviders(<RecurringTransactionsPage />);
    expect(await screen.findByText('Automobile > Entretien')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Garage' }));
    expect(within(screen.getByRole('dialog')).getByText('Automobile > Entretien')).toBeVisible();
  });

  it('shows the full path for each split on the card and in the dialog', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/v1/transactions/search', () =>
        HttpResponse.json([
          {
            ...repair,
            categoryId: null,
            categoryName: null,
            hasSplits: true,
            splits: [
              { id: 1, transactionId: 10, categoryId: 5, categoryName: 'Entretien', amount: 20 },
              { id: 2, transactionId: 10, categoryId: 3, categoryName: 'Entretien', amount: 19.83 },
            ],
          },
        ])
      )
    );
    renderWithProviders(<TransactionsPage />);
    await user.click(await screen.findByRole('button', { name: 'Toggle split details' }));
    expect(await screen.findByText('Automobile > Entretien')).toBeVisible();
    expect(screen.getByText('Maison > Jardin > Entretien')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Garage' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Splits' }));
    expect(dialog.getByText('Automobile > Entretien')).toBeVisible();
    expect(dialog.getByText('Maison > Jardin > Entretien')).toBeVisible();
  });
});
