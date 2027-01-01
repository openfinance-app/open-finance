import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import type { TransactionFilters as Filters } from '@/types/transaction';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TransactionFilters } from './TransactionFilters';
import { renderWithProviders, mockAuthentication } from '@/test/test-utils';

// Mock child selector components
vi.mock('@/components/ui/PayeeSelector', () => ({
  PayeeSelector: ({ value, onValueChange, placeholder }: any) => (
    <select
      data-testid="payee-selector"
      value={value || ''}
      onChange={(e: any) => onValueChange(e.target.value)}
    >
      <option value="">{placeholder}</option>
    </select>
  ),
}));

vi.mock('@/components/ui/AccountSelector', () => ({
  AccountSelector: ({ value, onValueChange, placeholder }: any) => (
    <select
      data-testid="account-selector"
      value={value || ''}
      onChange={(e: any) => onValueChange(e.target.value)}
    >
      <option value="">{placeholder}</option>
    </select>
  ),
}));

// Mock useTransactionTags hook
vi.mock('@/hooks/useTransactionTags', () => ({
  useTransactionTags: () => ({
    data: [
      { tag: 'groceries', count: 10 },
      { tag: 'utilities', count: 5 },
    ],
  }),
}));

// Mock date utils
vi.mock('@/utils/date', async importOriginal => ({
  ...(await importOriginal<typeof import('@/utils/date')>()),
  getToday: () => '2026-05-26',
  getStartOfMonth: () => '2026-05-01',
  getStartOfYear: () => '2026-01-01',
}));

