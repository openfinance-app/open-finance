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

describe('Bulk AI edit review', () => {
  const rows = [
    { ...purchase, bankReviewPending: true },
    { ...purchase, id: 9, description: 'Bakery' },
    { ...purchase, id: 10, description: 'Ferry' },
    { ...purchase, id: 11, description: 'Ordinary purchase' },
  ];
  let submissions: { action: string; ids: number[] }[];

  beforeEach(() => {
    submissions = [];
    for (const [transactionId, id, note] of [
      [9, 73, 'Bread receipt'],
      [10, 74, 'Boat ticket'],
      [99, 75, 'Different page'],
    ] as const) {
      edits.push({
        id,
        transactionId,
        stale: false,
        changes: [{ field: 'notes', before: '', after: note }],
      });
    }
    server.use(
      http.get(url + '/search', ({ request }) => {
        const review = new URL(request.url).searchParams.get('aiReviewPending') === 'true';
        const content = rows.filter(row => !review || edits.some(e => e.transactionId === row.id));
        return HttpResponse.json({
          content,
          totalElements: content.length + 1,
          totalPages: 2,
          number: 0,
          size: 20,
        });
      }),
      http.post(url + '/ai-edits/:action', async ({ request, params }) => {
        const { ids } = (await request.json()) as { ids: number[] };
        submissions.push({ action: String(params.action), ids });
        edits = edits.filter(edit => !ids.includes(edit.id));
        return new HttpResponse(null, { status: 204 });
      })
    );
  });

  async function select(name: string) {
    await userEvent.click(await screen.findByRole('checkbox', { name }));
  }

  async function confirm() {
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }

  it('previews only checked suggestions and submits their edit IDs together on confirmation', async () => {
    openReview();
    await select('Select Metro terminal');
    await select('Select Ferry');
    const approve = screen.getByRole('button', { name: 'Approve 2 AI edits' });
    await userEvent.click(approve);
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getAllByRole('listitem')).toHaveLength(2);
    expect(dialog.getByText('12.5 EUR')).toBeVisible();
    expect(dialog.getByText('14.56 EUR')).toBeVisible();
    expect(dialog.getByText('Boat ticket')).toBeVisible();
    expect(dialog.queryByText('Bread receipt')).toBeNull();
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(submissions).toEqual([]);
    await userEvent.click(approve);
    await confirm();
    expect(submissions).toEqual([{ action: 'approve', ids: [72, 74] }]);
    expect(await screen.findByText('2 AI edits approved.')).toBeVisible();
    expect(screen.getByText('Bread receipt')).toBeVisible();
    expect(screen.queryByText('Boat ticket')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear selection' })).toBeNull();
    await select('Select Bakery');
    await select('Select Bakery');
    expect(screen.queryByText('2 AI edits approved.')).toBeNull();
  });

  it('discards the visible suggestions, leaving other pages untouched', async () => {
    openReview();
    await select('Select visible');
    await userEvent.click(screen.getByRole('button', { name: 'Discard 3 suggestions' }));
    expect(within(screen.getByRole('dialog')).getAllByRole('listitem')).toHaveLength(3);
    expect(submissions).toEqual([]);
    await confirm();
    expect(await screen.findByText('3 suggestions discarded.')).toBeVisible();
    expect(submissions).toEqual([{ action: 'discard', ids: [72, 73, 74] }]);
    expect(edits.map(edit => edit.id)).toEqual([75]);
  });

  it('ignores ordinary transactions and keeps bank confirmation separate in a mixed selection', async () => {
    window.history.replaceState({}, '', '/transactions');
    renderWithProviders(<TransactionsPage />);
    await select('Select Ordinary purchase');
    expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
    await select('Select Metro terminal');
    expect(screen.getByRole('button', { name: 'Confirm 1 bank transaction' })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Approve 1 AI edit' }));
    expect(within(screen.getByRole('dialog')).queryByText('Ordinary purchase')).toBeNull();
    await confirm();
    expect(submissions).toEqual([{ action: 'approve', ids: [72] }]);
  });

  it('refreshes conflicts and lets the user deselect an outdated suggestion or discard it', async () => {
    server.use(
      http.post(url + '/ai-edits/approve', () => {
        edits[1].stale = true;
        return HttpResponse.json({}, { status: 409 });
      })
    );
    openReview();
    await select('Select visible');
    await userEvent.click(screen.getByRole('button', { name: 'Approve 3 AI edits' }));
    await confirm();
    expect(await screen.findByText(/Nothing was saved/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Approve 3 AI edits' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Discard 3 suggestions' })).toBeEnabled();
    await select('Select Bakery');
    expect(screen.getByRole('button', { name: 'Approve 2 AI edits' })).toBeEnabled();
    expect(screen.queryByText(/Nothing was saved/)).toBeNull();
    expect(submissions).toEqual([]);
  });

  it('requires a new confirmation when a selected suggestion is replaced', async () => {
    const queryClient = createTestQueryClient();
    window.history.replaceState({}, '', '/transactions?aiReviewPending=true');
    renderWithProviders(<TransactionsPage />, { queryClient });
    await select('Select visible');
    await userEvent.click(screen.getByRole('button', { name: 'Discard 3 suggestions' }));
    expect(screen.getByRole('dialog')).toBeVisible();
    edits[0] = { ...edits[0], id: 88 };
    await queryClient.invalidateQueries({ queryKey: ['transactions', 'ai-edits'] });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(submissions).toEqual([]);
  });

  it('keeps comparisons and bulk decisions hidden in private mode', async () => {
    localStorage.setItem('open_finance_amounts_visible', 'false');
    openReview();
    await select('Select Metro terminal');
    await select('Select Ferry');
    expect(screen.queryByText('Boat ticket')).toBeNull();
    expect(screen.queryByRole('button', { name: /Approve|Discard/ })).toBeNull();
  });
});
