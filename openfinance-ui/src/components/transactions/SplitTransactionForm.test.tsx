/**
 * Unit tests for SplitTransactionForm component
 *
 * Tests split entry add/remove, running total display, validation error when sums don't match,
 * "Add split" button, category/amount/description inputs.
 */
import { chooseOption } from '@/test/picker';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { vi, describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { act, useState } from 'react';
import { setDecimalPlacesOverride } from '@/utils/currency';
import { SplitTransactionForm } from './SplitTransactionForm';
import * as useTransactionsModule from '@/hooks/useTransactions';
import { renderWithProviders, mockAuthentication } from '@/test/test-utils';
import type { TransactionSplitRequest } from '@/types/transaction';

// ── Polyfills ─────────────────────────────────────────────────────────────────

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});

// ── Mock heavy sub-components ─────────────────────────────────────────────────

vi.mock('@/components/ui/CategorySelect', () => ({
  CategorySelect: ({
    value,
    onValueChange,
    placeholder,
    type,
    allowNone,
  }: {
    value?: number;
    onValueChange: (v: number | undefined) => void;
    placeholder?: string;
    type?: string;
    allowNone?: boolean;
  }) => (
    <select
      data-testid="category-select"
      value={value ?? ''}
      onChange={e => onValueChange(e.target.value ? Number(e.target.value) : undefined)}
      placeholder={placeholder}
    >
      <option value="">-- no category --</option>
      <option value="10">Shopping (EXPENSE)</option>
      <option value="20">Salary (INCOME)</option>
      <option value="30">Entertainment (EXPENSE)</option>
    </select>
  ),
}));

// ── Mock hooks ────────────────────────────────────────────────────────────────

vi.mock('@/hooks/useTransactions', async importOriginal => {
  const actual = await importOriginal<typeof useTransactionsModule>();
  return { ...actual, useCategoryTree: vi.fn() };
});

// ── Typed mock references ─────────────────────────────────────────────────────

const mockUseCategoryTree = vi.mocked(useTransactionsModule.useCategoryTree);

// ── Fixtures ──────────────────────────────────────────────────────────────────

const mockSplits: TransactionSplitRequest[] = [
  {
    categoryId: 10,
    amount: '50',
    description: 'Groceries',
  },
  {
    categoryId: 30,
    amount: '25',
    description: 'Entertainment',
  },
];

// ── Helpers ───────────────────────────────────────────────────────────────────

interface RenderFormOptions {
  totalAmount?: number;
  currency?: string;
  splits?: TransactionSplitRequest[];
  onChange?: ReturnType<typeof vi.fn>;
}

