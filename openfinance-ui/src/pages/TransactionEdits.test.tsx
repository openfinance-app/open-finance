import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import TransactionsPage from '@/pages/TransactionsPage';
import { server } from '@/test/mocks/server';
import { createTestQueryClient, mockAuthentication, renderWithProviders } from '@/test/test-utils';
import type { PendingTransactionEdit, Transaction } from '@/types/transaction';

const url = '/api/v1/transactions';
const purchase: Transaction = {
  id: 8,
  userId: 1,
  accountId: 2,
  accountName: 'Household',
  type: 'EXPENSE',
  date: '2026-04-03',
  currency: 'EUR',
  amount: 12.5,
  description: 'Metro terminal',
  isReconciled: false,
  createdAt: '2026-04-04T12:05:12Z',
  updatedAt: '2026-04-04T12:05:12Z',
};

let edits: PendingTransactionEdit[];
let decisions: string[];
let filtered: string[];

function openReview(): void {
  window.history.replaceState({}, '', '/transactions?aiReviewPending=true');
  renderWithProviders(<TransactionsPage />);
}

beforeEach(() => {
  mockAuthentication();
  Element.prototype.scrollIntoView = vi.fn();
  decisions = [];
  filtered = [];
  edits = [
    {
      id: 72,
      transactionId: purchase.id,
      stale: false,
      changes: [
        { field: 'notes', before: 'Old reference', after: 'Receipt A-947' },
        { field: 'amount', before: '12.5', after: '14.56' },
      ],
    },
  ];
  server.use(
    http.get(url + '/ai-edits', () => HttpResponse.json(edits)),
    http.get(url + '/search', ({ request }) => {
      const review = new URL(request.url).searchParams.get('aiReviewPending') === 'true';
      if (review) filtered.push('list');
      const content = review && !edits.length ? [] : [purchase];
      return HttpResponse.json({
        content,
        totalElements: content.length,
        totalPages: content.length,
        number: 0,
        size: 20,
      });
    }),
    http.get(url + '/summary', ({ request }) => {
      if (new URL(request.url).searchParams.get('aiReviewPending') === 'true')
        filtered.push('summary');
      return HttpResponse.json({
        transactionCount: edits.length,
        currency: 'EUR',
        incomeAmount: 0,
        expenseAmount: 12.5,
        transferNetAmount: 0,
        netAmount: -12.5,
      });
    }),
    http.post(url + '/ai-edits/72/approve', () => {
      decisions.push('approve');
      edits = [];
      return new HttpResponse(null, { status: 204 });
    }),
    http.delete(url + '/ai-edits/72', () => {
      decisions.push('discard');
      edits = [];
      return new HttpResponse(null, { status: 204 });
    })
  );
});

afterEach(() => {
  window.history.replaceState({}, '', '/');
  localStorage.removeItem('open_finance_amounts_visible');
});

describe('AI transaction edits', () => {
  it('flags the purchase and opens a comparison without posting until approval', async () => {
    window.history.replaceState({}, '', '/transactions');
    // Another chat can submit a suggestion within the app's five-minute cache lifetime.
    const queryClient = createTestQueryClient();
    queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 5 * 60 * 1000 } });
    queryClient.setQueryData(['transactions', { aiReviewPending: true, page: 0, size: 20 }], {
      content: [],
      totalElements: 0,
      totalPages: 0,
      number: 0,
      size: 20,
    });
    queryClient.setQueryData(['transactions', 'summary', 'aiReviewPending=true'], {
      transactionCount: 0,
      currency: 'EUR',
      incomeAmount: 0,
      expenseAmount: 0,
      transferNetAmount: 0,
      netAmount: 0,
    });
    renderWithProviders(<TransactionsPage />, { queryClient });
    const hint = await screen.findByRole('button', { name: 'AI edit pending' });
    expect(hint).toHaveTextContent(/^$/);
    await userEvent.hover(hint);
    expect(await screen.findByRole('tooltip', { name: 'AI edit pending' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('Receipt A-947')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Review edits' }));
    const review = within(
      await screen.findByRole('region', { name: 'Suggested transaction edit' })
    );
    expect(review.getByText('Old reference')).toBeVisible();
    expect(review.getByText('Receipt A-947')).toBeVisible();
    expect(review.getByText('12.5 EUR')).toBeVisible();
    expect(review.getByText('14.56 EUR')).toBeVisible();
    await waitFor(() => expect(filtered).toEqual(expect.arrayContaining(['list', 'summary'])));
    expect(decisions).toEqual([]);
    await userEvent.click(review.getByRole('button', { name: 'Approve edit' }));
    expect(await screen.findByText('No pending edits in this view')).toBeVisible();
    expect(decisions).toEqual(['approve']);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens the chat link and permits only discard on stale proposals', async () => {
    edits[0].stale = true;
    openReview();
    expect(await screen.findByRole('button', { name: 'Approve edit' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Discard suggestion' }));
    await waitFor(() => expect(screen.queryByText('Receipt A-947')).toBeNull());
    expect(decisions).toEqual(['discard']);
  });

  it('masks suggested amounts and free text in private mode', async () => {
    localStorage.setItem('open_finance_amounts_visible', 'false');
    openReview();
    expect(await screen.findByText('Show amounts to review this suggestion.')).toBeVisible();
    expect(screen.queryByText('Receipt A-947')).toBeNull();
    expect(screen.queryByText('14.56 EUR')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Approve edit' })).toBeNull();
  });

  it('refreshes the suggestion after a concurrent change', async () => {
    server.use(
      http.post(url + '/ai-edits/72/approve', () => {
        edits[0].stale = true;
        return HttpResponse.json({}, { status: 409 });
      })
    );
    openReview();
    await userEvent.click(await screen.findByRole('button', { name: 'Approve edit' }));
    expect(await screen.findByText(/changed after this suggestion/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Approve edit' })).toBeDisabled();
  });
});