describe('TransactionFilters', () => {
  const mockOnFiltersChange = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthentication();
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('renders without crashing with empty filters', () => {
    renderWithProviders(<TransactionFilters filters={{}} onFiltersChange={mockOnFiltersChange} />);
    expect(screen.getByText(/search|filterKeys\.search/i)).toBeInTheDocument();
  });

  it('renders search input', () => {
    renderWithProviders(<TransactionFilters filters={{}} onFiltersChange={mockOnFiltersChange} />);
    expect(screen.getByRole('textbox', { name: /search|filterKeys\.search/i })).toBeInTheDocument();
  });

  it('renders type filter with options', () => {
    renderWithProviders(<TransactionFilters filters={{}} onFiltersChange={mockOnFiltersChange} />);
    const typeSelect = screen.getByRole('combobox', { name: /type|form\.type/i });
    expect(typeSelect).toBeInTheDocument();
  });

  it('renders sort selector', () => {
    renderWithProviders(<TransactionFilters filters={{}} onFiltersChange={mockOnFiltersChange} />);
    const sortSelect = screen.getByTestId('filter-sort');
    expect(sortSelect).toBeInTheDocument();
  });

  it('renders min/max amount inputs', () => {
    renderWithProviders(<TransactionFilters filters={{}} onFiltersChange={mockOnFiltersChange} />);
    expect(screen.getByTestId('filter-min-amount')).toBeInTheDocument();
    expect(screen.getByTestId('filter-max-amount')).toBeInTheDocument();
  });

  it('renders clear button disabled when no active filters', () => {
    renderWithProviders(<TransactionFilters filters={{}} onFiltersChange={mockOnFiltersChange} />);
    const clearButton = screen.getByRole('button', { name: /clear|filterKeys\.clear/i });
    expect(clearButton).toBeDisabled();
  });

  it('renders clear button enabled when filters are active', () => {
    renderWithProviders(
      <TransactionFilters filters={{ keyword: 'test' }} onFiltersChange={mockOnFiltersChange} />
    );
    const clearButton = screen.getByRole('button', { name: /clear|filterKeys\.clear/i });
    expect(clearButton).not.toBeDisabled();
  });

  it('groups applied badges below the date shortcuts and above More filters', async () => {
    renderWithProviders(
      <TransactionFilters
        filters={{ importSessionId: 42, accountId: 5, noCategory: true, tag: 'groceries' }}
        onFiltersChange={mockOnFiltersChange}
      />
    );
    const form = screen.getByRole('region', { name: 'Filter results' });
    const badges = within(form).getByRole('group', { name: 'Active filters' });
    const today = within(form).getByRole('button', { name: 'Today' });
    const moreFilters = within(form).getByText('More filters');
    expect(today.compareDocumentPosition(badges) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      badges.compareDocumentPosition(moreFilters) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      within(badges).getByRole('button', { name: /remove filter: no category/i })
    ).toBeVisible();
    expect(within(badges).getByRole('button', { name: /groceries/i })).toBeVisible();
    await userEvent.click(
      within(badges).getByRole('button', { name: 'Remove filter: Selected import' })
    );
    expect(mockOnFiltersChange).toHaveBeenCalledWith({
      importSessionId: undefined,
      accountId: 5,
      noCategory: true,
      tag: 'groceries',
    });
  });

  it('calls onFiltersChange when clear is clicked', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <TransactionFilters filters={{ keyword: 'test' }} onFiltersChange={mockOnFiltersChange} />
    );
    const clearButton = screen.getByRole('button', { name: /clear|filterKeys\.clear/i });
    await user.click(clearButton);
    expect(mockOnFiltersChange).toHaveBeenCalledWith({});
  });

  it('renders tag badges', () => {
    renderWithProviders(<TransactionFilters filters={{}} onFiltersChange={mockOnFiltersChange} />);
    expect(screen.getByText(/groceries/)).toBeInTheDocument();
    expect(screen.getByText(/utilities/)).toBeInTheDocument();
  });

  it('renders date preset buttons', () => {
    renderWithProviders(<TransactionFilters filters={{}} onFiltersChange={mockOnFiltersChange} />);
    expect(screen.getByText(/date range|filterKeys\.dateRange/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /today|filterKeys\.today/i })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /last\s*7\s*days|filterKeys\.last7Days/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /last\s*30\s*days|filterKeys\.last30Days/i })
    ).toBeInTheDocument();
  });

  it('calls onFiltersChange with date preset values', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TransactionFilters filters={{}} onFiltersChange={mockOnFiltersChange} />);
    await user.click(screen.getByRole('button', { name: /today|filterKeys\.today/i }));
    expect(mockOnFiltersChange).toHaveBeenCalledWith(
      expect.objectContaining({
        dateFrom: '2026-05-26',
        dateTo: '2026-05-26',
      })
    );
  });

  it('filters synced entries without resetting other criteria and removes the active badge', async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithProviders(
      <TransactionFilters filters={{ accountId: 7 }} onFiltersChange={mockOnFiltersChange} />
    );
    await user.click(screen.getByText('More filters'));
    const synced = screen.getByRole('checkbox', { name: 'Synced from a bank' });
    await user.click(synced);
    expect(mockOnFiltersChange).toHaveBeenLastCalledWith({ accountId: 7, bankSynced: true });
    rerender(
      <TransactionFilters
        filters={{ accountId: 7, bankSynced: true }}
        onFiltersChange={mockOnFiltersChange}
      />
    );
    await user.click(screen.getByRole('button', { name: /remove filter: synced from a bank/i }));
    expect(mockOnFiltersChange).toHaveBeenLastCalledWith({ accountId: 7, bankSynced: undefined });
  });

  it('adds and removes the split filter independently of the other checkboxes', async () => {
    const user = userEvent.setup();
    const filters = { accountId: 7, bankSynced: true, aiReviewPending: true };
    const { rerender } = renderWithProviders(
      <TransactionFilters filters={filters} onFiltersChange={mockOnFiltersChange} />
    );
    await user.click(screen.getByText('More filters'));
    const split = screen.getByRole('checkbox', { name: 'Split transactions' });
    expect(split).not.toBeChecked();
    await user.click(split);
    const selected = { ...filters, hasSplits: true };
    expect(mockOnFiltersChange).toHaveBeenLastCalledWith(selected);
    rerender(<TransactionFilters filters={selected} onFiltersChange={mockOnFiltersChange} />);
    expect(split).toBeChecked();
    expect(screen.getByText('4 active')).toBeVisible();
    expect(screen.getByText('3 active')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Remove filter: Split transactions' }));
    expect(mockOnFiltersChange).toHaveBeenLastCalledWith({ ...filters, hasSplits: undefined });
  });

  it('renders date from/to inputs', () => {
    renderWithProviders(<TransactionFilters filters={{}} onFiltersChange={mockOnFiltersChange} />);
    expect(screen.getByLabelText('From', { selector: 'input' })).toBeInTheDocument();
    expect(screen.getByLabelText('To', { selector: 'input' })).toBeInTheDocument();
  });

  it('can filter for pending bank confirmations separately from the bank source', async () => {
    const user = userEvent.setup();
    const filters = { accountId: 7, bankSynced: true };
    const { rerender } = renderWithProviders(
      <TransactionFilters filters={filters} onFiltersChange={mockOnFiltersChange} />
    );
    await user.click(screen.getByText('More filters'));
    const bankFilters = within(screen.getByRole('group', { name: 'Bank sync' }));
    expect(bankFilters.getByRole('checkbox', { name: 'Synced from a bank' })).toBeChecked();
    await user.click(bankFilters.getByRole('checkbox', { name: 'Bank transactions to confirm' }));
    expect(mockOnFiltersChange).toHaveBeenLastCalledWith({ ...filters, bankReviewPending: true });
    rerender(
      <TransactionFilters
        filters={{ ...filters, bankReviewPending: true }}
        onFiltersChange={mockOnFiltersChange}
      />
    );
    await user.click(
      screen.getByRole('button', { name: /remove filter: bank transactions to confirm/i })
    );
    expect(mockOnFiltersChange).toHaveBeenLastCalledWith({
      ...filters,
      bankReviewPending: undefined,
    });
  });

  it('renders account, category, payee selectors', () => {
    renderWithProviders(<TransactionFilters filters={{}} onFiltersChange={mockOnFiltersChange} />);
    expect(screen.getByTestId('account-selector')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Category' })).toHaveTextContent('All categories');
    expect(screen.getByTestId('payee-selector')).toBeInTheDocument();
  });

  it('searches and toggles multiple categories and clears only that selection', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/v1/categories/tree', () =>
        HttpResponse.json([
          { id: 2, name: 'Home', subcategories: [{ id: 3, name: 'Repair' }] },
          { id: 4, name: 'Car', subcategories: [{ id: 5, name: 'Repair' }] },
        ])
      )
    );
    function Form() {
      const [filters, setFilters] = useState<Filters>({ categoryId: 3, type: 'EXPENSE' });
      return (
        <TransactionFilters
          filters={filters}
          onFiltersChange={value => {
            mockOnFiltersChange(value);
            setFilters(value);
          }}
        />
      );
    }
    renderWithProviders(<Form />);
    const trigger = screen.getByRole('combobox', { name: 'Category' });
    await waitFor(() => expect(trigger).toHaveTextContent('Home / Repair'));
    await user.click(screen.getByRole('checkbox', { name: 'Include subcategories' }));
    await user.click(trigger);
    const list = screen.getByRole('listbox', { name: 'All categories' });
    expect(list).toHaveAttribute('aria-multiselectable', 'true');
    const search = screen.getByRole('combobox', { name: /Search categories/ });
    await user.type(search, 'car:repair{Enter}');
    expect(within(list).getByRole('option', { selected: true })).toHaveTextContent('Car');
    expect(trigger).toHaveTextContent('2 categories');
    await user.clear(search);
    await user.click(within(list).getByRole('option', { name: 'Uncategorized' }));
    expect(trigger).toHaveTextContent('3 categories');
    expect(mockOnFiltersChange).toHaveBeenLastCalledWith({
      categoryId: undefined,
      categoryIds: [3, 5],
      noCategory: true,
      includeSubcategories: true,
      type: 'EXPENSE',
    });
    await user.click(within(list).getByRole('option', { name: 'Uncategorized' }));
    await user.type(search, 'home:repair{Enter}');
    expect(trigger).toHaveTextContent('Car / Repair');
    await user.clear(search);
    await user.click(within(list).getByRole('option', { name: 'All categories' }));
    await user.keyboard('{Escape}');
    expect(trigger).toHaveTextContent('All categories');
    expect(screen.queryByRole('checkbox', { name: 'Include subcategories' })).toBeNull();
    expect(mockOnFiltersChange).toHaveBeenLastCalledWith({
      categoryId: undefined,
      categoryIds: undefined,
      noCategory: undefined,
      includeSubcategories: undefined,
      type: 'EXPENSE',
    });
  });

  it('renders noCategory badge when filter is active', () => {
    renderWithProviders(
      <TransactionFilters filters={{ noCategory: true }} onFiltersChange={mockOnFiltersChange} />
    );
    expect(screen.getByText(/no category|filterKeys\.noCategory/i)).toBeInTheDocument();
  });

  it('renders noPayee badge when filter is active', () => {
    renderWithProviders(
      <TransactionFilters filters={{ noPayee: true }} onFiltersChange={mockOnFiltersChange} />
    );
    expect(screen.getByText(/no payee|filterKeys\.noPayee/i)).toBeInTheDocument();
  });

  it('keeps the typed text visible and applies one settled search', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TransactionFilters filters={{}} onFiltersChange={mockOnFiltersChange} />);
    const input = screen.getByRole('textbox', { name: /search/i });
    await user.type(input, 'rent');
    expect(input).toHaveValue('rent');
    expect(mockOnFiltersChange).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(mockOnFiltersChange).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ keyword: 'rent' })
      )
    );
  });

  it('applies pending text with a new non-text choice', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TransactionFilters filters={{}} onFiltersChange={mockOnFiltersChange} />);
    await user.type(screen.getByRole('textbox', { name: /search/i }), 'rent');
    await user.selectOptions(screen.getByRole('combobox', { name: /type|form\.type/i }), 'INCOME');
    expect(mockOnFiltersChange).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: 'INCOME', keyword: 'rent' })
    );
  });

  it('commits immediately on Enter and when the last character is cleared', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <TransactionFilters filters={{ keyword: 'rent' }} onFiltersChange={mockOnFiltersChange} />
    );
    const input = screen.getByRole('textbox', { name: /search/i });
    await user.type(input, 'al{Enter}');
    expect(mockOnFiltersChange).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ keyword: 'rental' })
    );
    await user.clear(input);
    expect(mockOnFiltersChange).toHaveBeenCalledTimes(2);
    expect(mockOnFiltersChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ keyword: undefined })
    );
  });

  it('calls onFiltersChange when type is changed', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TransactionFilters filters={{}} onFiltersChange={mockOnFiltersChange} />);
    const typeSelect = screen.getByRole('combobox', { name: /type|form\.type/i });
    await user.selectOptions(typeSelect, 'INCOME');
    expect(mockOnFiltersChange).toHaveBeenCalledWith(expect.objectContaining({ type: 'INCOME' }));
  });

  it('calls onFiltersChange when min amount is entered', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TransactionFilters filters={{}} onFiltersChange={mockOnFiltersChange} />);
    const minInput = screen.getByTestId('filter-min-amount');
    await user.type(minInput, '100');
    expect(mockOnFiltersChange).toHaveBeenCalled();
  });

  it('calls onFiltersChange when max amount is entered', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TransactionFilters filters={{}} onFiltersChange={mockOnFiltersChange} />);
    const maxInput = screen.getByTestId('filter-max-amount');
    await user.type(maxInput, '500');
    expect(mockOnFiltersChange).toHaveBeenCalled();
  });

  it('toggles tag filter when tag badge is clicked', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TransactionFilters filters={{}} onFiltersChange={mockOnFiltersChange} />);
    await user.click(screen.getByText(/groceries/));
    expect(mockOnFiltersChange).toHaveBeenCalledWith(expect.objectContaining({ tag: 'groceries' }));
  });

  it('deselects tag when clicking active tag', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <TransactionFilters filters={{ tag: 'groceries' }} onFiltersChange={mockOnFiltersChange} />
    );
    const tagBadges = screen.getAllByText(/groceries/);
    // Click the badge (first match), not the active label
    await user.click(tagBadges[0]);
    expect(mockOnFiltersChange).toHaveBeenCalledWith(expect.objectContaining({ tag: undefined }));
  });

  it('removes noCategory filter when badge is clicked', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <TransactionFilters filters={{ noCategory: true }} onFiltersChange={mockOnFiltersChange} />
    );
    await user.click(screen.getByText(/no category|filterKeys\.noCategory/i));
    expect(mockOnFiltersChange).toHaveBeenCalledWith(
      expect.objectContaining({ noCategory: undefined })
    );
  });

  it('removes noPayee filter when badge is clicked', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <TransactionFilters filters={{ noPayee: true }} onFiltersChange={mockOnFiltersChange} />
    );
    await user.click(screen.getByText(/no payee|filterKeys\.noPayee/i));
    expect(mockOnFiltersChange).toHaveBeenCalledWith(
      expect.objectContaining({ noPayee: undefined })
    );
  });

  it('calls onFiltersChange when sort is changed', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TransactionFilters filters={{}} onFiltersChange={mockOnFiltersChange} />);
    const sortSelect = screen.getByTestId('filter-sort');
    await user.selectOptions(sortSelect, 'amount,desc');
    expect(mockOnFiltersChange).toHaveBeenCalledWith(
      expect.objectContaining({ sort: 'amount,desc' })
    );
  });

  it('calls onFiltersChange when account selector changes', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TransactionFilters filters={{}} onFiltersChange={mockOnFiltersChange} />);
    const accountSelect = screen.getByTestId('account-selector');
    await user.selectOptions(accountSelect, '');
    // Changing to empty string should set undefined via handleChange
    expect(mockOnFiltersChange).toHaveBeenCalled();
  });

  it.each([
    ['Last 7 days', '2026-05-20'],
    ['Last 30 days', '2026-04-27'],
  ])(
    'recognizes the dashboard range and preserves the selection for %s',
    async (name, dateFrom) => {
      const user = userEvent.setup();
      const filters = { categoryIds: [1, 2], dateFrom, dateTo: '2026-05-26' };
      renderWithProviders(
        <TransactionFilters filters={filters} onFiltersChange={mockOnFiltersChange} />
      );
      const shortcut = screen.getByRole('button', { name });
      expect(shortcut).toHaveAttribute('aria-pressed', 'true');
      await user.click(shortcut);
      expect(mockOnFiltersChange).toHaveBeenCalledWith(filters);
    }
  );

  it('converts empty string to undefined in handleChange', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <TransactionFilters filters={{ type: 'INCOME' }} onFiltersChange={mockOnFiltersChange} />
    );
    const typeSelect = screen.getByRole('combobox', { name: /type|form\.type/i });
    await user.selectOptions(typeSelect, '');
    expect(mockOnFiltersChange).toHaveBeenCalledWith(expect.objectContaining({ type: undefined }));
  });
});

vi.mock('@/hooks/useReportingCalendar', () => ({ useToday: () => '2026-05-26' }));