function renderForm({
  totalAmount = 100,
  currency = 'EUR',
  splits = mockSplits,
  onChange = vi.fn(),
}: RenderFormOptions = {}) {
  renderWithProviders(
    <SplitTransactionForm
      totalAmount={totalAmount}
      currency={currency}
      splits={splits}
      onChange={onChange}
    />
  );
  return { onChange };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('SplitTransactionForm', () => {
  it('switches a category to a transfer, excludes the parent account and balances by direction', () => {
    const accounts = [
      { id: 1, currency: 'EUR', name: 'Main' },
      { id: 2, currency: 'EUR', name: 'Savings' },
      { id: 3, currency: 'USD', name: 'Wallet' },
    ] as import('@/types/account').Account[];
    function Editor() {
      const [splits, setSplits] = useState<TransactionSplitRequest[]>([
        { amount: '425.89', categoryId: 10 },
        { amount: '26.34', direction: 'EXPENSE', categoryId: 30 },
      ]);
      return (
        <>
          <SplitTransactionForm
            totalAmount="399.55"
            currency="EUR"
            accountId={1}
            statementType="INCOME"
            accounts={accounts}
            splits={splits}
            onChange={setSplits}
          />
          <output data-testid="posting">{JSON.stringify(splits[0])}</output>
        </>
      );
    }
    renderWithProviders(<Editor />);
    const kind = screen.getByLabelText('Split 1 type');
    fireEvent.change(kind, { target: { value: 'TRANSFER_INCOME' } });
    expect(screen.getByText('Balanced')).toBeInTheDocument();
    const account = screen.getByLabelText('Split 1 transfer account');
    fireEvent.click(account);
    expect(screen.queryByRole('option', { name: /Main/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: /Wallet/ }));
    expect(screen.getByLabelText('Amount in Wallet (USD)')).toBeInTheDocument();
    expect(screen.getByTestId('posting')).not.toHaveTextContent('categoryId');
    chooseOption(account, /Savings/);
    expect(screen.queryByLabelText('Amount in Wallet (USD)')).not.toBeInTheDocument();
    expect(screen.getByTestId('posting')).toHaveTextContent('"toAccountId":2');
    fireEvent.change(kind, { target: { value: 'TRANSFER_EXPENSE' } });
    expect(screen.queryByText('Balanced')).not.toBeInTheDocument();
    fireEvent.change(kind, { target: { value: 'INCOME' } });
    expect(screen.getByTestId('posting')).not.toHaveTextContent('toAccountId');
  });
  it('converts an exact split total without first rounding it to a JavaScript number', () => {
    renderWithProviders(
      <SplitTransactionForm
        totalAmount="9007199254740993.25"
        currency="USD"
        accountCurrency="EUR"
        exchangeRate={0.5}
        splits={[{ amount: '9007199254740993.25', categoryId: 10 }]}
        onChange={vi.fn()}
      />
    );
    expect(screen.getByText('€4,503,599,627,370,496.63')).toBeInTheDocument();
  });

  it('keeps a pending tag on its original split when an earlier line is deleted', () => {
    function Editor() {
      const [splits, setSplits] = useState<TransactionSplitRequest[]>([
        { categoryId: 10, amount: '10' },
        { categoryId: 30, amount: '20' },
        { categoryId: 10, amount: '70' },
      ]);
      return (
        <SplitTransactionForm
          totalAmount={100}
          currency="EUR"
          splits={splits}
          onChange={setSplits}
        />
      );
    }
    renderWithProviders(<Editor />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Split 2 tags' }), {
      target: { value: 'Train fares' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: /remove split/i })[0]);
    expect(screen.getByRole('combobox', { name: 'Split 1 tags' })).toHaveValue('Train fares');
    expect(screen.getByRole('combobox', { name: 'Split 2 tags' })).toHaveValue('');
  });

  it('adds and clears tags on one part without changing the other part', () => {
    function Editor() {
      const [splits, setSplits] = useState<TransactionSplitRequest[]>([
        { categoryId: 10, amount: '70', tags: [] },
        { categoryId: 30, amount: '30', tags: ['Work'] },
      ]);
      return (
        <SplitTransactionForm
          totalAmount={100}
          currency="EUR"
          splits={splits}
          onChange={setSplits}
        />
      );
    }
    renderWithProviders(<Editor />);
    const input = screen.getByRole('combobox', { name: 'Split 1 tags' });
    fireEvent.change(input, { target: { value: 'Holiday' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Remove tag Holiday' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove tag Work' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag Holiday' }));
    expect(screen.queryByText('Holiday')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove tag Work' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Split 1 amount' })).toHaveValue('70');
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthentication();

    mockUseCategoryTree.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    } as ReturnType<typeof useTransactionsModule.useCategoryTree>);
  });

  it('assigns loan components while retaining the original spending category and amount', () => {
    const onChange = vi.fn();
    renderWithProviders(
      <SplitTransactionForm
        totalAmount={100}
        currency="EUR"
        loanPayment
        splits={[
          { categoryId: 42, amount: '80' },
          { categoryId: 43, amount: '20' },
        ]}
        onChange={onChange}
      />
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'Loan component 1' }), {
      target: { value: 'PRINCIPAL' },
    });
    expect(onChange).toHaveBeenCalledWith([
      { categoryId: 42, amount: '80', loanComponent: 'PRINCIPAL' },
      { categoryId: 43, amount: '20' },
    ]);
  });

  it('keeps the entered USD total when the display is limited to one decimal', () => {
    setDecimalPlacesOverride(1);
    const { onChange } = renderForm({
      totalAmount: 12.34,
      currency: 'USD',
      splits: [{ amount: '6.1' }, { amount: '6.1' }],
    });
    fireEvent.click(screen.getByRole('button', { name: /distribute remainder/i }));
    expect(onChange).toHaveBeenCalledWith([{ amount: '6.24' }, { amount: '6.1' }]);
    setDecimalPlacesOverride(null);
  });

  it('detects a one-satoshi remainder and distributes it without losing crypto precision', () => {
    const onChange = vi.fn();
    renderForm({
      totalAmount: 0.000001,
      currency: 'BTC',
      splits: [{ amount: '0.00000033' }, { amount: '0.00000033' }, { amount: '0.00000033' }],
      onChange,
    });

    expect(screen.queryByText('Balanced')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /distribute remainder/i }));

    expect(onChange).toHaveBeenCalledWith([
      { amount: '0.00000034' },
      { amount: '0.00000033' },
      { amount: '0.00000033' },
    ]);
  });

  it('keeps imported satoshi amounts editable without a one-cent minimum', () => {
    renderForm({
      totalAmount: 0.00000003,
      currency: 'BTC',
      splits: [{ amount: '0.00000001' }, { amount: '0.00000002' }],
    });
    expect(screen.getByText('Balanced')).toBeInTheDocument();
    expect(screen.getByLabelText('Split 1 amount')).toHaveAttribute('min', '0');
  });

  describe('Basic Rendering', () => {
    it('renders split entries with category, amount, and description inputs', () => {
      renderForm();

      expect(screen.getAllByTestId('category-select')).toHaveLength(2);
      expect(screen.getByLabelText(/Split 1 amount/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Split 1 description/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Split 2 amount/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Split 2 description/i)).toBeInTheDocument();
    });

    it('renders the "Add split" button', () => {
      renderForm();

      expect(screen.getByRole('button', { name: /add split/i })).toBeInTheDocument();
    });

    it('renders running total summary', () => {
      renderForm();

      expect(screen.getByText('Transaction total')).toBeInTheDocument();
      expect(screen.getByText('Split total')).toBeInTheDocument();
      expect(screen.getByText('Remaining')).toBeInTheDocument();
    });

    it('displays transaction total in formatted currency', () => {
      renderForm({ totalAmount: 123.45, currency: 'USD' });

      expect(screen.getAllByText('$123.45')).toHaveLength(2); // Summary and error banner
    });

    it('displays split total in formatted currency', () => {
      renderForm();

      expect(screen.getByText('€75.00')).toBeInTheDocument();
    });
  });

  describe('Split Entry Management', () => {
    it('renders the correct number of split entries', () => {
      const customSplits: TransactionSplitRequest[] = [
        { categoryId: 10, amount: '30', description: 'Test 1' },
        { categoryId: 20, amount: '40', description: 'Test 2' },
        { categoryId: 30, amount: '30', description: 'Test 3' },
      ];

      renderForm({ splits: customSplits });

      expect(screen.getByLabelText(/Split 1 amount/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Split 2 amount/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Split 3 amount/i)).toBeInTheDocument();
    });

    it('disables remove button when there are only 2 splits', () => {
      renderForm({ splits: mockSplits });

      const removeButtons = screen.getAllByRole('button', { name: /remove split/i });
      expect(removeButtons).toHaveLength(2);
      removeButtons.forEach(button => {
        expect(button).toBeDisabled();
      });
    });

    it('enables remove button when there are more than 2 splits', () => {
      const threeSplits = [
        ...mockSplits,
        { categoryId: undefined, amount: '25', description: 'Third split' },
      ];

      renderForm({ splits: threeSplits });

      const removeButtons = screen.getAllByRole('button', { name: /remove split/i });
      expect(removeButtons).toHaveLength(3);
      removeButtons.forEach(button => {
        expect(button).not.toBeDisabled();
      });
    });

    it('calls onChange when adding a new split', () => {
      const { onChange } = renderForm({ splits: mockSplits });

      const addButton = screen.getByRole('button', { name: /add split/i });
      addButton.click();

      expect(onChange).toHaveBeenCalledWith([
        ...mockSplits,
        {
          categoryId: undefined,
          amount: '25', // remaining amount
          description: undefined,
        },
      ]);
    });

    it('calls onChange when removing a split', () => {
      const threeSplits = [
        ...mockSplits,
        { categoryId: undefined, amount: '25', description: 'Third split' },
      ];
      const { onChange } = renderForm({ splits: threeSplits });

      const removeButtons = screen.getAllByRole('button', { name: /remove split/i });
      removeButtons[0].click(); // Remove first split

      expect(onChange).toHaveBeenCalledWith([mockSplits[1], threeSplits[2]]);
    });

    it('pre-populates new split with remaining amount when adding', () => {
      const { onChange } = renderForm({
        totalAmount: 100,
        splits: [{ categoryId: 10, amount: '30' }],
      });

      const addButton = screen.getByRole('button', { name: /add split/i });
      addButton.click();

      expect(onChange).toHaveBeenCalledWith([
        { categoryId: 10, amount: '30' },
        {
          categoryId: undefined,
          amount: '70', // remaining amount rounded to 2 decimals
          description: undefined,
        },
      ]);
    });

    it('retains an entered fractional cent when adding the remaining split', () => {
      // Existing imported values can carry more precision than a currency minor unit.
      const { onChange } = renderForm({
        totalAmount: 1.005,
        splits: [{ categoryId: 10, amount: '0' }],
      });

      const addButton = screen.getByRole('button', { name: /add split/i });
      addButton.click();

      expect(onChange).toHaveBeenCalledWith([
        { categoryId: 10, amount: '0' },
        {
          categoryId: undefined,
          amount: '1.005',
          description: undefined,
        },
      ]);
    });

    it('pre-populates new split with 0 when total is exceeded', () => {
      const { onChange } = renderForm({
        totalAmount: 50,
        splits: [{ categoryId: 10, amount: '60' }],
      });

      const addButton = screen.getByRole('button', { name: /add split/i });
      addButton.click();

      expect(onChange).toHaveBeenCalledWith([
        { categoryId: 10, amount: '60' },
        {
          categoryId: undefined,
          amount: '0',
          description: undefined,
        },
      ]);
    });
  });

  describe('Field Updates', () => {
    it('calls onChange when category is updated', async () => {
      const { onChange } = renderForm();

      const categorySelects = screen.getAllByTestId('category-select');
      const firstCategorySelect = categorySelects[0] as HTMLSelectElement;

      await act(async () => {
        firstCategorySelect.value = '20';
        firstCategorySelect.dispatchEvent(new Event('change', { bubbles: true }));
      });

      expect(onChange).toHaveBeenCalledWith([{ ...mockSplits[0], categoryId: 20 }, mockSplits[1]]);
    });

    it('calls onChange when amount is updated', () => {
      const { onChange } = renderForm();

      const amountInput = screen.getByLabelText(/Split 1 amount/i);

      fireEvent.change(amountInput, { target: { value: '75' } });

      expect(onChange).toHaveBeenCalledWith([{ ...mockSplits[0], amount: '75' }, mockSplits[1]]);
    });

    it('calls onChange when description is updated', () => {
      const { onChange } = renderForm();

      const descriptionInput = screen.getByLabelText(/Split 1 description/i);

      fireEvent.change(descriptionInput, { target: { value: 'Updated description' } });

      expect(onChange).toHaveBeenCalledWith([
        { ...mockSplits[0], description: 'Updated description' },
        mockSplits[1],
      ]);
    });

    it('converts empty string amount to 0', () => {
      const { onChange } = renderForm();

      const amountInput = screen.getByLabelText(/Split 1 amount/i);

      fireEvent.change(amountInput, { target: { value: '' } });

      expect(onChange).toHaveBeenCalledWith([{ ...mockSplits[0], amount: '0' }, mockSplits[1]]);
    });

    it('converts undefined description to undefined', () => {
      const { onChange } = renderForm();

      const descriptionInput = screen.getByLabelText(/Split 1 description/i);

      fireEvent.change(descriptionInput, { target: { value: '' } });

      expect(onChange).toHaveBeenCalledWith([
        { ...mockSplits[0], description: undefined },
        mockSplits[1],
      ]);
    });
  });

  describe('Running Total and Validation', () => {
    it('shows "Balanced" when split total equals transaction total', () => {
      renderForm({ totalAmount: 75, splits: mockSplits });

      expect(screen.getByText('Balanced')).toBeInTheDocument();
      expect(screen.getByText('✓')).toBeInTheDocument();
    });

    it('shows "Remaining" with positive amount when split total is less than transaction total', () => {
      renderForm({ totalAmount: 100, splits: mockSplits });

      expect(screen.getByText('Remaining')).toBeInTheDocument();
      expect(screen.getAllByText('€25.00')).toHaveLength(2); // Summary and error banner
    });

    it('shows "Over by" with negative amount when split total exceeds transaction total', () => {
      renderForm({ totalAmount: 50, splits: mockSplits });

      expect(screen.getByText('Over by')).toBeInTheDocument();
      expect(screen.getAllByText('€25.00')).toHaveLength(2); // Summary and error banner
    });

    it('applies success styling when balanced', () => {
      renderForm({ totalAmount: 75, splits: mockSplits });

      const statusElement = screen.getByText('Balanced').closest('div');
      expect(statusElement).toHaveClass('text-success');
    });

    it('applies warning styling when remaining', () => {
      renderForm({ totalAmount: 100, splits: mockSplits });

      const statusElement = screen.getByText('Remaining').closest('div');
      expect(statusElement).toHaveClass('text-warning');
    });

    it('applies error styling when over', () => {
      renderForm({ totalAmount: 50, splits: mockSplits });

      const statusElement = screen.getByText('Over by').closest('div');
      expect(statusElement).toHaveClass('text-error');
    });

    it('shows validation error banner when splits do not balance', () => {
      renderForm({ totalAmount: 100, splits: mockSplits });

      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(screen.getByText(content => content.includes('short.'))).toBeInTheDocument();
    });

    it('shows validation error banner when over by amount', () => {
      renderForm({ totalAmount: 50, splits: mockSplits });

      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(screen.getByText(content => content.includes('over.'))).toBeInTheDocument();
    });

    it('does not show validation error banner when balanced', () => {
      renderForm({ totalAmount: 75, splits: mockSplits });

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('does not show validation error banner when splits are empty', () => {
      renderForm({ splits: [] });

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  describe('Edge Cases', () => {
    it('handles empty splits array', () => {
      renderForm({ splits: [] });

      expect(screen.queryByLabelText(/Split 1 amount/i)).not.toBeInTheDocument();
      expect(screen.getByText('€0.00')).toBeInTheDocument(); // Split total
    });

    it('handles splits with zero amounts', () => {
      const zeroSplits: TransactionSplitRequest[] = [
        { categoryId: 10, amount: '0', description: 'Zero amount' },
        { categoryId: 20, amount: '50', description: 'Normal amount' },
      ];

      renderForm({ splits: zeroSplits });

      expect(screen.getByRole('textbox', { name: 'Split 1 amount' })).toHaveValue('');
      expect(screen.getByDisplayValue('50')).toBeInTheDocument();
    });

    it('handles splits without category', () => {
      const noCategorySplits: TransactionSplitRequest[] = [
        { amount: '50', description: 'No category' },
      ];

      renderForm({ splits: noCategorySplits });

      const categorySelect = screen.getByTestId('category-select') as HTMLSelectElement;
      expect(categorySelect.value).toBe('');
    });

    it('handles splits without description', () => {
      const noDescriptionSplits: TransactionSplitRequest[] = [{ categoryId: 10, amount: '50' }];

      renderForm({ splits: noDescriptionSplits });

      const descriptionInput = screen.getByLabelText(/Split 1 description/i) as HTMLInputElement;
      expect(descriptionInput.value).toBe('');
    });

    it('handles very small decimal amounts', () => {
      const smallDecimalSplits: TransactionSplitRequest[] = [
        { categoryId: 10, amount: '0.01', description: 'Penny' },
        { categoryId: 20, amount: '0.02', description: 'Two cents' },
      ];

      renderForm({ totalAmount: 0.03, splits: smallDecimalSplits });

      expect(screen.getByText('Balanced')).toBeInTheDocument();
    });

    it('treats float-safe exact sums as balanced (0.1 + 0.2 === 0.3)', () => {
      const floatingPointSplits: TransactionSplitRequest[] = [
        { categoryId: 10, amount: '0.1' },
        { categoryId: 20, amount: '0.2' },
      ];

      renderForm({ totalAmount: 0.3, splits: floatingPointSplits });

      expect(screen.getByText('Balanced')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('is NOT balanced when a 3-way split leaves a 0.01 remainder (no tolerance)', () => {
      const splits: TransactionSplitRequest[] = [
        { categoryId: 10, amount: '33.33' },
        { categoryId: 20, amount: '33.33' },
        { categoryId: 30, amount: '33.33' },
      ];

      renderForm({ totalAmount: 100, splits });

      expect(screen.queryByText('Balanced')).not.toBeInTheDocument();
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    it('distributes the remainder so the splits sum exactly', () => {
      const onChange = vi.fn();
      renderWithProviders(
        <SplitTransactionForm
          totalAmount={100}
          currency="USD"
          splits={[
            { categoryId: 10, amount: '33.33' },
            { categoryId: 20, amount: '33.33' },
            { categoryId: 30, amount: '33.33' },
          ]}
          onChange={onChange}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: /distribute remainder/i }));

      expect(onChange).toHaveBeenCalledWith([
        { categoryId: 10, amount: '33.34' },
        { categoryId: 20, amount: '33.33' },
        { categoryId: 30, amount: '33.33' },
      ]);
    });

    it('shows error when splits exceed the total', () => {
      const overAllocatedSplits: TransactionSplitRequest[] = [
        { categoryId: 10, amount: '50.02' }, // 50.02 vs total 50.00 -> not balanced
      ];

      renderForm({ totalAmount: 50, splits: overAllocatedSplits });

      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(screen.getByText(content => content.includes('over.'))).toBeInTheDocument();
    });
  });

  describe('Converted total (foreign input currency)', () => {
    it('shows an ≈ converted total in the account currency when currency differs and a rate is given', () => {
      renderWithProviders(
        <SplitTransactionForm
          totalAmount={100}
          currency="USD"
          accountCurrency="EUR"
          exchangeRate={0.9}
          splits={[
            { categoryId: 10, amount: '60' },
            { categoryId: 20, amount: '40' },
          ]}
          onChange={vi.fn()}
        />
      );

      // splitTotal = 100 USD → ≈ 90 EUR
      const converted = screen.getByText(/≈/);
      expect(converted.textContent).toMatch(/90/);
    });

    it('does not show a converted total when the account currency equals the input currency', () => {
      renderWithProviders(
        <SplitTransactionForm
          totalAmount={100}
          currency="EUR"
          accountCurrency="EUR"
          exchangeRate={undefined}
          splits={[
            { categoryId: 10, amount: '60' },
            { categoryId: 20, amount: '40' },
          ]}
          onChange={vi.fn()}
        />
      );

      expect(screen.queryByText(/≈/)).not.toBeInTheDocument();
    });
  });
});
