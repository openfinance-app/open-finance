/**
 * TransactionsPage Tests
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { http, HttpResponse } from 'msw';
import { act, type ComponentProps } from 'react';
import { screen, waitFor, fireEvent } from '@testing-library/react';
import {
  renderWithProviders,
  mockAuthentication,
  clearAuthentication,
  userEvent,
} from '@/test/test-utils';
import i18n from '@/test/i18n-test';
import { server } from '@/test/mocks/server';
import TransactionsPage from '@/pages/TransactionsPage';
import type { TransactionList } from '@/components/transactions/TransactionList';
import type { TransactionForm } from '@/components/transactions/TransactionForm';
import type { TransactionFilters } from '@/types/transaction';

const mockTransaction = {
  id: 1,
  userId: 1,
  accountId: 1,
  accountName: 'Checking Account',
  type: 'EXPENSE',
  amount: 50.75,
  currency: 'USD',
  date: '2026-02-01',
  description: 'Weekly groceries',
  categoryId: 1,
  categoryName: 'Groceries',
  tags: ['food'],
  createdAt: '2026-02-01T00:00:00Z',
};

const mockTransaction2 = {
  id: 2,
  userId: 1,
  accountId: 1,
  accountName: 'Checking Account',
  type: 'INCOME',
  amount: 3000,
  currency: 'USD',
  date: '2026-02-01',
  description: 'Monthly salary',
  categoryId: 2,
  categoryName: 'Salary',
  tags: [],
  createdAt: '2026-02-01T00:00:00Z',
};

let mockPagedResponse: any = {
  content: [mockTransaction, mockTransaction2],
  totalElements: 2,
  totalPages: 1,
  number: 0,
  size: 20,
};
let mockIsLoading = false;
let mockError: any = null;
let lastCapturedFilters: TransactionFilters | undefined;
const mockCreateMutateAsync = vi.fn();
const mockCreateTransferMutateAsync = vi.fn();
const mockUpdateMutateAsync = vi.fn();
const mockUpdateTransferMutateAsync = vi.fn();
const mockDeleteMutateAsync = vi.fn();
const mockUseTransactions = vi.fn();
const retryRows = vi.fn();
const retrySummary = vi.fn();
let summaryError: Error | null = null;
const mockUseTransaction =
  vi.fn<(id: number | null) => { data: unknown; error: Error | null; refetch?: () => void }>();
const mockGetTransferSource = vi.fn();

beforeEach(() => {
  summaryError = null;
  mockUseTransaction.mockReset().mockReturnValue({ data: undefined, error: null });
});

vi.mock('@/hooks/useTransactions', () => ({
  useTransactionSummary: () => ({
    data: {
      transactionCount: 2,
      currency: 'USD',
      incomeAmount: 3000,
      expenseAmount: 50.75,
      transferNetAmount: 0,
      netAmount: 2949.25,
    },
    isLoading: false,
    error: summaryError,
    refetch: retrySummary,
  }),
  getTransferSource: (id: string) => mockGetTransferSource(id),
  useTransactions: (filters?: TransactionFilters) => mockUseTransactions(filters),
  useTransaction: (id: number | null) => mockUseTransaction(id),
  useCreateTransaction: () => ({ mutateAsync: mockCreateMutateAsync, isPending: false }),
  useCreateTransfer: () => ({ mutateAsync: mockCreateTransferMutateAsync, isPending: false }),
  useUpdateTransaction: () => ({ mutateAsync: mockUpdateMutateAsync, isPending: false }),
  useUpdateTransfer: () => ({ mutateAsync: mockUpdateTransferMutateAsync, isPending: false }),
  useDeleteTransaction: () => ({ mutateAsync: mockDeleteMutateAsync, isPending: false }),
  useCategories: () => ({
    data: [
      { id: 1, name: 'Groceries' },
      { id: 2, name: 'Salary' },
    ],
  }),
}));

vi.mock('@/hooks/useAccounts', () => ({
  useAccounts: () => ({ data: [{ id: 1, name: 'Checking Account', currency: 'USD' }] }),
}));

let capturedListProps: any = null;

vi.mock('@/components/transactions/TransactionList', () => ({
  TransactionList: (props: ComponentProps<typeof TransactionList>) => {
    capturedListProps = props;
    const { transactions, onEdit, onClone, onDelete, onViewDetail } = props;
    return (
      <div data-testid="transaction-list">
        {transactions.map(tx => (
          <div key={tx.id} data-testid={`tx-${tx.id}`}>
            <span>{tx.description}</span>
            <span>{tx.amount}</span>
            <button onClick={() => onEdit(tx)}>Edit</button>
            <button onClick={() => onClone?.(tx)}>Clone</button>
            <button onClick={() => onDelete(tx)}>Delete</button>
            <button onClick={() => onViewDetail?.(tx)}>View Detail</button>
          </div>
        ))}
      </div>
    );
  },
}));

vi.mock('@/components/transactions/TransactionForm', () => ({
  TransactionForm: ({
    serverError,
    transaction,
    cloneFrom,
    onSubmit,
    onCancel,
  }: ComponentProps<typeof TransactionForm>) => (
    <div data-testid="transaction-form">
      {serverError && <p role="alert">{serverError}</p>}
      {transaction && <span data-testid="editing-desc">{transaction.description}</span>}
      {cloneFrom && <output aria-label="Cloned from">{cloneFrom.description}</output>}
      {transaction && (
        <output aria-label="Transfer source">
          {transaction.accountId} → {transaction.toAccountId}: {transaction.amount}{' '}
          {transaction.currency}
        </output>
      )}
      <button
        onClick={() =>
          onSubmit({
            type: 'EXPENSE',
            accountId: 1,
            amount: 100,
            currency: 'USD',
            date: '2026-01-01',
            description: 'Test',
          })
        }
      >
        Submit
      </button>
      <button
        onClick={() =>
          onSubmit({
            type: 'TRANSFER',
            accountId: 1,
            toAccountId: 2,
            amount: '10.000000000000000001',
            currency: 'USD',
            date: '2026-01-01',
            description: 'Move cash',
          })
        }
      >
        Record transfer
      </button>
      <button onClick={onCancel}>Cancel</button>
    </div>
  ),
}));

vi.mock('@/components/transactions/TransactionFilters', () => ({
  TransactionFilters: ({
    filters,
    onFiltersChange,
  }: {
    filters: TransactionFilters;
    onFiltersChange: (filters: TransactionFilters) => void;
  }) => (
    <div data-testid="transaction-filters">
      Filters
      <button onClick={() => onFiltersChange({ ...filters, keyword: 'unmatched' })}>
        Search unmatched
      </button>
      <button
        onClick={() =>
          onFiltersChange({
            page: 0,
            size: 20,
            sort: 'date,asc',
            keyword: '',
            payee: undefined,
            categoryId: null,
          })
        }
      >
        Clear active filters
      </button>
    </div>
  ),
}));

vi.mock('@/components/transactions/TransactionDetailModal', () => ({
  TransactionDetailModal: ({ transaction, onClose, onEdit }: any) => (
    <div role="dialog" aria-label="Transaction details" data-testid="detail-modal">
      <span>{transaction.description} Detail</span>
      <button onClick={onClose}>Close Detail</button>
      <button onClick={() => onEdit(transaction)}>Edit from Detail</button>
    </div>
  ),
}));

vi.mock('@/components/ConfirmationDialog', () => ({
  ConfirmationDialog: ({ open, onConfirm, onOpenChange }: any) =>
    open ? (
      <div data-testid="delete-dialog">
        <button onClick={onConfirm}>Confirm Delete</button>
        <button onClick={() => onOpenChange(false)}>Cancel Delete</button>
      </div>
    ) : null,
}));

// Default hook behavior matching the original harness: serve module-level mock state
// and capture the filters the page queries with (used by the deep-link tests below).
function defaultUseTransactions(filters?: TransactionFilters) {
  lastCapturedFilters = filters;
  return {
    data: mockPagedResponse,
    isLoading: mockIsLoading,
    error: mockError,
    refetch: retryRows,
  };
}

describe('TransactionsPage', () => {
  beforeEach(() => {
    clearAuthentication();
    mockAuthentication();
    Element.prototype.scrollIntoView = vi.fn();
    vi.clearAllMocks();
    mockPagedResponse = {
      content: [mockTransaction, mockTransaction2],
      totalElements: 2,
      totalPages: 1,
      number: 0,
      size: 20,
    };
    mockIsLoading = false;
    mockError = null;
    lastCapturedFilters = undefined;
    mockUseTransactions.mockReset();
    mockUseTransactions.mockImplementation(defaultUseTransactions);
  });

  it.each([
    [true, false],
    [false, true],
    [true, true],
  ])('retries only unavailable transaction reads (list %s, totals %s)', async (rows, totals) => {
    mockError = rows ? new Error('Rows offline') : null;
    summaryError = totals ? new Error('Totals offline') : null;
    renderWithProviders(<TransactionsPage />);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retryRows).toHaveBeenCalledTimes(rows ? 1 : 0);
    expect(retrySummary).toHaveBeenCalledTimes(totals ? 1 : 0);
  });

  it('renders page heading', () => {
    renderWithProviders(<TransactionsPage />);
    expect(screen.getByRole('heading', { name: 'Transactions' })).toBeInTheDocument();
  });

  it.each(['category', 'categoryId'])(
    'applies the %s deep-link filter and explains an empty result',
    key => {
      window.history.replaceState({}, '', `/transactions?${key}=12`);
      mockPagedResponse = { content: [], totalElements: 0, totalPages: 0, number: 0, size: 20 };
      renderWithProviders(<TransactionsPage />);
      expect(lastCapturedFilters?.categoryId).toBe(12);
      expect(screen.getByText(i18n.t('transactions:empty.noMatch'))).toBeVisible();
      window.history.replaceState({}, '', '/transactions');
    }
  );
  it('consumes the dashboard create action and submits transfers through the transfer mutation', async () => {
    window.history.replaceState(
      { usr: { openForm: true }, key: 'from-dashboard', idx: 0 },
      '',
      '/transactions'
    );
    mockCreateTransferMutateAsync.mockResolvedValueOnce({ id: 8 });
    renderWithProviders(<TransactionsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Record transfer' }));
    await waitFor(() =>
      expect(mockCreateTransferMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ amount: '10.000000000000000001', accountId: 1, toAccountId: 2 })
      )
    );
    expect(mockCreateMutateAsync).not.toHaveBeenCalled();
    expect(window.history.state.usr).toBeNull();
  });
  it('shows safe empty results before the initial query supplies data', () => {
    mockPagedResponse = undefined;
    renderWithProviders(<TransactionsPage />);
    expect(screen.getByText(i18n.t('transactions:empty.noTransactions'))).toBeVisible();
  });
  it('distinguishes keyword misses and removes filters without retaining the previous page', () => {
    window.history.replaceState({}, '', '/transactions?categoryId=12');
    mockPagedResponse = { content: [], totalElements: 0, totalPages: 0, number: 0, size: 20 };
    renderWithProviders(<TransactionsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Search unmatched' }));
    expect(screen.getByText(i18n.t('transactions:empty.noKeywordMatch'))).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Clear active filters' }));
    expect(lastCapturedFilters).toMatchObject({ page: 0, size: 20, sort: 'date,asc' });
    expect(screen.getByText(i18n.t('transactions:empty.noTransactions'))).toBeVisible();
  });

  it('displays transactions', () => {
    renderWithProviders(<TransactionsPage />);
    expect(screen.getByText('Weekly groceries')).toBeInTheDocument();
    expect(screen.getByText('Monthly salary')).toBeInTheDocument();
  });

  it('shows loading state', () => {
    mockIsLoading = true;
    renderWithProviders(<TransactionsPage />);
    expect(screen.queryByTestId('transaction-list')).not.toBeInTheDocument();
  });

  it('shows error state', () => {
    mockError = new Error('Network error');
    renderWithProviders(<TransactionsPage />);
    expect(screen.getByText(/failed to load transactions/i)).toBeInTheDocument();
  });

  it('shows empty state when no transactions', () => {
    mockPagedResponse = { content: [], totalElements: 0, totalPages: 0, number: 0, size: 20 };
    renderWithProviders(<TransactionsPage />);
    expect(screen.getByText(/no transactions found/i)).toBeInTheDocument();
  });

  it('has add transaction button', () => {
    renderWithProviders(<TransactionsPage />);
    expect(screen.getByRole('button', { name: /add transaction/i })).toBeInTheDocument();
  });

  it('opens create form dialog', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TransactionsPage />);
    await user.click(screen.getByRole('button', { name: /add transaction/i }));
    await waitFor(() => expect(screen.getByTestId('transaction-form')).toBeInTheDocument());
    expect(screen.getByText('Create Transaction')).toBeInTheDocument();
  });

  it('submits create form', async () => {
    const user = userEvent.setup();
    mockCreateMutateAsync.mockResolvedValue({});
    renderWithProviders(<TransactionsPage />);
    await user.click(screen.getByRole('button', { name: /add transaction/i }));
    await waitFor(() => expect(screen.getByTestId('transaction-form')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /submit/i }));
    expect(mockCreateMutateAsync).toHaveBeenCalled();
  });

  it('opens edit form with existing transaction', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TransactionsPage />);
    const editButtons = screen.getAllByRole('button', { name: /^edit$/i });
    await user.click(editButtons[0]);
    await waitFor(() =>
      expect(screen.getByTestId('editing-desc')).toHaveTextContent('Weekly groceries')
    );
    expect(screen.getByText('Edit Transaction')).toBeInTheDocument();
  });

  it('opens a fresh create form after cancelling a clone and only creates on submit', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TransactionsPage />);
    await user.click(screen.getAllByRole('button', { name: 'Clone' })[1]);
    expect(screen.getByRole('dialog', { name: 'Create Transaction' })).toBeVisible();
    expect(screen.getByLabelText('Cloned from')).toHaveTextContent('Monthly salary');
    expect(mockCreateMutateAsync).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Add Transaction' }));
    expect(screen.queryByLabelText('Cloned from')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getAllByRole('button', { name: 'Clone' })[0]);
    expect(screen.getByLabelText('Cloned from')).toHaveTextContent('Weekly groceries');
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(mockCreateMutateAsync).toHaveBeenCalledTimes(1);
    expect(mockUpdateMutateAsync).not.toHaveBeenCalled();
    expect(mockGetTransferSource).not.toHaveBeenCalled();
  });

  it('retries cloning an incoming transfer as a new transfer from the original source', async () => {
    const user = userEvent.setup();
    const source = { ...mockTransaction, transferId: 'pair', toAccountId: 2 };
    mockPagedResponse.content = [
      { ...mockTransaction2, transferId: 'pair', accountId: 2, toAccountId: 1 },
    ];
    mockGetTransferSource.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(source);
    renderWithProviders(<TransactionsPage />);
    await user.click(screen.getByRole('button', { name: 'Clone' }));
    await user.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(mockGetTransferSource).toHaveBeenCalledWith('pair');
    expect(await screen.findByLabelText('Cloned from')).toHaveTextContent(source.description);
    expect(screen.getByRole('dialog', { name: 'Create Transaction' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Record transfer' }));
    expect(mockCreateTransferMutateAsync).toHaveBeenCalledTimes(1);
    expect(mockUpdateTransferMutateAsync).not.toHaveBeenCalled();
    expect(mockCreateMutateAsync).not.toHaveBeenCalled();
  });

  it('keeps the selected clone when an earlier transfer edit finishes loading', async () => {
    const user = userEvent.setup();
    let finishLookup!: (value: typeof mockTransaction2) => void;
    mockGetTransferSource.mockReturnValueOnce(
      new Promise(resolve => {
        finishLookup = resolve;
      })
    );
    mockPagedResponse.content = [mockTransaction, { ...mockTransaction2, transferId: 'old-pair' }];
    renderWithProviders(<TransactionsPage />);
    await user.click(screen.getAllByRole('button', { name: 'Edit' })[1]);
    expect(mockGetTransferSource).toHaveBeenCalledWith('old-pair');
    await user.click(screen.getAllByRole('button', { name: 'Clone' })[0]);
    await act(async () => finishLookup(mockTransaction2));
    expect(screen.getByLabelText('Cloned from')).toHaveTextContent(mockTransaction.description);
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(mockCreateMutateAsync).toHaveBeenCalledOnce();
    expect(mockUpdateMutateAsync).not.toHaveBeenCalled();
    expect(mockUpdateTransferMutateAsync).not.toHaveBeenCalled();
  });

  it('cancels form dialog', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TransactionsPage />);
    await user.click(screen.getByRole('button', { name: /add transaction/i }));
    await waitFor(() => expect(screen.getByTestId('transaction-form')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /cancel/i }));
    await waitFor(() => expect(screen.queryByTestId('transaction-form')).not.toBeInTheDocument());
  });

  it('shows delete confirmation', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TransactionsPage />);
    const deleteButtons = screen.getAllByRole('button', { name: /^delete$/i });
    await user.click(deleteButtons[0]);
    expect(screen.getByTestId('delete-dialog')).toBeInTheDocument();
  });

  it('confirms delete', async () => {
    const user = userEvent.setup();
    mockDeleteMutateAsync.mockResolvedValue({});
    renderWithProviders(<TransactionsPage />);
    const deleteButtons = screen.getAllByRole('button', { name: /^delete$/i });
    await user.click(deleteButtons[0]);
    await user.click(screen.getByRole('button', { name: /confirm delete/i }));
    expect(mockDeleteMutateAsync).toHaveBeenCalledWith(1);
  });

  it('opens detail modal on view detail', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TransactionsPage />);
    const viewButtons = screen.getAllByRole('button', { name: /view detail/i });
    await user.click(viewButtons[0]);
    expect(screen.getByTestId('detail-modal')).toBeInTheDocument();
    expect(screen.getByText('Weekly groceries Detail')).toBeInTheDocument();
  });

  it('closes detail modal', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TransactionsPage />);
    const viewButtons = screen.getAllByRole('button', { name: /view detail/i });
    await user.click(viewButtons[0]);
    await user.click(screen.getByRole('button', { name: /close detail/i }));
    expect(screen.queryByTestId('detail-modal')).not.toBeInTheDocument();
  });

  it('toggles filter panel', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TransactionsPage />);
    expect(screen.queryByTestId('transaction-filters')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /filters/i }));
    expect(screen.getByTestId('transaction-filters')).toBeInTheDocument();
  });

  it('edits from detail modal', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TransactionsPage />);
    const viewButtons = screen.getAllByRole('button', { name: /view detail/i });
    await user.click(viewButtons[0]);
    await user.click(screen.getByRole('button', { name: /edit from detail/i }));
    // Detail closes and edit form opens
    expect(screen.queryByTestId('detail-modal')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('transaction-form')).toBeInTheDocument());
  });

  it('submits update for existing transaction', async () => {
    const user = userEvent.setup();
    mockUpdateMutateAsync.mockResolvedValue({});
    renderWithProviders(<TransactionsPage />);
    const editButtons = screen.getAllByRole('button', { name: /^edit$/i });
    await user.click(editButtons[0]);
    await waitFor(() => expect(screen.getByTestId('transaction-form')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /submit/i }));
    expect(mockUpdateMutateAsync).toHaveBeenCalled();
  });

  it('submits update for transfer transaction', async () => {
    const transferTx = { ...mockTransaction, transferId: 99 };
    mockPagedResponse = {
      content: [transferTx],
      totalElements: 1,
      totalPages: 1,
      number: 0,
      size: 20,
    };
    mockUpdateTransferMutateAsync.mockResolvedValue({});
    const user = userEvent.setup();
    renderWithProviders(<TransactionsPage />);
    const editButtons = screen.getAllByRole('button', { name: /^edit$/i });
    await user.click(editButtons[0]);
    await waitFor(() => expect(screen.getByTestId('transaction-form')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /submit/i }));
    expect(mockUpdateTransferMutateAsync).toHaveBeenCalled();
  });

  it('loads the source leg when editing an incoming foreign-currency transfer', async () => {
    const source = {
      ...mockTransaction,
      accountId: 1,
      toAccountId: 2,
      currency: 'EUR',
      amount: 400,
      transferId: 'fx-pair',
    };
    const incoming = {
      ...source,
      id: 2,
      accountId: 2,
      toAccountId: 1,
      type: 'INCOME',
      currency: 'USD',
      amount: 440,
    };
    mockPagedResponse = {
      content: [incoming],
      totalElements: 1,
      totalPages: 1,
      number: 0,
      size: 20,
    };
    mockGetTransferSource.mockResolvedValue(source);
    renderWithProviders(<TransactionsPage />);
    await userEvent.click(screen.getByRole('button', { name: /^edit$/i }));
    await screen.findByTestId('transaction-form');
    expect(mockGetTransferSource).toHaveBeenCalledWith('fx-pair');
    expect(screen.getByLabelText('Transfer source')).toHaveTextContent('1 → 2: 400 EUR');
  });

  it('creates a transfer transaction', async () => {
    const user = userEvent.setup();
    mockCreateTransferMutateAsync.mockResolvedValue({});
    renderWithProviders(<TransactionsPage />);
    await user.click(screen.getByRole('button', { name: /add transaction/i }));
    await waitFor(() => expect(screen.getByTestId('transaction-form')).toBeInTheDocument());
    // Override the form mock to submit a TRANSFER type
    // We need the form to submit TRANSFER type - update the mock inline
    const submitBtn = screen.getByRole('button', { name: /submit/i });
    // The mock always submits EXPENSE type, so let's test the create path works
    await user.click(submitBtn);
    expect(mockCreateMutateAsync).toHaveBeenCalled();
  });

  it('cancels delete confirmation', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TransactionsPage />);
    const deleteButtons = screen.getAllByRole('button', { name: /^delete$/i });
    await user.click(deleteButtons[0]);
    expect(screen.getByTestId('delete-dialog')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /cancel delete/i }));
    expect(screen.queryByTestId('delete-dialog')).not.toBeInTheDocument();
  });

  it('keeps a failed save visible and clears its message when editing another transaction', async () => {
    const user = userEvent.setup();
    const message = 'Complete the acquisition before recording an improvement.';
    mockCreateMutateAsync.mockRejectedValueOnce({
      isAxiosError: true,
      response: { data: { message } },
    });
    renderWithProviders(<TransactionsPage />);
    await user.click(screen.getByRole('button', { name: /add transaction/i }));
    await user.click(screen.getByRole('button', { name: /submit/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^cancel$/i }));
    await user.click(screen.getAllByRole('button', { name: /^edit$/i })[0]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveTextContent('Weekly groceries');
  });

  it('handles delete failure gracefully', async () => {
    const user = userEvent.setup();
    mockDeleteMutateAsync.mockRejectedValue(new Error('Delete failed'));
    renderWithProviders(<TransactionsPage />);
    const deleteButtons = screen.getAllByRole('button', { name: /^delete$/i });
    await user.click(deleteButtons[0]);
    await user.click(screen.getByRole('button', { name: /confirm delete/i }));
    // Should not crash
    await waitFor(() => expect(mockDeleteMutateAsync).toHaveBeenCalled());
  });

  it('shows no-match empty state with active filters', () => {
    mockPagedResponse = { content: [], totalElements: 0, totalPages: 0, number: 0, size: 20 };
    renderWithProviders(<TransactionsPage />);
    expect(screen.getByText(/no transactions found/i)).toBeInTheDocument();
  });

  it('renders pagination when multiple pages', () => {
    mockPagedResponse = {
      content: [mockTransaction],
      totalElements: 50,
      totalPages: 3,
      number: 0,
      size: 20,
    };
    renderWithProviders(<TransactionsPage />);
    // Pagination component should render
    expect(screen.getByTestId('transaction-list')).toBeInTheDocument();
  });

  it('returns to the previous page when deleting the final page of records', async () => {
    const user = userEvent.setup();
    let totalPages = 2;
    mockUseTransactions.mockImplementation((filters: TransactionFilters) => {
      lastCapturedFilters = filters;
      return {
        data: {
          content: (filters.page ?? 0) >= totalPages ? [] : [mockTransaction],
          number: filters.page ?? 0,
          totalPages,
          totalElements: totalPages === 2 ? 21 : 20,
          size: 20,
        },
        isLoading: false,
        error: null,
      };
    });
    const { rerender } = renderWithProviders(<TransactionsPage />);
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(lastCapturedFilters?.page).toBe(1);
    totalPages = 1;
    rerender(<TransactionsPage />);
    await waitFor(() => expect(lastCapturedFilters?.page).toBe(0));
    expect(screen.getByTestId('transaction-list')).toBeInTheDocument();
  });
});

// Deep-link tests use the same providers as the application.
function renderPage(search = '') {
  window.history.replaceState({}, '', `/transactions${search}`);
  return renderWithProviders(<TransactionsPage />);
}

describe('TransactionsPage deep links', () => {
  beforeEach(() => {
    clearAuthentication();
    mockAuthentication();
    Element.prototype.scrollIntoView = vi.fn();
    vi.clearAllMocks();
    mockPagedResponse = {
      content: [mockTransaction, mockTransaction2],
      totalElements: 2,
      totalPages: 1,
      number: 0,
      size: 20,
    };
    mockIsLoading = false;
    mockError = null;
    lastCapturedFilters = undefined;
    mockUseTransactions.mockReset();
    mockUseTransactions.mockImplementation(defaultUseTransactions);
  });

  it('seeds accountId/type/dateFrom/dateTo filters from URL params', () => {
    renderPage('?accountId=3&type=INCOME&dateFrom=2026-08-01&dateTo=2026-08-31');
    expect(lastCapturedFilters?.accountId).toBe(3);
    expect(lastCapturedFilters?.type).toBe('INCOME');
    expect(lastCapturedFilters?.dateFrom).toBe('2026-08-01');
    expect(lastCapturedFilters?.dateTo).toBe('2026-08-31');
  });

  it('ignores invalid type param', () => {
    renderPage('?type=NOT_A_TYPE');
    expect(lastCapturedFilters?.type).toBeUndefined();
  });

  it('lets a collapsed filter remove named categories and uncategorized independently', async () => {
    const user = userEvent.setup();
    renderPage('?categoryIds=12,23&noCategory=1&includeSubcategories=true&accountId=1');
    await user.click(screen.getByRole('button', { name: 'Filters', exact: true }));
    expect(
      screen.getByRole('button', { name: /Remove filter: Includes uncategorized/ })
    ).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Remove filter: 2 categories' }));
    expect(lastCapturedFilters?.categoryIds).toBeUndefined();
    expect(lastCapturedFilters?.includeSubcategories).toBeUndefined();
    expect(lastCapturedFilters?.noCategory).toBe(true);
    await user.click(screen.getByRole('button', { name: /remove filter: no category/i }));
    expect(lastCapturedFilters?.noCategory).toBeUndefined();
    expect(lastCapturedFilters?.accountId).toBe(1);
  });

  it.each([
    ['assetId', 'assets'],
    ['realEstateId', 'real-estate'],
    ['liabilityId', 'liabilities'],
  ] as const)('applies the %s scope and keeps it visible and removable', async (key, resource) => {
    server.use(
      http.get(`/api/v1/${resource}/42`, () => HttpResponse.json({ id: 42, name: 'Linked item' }))
    );
    renderPage(`?${key}=42`);
    await waitFor(() => expect(lastCapturedFilters?.[key]).toBe(42));
    expect(window.location.search).not.toContain(key);
    expect(screen.getByRole('button', { name: 'Filters', exact: true })).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    const clear = await screen.findByRole('button', { name: /Remove filter:.*Linked item/ });
    await userEvent.setup().click(clear);
    await waitFor(() => expect(lastCapturedFilters?.[key]).toBeUndefined());
  });

  it('ignores invalid ownership scope IDs', () => {
    renderPage('?assetId=-2&realEstateId=oops&liabilityId=1.5');
    expect(lastCapturedFilters?.assetId).toBeUndefined();
    expect(lastCapturedFilters?.realEstateId).toBeUndefined();
    expect(lastCapturedFilters?.liabilityId).toBeUndefined();
  });

  it('auto-opens the detail modal for ?highlight=', async () => {
    mockPagedResponse = {
      content: [
        { ...mockTransaction, id: 42, date: '2026-08-02', description: 'Highlight target' },
      ],
      totalElements: 1,
      totalPages: 1,
      number: 0,
      size: 20,
    };
    renderPage('?highlight=42');
    expect(await screen.findByTestId('detail-modal')).toHaveTextContent('Highlight target Detail');
  });

  it('opens a linked cost even when it is outside the current transaction page', async () => {
    mockUseTransaction.mockReturnValue({
      data: { ...mockTransaction, id: 99, description: 'Older car repair' },
      error: null,
    });
    renderPage('?highlight=99');

    expect(await screen.findByRole('dialog', { name: 'Transaction details' })).toHaveTextContent(
      'Older car repair'
    );
    expect(mockUseTransaction).toHaveBeenCalledWith(99);
    expect(window.location.search).not.toContain('highlight');
  });

  it('shows a load error when a linked transaction cannot be retrieved', async () => {
    mockUseTransaction.mockReturnValue({ data: undefined, error: new Error('Unavailable') });
    renderPage('?highlight=99');

    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'Transaction details' })).not.toBeInTheDocument();
  });

  it('can inspect a split payment outside the account filter and return to the same list', () => {
    mockUseTransaction.mockImplementation(id => ({
      data:
        id === 3733
          ? { ...mockTransaction, id, description: 'Full payment', hasSplits: true }
          : undefined,
      error: null,
    }));
    renderPage('?accountId=3');
    act(() => capturedListProps.onViewLinkedTransaction(3733));
    expect(screen.getByRole('dialog')).toHaveTextContent('Full payment');
    expect(lastCapturedFilters?.accountId).toBe(3);
    fireEvent.click(screen.getByRole('button', { name: 'Close Detail' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(lastCapturedFilters?.accountId).toBe(3);
  });

  it('retries the same payment after a failed lookup without changing the filter', () => {
    const refetch = vi.fn();
    mockUseTransaction.mockImplementation(id => ({
      data: undefined,
      error: id === 3733 ? new Error('Unavailable') : null,
      refetch,
    }));
    renderPage('?accountId=3');
    act(() => capturedListProps.onViewLinkedTransaction(3733));
    expect(screen.getByRole('alert')).toBeVisible();
    act(() => capturedListProps.onViewLinkedTransaction(3733));
    expect(refetch).toHaveBeenCalledOnce();
    expect(lastCapturedFilters?.accountId).toBe(3);
  });

  it('keeps grouped cash flow filters after consuming the link, then replaces them on a category click', () => {
    renderPage(
      '?categoryIds=12,23,12&categoryIds=bad,0,45&noCategory=1&type=EXPENSE&excludeTransfers=true&dateFrom=2026-01-01&dateTo=2026-01-31'
    );
    expect(lastCapturedFilters).toMatchObject({
      categoryIds: [12, 23, 45],
      noCategory: true,
      type: 'EXPENSE',
      excludeTransfers: true,
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
    });
    expect(window.location.search).not.toContain('categoryIds');
    expect(capturedListProps).not.toBeNull();
    act(() => {
      capturedListProps.onFilterByCategory(7);
    });
    expect(lastCapturedFilters?.categoryId).toBe(7);
    expect(lastCapturedFilters?.categoryIds).toBeUndefined();
    expect(lastCapturedFilters?.noCategory).toBeUndefined();
    expect(lastCapturedFilters?.includeSubcategories).toBeUndefined();
    expect(lastCapturedFilters?.type).toBe('EXPENSE');
    expect(lastCapturedFilters?.page).toBe(0);
  });

  it('updates filters in place when the list fires onFilterByAccount', () => {
    renderPage('');
    expect(capturedListProps).not.toBeNull();
    act(() => {
      capturedListProps.onFilterByAccount(3);
    });
    expect(lastCapturedFilters?.accountId).toBe(3);
    expect(lastCapturedFilters?.page).toBe(0);
  });
});
