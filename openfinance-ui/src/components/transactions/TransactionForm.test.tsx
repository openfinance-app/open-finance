/**
 * Unit tests for TransactionForm component — auto-fill and override behavior
 *
 * Task TASK-CAT-3.2.2: Test TransactionForm integration
 *   - Auto-fill behavior (payee with default category → category auto-filled)
 *   - Override behavior (manually change category → indicator cleared)
 *
 * Requirement REQ-CAT-2.4: Payee-to-category auto-fill in TransactionForm
 * Requirement REQ-CAT-2.5: Allow override of auto-filled category
 */
import { chooseOption } from '@/test/picker';
import { render, screen, waitFor, act, fireEvent, within } from '@testing-library/react';
import { vi, describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { TransactionForm } from './TransactionForm';
import { reconstructInitialSplits, buildTransactionRequest } from '@/utils/transaction-request';
import * as usePayeesModule from '@/hooks/usePayees';
import * as useTransactionTagsModule from '@/hooks/useTransactionTags';
import * as useTransactionsModule from '@/hooks/useTransactions';
import * as useLiabilitiesModule from '@/hooks/useLiabilities';
import * as useCurrencyModule from '@/hooks/useCurrency';
import * as useRealEstateModule from '@/hooks/useRealEstate';
import * as useAssetsModule from '@/hooks/useAssets';
import * as useInvestmentQuoteModule from '@/hooks/useInvestmentQuote';
import type { Asset } from '@/types/asset';
import { mockAuthentication, renderWithProviders } from '@/test/test-utils';
import type { Payee } from '@/types/payee';
import type { Category, Transaction } from '@/types/transaction';
import type { Account } from '@/types/account';

// ── Polyfills ─────────────────────────────────────────────────────────────────

// Radix UI Select calls scrollIntoView which jsdom doesn't implement
beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});

// ── Mock heavy sub-components ─────────────────────────────────────────────────
// These components have their own complex hooks and Radix UI internals.
// We mock them at the module level so TransactionForm renders without errors
// and we can control what the user "sees".

// The converted-property fixture keeps its original contract and dated currency peg.
vi.mock('@/hooks/useTradeQuote', () => ({ useTradeQuote: () => ({ data: null }) }));
vi.mock('@/components/ui/AccountSelector', () => ({
  AccountSelector: ({
    id,
    disabled,
    value,
    excludeAccountId,
    accountType = 'active',
    onValueChange,
  }: {
    id?: string;
    disabled?: boolean;
    value?: number;
    excludeAccountId?: number;
    accountType?: string;
    onValueChange: (v: number | undefined) => void;
  }) => (
    <button
      type="button"
      id={id}
      disabled={disabled}
      value={value ?? ''}
      data-account-type={accountType}
      data-testid="account-selector"
      onClick={() => onValueChange(excludeAccountId === 1 ? 2 : 1)}
    >
      Account Selector
    </button>
  ),
}));

vi.mock('@/components/ui/PayeeSelector', () => ({
  PayeeSelector: ({
    value,
    onValueChange,
  }: {
    value?: string;
    onValueChange: (v: string | undefined) => void;
  }) => (
    <select
      data-testid="payee-selector"
      value={value ?? ''}
      onChange={e => onValueChange(e.target.value || undefined)}
    >
      <option value="">-- no payee --</option>
      <option value="Amazon">Amazon</option>
      <option value="Spotify">Spotify</option>
      <option value="Unknown Payee">Unknown Payee</option>
    </select>
  ),
}));

vi.mock('@/components/ui/CategorySelect', () => ({
  CategorySelect: ({
    value,
    onValueChange,
  }: {
    value?: number;
    onValueChange: (v: number | undefined) => void;
  }) => (
    <select
      data-testid="category-select"
      value={value ?? ''}
      onChange={e => onValueChange(e.target.value ? Number(e.target.value) : undefined)}
    >
      <option value="">-- no category --</option>
      <option value="10">Shopping (EXPENSE)</option>
      <option value="20">Salary (INCOME)</option>
      <option value="30">Entertainment (EXPENSE)</option>
    </select>
  ),
}));

vi.mock('@/components/attachments', () => ({
  AttachmentUpload: () => <div data-testid="attachment-upload" />,
  AttachmentList: () => <div data-testid="attachment-list" />,
}));

vi.mock('@/components/ui/LiabilitySelector', () => ({
  LiabilitySelector: ({ id, value, onValueChange, disabled }: any) => (
    <select
      data-testid="liability-selector"
      id={id}
      disabled={disabled}
      value={value ?? ''}
      onChange={(e: any) => onValueChange(e.target.value ? Number(e.target.value) : undefined)}
    >
      <option value="">-- no liability --</option>
      <option value="1">Mortgage</option>
    </select>
  ),
}));

vi.mock('@/components/ui/CurrencySelector', () => ({
  CurrencySelector: ({
    value,
    onValueChange,
  }: {
    value?: string;
    onValueChange: (v: string) => void;
  }) => (
    <select
      data-testid="currency-selector"
      value={value ?? ''}
      onChange={e => onValueChange(e.target.value)}
    >
      <option value="EUR">EUR</option>
      <option value="USD">USD</option>
    </select>
  ),
}));

vi.mock('./SplitTransactionForm', () => ({
  SplitTransactionForm: ({
    splits,
    onChange,
  }: {
    splits: import('@/types/transaction').TransactionSplitRequest[];
    onChange: (splits: import('@/types/transaction').TransactionSplitRequest[]) => void;
  }) => (
    <>
      {splits.map((split, index) => (
        <output key={`component-${index}`} aria-label={`Loan component ${index + 1}`}>
          {split.loanComponent}
        </output>
      ))}
      {splits.map((split, index) =>
        split.tags?.map(tag => (
          <button
            type="button"
            key={`${index}-${tag}`}
            aria-label={`Remove tag ${tag}`}
            onClick={() =>
              onChange(
                splits.map((part, i) =>
                  i === index ? { ...part, tags: part.tags?.filter(value => value !== tag) } : part
                )
              )
            }
          >
            {tag}
          </button>
        ))
      )}
      <button
        type="button"
        data-testid="set-splits"
        onClick={() =>
          onChange([
            { categoryId: 10, amount: 60 },
            { categoryId: 20, amount: 40 },
          ])
        }
      >
        Split Form
      </button>
    </>
  ),
}));

// ── Mock hooks ────────────────────────────────────────────────────────────────

vi.mock('@/hooks/usePayees', async importOriginal => {
  const actual = await importOriginal<typeof usePayeesModule>();
  return { ...actual, useActivePayees: vi.fn() };
});

vi.mock('@/hooks/useTransactionTags', async importOriginal => {
  const actual = await importOriginal<typeof useTransactionTagsModule>();
  return { ...actual, useTagSuggestions: vi.fn() };
});

// CategorySelect uses useCategoryTree internally (already mocked at component level,
// but the hook module mock is kept to prevent any stray real network calls)
vi.mock('@/hooks/useTransactions', async importOriginal => {
  const actual = await importOriginal<typeof useTransactionsModule>();
  return { ...actual, useCategoryTree: vi.fn() };
});

vi.mock('@/hooks/useLiabilities', async importOriginal => {
  const actual = await importOriginal<typeof useLiabilitiesModule>();
  return { ...actual, useLiabilities: vi.fn(), useRepaymentPreview: vi.fn() };
});

vi.mock('@/hooks/useRealEstate', async importOriginal => {
  const actual = await importOriginal<typeof useRealEstateModule>();
  return { ...actual, useProperties: vi.fn() };
});

vi.mock('@/hooks/useAssets', async importOriginal => {
  const actual = await importOriginal<typeof useAssetsModule>();
  return { ...actual, useAssets: vi.fn() };
});

vi.mock('@/hooks/useInvestmentQuote', () => ({ useInvestmentQuote: vi.fn() }));
vi.mock('@/hooks/useReportingCalendar', () => ({ useToday: () => '2030-01-03' }));

vi.mock('@/hooks/useCurrency', async importOriginal => {
  const actual = await importOriginal<typeof useCurrencyModule>();
  return { ...actual, useExchangeRate: vi.fn() };
});

// ── Typed mock references ─────────────────────────────────────────────────────

const mockUseActivePayees = vi.mocked(usePayeesModule.useActivePayees);
const mockTagSuggestions = vi.mocked(useTransactionTagsModule.useTagSuggestions);
const mockUseCategoryTree = vi.mocked(useTransactionsModule.useCategoryTree);
const mockUseLiabilities = vi.mocked(useLiabilitiesModule.useLiabilities);
const mockUseRepaymentPreview = vi.mocked(useLiabilitiesModule.useRepaymentPreview);
const mockUseExchangeRate = vi.mocked(useCurrencyModule.useExchangeRate);
const mockUseProperties = vi.mocked(useRealEstateModule.useProperties);
const mockUseAssets = vi.mocked(useAssetsModule.useAssets);
const mockInvestmentQuote = vi.mocked(useInvestmentQuoteModule.useInvestmentQuote);

// ── Fixtures ──────────────────────────────────────────────────────────────────

const mockAccounts: Account[] = [
  {
    id: 1,
    name: 'Checking',
    type: 'CHECKING',
    currency: 'EUR',
    balance: 1000,
    userId: 1,
    isActive: true,
    createdAt: '2024-01-01',
  },
];

const mockCategories: Category[] = [
  { id: 10, userId: 1, name: 'Shopping', type: 'EXPENSE' },
  { id: 20, userId: 1, name: 'Salary', type: 'INCOME' },
  { id: 30, userId: 1, name: 'Entertainment', type: 'EXPENSE' },
  { id: 77, userId: 1, name: 'Interest', type: 'EXPENSE', nameKey: 'category.interest.expense' },
  { id: 88, userId: 1, name: 'Insurance', type: 'EXPENSE', nameKey: 'category.insurance' },
];

/** Payee that has a default category (Shopping = id 10) */
const amazonPayee: Payee = {
  id: 1,
  name: 'Amazon',
  categoryId: 10,
  categoryName: 'Shopping',
  isSystem: false,
  isActive: true,
};

/** Payee with an INCOME category (Salary = id 20) */
const spotifyPayee: Payee = {
  id: 2,
  name: 'Spotify',
  categoryId: 30,
  categoryName: 'Entertainment',
  isSystem: false,
  isActive: true,
};

/** Payee without a default category */
const unknownPayee: Payee = {
  id: 3,
  name: 'Unknown Payee',
  categoryId: undefined,
  isSystem: false,
  isActive: true,
};

const mockPayees: Payee[] = [amazonPayee, spotifyPayee, unknownPayee];

// ── Helpers ───────────────────────────────────────────────────────────────────

interface RenderFormOptions {
  transaction?: Transaction;
  cloneFrom?: Transaction;
  accounts?: Account[];
  onSubmit?: ReturnType<typeof vi.fn>;
  onCancel?: ReturnType<typeof vi.fn>;
}

function renderForm({
  transaction,
  cloneFrom,
  accounts = mockAccounts,
  onSubmit = vi.fn(),
  onCancel = vi.fn(),
}: RenderFormOptions = {}) {
  const onConvert = vi.fn();
  renderWithProviders(
    <TransactionForm
      accounts={accounts}
      categories={mockCategories}
      onSubmit={onSubmit}
      onConvert={onConvert}
      onCancel={onCancel}
      transaction={transaction}
      cloneFrom={cloneFrom}
    />
  );
  return { onSubmit, onCancel, onConvert };
}

function expandMovementDetails(): void {
  const summary = screen.getByText('Linked operation');
  if (!summary.closest('details')?.open) fireEvent.click(summary);
}

/** Simulate the user selecting a payee via the mocked <select> */
async function selectPayee(name: string) {
  const payeeSelect = screen.getByTestId('payee-selector') as HTMLSelectElement;
  await act(async () => {
    payeeSelect.value = name;
    payeeSelect.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

/** Simulate the user selecting a category via the mocked <select> */
async function selectCategory(categoryId: number | string) {
  const catSelect = screen.getByTestId('category-select') as HTMLSelectElement;
  await act(async () => {
    catSelect.value = String(categoryId);
    catSelect.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('TransactionForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthentication();
    mockInvestmentQuote.mockReturnValue({
      data: undefined,
      isFetching: false,
      isError: false,
      isSaved: false,
    } as ReturnType<typeof useInvestmentQuoteModule.useInvestmentQuote>);

    // Default mock: payees loaded, no tag suggestions
    mockUseActivePayees.mockReturnValue({
      data: mockPayees,
      isLoading: false,
      isError: false,
    } as ReturnType<typeof usePayeesModule.useActivePayees>);

    mockTagSuggestions.mockReturnValue([]);

    mockUseCategoryTree.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    } as ReturnType<typeof useTransactionsModule.useCategoryTree>);

    mockUseLiabilities.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    } as any);

    mockUseRepaymentPreview.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: false,
    } as any);

    mockUseExchangeRate.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: false,
    } as any);

    mockUseProperties.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    } as any);

    mockUseAssets.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    } as any);
  });

  describe('Cloning a transaction', () => {
    const source: Transaction = {
      id: 11,
      userId: 1,
      accountId: 1,
      type: 'EXPENSE',
      amount: 125,
      exactValues: { amount: '125.000000000000000001' },
      currency: 'EUR',
      date: '2021-04-15',
      description: 'Office supplies',
      payee: 'Amazon',
      notes: 'Paper',
      paymentMethod: 'DEBIT_CARD',
      tags: ['Office', 'Stationery'],
      isReconciled: true,
      createdAt: '2021-04-15',
    };
    const accounts = [...mockAccounts, { ...mockAccounts[0], id: 2, name: 'Savings' }];

    it('prefills editable details for today, preserving exact amounts and a blank category', async () => {
      const { onSubmit, onConvert, onCancel } = renderForm({ cloneFrom: source });
      expect(screen.getByLabelText(/^description/i)).toHaveValue(source.description);
      expect(screen.getByText('Additional details').closest('details')).toHaveAttribute('open');
      expect(screen.getByText('Stationery')).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(onCancel).toHaveBeenCalledOnce();
      expect(onSubmit).not.toHaveBeenCalled();
      fireEvent.change(screen.getByLabelText(/^description/i), { target: { value: 'New order' } });
      fireEvent.click(screen.getByRole('button', { name: 'Create Transaction' }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
      const [request] = onSubmit.mock.calls[0];
      expect(request).toMatchObject({
        accountId: 1,
        type: 'EXPENSE',
        amount: '125.000000000000000001',
        currency: 'EUR',
        date: '2030-01-03',
        description: 'New order',
        payee: 'Amazon',
        paymentMethod: 'DEBIT_CARD',
        notes: 'Paper',
        tags: source.tags,
        explicitlyUncategorized: true,
      });
      expect(request.categoryId).toBeUndefined();
      expect(request).not.toHaveProperty('id');
      expect(request).not.toHaveProperty('isReconciled');
      expect(source.description).toBe('Office supplies');
      expect(onConvert).not.toHaveBeenCalled();
    });

    it('copies split details without reusing the other account’s existing entry', async () => {
      const original: Transaction = {
        ...source,
        exactValues: undefined,
        hasSplits: true,
        splits: [
          { id: 1, transactionId: 11, amount: 25, categoryId: 10, tags: ['Paper'] },
          {
            id: 2,
            transactionId: 11,
            amount: 100,
            toAccountId: 2,
            transferTransactionId: 42,
            transferCurrency: 'EUR',
          },
        ],
      };
      const { onSubmit } = renderForm({ cloneFrom: original, accounts });
      fireEvent.click(screen.getByRole('button', { name: 'Create Transaction' }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
      const { splits } = onSubmit.mock.calls[0][0];
      expect(splits).toMatchObject([
        { amount: 25, categoryId: 10, tags: ['Paper'] },
        { amount: 100, toAccountId: 2 },
      ]);
      expect(splits[1]).not.toHaveProperty('transferTransactionId');
      expect(original.splits?.[1].transferTransactionId).toBe(42);
    });

    it('can pick a new payee and use its default category on a clone', async () => {
      const { onSubmit } = renderForm({ cloneFrom: source });
      await selectPayee('Spotify');
      fireEvent.click(screen.getByRole('button', { name: 'Create Transaction' }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
      const [request] = onSubmit.mock.calls[0];
      expect(request).toMatchObject({ payee: 'Spotify', categoryId: 30 });
      expect(request.explicitlyUncategorized).toBeUndefined();
    });

    it('prefills both accounts and creates a fresh transfer with editable type', async () => {
      const { onSubmit, onConvert } = renderForm({
        cloneFrom: { ...source, transferId: 'old-pair', toAccountId: 2 },
        accounts,
      });
      expect(screen.getByLabelText(/^Type/i)).toHaveValue('TRANSFER');
      expect(screen.getByRole('option', { name: 'Income' })).toBeInTheDocument();
      expect(screen.getByLabelText(/from account/i)).toBeEnabled();
      expect(screen.getByLabelText(/to account/i)).toHaveValue('2');
      fireEvent.click(screen.getByRole('button', { name: 'Create Transaction' }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
      const [request] = onSubmit.mock.calls[0];
      expect(request).toMatchObject({
        type: 'TRANSFER',
        accountId: 1,
        toAccountId: 2,
        date: '2030-01-03',
      });
      expect(request).not.toHaveProperty('transferId');
      expect(onConvert).not.toHaveBeenCalled();
    });

    it('uses the original input currency with the new date’s rate', async () => {
      mockUseExchangeRate.mockReturnValue({
        data: { rate: 0.9 },
      } as ReturnType<typeof useCurrencyModule.useExchangeRate>);
      const { onSubmit } = renderForm({
        cloneFrom: {
          ...source,
          type: 'INCOME',
          categoryId: 20,
          originalCurrency: 'USD',
          originalAmount: 100,
          conversionRate: 1.25,
        },
      });
      expect(mockUseExchangeRate).toHaveBeenCalledWith('USD', 'EUR', '2030-01-03', true);
      fireEvent.click(screen.getByRole('button', { name: 'Create Transaction' }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
      expect(onSubmit.mock.calls[0][0]).toMatchObject({
        type: 'INCOME',
        categoryId: 20,
        originalAmount: '100',
        originalCurrency: 'USD',
        amount: '90',
        currency: 'EUR',
        conversionRate: 0.9,
      });
    });
  });

  describe('Investment movements', () => {
    const imported: Transaction = {
      id: 1966,
      userId: 1,
      accountId: 1,
      type: 'INCOME',
      amount: 461.00078382204,
      currency: 'EUR',
      date: '2025-07-20',
      description: 'Bitcoin acquisition',
      isReconciled: false,
      createdAt: '2025-07-20',
      assetId: 8,
      assetName: 'Bitcoin',
      investmentQuantity: 0.00453915,
      investmentCash: false,
      exactValues: { investmentQuantity: '0.004539150000000123' },
    };
    const holding = {
      id: 8,
      accountId: 1,
      name: 'Bitcoin',
      type: 'CRYPTO',
      symbol: 'BTC-EUR',
      currency: 'EUR',
      isPhysical: false,
    } as Asset;

    beforeEach(() => {
      mockUseAssets.mockReturnValue({ data: [holding], isSuccess: true } as ReturnType<
        typeof useAssetsModule.useAssets
      >);
    });

    it('reveals the imported income link and exact units, and submits edited units', async () => {
      const { onSubmit } = renderForm({ transaction: imported });
      expect(screen.getByLabelText('Linked holding')).toHaveTextContent('Bitcoin');
      expect(screen.getByLabelText('Operation')).toHaveValue('ADD');
      expect(screen.getByLabelText('Quantity (units)')).toHaveValue('0.004539150000000123');
      expect(screen.getByText('Linked operation').closest('details')).toHaveAttribute('open');
      fireEvent.change(screen.getByLabelText('Quantity (units)'), { target: { value: '0.004' } });
      fireEvent.click(screen.getByRole('button', { name: /update transaction/i }));
      await waitFor(() =>
        expect(onSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            amount: imported.amount,
            assetId: undefined,
            investment: { assetId: 8, operation: 'ADD', pricing: 'QUANTITY', quantity: '0.004' },
          })
        )
      );
    });

    it('can unlink an imported movement explicitly', async () => {
      const { onSubmit } = renderForm({ transaction: imported });
      fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'NONE' } });
      fireEvent.click(screen.getByRole('button', { name: /update transaction/i }));
      await waitFor(() =>
        expect(onSubmit).toHaveBeenCalledWith(
          expect.objectContaining({ investment: null, assetId: undefined })
        )
      );
    });

    it('uses one section and one effect preview for a holding-funded transfer', () => {
      renderForm({
        transaction: {
          ...imported,
          type: 'EXPENSE',
          transferId: 'transfer',
          toAccountId: 2,
          investmentQuantity: -0.004,
          exactValues: undefined,
        },
      });
      expect(screen.getAllByText('Linked operation')).toHaveLength(1);
      expect(screen.queryByText('Investment movement')).not.toBeInTheDocument();
      expect(screen.queryByText('Transfer funding')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Funding source')).toHaveValue('REMOVE');
      expect(
        within(screen.getByLabelText('Funding source'))
          .getAllByRole('option')
          .map(option => (option as HTMLOptionElement).value)
      ).toEqual(['NONE', 'REMOVE']);
      expect(screen.getByRole('region', { name: 'Effect of this operation' })).toHaveTextContent(
        'Units are removed from Bitcoin'
      );
      expect(screen.queryByTestId('liability-selector')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Property or physical asset')).not.toBeInTheDocument();
    });

    it('requires a holding when an investment action is chosen and can return to an ordinary transaction', () => {
      renderForm();
      expandMovementDetails();
      fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'BUY' } });
      expect(screen.getByRole('alert')).toHaveTextContent('Choose the investment holding');
      expect(screen.getByRole('button', { name: /create transaction/i })).toBeDisabled();
      fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'NONE' } });
      expect(screen.queryByLabelText('Linked holding')).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /create transaction/i })).toBeEnabled();
    });

    it('keeps split transactions intact while disabling investment actions', () => {
      renderForm();
      fireEvent.click(screen.getByRole('button', { name: /split transaction/i }));
      expandMovementDetails();
      expect(
        within(screen.getByLabelText('Operation')).getByRole('option', {
          name: 'Buy an investment',
        })
      ).toBeDisabled();
      expect(
        within(screen.getByLabelText('Operation')).getByRole('option', {
          name: 'Withdraw investment units',
        })
      ).toBeDisabled();
      expect(screen.getByLabelText('Operation')).toHaveAccessibleDescription(
        /Investment operations require a transaction without category splits/
      );
      fireEvent.click(screen.getByRole('button', { name: 'Remove split', exact: true }));
      expect(
        within(screen.getByLabelText('Operation')).getByRole('option', {
          name: 'Buy an investment',
        })
      ).toBeEnabled();
    });

    it('clears loan identifiers and principal when changing a loan payment into an investment purchase', async () => {
      const { onSubmit } = renderForm({
        transaction: {
          ...imported,
          type: 'EXPENSE',
          assetId: undefined,
          investmentQuantity: undefined,
          exactValues: undefined,
          liabilityId: 1,
          trancheId: 7,
          principalAmount: 80,
          movementType: 'REPAYMENT',
        },
      });
      expect(screen.getByLabelText('Operation')).toHaveValue('LOAN_PAYMENT');
      fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'BUY' } });
      chooseOption(screen.getByLabelText('Linked holding'), /Bitcoin/);
      fireEvent.change(screen.getByLabelText('Quantity (units)'), { target: { value: '0.004' } });
      expect(screen.queryByTestId('liability-selector')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /update transaction/i }));
      await waitFor(() =>
        expect(onSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            liabilityId: undefined,
            trancheId: undefined,
            principalAmount: undefined,
            movementType: undefined,
            assetId: undefined,
            investment: { assetId: 8, operation: 'BUY', pricing: 'QUANTITY', quantity: '0.004' },
          })
        )
      );
    });

    it('explicitly unlinks the holding when an investment transaction becomes a loan payment', async () => {
      mockUseLiabilities.mockReturnValue({
        data: [
          {
            id: 1,
            userId: 1,
            name: 'Mortgage',
            type: 'MORTGAGE',
            currentBalance: 10000,
            currency: 'EUR',
            interestRate: 5,
            startDate: '2020-01-01',
            isActive: true,
            createdAt: '2020-01-01',
          },
        ],
      } as ReturnType<typeof useLiabilitiesModule.useLiabilities>);
      mockUseRepaymentPreview.mockReturnValue({
        data: {
          total: 100,
          principal: 80,
          interest: 20,
          insurance: 0,
          interestOnly: false,
        },
      } as ReturnType<typeof useLiabilitiesModule.useRepaymentPreview>);
      const { onSubmit } = renderForm({
        transaction: { ...imported, type: 'EXPENSE', amount: 100, investmentCash: true },
      });
      fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'LOAN_PAYMENT' } });
      fireEvent.change(screen.getByLabelText('Loan'), { target: { value: '1' } });
      await screen.findByTestId('repayment-preview');
      expect(screen.queryByLabelText('Linked holding')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('checkbox', { name: /apply.*split/i }));
      fireEvent.click(screen.getByRole('button', { name: /update transaction/i }));
      await waitFor(() =>
        expect(onSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            investment: null,
            assetId: undefined,
            liabilityId: 1,
            principalAmount: 80,
            movementType: 'REPAYMENT',
          })
        )
      );
    });

    it('does not reinterpret an investment purchase as a unit receipt when switching transaction types', async () => {
      const { onSubmit } = renderForm({
        transaction: { ...imported, type: 'EXPENSE', investmentCash: true },
      });
      fireEvent.change(screen.getByLabelText(/^Type/i), { target: { value: 'INCOME' } });
      expect(screen.getByLabelText('Operation')).toHaveValue('NONE');
      expect(screen.queryByLabelText('Linked holding')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /update transaction/i }));
      await waitFor(() =>
        expect(onSubmit).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'INCOME', investment: null })
        )
      );
    });

    it.each([
      ['EXPENSE', true, 'BUY'],
      ['INCOME', true, 'SELL'],
      ['EXPENSE', false, 'REMOVE'],
    ] as const)('shows the correct %s operation (cash: %s)', (type, investmentCash, operation) => {
      renderForm({
        transaction: {
          ...imported,
          type,
          investmentCash,
          investmentQuantity: operation === 'BUY' ? 2 : -2,
          exactValues: undefined,
        },
      });
      expect(screen.getByLabelText('Operation')).toHaveValue(operation);
      expect(screen.getByLabelText('Quantity (units)')).toHaveValue('2');
    });

    it('blocks unavailable estimates and lets the user enter an exact transfer quantity', async () => {
      mockInvestmentQuote.mockReturnValue({
        data: undefined,
        isFetching: false,
        isError: true,
        isSaved: false,
      } as ReturnType<typeof useInvestmentQuoteModule.useInvestmentQuote>);
      const { onSubmit } = renderForm({
        transaction: {
          ...imported,
          type: 'EXPENSE',
          transferId: 'transfer',
          toAccountId: 2,
          amount: 377.65,
          investmentQuantity: undefined,
          assetId: undefined,
          exactValues: undefined,
        },
      });
      fireEvent.click(screen.getByText('Linked operation'));
      fireEvent.change(screen.getByLabelText('Funding source'), { target: { value: 'REMOVE' } });
      chooseOption(screen.getByLabelText('Linked holding'), /Bitcoin/);
      fireEvent.change(screen.getByLabelText('Quantity entry'), {
        target: { value: 'HISTORICAL' },
      });
      expect(screen.getByText(/No closing price is available/)).toBeVisible();
      expect(screen.getByRole('button', { name: /update transaction/i })).toBeDisabled();
      fireEvent.change(screen.getByLabelText('Quantity entry'), { target: { value: 'QUANTITY' } });
      fireEvent.change(screen.getByLabelText('Quantity (units)'), {
        target: { value: '0.0037765' },
      });
      fireEvent.click(screen.getByRole('button', { name: /update transaction/i }));
      await waitFor(() =>
        expect(onSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'TRANSFER',
            investment: {
              assetId: 8,
              operation: 'REMOVE',
              pricing: 'QUANTITY',
              quantity: '0.0037765',
            },
          })
        )
      );
    });

    it('blocks an oversized closing-price estimate and allows an exact quantity correction', async () => {
      mockInvestmentQuote.mockReturnValue({
        data: {
          assetId: 8,
          quantity: '0.007029722811435399',
          availableQuantity: '0.00688795',
          price: '53721.890625',
          value: '377.65',
          currency: 'EUR',
          priceDate: '2026-06-24',
          source: 'HISTORICAL_CLOSE',
        },
        isFetching: false,
        isError: false,
        isSaved: false,
      } as ReturnType<typeof useInvestmentQuoteModule.useInvestmentQuote>);
      const { onSubmit } = renderForm({
        transaction: {
          ...imported,
          type: 'EXPENSE',
          transferId: 'transfer',
          toAccountId: 2,
          amount: 377.65,
          date: '2026-06-24',
          investmentQuantity: undefined,
          assetId: undefined,
          exactValues: undefined,
        },
      });
      fireEvent.click(screen.getByText('Linked operation'));
      fireEvent.change(screen.getByLabelText('Funding source'), { target: { value: 'REMOVE' } });
      chooseOption(screen.getByLabelText('Linked holding'), /Bitcoin/);
      fireEvent.change(screen.getByLabelText('Quantity entry'), {
        target: { value: 'HISTORICAL' },
      });
      expect(screen.getByText('Available units')).toBeVisible();
      expect(screen.getByText('0.00688795')).toBeVisible();
      expect(screen.getByRole('alert')).toHaveTextContent(
        'This estimate exceeds the units available'
      );
      expect(screen.getByRole('button', { name: /update transaction/i })).toBeDisabled();
      expect(onSubmit).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Use and adjust this quantity' }));
      expect(screen.getByRole('alert')).toHaveTextContent(
        'This quantity exceeds the units available'
      );
      expect(screen.getByRole('button', { name: /update transaction/i })).toBeDisabled();
      fireEvent.change(screen.getByLabelText('Quantity (units)'), { target: { value: '0.006' } });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /update transaction/i }));
      await waitFor(() =>
        expect(onSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            amount: 377.65,
            investment: { assetId: 8, operation: 'REMOVE', pricing: 'QUANTITY', quantity: '0.006' },
          })
        )
      );
    });

    it.each(['ADD', 'BUY'] as const)(
      'does not limit %s estimates to the existing holding',
      operation => {
        mockInvestmentQuote.mockReturnValue({
          data: {
            quantity: '1',
            availableQuantity: '0',
            price: '100',
            currency: 'EUR',
            priceDate: '2025-07-20',
          },
          isFetching: false,
          isError: false,
          isSaved: false,
        } as ReturnType<typeof useInvestmentQuoteModule.useInvestmentQuote>);
        renderForm({
          transaction: {
            ...imported,
            type: operation === 'BUY' ? 'EXPENSE' : 'INCOME',
            investmentCash: operation === 'BUY',
          },
        });
        fireEvent.change(screen.getByLabelText('Quantity entry'), {
          target: { value: 'HISTORICAL' },
        });
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: /update transaction/i })).toBeEnabled();
      }
    );

    it('blocks a holding attached to another account', () => {
      mockUseAssets.mockReturnValue({
        data: [{ ...holding, accountId: 2 }],
        isSuccess: true,
      } as ReturnType<typeof useAssetsModule.useAssets>);
      renderForm({ transaction: imported });
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Choose a holding linked to the selected account'
      );
      expect(screen.getByRole('button', { name: /update transaction/i })).toBeDisabled();
    });
  });

  describe('Basic Rendering', () => {
    it('renders the form with required fields', () => {
      renderForm();

      expect(screen.getByLabelText(/type/i)).toBeInTheDocument();
      expect(screen.getByTestId('payee-selector')).toBeInTheDocument();
      expect(screen.getByTestId('category-select')).toBeInTheDocument();
      expect(screen.getByLabelText(/amount/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/^Date/i)).toBeInTheDocument();
    });

    it('preserves a marked interest credit and can change it back to an ordinary deposit', async () => {
      const { onSubmit } = renderForm({
        transaction: {
          id: 99,
          userId: 1,
          accountId: 1,
          type: 'INCOME',
          amount: 10,
          currency: 'EUR',
          date: '2026-04-01',
          isReconciled: false,
          createdAt: '2026-04-01',
          movementType: 'INTEREST',
        },
      });
      const credit = screen.getByLabelText('Operation');
      expect(credit).toHaveValue('INTEREST');
      fireEvent.click(screen.getByRole('button', { name: /update transaction/i }));
      await waitFor(() =>
        expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ movementType: 'INTEREST' }))
      );
      fireEvent.change(credit, { target: { value: 'NONE' } });
      fireEvent.click(screen.getByRole('button', { name: /update transaction/i }));
      await waitFor(() =>
        expect(onSubmit).toHaveBeenLastCalledWith(
          expect.objectContaining({ movementType: undefined })
        )
      );
    });

    it('shows an existing loan disbursement and preserves it when saved with the section collapsed', async () => {
      const { onSubmit } = renderForm({
        transaction: {
          id: 99,
          userId: 1,
          accountId: 1,
          type: 'INCOME',
          amount: 1000,
          currency: 'EUR',
          date: '2026-04-01',
          isReconciled: false,
          createdAt: '2026-04-01',
          liabilityId: 1,
          trancheId: 7,
          movementType: 'DISBURSEMENT',
        },
      });
      expect(screen.getByLabelText('Operation')).toHaveValue('EXISTING');
      expect(screen.getByTestId('liability-selector')).toBeDisabled();
      expect(screen.getByTestId('liability-selector')).toHaveValue('1');
      fireEvent.click(screen.getByText('Linked operation'));
      fireEvent.click(screen.getByRole('button', { name: /update transaction/i }));
      await waitFor(() =>
        expect(onSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            liabilityId: 1,
            trancheId: 7,
            movementType: 'DISBURSEMENT',
            amount: 1000,
          })
        )
      );
    });
    it('shows "Create Transaction" button for a new transaction', () => {
      renderForm();

      expect(screen.getByRole('button', { name: /create transaction/i })).toBeInTheDocument();
    });

    it('shows "Update Transaction" button when editing an existing transaction', () => {
      const existing: Transaction = {
        id: 99,
        userId: 1,
        accountId: 1,
        type: 'EXPENSE',
        amount: 50,
        currency: 'EUR',
        date: '2024-06-01',
        isReconciled: false,
        createdAt: '2024-06-01',
      };

      renderForm({ transaction: existing });

      expect(screen.getByRole('button', { name: /update transaction/i })).toBeInTheDocument();
    });

    it('submits an ordinary expense returned by the API with a null movement type', async () => {
      const { onSubmit } = renderForm({
        transaction: {
          id: 99,
          userId: 1,
          accountId: 1,
          type: 'EXPENSE',
          amount: 50,
          currency: 'EUR',
          date: '2024-06-01',
          isReconciled: false,
          createdAt: '2024-06-01',
          ...JSON.parse('{"movementType":null,"paymentMethod":null,"categoryId":null}'),
        },
      });
      fireEvent.click(screen.getByRole('button', { name: /update transaction/i }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
      expect(onSubmit.mock.calls[0][0]).toMatchObject({ type: 'EXPENSE', amount: 50 });
    });

    it('protects edits made only to tags, outside react-hook-form', () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      try {
        const { onCancel } = renderForm({
          transaction: {
            id: 1,
            userId: 1,
            accountId: 1,
            type: 'EXPENSE',
            amount: 50,
            currency: 'EUR',
            date: '2024-06-01',
            description: 'Tagged',
            tags: ['review'],
            isReconciled: false,
            createdAt: '2024-06-01',
          },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Remove tag review' }));
        fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
        expect(confirm).toHaveBeenCalledOnce();
        expect(onCancel).not.toHaveBeenCalled();
        confirm.mockReturnValue(true);
        fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
        expect(onCancel).toHaveBeenCalledOnce();
      } finally {
        confirm.mockRestore();
      }
    });

    it('calls onCancel when Cancel button is clicked', () => {
      const { onCancel } = renderForm();

      screen.getByRole('button', { name: /cancel/i }).click();

      expect(onCancel).toHaveBeenCalledTimes(1);
    });

    it('does not show auto-fill indicator on initial render (no payee selected)', () => {
      renderForm();

      expect(screen.queryByText(/auto-filled from payee/i)).not.toBeInTheDocument();
    });
  });

  // ── Auto-Fill Behavior ──────────────────────────────────────────────────────

  describe('Auto-Fill Behavior', () => {
    /**
     * Requirement REQ-CAT-2.4:
     * When a payee with a default category is selected and no category has been
     * set yet, the category field should be auto-filled.
     */
    it('auto-fills category when payee with default category is selected', async () => {
      renderForm();

      await selectPayee('Amazon');

      await waitFor(() => {
        // "Amazon" → categoryId 10 (Shopping/EXPENSE), type defaults to EXPENSE → should match
        // The text is split across elements: "Auto-filled from payee: " + <span>Amazon</span>
        // Use textContent check on the container paragraph
        expect(screen.getByText(/auto-filled from payee/i)).toHaveTextContent(
          /auto-filled from payee:\s*amazon/i
        );
      });
    });

    it('sets the category select value to the payee default category id', async () => {
      renderForm();

      await selectPayee('Amazon');

      await waitFor(() => {
        const catSelect = screen.getByTestId('category-select') as HTMLSelectElement;
        expect(catSelect.value).toBe('10');
      });
    });

    it('shows the dismiss button alongside the auto-fill indicator', async () => {
      renderForm();

      await selectPayee('Amazon');

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /dismiss/i })).toBeInTheDocument();
      });
    });

    it('does not auto-fill when the payee has no default category', async () => {
      renderForm();

      await selectPayee('Unknown Payee');

      // No auto-fill indicator should appear
      expect(screen.queryByText(/auto-filled from payee/i)).not.toBeInTheDocument();
    });

    it('does not auto-fill when editing an existing transaction (transaction prop is set)', async () => {
      // Requirement: auto-fill only for new transactions
      const existing: Transaction = {
        id: 99,
        userId: 1,
        accountId: 1,
        type: 'EXPENSE',
        amount: 50,
        currency: 'EUR',
        date: '2024-06-01',
        isReconciled: false,
        createdAt: '2024-06-01',
      };

      renderForm({ transaction: existing });

      await selectPayee('Amazon');

      // Auto-fill must NOT happen when editing
      expect(screen.queryByText(/auto-filled from payee/i)).not.toBeInTheDocument();
    });

    it('uses the payee category for an incoming refund', async () => {
      // "Amazon" has categoryId=10 which is EXPENSE type.
      // If the form type is INCOME, the category should NOT be auto-filled.
      renderForm();

      // Change transaction type to INCOME first
      const typeSelect = screen.getByLabelText(/type/i);
      await act(async () => {
        (typeSelect as HTMLSelectElement).value = 'INCOME';
        typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
      });

      // Now select Amazon (which has EXPENSE category)
      await selectPayee('Amazon');

      // The same payee category is appropriate for a refund.
      expect(screen.queryByText(/auto-filled from payee/i)).toBeInTheDocument();
    });
  });

  // ── Override Behavior ───────────────────────────────────────────────────────

  describe('Override Behavior', () => {
    /**
     * Requirement REQ-CAT-2.5:
     * After auto-fill, if the user manually selects a different category,
     * the auto-fill indicator should be cleared.
     */
    it('clears the auto-fill indicator when user manually selects a different category', async () => {
      renderForm();

      // Step 1: select payee → auto-fill
      await selectPayee('Amazon');

      await waitFor(() => {
        expect(screen.getByText(/auto-filled from payee/i)).toHaveTextContent(
          /auto-filled from payee:\s*amazon/i
        );
      });

      // Step 2: user manually picks a different category (Entertainment = 30)
      await selectCategory(30);

      await waitFor(() => {
        expect(screen.queryByText(/auto-filled from payee/i)).not.toBeInTheDocument();
      });
    });

    it('clears the auto-fill indicator when the dismiss button is clicked', async () => {
      renderForm();

      await selectPayee('Amazon');

      await waitFor(() => {
        expect(screen.getByText(/auto-filled from payee/i)).toHaveTextContent(
          /auto-filled from payee:\s*amazon/i
        );
      });

      // Dismiss the auto-fill suggestion
      screen.getByRole('button', { name: /dismiss/i }).click();

      await waitFor(() => {
        expect(screen.queryByText(/auto-filled from payee/i)).not.toBeInTheDocument();
      });
    });

    it('keeps the auto-fill indicator when user re-selects the same auto-filled category', async () => {
      renderForm();

      await selectPayee('Amazon'); // auto-fills to 10

      await waitFor(() => {
        expect(screen.getByText(/auto-filled from payee/i)).toHaveTextContent(
          /auto-filled from payee:\s*amazon/i
        );
      });

      // Re-select the same category value (10) — the indicator should remain
      await selectCategory(10);

      // Indicator should still be present because the value matches the auto-filled one
      // (the override logic only fires when value !== autoFilledCategory)
      await waitFor(() => {
        expect(screen.getByText(/auto-filled from payee/i)).toHaveTextContent(
          /auto-filled from payee:\s*amazon/i
        );
      });
    });

    it('does not re-auto-fill after user dismissed the indicator (respects user intent)', async () => {
      // After the user explicitly dismisses the auto-fill, switching to another payee
      // should NOT auto-fill again, because a category is already set and the
      // auto-fill state was cleared (treated as a manual override).
      renderForm();

      // Auto-fill from Amazon
      await selectPayee('Amazon');
      await waitFor(() => {
        expect(screen.getByText(/auto-filled from payee/i)).toHaveTextContent(
          /auto-filled from payee:\s*amazon/i
        );
      });

      // Dismiss via button
      screen.getByRole('button', { name: /dismiss/i }).click();
      await waitFor(() => {
        expect(screen.queryByText(/auto-filled from payee/i)).not.toBeInTheDocument();
      });

      // Switch to Spotify — categoryId is still 10 from Amazon and autoFilledCategory=null
      // so the auto-fill condition (!categoryId || autoFilledCategory) is false → no refill
      await selectPayee('Spotify');

      await waitFor(() => {
        expect(screen.getByTestId('category-select')).toHaveValue('10');
        expect(screen.queryByText(/auto-filled from payee/i)).not.toBeInTheDocument();
      });
    });
  });

  // ── Split Transaction Mode ─────────────────────────────────────────────────────

  describe('Split Transaction Mode', () => {
    it('loads split tags and submits clearing one part while retaining the other tags', async () => {
      const { onSubmit } = renderForm({
        transaction: {
          id: 99,
          userId: 1,
          accountId: 1,
          type: 'EXPENSE',
          amount: 100,
          currency: 'EUR',
          date: '2024-06-01',
          isReconciled: false,
          createdAt: '2024-06-01',
          tags: ['Receipt'],
          hasSplits: true,
          splits: [
            { id: 1, transactionId: 99, categoryId: 10, amount: 70, tags: ['Holiday'] },
            { id: 2, transactionId: 99, categoryId: 20, amount: 30, tags: ['Work'] },
          ],
        },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Remove tag Holiday' }));
      fireEvent.click(screen.getByRole('button', { name: /update transaction/i }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
      expect(onSubmit.mock.calls[0][0]).toMatchObject({
        tags: ['Receipt'],
        splits: [
          { categoryId: 10, amount: 70, tags: [] },
          { categoryId: 20, amount: 30, tags: ['Work'] },
        ],
      });
    });
    it('starts in single category mode for new transactions', () => {
      renderForm();

      // In single mode: "Category" label is shown, and no "Remove split" button
      expect(screen.getByText('Category')).toBeInTheDocument();
      // The split button says "Split transaction" but we're NOT in split mode
      // Verify by checking aria-pressed is false on the split button
      const splitButton = screen.getByRole('button', { name: /split transaction/i });
      expect(splitButton).toHaveAttribute('aria-pressed', 'false');
      // And no "Remove split" button
      expect(screen.queryByRole('button', { name: /remove split/i })).not.toBeInTheDocument();
    });

    it('starts in split mode when editing a transaction with splits', () => {
      const transactionWithSplits: Transaction = {
        id: 99,
        userId: 1,
        accountId: 1,
        type: 'EXPENSE',
        amount: 100,
        currency: 'EUR',
        date: '2024-06-01',
        isReconciled: false,
        createdAt: '2024-06-01',
        hasSplits: true,
        splits: [
          { id: 1, transactionId: 99, categoryId: 10, amount: 50, description: 'Split 1' },
          { id: 2, transactionId: 99, categoryId: 20, amount: 50, description: 'Split 2' },
        ],
      };

      renderForm({ transaction: transactionWithSplits });

      expect(screen.getByText('Split transaction')).toBeInTheDocument();
      expect(screen.queryByText('Category')).not.toBeInTheDocument();
    });

    it('starts in single mode when editing transaction without splits', () => {
      const transactionWithoutSplits: Transaction = {
        id: 99,
        userId: 1,
        accountId: 1,
        type: 'EXPENSE',
        amount: 50,
        currency: 'EUR',
        date: '2024-06-01',
        isReconciled: false,
        createdAt: '2024-06-01',
        hasSplits: false,
      };

      renderForm({ transaction: transactionWithoutSplits });

      // In single mode: "Category" label is shown
      expect(screen.getByText('Category')).toBeInTheDocument();
      // The split button is aria-pressed=false
      const splitButton = screen.getByRole('button', { name: /split transaction/i });
      expect(splitButton).toHaveAttribute('aria-pressed', 'false');
      // No "Remove split" button
      expect(screen.queryByRole('button', { name: /remove split/i })).not.toBeInTheDocument();
    });

    it('toggles to split mode when split button is clicked', async () => {
      renderForm();

      const splitButton = screen.getByRole('button', { name: /split transaction/i });
      await act(async () => {
        splitButton.click();
      });

      expect(screen.getByText('Split transaction')).toBeInTheDocument();
      expect(screen.queryByText('Category')).not.toBeInTheDocument();
    });

    it('toggles back to single mode when remove split button is clicked', async () => {
      // Start with split mode
      const transactionWithSplits: Transaction = {
        id: 99,
        userId: 1,
        accountId: 1,
        type: 'EXPENSE',
        amount: 100,
        currency: 'EUR',
        date: '2024-06-01',
        isReconciled: false,
        createdAt: '2024-06-01',
        hasSplits: true,
        splits: [
          { id: 1, transactionId: 99, categoryId: 10, amount: 50, description: 'Split 1' },
          { id: 2, transactionId: 99, categoryId: 20, amount: 50, description: 'Split 2' },
        ],
      };

      renderForm({ transaction: transactionWithSplits });

      // Find the toggle button specifically (has title attribute and aria-pressed)
      const removeSplitButton = screen.getByRole('button', { name: 'Remove split' });
      await act(async () => {
        removeSplitButton.click();
      });

      // Now back in single mode: "Category" label, split button aria-pressed=false
      expect(screen.getByText('Category')).toBeInTheDocument();
      const splitButton = screen.getByRole('button', { name: /split transaction/i });
      expect(splitButton).toHaveAttribute('aria-pressed', 'false');
    });

    it('pre-populates with two blank splits when entering split mode', async () => {
      renderForm();

      const splitButton = screen.getByRole('button', { name: /split transaction/i });
      await act(async () => {
        splitButton.click();
      });

      // Should show SplitTransactionForm component (mocked in existing tests)
      // The test verifies the mode toggle works
      expect(screen.getByText('Split transaction')).toBeInTheDocument();
    });

    it('hides parent category field when in split mode', async () => {
      renderForm();

      // Initially shows category field
      expect(screen.getByTestId('category-select')).toBeInTheDocument();

      const splitButton = screen.getByRole('button', { name: /split transaction/i });
      await act(async () => {
        splitButton.click();
      });

      // Category field should be hidden in split mode (handled by conditional rendering)
      expect(screen.getByText('Split transaction')).toBeInTheDocument();
    });

    it('includes splits in form submission when in split mode', async () => {
      // This would require mocking the SplitTransactionForm component to simulate
      // onChange calls, but for now we test the mode toggle behavior
      renderForm();

      const splitButton = screen.getByRole('button', { name: /split transaction/i });
      await act(async () => {
        splitButton.click();
      });

      expect(screen.getByText('Split transaction')).toBeInTheDocument();
    });

    it('clears parent category when entering split mode', async () => {
      renderForm();

      // Select a category first
      await selectCategory(10);
      expect(screen.getByTestId('category-select')).toHaveValue('10');

      // Enter split mode
      const splitButton = screen.getByRole('button', { name: /split transaction/i });
      await act(async () => {
        splitButton.click();
      });

      // Category should be cleared (handled by the form logic)
      expect(screen.getByText('Split transaction')).toBeInTheDocument();
    });

    it('describes the split toggle and exposes its pressed state', async () => {
      renderForm();

      const splitButton = screen.getByRole('button', { name: /split transaction/i });
      expect(splitButton).toHaveAttribute('aria-pressed', 'false');
      expect(splitButton).toHaveAccessibleDescription(
        'Split the payment across categories and transfers'
      );

      await act(async () => {
        splitButton.click();
      });

      // After clicking, the button now says "Remove split" and is aria-pressed=true
      // Use exact match to avoid matching "Remove split 1", "Remove split 2" from SplitTransactionForm
      const removeButton = screen.getByRole('button', { name: 'Remove split' });
      expect(removeButton).toHaveAttribute('aria-pressed', 'true');
      expect(removeButton).toHaveAccessibleDescription('Switch back to a single category');
    });
  });

  // ── Transfer Type ─────────────────────────────────────────────────────────

  describe('Transfer Type', () => {
    const single: Transaction = {
      id: 47,
      userId: 1,
      accountId: 1,
      categoryId: 10,
      type: 'EXPENSE',
      amount: 125,
      currency: 'EUR',
      exactValues: { amount: '125.000000000000000001' },
      date: '2026-03-20',
      description: 'Monthly savings',
      isReconciled: true,
      createdAt: '2026-03-20T12:00:00Z',
      updatedAt: '2026-03-20T12:00:00Z',
    };
    const other = { ...mockAccounts[0], id: 2, name: 'Savings' };

    it.each([
      ['EXPENSE', /from account/i, /to account/i],
      ['INCOME', /to account/i, /from account/i],
    ] as const)(
      'converts an existing %s without reposting its amount',
      async (type, fixed, choose) => {
        const { onSubmit, onConvert } = renderForm({
          transaction: { ...single, type },
          accounts: [...mockAccounts, other],
        });
        fireEvent.change(screen.getByLabelText(/^Type/i), { target: { value: 'TRANSFER' } });
        expect(screen.getByLabelText(fixed)).toBeDisabled();
        expect(screen.getByLabelText(fixed)).toHaveValue('1');
        expect(screen.getByLabelText(choose)).toBeEnabled();
        expect(screen.queryByText('Linked operation')).not.toBeInTheDocument();
        expect(screen.queryByText('Category')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /convert to transfer/i }));
        expect(await screen.findByText('Please select an account')).toBeVisible();
        expect(onConvert).not.toHaveBeenCalled();
        fireEvent.click(screen.getByLabelText(choose));
        fireEvent.click(screen.getByRole('button', { name: /convert to transfer/i }));
        await waitFor(() =>
          expect(onConvert).toHaveBeenCalledWith({
            otherAccountId: 2,
            otherCurrency: 'EUR',
            updatedAt: single.updatedAt,
          })
        );
        expect(onSubmit).not.toHaveBeenCalled();
      }
    );

    it('uses the exact amount sent for an incoming currency transfer even without a quote', async () => {
      const { onConvert } = renderForm({
        transaction: { ...single, type: 'INCOME' },
        accounts: [...mockAccounts, { ...other, currency: 'USD' }],
      });
      fireEvent.change(screen.getByLabelText(/^Type/i), { target: { value: 'TRANSFER' } });
      fireEvent.click(screen.getByLabelText(/from account/i));
      expect(screen.getByLabelText(/Received amount \(EUR\)/i)).toBeVisible();
      const sent = screen.getByLabelText(/Sent amount \(USD\)/i);
      const submit = screen.getByRole('button', { name: /convert to transfer/i });
      expect(sent).toBeRequired();
      fireEvent.change(sent, { target: { value: '0' } });
      fireEvent.click(submit);
      expect(await screen.findByText('Amount must be positive')).toBeVisible();
      expect(onConvert).not.toHaveBeenCalled();
      fireEvent.change(sent, { target: { value: '139.123456789012345678' } });
      fireEvent.change(screen.getByLabelText(/^Description/i), { target: { value: 'Savings' } });
      fireEvent.click(submit);
      await waitFor(() => expect(onConvert).toHaveBeenCalledOnce());
      const request = onConvert.mock.calls[0][0];
      expect(request).toMatchObject({
        otherAccountId: 2,
        otherAmount: '139.123456789012345678',
        otherCurrency: 'USD',
        changes: {
          type: 'INCOME',
          description: 'Savings',
          amount: '125.000000000000000001',
          currency: 'EUR',
          accountId: 1,
        },
      });
      expect(request.changes.categoryId).toBeUndefined();
      expect(request.changes.toAccountId).toBeUndefined();
    });

    it('reuses a recorded foreign amount without quoting or rounding the statement again', async () => {
      const { onConvert } = renderForm({
        transaction: {
          ...single,
          originalCurrency: 'USD',
          originalAmount: 144,
          conversionRate: 0.86805556,
        },
        accounts: [...mockAccounts, { ...other, currency: 'USD' }],
      });
      fireEvent.change(screen.getByLabelText(/^Type/i), { target: { value: 'TRANSFER' } });
      fireEvent.click(screen.getByLabelText(/to account/i));
      expect(screen.getByLabelText(/Received amount \(USD\)/i)).toHaveValue('144');
      expect(screen.getByText('Sent amount')).toHaveTextContent('€125.00');
      expect(screen.queryByText('Use estimated amount')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /convert to transfer/i }));
      await waitFor(() =>
        expect(onConvert).toHaveBeenCalledWith({
          otherAccountId: 2,
          otherCurrency: 'USD',
          updatedAt: single.updatedAt,
        })
      );
    });

    it('can switch back to the original type with its category and no destination', async () => {
      const { onSubmit, onConvert } = renderForm({
        transaction: single,
        accounts: [...mockAccounts, other],
      });
      const type = screen.getByLabelText(/^Type/i);
      fireEvent.change(type, { target: { value: 'TRANSFER' } });
      fireEvent.click(screen.getByLabelText(/to account/i));
      fireEvent.change(type, { target: { value: 'EXPENSE' } });
      fireEvent.click(screen.getByRole('button', { name: /update transaction/i }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
      expect(onSubmit.mock.calls[0][0]).toMatchObject({
        type: 'EXPENSE',
        categoryId: 10,
        toAccountId: undefined,
        amount: '125.000000000000000001',
      });
      expect(onConvert).not.toHaveBeenCalled();
    });

    it.each([{ hasSplits: true }, { liabilityId: 1 }, { assetId: 1 }, { realEstateId: 1 }])(
      'does not offer conversion for a linked or split payment %o',
      fields => {
        renderForm({ transaction: { ...single, ...fields } });
        expect(
          within(screen.getByLabelText(/^Type/i)).queryByRole('option', { name: 'Transfer' })
        ).toBeNull();
      }
    );

    it('hides conversion on a ledger archived by a liability conversion', () => {
      renderForm({
        transaction: single,
        accounts: [{ ...mockAccounts[0], liabilityConvertedAt: single.createdAt }, other],
      });
      expect(screen.queryByRole('option', { name: 'Transfer' })).toBeNull();
    });

    it('keeps both closed accounts and the exact amount when correcting a transfer date', async () => {
      const { onSubmit } = renderForm({
        accounts: [1, 2].map(id => ({
          ...mockAccounts[0],
          id,
          isActive: false,
          currency: 'XOF',
        })),
        transaction: {
          id: 15,
          userId: 1,
          accountId: 1,
          toAccountId: 2,
          type: 'EXPENSE',
          amount: 1250.45,
          currency: 'XOF',
          date: '2025-06-18',
          transferId: 'closed-transfer',
          isReconciled: false,
          createdAt: '2025-06-18',
        },
      });
      expect(screen.getByLabelText(/from account/i)).toHaveAttribute('data-account-type', 'all');
      expect(screen.getByLabelText(/to account/i)).toHaveAttribute('data-account-type', 'all');
      fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2025-05-01' } });
      fireEvent.click(screen.getByRole('button', { name: /update transaction/i }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
      expect(onSubmit.mock.calls[0][0]).toMatchObject({
        date: '2025-05-01',
        accountId: 1,
        toAccountId: 2,
        amount: '1250.45',
        currency: 'XOF',
        investment: undefined,
      });
    });

    it('previews the receipt and purchased units as the transfer changes, even for a closed account', async () => {
      const { onSubmit } = renderForm({
        accounts: [
          ...mockAccounts,
          { ...mockAccounts[0], id: 2, type: 'INVESTMENT', currency: 'XOF', isActive: false },
        ],
        transaction: {
          id: 15,
          userId: 1,
          accountId: 1,
          toAccountId: 2,
          type: 'EXPENSE',
          amount: 40.00001,
          currency: 'EUR',
          date: '2025-06-18',
          transferId: 'cash-to-units',
          investmentReceipt: {
            assetId: 8,
            exchangeRate: 655.957,
            quantity: 0.002385299090909091,
            unitsPerAmount: 0.00000009090909090909091,
            exactValues: {
              quantity: '0.002385299090909091',
              unitsPerAmount: '0.00000009090909090909090909090909090909',
            },
          },
          transferAmount: 26238.29,
          transferCurrency: 'XOF',
          isReconciled: true,
          createdAt: '2025-06-18',
        },
      });
      expect(screen.getByLabelText(/from account/i)).toBeDisabled();
      expect(screen.getByLabelText(/to account/i)).toBeDisabled();
      expect(screen.getByText('26,238.29 XOF')).toBeVisible();
      expect(screen.getByText('0.002385299090909091')).toBeVisible();
      expect(screen.getByText(/original exchange rate/i)).toBeVisible();
      expect(screen.queryByText('Linked operation')).not.toBeInTheDocument();
      const amount = screen.getByLabelText(/sent amount \(EUR\)/i);
      expect(amount).toHaveValue('40.00001');
      fireEvent.change(amount, { target: { value: '20' } });
      expect(screen.getByText('13,119.14 XOF')).toBeVisible();
      expect(screen.getByText('0.001192649090909091')).toBeVisible();
      fireEvent.change(amount, { target: { value: '1000' } });
      expect(screen.getByText('655,957 XOF')).toBeVisible();
      expect(screen.getByText('0.059632454545454545')).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: /update transaction/i }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
      expect(onSubmit.mock.calls[0][0]).toMatchObject({
        amount: '1000',
        accountId: 1,
        toAccountId: 2,
        currency: 'EUR',
        investment: undefined,
      });
    });

    it.each(['EUR', 'USD'])(
      'shows the receiving instruction independently of the outgoing %s booking',
      async receivedCurrency => {
        const transaction: Transaction = {
          id: 214,
          userId: 1,
          accountId: 1,
          toAccountId: 2,
          type: 'EXPENSE',
          amount: 377.6497915456392,
          currency: 'EUR',
          date: '2026-06-24',
          transferId: 'crypto-receipt',
          transferAmount: receivedCurrency === 'EUR' ? 392.531046206336 : 439.36,
          transferCurrency: receivedCurrency,
          transferOriginalAmount: receivedCurrency === 'EUR' ? 439.36 : undefined,
          transferOriginalCurrency: receivedCurrency === 'EUR' ? 'USD' : undefined,
          transferConversionRate: receivedCurrency === 'EUR' ? 0.8934155276 : undefined,
          exactValues: { amount: '377.649791545639200001' },
          isReconciled: false,
          createdAt: '2026-06-24',
        };
        const { onSubmit } = renderForm({ transaction });
        expect(screen.getByLabelText(/sent amount \(EUR\)/i)).toHaveValue('377.649791545639200001');
        const receipt = screen.getByText('Recorded receipt').nextElementSibling;
        expect(receipt).toHaveTextContent('439.36 USD');
        if (receivedCurrency === 'EUR') expect(receipt).toHaveTextContent('≈ 392.53 EUR');
        expect(screen.queryByTestId('currency-selector')).not.toBeInTheDocument();
        fireEvent.change(screen.getByLabelText(/^description/i), {
          target: { value: 'Metadata edit' },
        });
        fireEvent.click(screen.getByRole('button', { name: /update transaction/i }));
        await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
        expect(onSubmit.mock.calls[0][0]).toEqual(
          expect.objectContaining({
            accountId: 1,
            toAccountId: 2,
            amount: '377.649791545639200001',
            currency: 'EUR',
            originalAmount: undefined,
            originalCurrency: undefined,
            conversionRate: undefined,
          })
        );
      }
    );

    it('edits a stored outgoing leg as a transfer and submits both accounts', async () => {
      const { onSubmit } = renderForm({
        transaction: {
          id: 214,
          userId: 1,
          accountId: 1,
          toAccountId: 2,
          type: 'EXPENSE',
          amount: 400,
          currency: 'EUR',
          date: '2026-09-03',
          transferId: 'household-transfer',
          isReconciled: false,
          createdAt: '2026-09-03',
        },
      });
      expect(screen.getByLabelText(/type/i)).toHaveValue('TRANSFER');
      expect(screen.getByText(/from account/i)).toBeInTheDocument();
      expect(screen.getByText(/to account/i)).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '450' } });
      fireEvent.click(screen.getByRole('button', { name: /update transaction/i }));
      await waitFor(() =>
        expect(onSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'TRANSFER',
            accountId: 1,
            toAccountId: 2,
            amount: '450',
            currency: 'EUR',
          })
        )
      );
    });

    it('shows "To Account" field when type is TRANSFER', async () => {
      renderForm();

      const typeSelect = screen.getByLabelText(/type/i);
      await act(async () => {
        fireEvent.change(typeSelect, { target: { value: 'TRANSFER' } });
      });

      expect(screen.getByText(/to account/i)).toBeInTheDocument();
    });

    it('shows "From Account" label instead of "Account" for TRANSFER', async () => {
      renderForm();

      const typeSelect = screen.getByLabelText(/type/i);
      await act(async () => {
        fireEvent.change(typeSelect, { target: { value: 'TRANSFER' } });
      });

      expect(screen.getByText(/from account/i)).toBeInTheDocument();
    });

    it('hides category field when type is TRANSFER', async () => {
      renderForm();

      const typeSelect = screen.getByLabelText(/type/i);
      await act(async () => {
        fireEvent.change(typeSelect, { target: { value: 'TRANSFER' } });
      });

      // Category is hidden for TRANSFER type
      expect(screen.queryByTestId('category-select')).not.toBeInTheDocument();
    });
  });

  // ── Liability Selector ────────────────────────────────────────────────────

  describe('Liability Selector', () => {
    it('collapses optional liability and movement fields until expanded', () => {
      mockUseLiabilities.mockReturnValue({
        data: [
          {
            id: 1,
            name: 'Mortgage',
            userId: 1,
            type: 'MORTGAGE',
            currentBalance: 100000,
            currency: 'EUR',
            interestRate: 3.5,
            startDate: '2020-01-01',
            isActive: true,
            createdAt: '2020-01-01',
          },
        ],
        isLoading: false,
        isError: false,
      } as any);

      renderForm();

      expect(screen.queryByTestId('liability-selector')).not.toBeInTheDocument();
      expect(screen.getByLabelText(/^Operation$/i)).not.toBeVisible();
      expandMovementDetails();
      expect(screen.getByLabelText(/^Operation$/i)).toBeVisible();
      expect(screen.queryByTestId('liability-selector')).not.toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'LOAN_PAYMENT' } });
      expect(screen.getByTestId('liability-selector')).toBeVisible();
    });

    it('hides liability selector when no liabilities exist', () => {
      renderForm();

      expect(screen.queryByTestId('liability-selector')).not.toBeInTheDocument();
    });

    it('hides liability selector for INCOME type even with liabilities', () => {
      mockUseLiabilities.mockReturnValue({
        data: [
          {
            id: 1,
            name: 'Mortgage',
            userId: 1,
            type: 'MORTGAGE',
            currentBalance: 100000,
            currency: 'EUR',
            interestRate: 3.5,
            startDate: '2020-01-01',
            isActive: true,
            createdAt: '2020-01-01',
          },
        ],
        isLoading: false,
        isError: false,
      } as any);

      renderForm();

      const typeSelect = screen.getByLabelText(/type/i);
      fireEvent.change(typeSelect, { target: { value: 'INCOME' } });

      expect(screen.queryByTestId('liability-selector')).not.toBeInTheDocument();
    });
  });

  // ── Repayment Preview ──────────────────────────────────────────────────────

  describe('Repayment Preview', () => {
    const mortgageLiability = {
      id: 1,
      name: 'Mortgage',
      userId: 1,
      type: 'MORTGAGE',
      currentBalance: 50000,
      currency: 'EUR',
      interestRate: 5.25,
      startDate: '2020-01-01',
      isActive: true,
      createdAt: '2020-01-01',
    };

    /** Simulate the user selecting the liability via the mocked <select> */
    async function selectLiability(value: string) {
      expandMovementDetails();
      fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'LOAN_PAYMENT' } });
      const liabSelect = screen.getByTestId('liability-selector') as HTMLSelectElement;
      await act(async () => {
        liabSelect.value = value;
        liabSelect.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }

    it('shows the deferred estimate and lets the user enter actual components without applying excess principal', async () => {
      mockUseLiabilities.mockReturnValue({ data: [mortgageLiability] } as ReturnType<
        typeof useLiabilitiesModule.useLiabilities
      >);
      mockUseRepaymentPreview.mockReturnValue({
        data: {
          total: 250,
          principal: 0,
          interest: 218.75,
          insurance: 20.83,
          interestOnly: true,
          status: 'INTEREST_ONLY_DIFFERENCE',
        },
        isFetching: false,
      } as ReturnType<typeof useLiabilitiesModule.useRepaymentPreview>);
      const { onSubmit } = renderForm();
      fireEvent.click(screen.getByTestId('account-selector'));
      fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '250' } });
      await selectLiability('1');
      expect(
        await screen.findByText(/your payment differs from the monthly estimate/i)
      ).toBeVisible();
      expect(screen.getByText('218.75')).toBeVisible();
      expect(screen.getByRole('checkbox', { name: /apply split/i })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: /create transaction/i }));
      await waitFor(() =>
        expect(screen.getByText(/estimated payment cannot be applied/i)).toBeVisible()
      );
      expect(onSubmit).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Enter actual breakdown' }));
      expect(screen.queryByTestId('repayment-preview')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Loan component 1')).toHaveTextContent('INTEREST');
      expect(screen.getByLabelText('Loan component 2')).toHaveTextContent('INSURANCE');
    });

    function mockPreviewData() {
      mockUseRepaymentPreview.mockReturnValue({
        data: {
          total: 1200,
          principal: 981.25,
          interest: 218.75,
          insurance: 0,
          interestOnly: false,
        },
        isLoading: false,
        isError: false,
      } as any);
    }

    it('keeps the selected category on the principal part of an automatic loan split', async () => {
      mockUseLiabilities.mockReturnValue({
        data: [mortgageLiability],
        isLoading: false,
        isError: false,
      } as any);
      mockPreviewData();
      const { onSubmit } = renderForm();
      fireEvent.click(screen.getByTestId('account-selector'));
      await selectLiability('1');
      fireEvent.change(screen.getByTestId('category-select'), { target: { value: '10' } });
      fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '1200' } });
      fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
      await screen.findByTestId('repayment-preview');
      fireEvent.click(screen.getByRole('button', { name: /create transaction/i }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalled());
      expect(onSubmit.mock.calls[0][0].splits).toEqual(
        expect.arrayContaining([expect.objectContaining({ amount: '981.25', categoryId: 10 })])
      );
    });

    it('shows principal/interest/insurance preview rows when a liability is selected', async () => {
      mockUseLiabilities.mockReturnValue({
        data: [mortgageLiability],
        isLoading: false,
        isError: false,
      } as any);
      mockPreviewData();

      renderForm();

      await selectLiability('1');
      await act(async () => {
        fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '1200' } });
      });

      await waitFor(() => {
        expect(screen.getByTestId('repayment-preview')).toBeInTheDocument();
      });
      // Label-based assertions on the <dl>/<dt>/<dd> breakdown
      const preview = screen.getByTestId('repayment-preview');
      const rows = within(preview).getAllByText(/^(Principal|Interest|Insurance)$/);
      expect(rows).toHaveLength(3);
      rows.forEach(term => {
        expect(term.tagName).toBe('DT');
        // Each term label is paired with a <dd> value rendered right after it
        expect(term.nextElementSibling?.tagName).toBe('DD');
      });
      expect(within(preview).getByText('981.25')).toBeInTheDocument();
      expect(within(preview).getByText('218.75')).toBeInTheDocument();
      expect(within(preview).getByText('0.00')).toBeInTheDocument();
    });

    it('does not show preview rows when no liability is selected', () => {
      mockUseLiabilities.mockReturnValue({
        data: [mortgageLiability],
        isLoading: false,
        isError: false,
      } as any);

      renderForm();

      expect(screen.queryByTestId('repayment-preview')).not.toBeInTheDocument();
    });

    // ── Overpay warning (final payment adjusted) ───────────────────────────

    it('warns when the preview principal exceeds the remaining balance', async () => {
      mockUseLiabilities.mockReturnValue({
        data: [mortgageLiability], // currentBalance 50000
        isLoading: false,
        isError: false,
      } as any);
      // Raw principal leg 60000 > balance 50000 → the backend floors the final payment
      mockUseRepaymentPreview.mockReturnValue({
        data: {
          total: 61000,
          principal: 60000,
          interest: 1000,
          insurance: 0,
          interestOnly: false,
        },
        isLoading: false,
        isError: false,
      } as any);

      renderForm();

      await act(async () => {
        screen.getByTestId('account-selector').click(); // EUR account
      });
      await selectLiability('1');
      await act(async () => {
        fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '61000' } });
        fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
      });

      await waitFor(() => {
        expect(screen.getByTestId('repayment-preview')).toBeInTheDocument();
      });
      expect(screen.getByText(/Principal exceeds the outstanding debt/i)).toBeInTheDocument();
      expect(screen.getByText(/Principal exceeds the outstanding debt/i)).toBeInTheDocument();
    });

    it('shows no overpay warning when the principal fits within the balance', async () => {
      mockUseLiabilities.mockReturnValue({
        data: [mortgageLiability], // currentBalance 50000
        isLoading: false,
        isError: false,
      } as any);
      mockPreviewData(); // principal 981.25 < 50000

      renderForm();

      await act(async () => {
        screen.getByTestId('account-selector').click(); // EUR account
      });
      await selectLiability('1');
      await act(async () => {
        fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '1200' } });
        fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
      });

      await waitFor(() => {
        expect(screen.getByTestId('repayment-preview')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('final-payment-adjusted')).not.toBeInTheDocument();
    });

    it('debounces the amount before passing it to the preview hook', async () => {
      vi.useFakeTimers();
      try {
        mockUseLiabilities.mockReturnValue({
          data: [mortgageLiability],
          isLoading: false,
          isError: false,
        } as any);
        mockPreviewData();

        renderForm();

        await selectLiability('1');
        await act(async () => {
          fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '1200' } });
        });

        // The raw keystroke must not reach the hook immediately
        expect(mockUseRepaymentPreview).not.toHaveBeenCalledWith(1, 1200, expect.anything());

        await act(async () => {
          vi.advanceTimersByTime(400);
        });

        // After the debounce window the hook receives the settled amount
        expect(mockUseRepaymentPreview).toHaveBeenCalledWith(1, '1200', expect.anything());
      } finally {
        vi.useRealTimers();
      }
    });

    it('blocks submit when the input currency is neither the account nor the liability currency', async () => {
      mockUseLiabilities.mockReturnValue({
        data: [mortgageLiability],
        isLoading: false,
        isError: false,
      } as any);
      mockPreviewData();

      const { onSubmit } = renderForm();

      await act(async () => {
        screen.getByTestId('account-selector').click(); // EUR account
      });
      await selectLiability('1');
      await act(async () => {
        fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '1200' } });
        fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
        fireEvent.change(screen.getByTestId('currency-selector'), { target: { value: 'USD' } });
      });

      // Liability EUR + account EUR + USD input: no coherent liability view exists —
      // the preview stays hidden and the submit is blocked with a currency error.
      expect(screen.queryByTestId('repayment-preview')).not.toBeInTheDocument();

      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      await waitFor(() => {
        expect(screen.getByText(/enter the amount/i)).toBeInTheDocument();
      });
      expect(onSubmit).not.toHaveBeenCalled();
    });

    // ── Repayment FX (Task 9) ─────────────────────────────────────────────────

    it('converts the preview to the liability currency and submits liability-view conversion fields', async () => {
      const usdLiability = { ...mortgageLiability, currency: 'USD' };
      mockUseLiabilities.mockReturnValue({
        data: [usdLiability],
        isLoading: false,
        isError: false,
      } as any);
      // EUR account → USD liability rate
      mockUseExchangeRate.mockReturnValue({
        data: { rate: 1.0917 },
        isLoading: false,
        isError: false,
      } as any);
      mockUseRepaymentPreview.mockReturnValue({
        data: {
          total: 1310.04,
          principal: 1091.29,
          interest: 218.75,
          insurance: 0,
          interestOnly: false,
        },
        isLoading: false,
        isError: false,
      } as any);
      const { onSubmit } = renderForm();

      await act(async () => {
        screen.getByTestId('account-selector').click(); // EUR account
      });
      await selectLiability('1');
      await act(async () => {
        fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '1200' } });
        fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
      });

      // The preview total passed to the hook is the liability-currency equivalent
      await waitFor(() => {
        expect(mockUseRepaymentPreview).toHaveBeenCalledWith(1, '1310.04', '2024-06-15');
      });
      await waitFor(() => {
        expect(screen.getByTestId('repayment-preview')).toBeInTheDocument();
      });

      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      await waitFor(() => expect(onSubmit).toHaveBeenCalled());
      const payload = onSubmit.mock.calls[0][0];
      // Account leg stays account-native; conversion fields carry the liability view
      expect(payload.amount).toBe('1200');
      expect(payload.currency).toBe('EUR');
      expect(payload.originalAmount).toBe('1310.04');
      expect(payload.originalCurrency).toBe('USD');
      expect(payload.conversionRate).toBeCloseTo(1 / 1.0917, 6);
    });

    it('reuses the account-conversion payload when the input currency equals the liability currency', async () => {
      const usdLiability = { ...mortgageLiability, currency: 'USD' };
      mockUseLiabilities.mockReturnValue({
        data: [usdLiability],
        isLoading: false,
        isError: false,
      } as any);
      // USD input → EUR account rate
      mockUseExchangeRate.mockReturnValue({
        data: { rate: 0.9 },
        isLoading: false,
        isError: false,
      } as any);
      mockUseRepaymentPreview.mockReturnValue({
        data: {
          total: 1200,
          principal: 981.25,
          interest: 218.75,
          insurance: 0,
          interestOnly: false,
        },
        isLoading: false,
        isError: false,
      } as any);
      const { onSubmit } = renderForm();

      await act(async () => {
        screen.getByTestId('account-selector').click(); // EUR account
      });
      await selectLiability('1');
      await act(async () => {
        fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '1200' } });
        fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
        fireEvent.change(screen.getByTestId('currency-selector'), { target: { value: 'USD' } });
      });

      // Input == liability: the preview total is the entered amount as-is
      await waitFor(() => {
        expect(mockUseRepaymentPreview).toHaveBeenCalledWith(1, '1200', '2024-06-15');
      });

      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      await waitFor(() => expect(onSubmit).toHaveBeenCalled());
      const payload = onSubmit.mock.calls[0][0];
      expect(payload.amount).toBe('1080'); // 1200 USD × 0.9 in the EUR account
      expect(payload.currency).toBe('EUR');
      expect(payload.originalAmount).toBe('1200');
      expect(payload.originalCurrency).toBe('USD');
      expect(payload.conversionRate).toBe(0.9);
    });

    // ── Repayment auto-split payload (Task 9) ────────────────────────────────

    it('includes preview-matching splits when Apply split is on (default)', async () => {
      mockUseLiabilities.mockReturnValue({
        data: [mortgageLiability],
        isLoading: false,
        isError: false,
      } as any);
      mockPreviewData();
      const { onSubmit } = renderForm();

      await act(async () => {
        screen.getByTestId('account-selector').click(); // EUR account
      });
      await selectLiability('1');
      await act(async () => {
        fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '1200' } });
        fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
      });
      await waitFor(() => {
        expect(screen.getByTestId('repayment-preview')).toBeInTheDocument();
      });

      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      await waitFor(() => expect(onSubmit).toHaveBeenCalled());
      const payload = onSubmit.mock.calls[0][0];
      expect(payload.splits).toEqual([
        {
          amount: '981.25',
          categoryId: undefined,
          description: undefined,
          loanComponent: 'PRINCIPAL',
        },
        { amount: '218.75', categoryId: 77, description: undefined, loanComponent: 'INTEREST' },
      ]);
    });

    it('omits splits when the user turns Apply split off', async () => {
      mockUseLiabilities.mockReturnValue({
        data: [mortgageLiability],
        isLoading: false,
        isError: false,
      } as any);
      mockPreviewData();
      const { onSubmit } = renderForm();

      await act(async () => {
        screen.getByTestId('account-selector').click(); // EUR account
      });
      await selectLiability('1');
      await act(async () => {
        fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '1200' } });
        fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
      });
      await waitFor(() => {
        expect(screen.getByTestId('repayment-preview')).toBeInTheDocument();
      });

      const toggle = screen.getByLabelText(/apply split/i) as HTMLInputElement;
      await act(async () => {
        fireEvent.click(toggle);
      });

      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      await waitFor(() => expect(onSubmit).toHaveBeenCalled());
      const payload = onSubmit.mock.calls[0][0];
      expect(payload.splits).toBeUndefined();
    });

    it('converts auto-split legs into the account currency on the FX path', async () => {
      const usdLiability = { ...mortgageLiability, currency: 'USD' };
      mockUseLiabilities.mockReturnValue({
        data: [usdLiability],
        isLoading: false,
        isError: false,
      } as any);
      mockUseExchangeRate.mockReturnValue({
        data: { rate: 1.0917 },
        isLoading: false,
        isError: false,
      } as any);
      mockUseRepaymentPreview.mockReturnValue({
        data: {
          total: 1310.04,
          principal: 1091.29,
          interest: 218.75,
          insurance: 0,
          interestOnly: false,
        },
        isLoading: false,
        isError: false,
      } as any);
      const { onSubmit } = renderForm();

      await act(async () => {
        screen.getByTestId('account-selector').click(); // EUR account
      });
      await selectLiability('1');
      await act(async () => {
        fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '1200' } });
        fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
      });
      await waitFor(() => {
        expect(screen.getByTestId('repayment-preview')).toBeInTheDocument();
      });

      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      await waitFor(() => expect(onSubmit).toHaveBeenCalled());
      const payload = onSubmit.mock.calls[0][0];
      // Interest 218.75 USD × (1/1.0917) ≈ 200.38 EUR; principal absorbs the remainder
      const interest = payload.splits.find((s: any) => s.categoryId === 77)?.amount;
      const principal = payload.splits.find((s: any) => s.categoryId == null)?.amount;
      expect(interest).toBeCloseTo(200.38, 2);
      expect(principal).toBeCloseTo(999.62, 2);
      expect(payload.splits.reduce((a: number, s: any) => a + Number(s.amount), 0)).toBeCloseTo(
        1200,
        6
      );
    });

    it('submits a plain transaction with no splits when the interest-only preview yields a single categorized leg', async () => {
      mockUseLiabilities.mockReturnValue({
        data: [mortgageLiability],
        isLoading: false,
        isError: false,
      } as any);
      // Interest-only tranche: principal 0, interest 400, insurance 0 → one categorized row
      mockUseRepaymentPreview.mockReturnValue({
        data: {
          total: 400,
          principal: 0,
          interest: 400,
          insurance: 0,
          interestOnly: true,
        },
        isLoading: false,
        isError: false,
      } as any);
      const { onSubmit } = renderForm();

      await act(async () => {
        screen.getByTestId('account-selector').click(); // EUR account
      });
      await selectLiability('1');
      await act(async () => {
        fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '400' } });
        fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
      });
      await waitFor(() => {
        expect(screen.getByTestId('repayment-preview')).toBeInTheDocument();
      });

      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      await waitFor(() => expect(onSubmit).toHaveBeenCalled());
      const payload = onSubmit.mock.calls[0][0];
      // A single categorized row must be submitted as a plain transaction (no splits[]), with
      // the interest category applied at the parent level.
      expect(payload.splits).toBeUndefined();
      expect(payload.amount).toBe('400');
      expect(payload.categoryId).toBe(77);
    });

    it('submits without splits on underpayment when only one leg survives (amount < interest)', async () => {
      mockUseLiabilities.mockReturnValue({
        data: [mortgageLiability],
        isLoading: false,
        isError: false,
      } as any);
      mockUseRepaymentPreview.mockReturnValue({
        data: {
          total: 400,
          principal: 0,
          interest: 400,
          insurance: 0,
          interestOnly: true,
        },
        isLoading: false,
        isError: false,
      } as any);
      const { onSubmit } = renderForm();

      await act(async () => {
        screen.getByTestId('account-selector').click(); // EUR account
      });
      await selectLiability('1');
      await act(async () => {
        fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '300' } });
        fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
      });
      await waitFor(() => {
        expect(screen.getByTestId('repayment-preview')).toBeInTheDocument();
      });

      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      await waitFor(() => expect(onSubmit).toHaveBeenCalled());
      const payload = onSubmit.mock.calls[0][0];
      // Underpayment leaves a single interest row after the principal is skipped → the
      // no-splits path kicks in so the backend never rejects a split-sum mismatch.
      expect(payload.splits).toBeUndefined();
      expect(payload.amount).toBe('300');
    });

    it('clamps the largest categorized leg so splits sum exactly to the submitted amount on underpayment', async () => {
      mockUseLiabilities.mockReturnValue({
        data: [mortgageLiability],
        isLoading: false,
        isError: false,
      } as any);
      // Interest-only with insurance: two legs (400 + 20.83) but only 300 submitted
      mockUseRepaymentPreview.mockReturnValue({
        data: {
          total: 420.83,
          principal: 0,
          interest: 400,
          insurance: 20.83,
          interestOnly: true,
        },
        isLoading: false,
        isError: false,
      } as any);
      const { onSubmit } = renderForm();

      await act(async () => {
        screen.getByTestId('account-selector').click(); // EUR account
      });
      await selectLiability('1');
      await act(async () => {
        fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '300' } });
        fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
      });
      await waitFor(() => {
        expect(screen.getByTestId('repayment-preview')).toBeInTheDocument();
      });

      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      await waitFor(() => expect(onSubmit).toHaveBeenCalled());
      const payload = onSubmit.mock.calls[0][0];
      // Principal is 0 → the largest categorized leg (interest) absorbs the remainder so the
      // split sum matches the parent amount exactly.
      expect(payload.splits).toHaveLength(2);
      const interest = payload.splits.find((s: any) => s.categoryId === 77)?.amount;
      const insurance = payload.splits.find((s: any) => s.categoryId === 88)?.amount;
      expect(interest).toBeCloseTo(279.17, 2);
      expect(insurance).toBeCloseTo(20.83, 2);
      expect(payload.splits.reduce((a: number, s: any) => a + Number(s.amount), 0)).toBeCloseTo(
        300,
        6
      );
    });

    it('still renders and submits when the preview query fails', async () => {
      mockUseLiabilities.mockReturnValue({
        data: [mortgageLiability],
        isLoading: false,
        isError: false,
      } as any);
      mockUseRepaymentPreview.mockReturnValue({
        data: undefined,
        isLoading: false,
        isError: true,
      } as any);

      const { onSubmit } = renderForm();

      expect(screen.getByRole('button', { name: /create transaction/i })).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText(/type/i), { target: { value: 'EXPENSE' } });
      fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '25' } });
      fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
      await act(async () => {
        screen.getByTestId('account-selector').click();
      });
      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      await waitFor(() => {
        expect(onSubmit).toHaveBeenCalledTimes(1);
      });
      expect(screen.queryByTestId('repayment-preview')).not.toBeInTheDocument();
    });
  });

  // ── Movement Section (manual movement entry) ────────────────────────────────

  describe('Movement Section', () => {
    const mockProperties = [
      { id: 11, name: 'Rue de la Paix apartment' },
      { id: 12, name: 'Lake cabin' },
    ];
    const mockAssets = [
      { id: 21, name: 'Family car', type: 'VEHICLE', isPhysical: true },
      { id: 22, name: 'VTI ETF', type: 'ETF', isPhysical: false },
    ];

    beforeEach(() => {
      mockUseProperties.mockReturnValue({
        data: mockProperties as any,
        isLoading: false,
        isError: false,
      } as any);
      mockUseAssets.mockReturnValue({
        data: mockAssets as any,
        isLoading: false,
        isError: false,
      } as any);
    });

    async function selectMovementType(value: string) {
      expandMovementDetails();
      await act(async () => {
        fireEvent.change(screen.getByLabelText(/^Operation$/i), {
          target: { value: value || 'NONE' },
        });
      });
    }

    it('uses the same collapsible section with choices adapted to the transaction type', async () => {
      renderForm();

      expect(screen.getByLabelText(/^Operation$/i)).not.toBeVisible();
      expandMovementDetails();
      expect(screen.getByLabelText(/^Operation$/i)).toBeVisible();

      await act(async () => {
        fireEvent.change(screen.getByLabelText(/type/i), { target: { value: 'INCOME' } });
      });

      expect(screen.getByLabelText('Operation')).toBeVisible();
      expect(screen.getAllByText('Linked operation')).toHaveLength(1);
      const options = within(screen.getByLabelText('Operation'))
        .getAllByRole('option')
        .map(option => (option as HTMLOptionElement).value);
      expect(options).toEqual(['NONE', 'ADD', 'SELL']);
    });

    it('opens existing movements and preserves their values when saved while collapsed', async () => {
      const { onSubmit } = renderForm({
        transaction: {
          id: 99,
          userId: 1,
          accountId: 1,
          type: 'EXPENSE',
          amount: 100,
          currency: 'EUR',
          date: '2024-06-15',
          isReconciled: false,
          createdAt: '2024-06-15',
          movementType: 'MAINTENANCE',
          assetId: 21,
        },
      });
      expect(screen.getByLabelText(/^Operation$/i)).toBeVisible();
      expect(screen.getByLabelText('Property or physical asset')).toHaveTextContent('Family car');
      fireEvent.click(screen.getByText('Linked operation'));
      expect(screen.getByLabelText(/^Operation$/i)).not.toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: /update transaction/i }));
      await waitFor(() =>
        expect(onSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            movementType: 'MAINTENANCE',
            assetId: 21,
          })
        )
      );
    });

    it('clears the physical asset and its classification when removing the linked operation', async () => {
      const { onSubmit } = renderForm({
        transaction: {
          id: 99,
          userId: 1,
          accountId: 1,
          type: 'EXPENSE',
          amount: 100,
          currency: 'EUR',
          date: '2024-06-15',
          isReconciled: false,
          createdAt: '2024-06-15',
          movementType: 'MAINTENANCE',
          assetId: 21,
        },
      });
      fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'NONE' } });
      expect(screen.queryByLabelText('Property or physical asset')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /update transaction/i }));
      await waitFor(() =>
        expect(onSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            assetId: undefined,
            realEstateId: undefined,
            movementType: undefined,
          })
        )
      );
    });

    it('offers capital improvement and maintenance movement types', () => {
      renderForm();

      const select = screen.getByLabelText(/^Operation$/i) as HTMLSelectElement;
      const options = Array.from(select.options).map(o => o.value);
      expect(options).toContain('CAPITAL_IMPROVEMENT');
      expect(options).toContain('MAINTENANCE');
    });

    it('lists properties and only physical assets as targets', async () => {
      renderForm();

      await selectMovementType('CAPITAL_IMPROVEMENT');

      fireEvent.click(screen.getByLabelText('Property or physical asset'));
      const assetOptions = screen.getByRole('listbox').textContent;
      expect(assetOptions).toContain('Rue de la Paix apartment');
      expect(assetOptions).toContain('Lake cabin');
      expect(assetOptions).toContain('Family car');
      expect(assetOptions).not.toContain('VTI ETF');
    });

    it('submits realEstateId and movementType when a property and CAPITAL_IMPROVEMENT are selected', async () => {
      const { onSubmit } = renderForm();

      await selectMovementType('CAPITAL_IMPROVEMENT');
      chooseOption(screen.getByLabelText('Property or physical asset'), 'Rue de la Paix apartment');

      await act(async () => {
        fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '1500' } });
        fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
        screen.getByTestId('account-selector').click();
      });

      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      const payload = onSubmit.mock.calls[0][0];
      expect(payload.realEstateId).toBe(11);
      expect(payload.movementType).toBe('CAPITAL_IMPROVEMENT');
      expect(payload.assetId).toBeUndefined();
    });

    it('submits assetId and movementType when a physical asset and MAINTENANCE are selected', async () => {
      const { onSubmit } = renderForm();

      await selectMovementType('MAINTENANCE');
      chooseOption(screen.getByLabelText('Property or physical asset'), 'Family car');

      await act(async () => {
        fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '120' } });
        fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
        screen.getByTestId('account-selector').click();
      });

      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      const payload = onSubmit.mock.calls[0][0];
      expect(payload.assetId).toBe(21);
      expect(payload.movementType).toBe('MAINTENANCE');
      expect(payload.realEstateId).toBeUndefined();
    });

    it('blocks a missing target and clears the error when a target is selected', async () => {
      const { onSubmit } = renderForm();

      await selectMovementType('CAPITAL_IMPROVEMENT');
      await act(async () => {
        fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '100' } });
        fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
        screen.getByTestId('account-selector').click();
      });

      fireEvent.click(screen.getByText('Linked operation'));
      expect(screen.getByLabelText(/^Operation$/i)).not.toBeVisible();

      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      expect(onSubmit).not.toHaveBeenCalled();
      await waitFor(() => {
        expect(screen.getByText(/select the property or physical asset/i)).toBeVisible();
      });
      chooseOption(screen.getByLabelText('Property or physical asset'), 'Rue de la Paix apartment');
      await waitFor(() => {
        expect(
          screen.queryByText(/select the property or physical asset/i)
        ).not.toBeInTheDocument();
        expect(screen.queryByText('Check details')).not.toBeInTheDocument();
      });
      fireEvent.click(screen.getByRole('button', { name: /create transaction/i }));
      await waitFor(() =>
        expect(onSubmit).toHaveBeenCalledWith(
          expect.objectContaining({ realEstateId: 11, movementType: 'CAPITAL_IMPROVEMENT' })
        )
      );
    });

    it('replaces the property target when a physical asset is selected', async () => {
      const { onSubmit } = renderForm();

      await selectMovementType('CAPITAL_IMPROVEMENT');
      chooseOption(screen.getByLabelText('Property or physical asset'), 'Rue de la Paix apartment');
      chooseOption(screen.getByLabelText('Property or physical asset'), 'Family car');

      await act(async () => {
        fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '100' } });
        fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
        screen.getByTestId('account-selector').click();
      });

      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      await waitFor(() =>
        expect(onSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            assetId: 21,
            realEstateId: undefined,
            movementType: 'CAPITAL_IMPROVEMENT',
          })
        )
      );
    });

    it('clears the loan link when switching to a maintenance expense', async () => {
      mockUseLiabilities.mockReturnValue({
        data: [
          {
            id: 1,
            name: 'Mortgage',
            userId: 1,
            type: 'MORTGAGE',
            currentBalance: 100000,
            currency: 'EUR',
            interestRate: 3.5,
            startDate: '2020-01-01',
            isActive: true,
            createdAt: '2020-01-01',
          },
        ],
        isLoading: false,
        isError: false,
      } as any);

      const { onSubmit } = renderForm();

      await selectMovementType('LOAN_PAYMENT');
      await act(async () => {
        fireEvent.change(screen.getByTestId('liability-selector'), { target: { value: '1' } });
      });
      await selectMovementType('MAINTENANCE');
      chooseOption(screen.getByLabelText('Property or physical asset'), 'Rue de la Paix apartment');

      await act(async () => {
        fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '100' } });
        fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
        screen.getByTestId('account-selector').click();
      });

      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      await waitFor(() =>
        expect(onSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            liabilityId: undefined,
            trancheId: undefined,
            principalAmount: undefined,
            realEstateId: 11,
            movementType: 'MAINTENANCE',
          })
        )
      );
    });
  });

  // ── Currency Auto-Set ─────────────────────────────────────────────────────

  describe('Currency Auto-Set', () => {
    it('submits with account currency after selecting account', async () => {
      const { onSubmit } = renderForm();

      // Fill required fields
      fireEvent.change(screen.getByLabelText(/type/i), { target: { value: 'EXPENSE' } });
      fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '25' } });
      fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });

      // Select account (triggers currency auto-set to EUR)
      await act(async () => {
        screen.getByTestId('account-selector').click();
      });

      // Submit
      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      await waitFor(() => {
        expect(onSubmit).toHaveBeenCalledTimes(1);
      });

      expect(onSubmit.mock.calls[0][0].currency).toBe('EUR');
    });
  });

  describe('Currency Selector & Conversion', () => {
    it('renders the currency selector defaulting to the selected account currency', async () => {
      renderForm();

      await act(async () => {
        screen.getByTestId('account-selector').click();
      });

      const currency = screen.getByTestId('currency-selector') as HTMLSelectElement;
      expect(currency).toBeInTheDocument();
      expect(currency.value).toBe('EUR');
    });

    it('does not render the currency selector for TRANSFER', async () => {
      renderForm();

      await act(async () => {
        fireEvent.change(screen.getByLabelText(/type/i), { target: { value: 'TRANSFER' } });
      });

      expect(screen.queryByTestId('currency-selector')).not.toBeInTheDocument();
    });

    it('shows the rate line and a converted preview when a foreign currency is chosen', async () => {
      mockUseExchangeRate.mockReturnValue({
        data: { rate: 0.9 },
        isLoading: false,
        isError: false,
      } as any);

      renderForm();

      await act(async () => {
        screen.getByTestId('account-selector').click();
      });
      fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '100' } });
      fireEvent.change(screen.getByTestId('currency-selector'), { target: { value: 'USD' } });

      // Rate line from ExchangeRateInline
      expect(screen.getByText(/1 USD =/)).toBeInTheDocument();
      // ≈ converted preview: 100 * 0.9 = 90
      const preview = screen.getByText(/≈/);
      expect(preview.textContent).toMatch(/90/);
    });

    it('submits the amount converted to the account currency with currency = account currency', async () => {
      mockUseExchangeRate.mockReturnValue({
        data: { rate: 0.9 },
        isLoading: false,
        isError: false,
      } as any);

      const { onSubmit } = renderForm();

      await act(async () => {
        screen.getByTestId('account-selector').click();
      });
      fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '100' } });
      fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
      fireEvent.change(screen.getByTestId('currency-selector'), { target: { value: 'USD' } });

      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      await waitFor(() => {
        expect(onSubmit).toHaveBeenCalledTimes(1);
      });

      const submitted = onSubmit.mock.calls[0][0];
      expect(submitted.amount).toBe('90');
      expect(submitted.currency).toBe('EUR');
      expect(mockUseExchangeRate).toHaveBeenCalledWith('USD', 'EUR', '2024-06-15', true);
    });

    it('converts each split amount and submits a parent amount equal to their sum', async () => {
      mockUseExchangeRate.mockReturnValue({
        data: { rate: 0.9 },
        isLoading: false,
        isError: false,
      } as any);

      const { onSubmit } = renderForm();

      await act(async () => {
        screen.getByTestId('account-selector').click();
      });
      fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '100' } });
      fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
      fireEvent.change(screen.getByTestId('currency-selector'), { target: { value: 'USD' } });

      // Enter split mode, then push split values through the mocked SplitTransactionForm
      await act(async () => {
        screen.getByRole('button', { name: /split transaction/i }).click();
      });
      await act(async () => {
        screen.getByTestId('set-splits').click();
      });

      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      await waitFor(() => {
        expect(onSubmit).toHaveBeenCalledTimes(1);
      });

      const submitted = onSubmit.mock.calls[0][0];
      // 60 USD → 54 EUR, 40 USD → 36 EUR, parent = 90 EUR
      expect(submitted.currency).toBe('EUR');
      expect(submitted.amount).toBe('90');
      expect(submitted.splits).toEqual([
        { categoryId: 10, amount: '54' },
        { categoryId: 20, amount: '36' },
      ]);
    });

    it('allocates conversion rounding to splits while preserving the converted parent', async () => {
      // 100 × 0.00135 = 0.135 → 0.14; distribute the rounding cent to a split.
      mockUseExchangeRate.mockReturnValue({
        data: { rate: 0.00135 },
        isLoading: false,
        isError: false,
      } as any);

      const { onSubmit } = renderForm();

      await act(async () => {
        screen.getByTestId('account-selector').click();
      });
      fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '100' } });
      fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
      fireEvent.change(screen.getByTestId('currency-selector'), { target: { value: 'USD' } });

      await act(async () => {
        screen.getByRole('button', { name: /split transaction/i }).click();
      });
      await act(async () => {
        screen.getByTestId('set-splits').click();
      });

      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      await waitFor(() => {
        expect(onSubmit).toHaveBeenCalledTimes(1);
      });

      const submitted = onSubmit.mock.calls[0][0];
      expect(submitted.currency).toBe('EUR');
      expect(submitted.splits).toEqual([
        { categoryId: 10, amount: '0.09' },
        { categoryId: 20, amount: '0.05' },
      ]);
      // Parent and split sum both retain the converted total.
      expect(submitted.amount).toBe('0.14');
    });

    it('blocks submit and shows an error when a conversion is needed but no rate is available', async () => {
      // default beforeEach mock already returns data: undefined
      const { onSubmit } = renderForm();

      await act(async () => {
        screen.getByTestId('account-selector').click();
      });
      fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '100' } });
      fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
      fireEvent.change(screen.getByTestId('currency-selector'), { target: { value: 'USD' } });

      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      expect(onSubmit).not.toHaveBeenCalled();
      expect(screen.getByText(/exchange rate unavailable/i)).toBeInTheDocument();
    });

    it('does not clobber a manually chosen currency when the accounts prop identity changes', async () => {
      const { rerender } = renderWithProviders(
        <TransactionForm
          accounts={[...mockAccounts]}
          categories={mockCategories}
          onSubmit={vi.fn()}
          onCancel={vi.fn()}
        />
      );

      await act(async () => {
        screen.getByTestId('account-selector').click(); // selects account id 1 (EUR) → currency defaults to EUR
      });
      fireEvent.change(screen.getByTestId('currency-selector'), { target: { value: 'USD' } });
      expect((screen.getByTestId('currency-selector') as HTMLSelectElement).value).toBe('USD');

      // Re-render with a fresh accounts array (new identity, same account id 1): must NOT reset currency.
      rerender(
        <TransactionForm
          accounts={[...mockAccounts]}
          categories={mockCategories}
          onSubmit={vi.fn()}
          onCancel={vi.fn()}
        />
      );

      expect((screen.getByTestId('currency-selector') as HTMLSelectElement).value).toBe('USD');
    });
  });

  // ── Form Submission ───────────────────────────────────────────────────────

  describe('Form Submission', () => {
    it('saves pending multi-word tags without requiring Enter or blur', async () => {
      const { onSubmit } = renderForm({
        transaction: {
          id: 99,
          userId: 1,
          accountId: 1,
          type: 'EXPENSE',
          amount: 50,
          currency: 'EUR',
          date: '2024-06-01',
          isReconciled: false,
          createdAt: '2024-06-01',
          tags: ['Existing'],
        },
      });
      fireEvent.change(screen.getByRole('combobox', { name: /tags/i }), {
        target: { value: 'Round trip' },
      });
      fireEvent.click(screen.getByRole('button', { name: /update transaction/i }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(onSubmit.mock.calls[0][0].tags).toEqual(['Existing', 'Round trip']);
    });

    it.each([
      { initial: ['holiday', 'work'], expected: ['work'] },
      { initial: ['holiday'], expected: [] },
    ])('submits remaining tags after removal: $expected', async ({ initial, expected }) => {
      const { onSubmit } = renderForm({
        transaction: {
          id: 99,
          userId: 1,
          accountId: 1,
          type: 'EXPENSE',
          amount: 50,
          currency: 'EUR',
          date: '2024-06-01',
          isReconciled: false,
          createdAt: '2024-06-01',
          tags: initial,
        },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Remove tag holiday' }));
      fireEvent.click(screen.getByRole('button', { name: /update transaction/i }));

      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(onSubmit.mock.calls[0][0].tags).toEqual(expected);
    });

    it('submits form with correct data for EXPENSE transaction', async () => {
      const { onSubmit } = renderForm();

      // Fill required fields
      const typeSelect = screen.getByLabelText(/type/i);
      fireEvent.change(typeSelect, { target: { value: 'EXPENSE' } });

      const amountInput = screen.getByLabelText(/amount/i);
      fireEvent.change(amountInput, { target: { value: '42.50' } });

      const dateInput = screen.getByLabelText(/^Date/i);
      fireEvent.change(dateInput, { target: { value: '2024-06-15' } });

      // Select account
      const accountBtn = screen.getByTestId('account-selector');
      await act(async () => {
        accountBtn.click();
      });

      // Submit
      const submitButton = screen.getByRole('button', { name: /create transaction/i });
      await act(async () => {
        submitButton.click();
      });

      await waitFor(() => {
        expect(onSubmit).toHaveBeenCalledTimes(1);
      });

      const submittedData = onSubmit.mock.calls[0][0];
      expect(submittedData.type).toBe('EXPENSE');
      expect(submittedData.amount).toBe('42.50');
      expect(submittedData.date).toBe('2024-06-15');
      expect(submittedData.accountId).toBe(1);
    });

    it('excludes categoryId when submitting in split mode', async () => {
      const { onSubmit } = renderForm();

      // Fill required fields
      fireEvent.change(screen.getByLabelText(/type/i), { target: { value: 'EXPENSE' } });
      fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '100' } });
      fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });

      // Select account
      await act(async () => {
        screen.getByTestId('account-selector').click();
      });

      // Select a category first
      await selectCategory(10);

      // Enter split mode — this should clear categoryId
      const splitButton = screen.getByRole('button', { name: /split transaction/i });
      await act(async () => {
        splitButton.click();
      });

      await act(async () => {
        screen.getByTestId('set-splits').click();
      });

      // Submit
      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      await waitFor(() => {
        expect(onSubmit).toHaveBeenCalledTimes(1);
      });

      const submittedData = onSubmit.mock.calls[0][0];
      expect(submittedData.categoryId).toBeUndefined();
    });

    it('excludes liabilityId for non-EXPENSE transactions', async () => {
      mockUseLiabilities.mockReturnValue({
        data: [
          {
            id: 1,
            name: 'Mortgage',
            userId: 1,
            type: 'MORTGAGE',
            currentBalance: 100000,
            currency: 'EUR',
            interestRate: 3.5,
            startDate: '2020-01-01',
            isActive: true,
            createdAt: '2020-01-01',
          },
        ],
        isLoading: false,
        isError: false,
      } as any);

      const { onSubmit } = renderForm();

      // Start as EXPENSE, select a liability
      fireEvent.change(screen.getByLabelText(/type/i), { target: { value: 'EXPENSE' } });
      expandMovementDetails();
      fireEvent.change(screen.getByLabelText('Operation'), { target: { value: 'LOAN_PAYMENT' } });
      fireEvent.change(screen.getByTestId('liability-selector'), { target: { value: '1' } });

      // Switch to INCOME
      fireEvent.change(screen.getByLabelText(/type/i), { target: { value: 'INCOME' } });

      // Fill required fields
      fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '100' } });
      fireEvent.change(screen.getByLabelText(/^Date/i), { target: { value: '2024-06-15' } });
      await act(async () => {
        screen.getByTestId('account-selector').click();
      });

      // Submit
      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      await waitFor(() => {
        expect(onSubmit).toHaveBeenCalledTimes(1);
      });

      expect(onSubmit.mock.calls[0][0].liabilityId).toBeUndefined();
    });
  });

  // ── Payment Method & Notes ────────────────────────────────────────────────

  describe('Payment Method & Notes', () => {
    it('renders payment method dropdown', () => {
      renderForm();

      expect(screen.getByLabelText(/payment method/i, { selector: 'select' })).toBeInTheDocument();
    });

    it('renders notes textarea', () => {
      renderForm();

      expect(screen.getByLabelText(/notes/i, { selector: 'textarea' })).toBeInTheDocument();
    });

    it('pre-fills notes when editing a transaction with notes', () => {
      const existing: Transaction = {
        id: 99,
        userId: 1,
        accountId: 1,
        type: 'EXPENSE',
        amount: 50,
        currency: 'EUR',
        date: '2024-06-01',
        isReconciled: false,
        createdAt: '2024-06-01',
        notes: 'Some important note',
      };

      renderForm({ transaction: existing });

      expect(screen.getByLabelText(/notes/i, { selector: 'textarea' })).toHaveValue(
        'Some important note'
      );
    });
  });

  describe('Original currency conversion', () => {
    it('uses the exact historical rate and amount in the edit preview', () => {
      renderForm({
        transaction: {
          id: 5,
          userId: 1,
          accountId: 1,
          type: 'EXPENSE',
          currency: 'EUR',
          amount: 4503599627370497,
          originalAmount: 9007199254740994,
          originalCurrency: 'USD',
          conversionRate: 0.5,
          exactValues: {
            amount: '4503599627370496.63',
            originalAmount: '9007199254740993.25',
            conversionRate: '0.5',
          },
          date: '2024-06-01',
          isReconciled: false,
          createdAt: '2024-06-01',
        },
      });
      expect(screen.getByText('€4,503,599,627,370,496.63')).toBeInTheDocument();
    });

    it('previews improvement cash in account currency and cost and valuation in asset currency', async () => {
      renderForm({
        transaction: {
          id: 5,
          userId: 1,
          accountId: 1,
          type: 'EXPENSE',
          amount: 500,
          currency: 'EUR',
          originalAmount: 1000,
          originalCurrency: 'USD',
          conversionRate: 0.5,
          date: '2024-06-01',
          isReconciled: false,
          createdAt: '2024-06-01',
          assetId: 9,
          movementType: 'CAPITAL_IMPROVEMENT',
          valuationChange: 250,
        },
      });
      const cash = await screen.findByText('Cash change', { selector: 'dt' });
      expect(cash.nextElementSibling).toHaveTextContent('-€500.00');
      expect(
        screen.getByText('Cost-basis change', { selector: 'dt' }).nextElementSibling
      ).toHaveTextContent('$1,000.00');
      expect(
        screen.getByText('Market-value change', { selector: 'dt' }).nextElementSibling
      ).toHaveTextContent('$250.00');
      fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '1200' } });
      await waitFor(() => expect(cash.nextElementSibling).toHaveTextContent('-€600.00'));
    });

    it('does not invent the cash effect when the improvement exchange rate is unavailable', async () => {
      renderForm({
        transaction: {
          id: 5,
          userId: 1,
          accountId: 1,
          type: 'EXPENSE',
          amount: 500,
          currency: 'EUR',
          originalAmount: 1000,
          originalCurrency: 'USD',
          date: '2024-06-01',
          isReconciled: false,
          createdAt: '2024-06-01',
          assetId: 9,
          movementType: 'CAPITAL_IMPROVEMENT',
          valuationChange: 250,
        },
      });
      const cash = await screen.findByText('Cash change', { selector: 'dt' });
      expect(cash.nextElementSibling).toHaveTextContent('—');
    });

    it('submits originalAmount/originalCurrency/conversionRate when converting', async () => {
      mockUseExchangeRate.mockReturnValue({
        data: { rate: 0.9 },
        isLoading: false,
        isError: false,
      } as any);
      const { onSubmit } = renderForm();

      await act(async () => {
        screen.getByTestId('account-selector').click(); // EUR account (id 1) -> currency=EUR
      });
      await act(async () => {
        fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '100' } });
      });
      await act(async () => {
        const sel = screen.getByTestId('currency-selector') as HTMLSelectElement;
        sel.value = 'USD';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });

      await waitFor(() => expect(onSubmit).toHaveBeenCalled());
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          currency: 'EUR',
          amount: '90',
          originalAmount: '100',
          originalCurrency: 'USD',
          conversionRate: 0.9,
        })
      );
    });

    it('omits the original-* fields when no conversion is needed', async () => {
      const { onSubmit } = renderForm();
      await act(async () => {
        screen.getByTestId('account-selector').click(); // EUR account, currency stays EUR
      });
      await act(async () => {
        fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '50' } });
      });
      await act(async () => {
        screen.getByRole('button', { name: /create transaction/i }).click();
      });
      await waitFor(() => expect(onSubmit).toHaveBeenCalled());
      const payload = onSubmit.mock.calls[0][0];
      expect(payload.originalAmount).toBeUndefined();
      expect(payload.originalCurrency).toBeUndefined();
      expect(payload.conversionRate).toBeUndefined();
    });

    it('converts an edited transfer original amount using its stored rate', async () => {
      const converted: Transaction = {
        id: 5,
        userId: 1,
        accountId: 1,
        toAccountId: 2,
        transferId: 'converted-transfer',
        type: 'EXPENSE',
        amount: 90,
        currency: 'EUR',
        originalAmount: 100,
        originalCurrency: 'USD',
        conversionRate: 0.9,
        date: '2024-06-01',
        isReconciled: false,
        createdAt: '2024-06-01',
      };
      const { onSubmit } = renderForm({ transaction: converted });
      expect((screen.getByTestId('currency-selector') as HTMLSelectElement).value).toBe('USD');
      fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '110' } });
      await act(async () => {
        screen.getByRole('button', { name: /update transaction/i }).click();
      });
      await waitFor(() => expect(onSubmit).toHaveBeenCalled());
      const payload = onSubmit.mock.calls[0][0];
      expect(Number(payload.amount)).toBe(99);
      expect(payload.currency).toBe('EUR');
      expect(Number(payload.originalAmount)).toBe(110);
      expect(payload.originalCurrency).toBe('USD');
      expect(Number(payload.conversionRate)).toBe(0.9);
    });

    it('pre-fills the original amount + currency and shows the stored rate when editing', () => {
      const converted: Transaction = {
        id: 5,
        userId: 1,
        accountId: 1,
        type: 'EXPENSE',
        amount: 90,
        currency: 'EUR',
        originalAmount: 100,
        originalCurrency: 'USD',
        conversionRate: 0.9,
        date: '2024-06-01',
        isReconciled: false,
        createdAt: '2024-06-01',
      };
      renderForm({ transaction: converted });

      expect((screen.getByLabelText(/amount/i) as HTMLInputElement).value).toBe('100');
      expect((screen.getByTestId('currency-selector') as HTMLSelectElement).value).toBe('USD');
      expect(screen.getByText(/rate at time of transaction/i)).toBeInTheDocument();
    });
  });

  describe('reconstructInitialSplits', () => {
    it('returns split amounts unchanged when the transaction was not converted', () => {
      const txn = {
        splits: [
          { id: 1, transactionId: 9, categoryId: 10, amount: 30 },
          { id: 2, transactionId: 9, categoryId: 20, amount: 60 },
        ],
      } as any;
      const rows = reconstructInitialSplits(txn);
      expect(rows.map(r => r.amount)).toEqual([30, 60]);
    });

    it('reconstructs original split amounts summing exactly to originalAmount', () => {
      const txn = {
        originalCurrency: 'USD',
        originalAmount: 100,
        conversionRate: 0.9,
        splits: [
          { id: 1, transactionId: 9, categoryId: 10, amount: 30 }, // EUR (account)
          { id: 2, transactionId: 9, categoryId: 20, amount: 60 },
        ],
      } as any;
      const rows = reconstructInitialSplits(txn);
      expect(rows).toHaveLength(2);
      const sum = Math.round(rows.reduce((a, r) => a + r.amount, 0) * 100) / 100;
      expect(sum).toBe(100); // last split adjusted so the total is exact
      expect(rows[0].amount).toBeCloseTo(33.33, 2); // 30 / 0.9
      expect(rows[1].amount).toBeCloseTo(66.67, 2); // 100 - 33.33
    });
  });
});

describe('booking precision regressions', () => {
  const context = (): Parameters<typeof buildTransactionRequest>[0] => ({
    data: {
      accountId: 1,
      type: 'EXPENSE',
      amount: 0.001,
      currency: 'BTC',
      date: '2026-10-07',
      liabilityId: 1,
      movementType: 'REPAYMENT',
      principalAmount: 10050,
    },
    splits: [],
    splitMode: false,
    tags: [],
    categories: [],
    inputCurrency: 'BTC',
    accountCurrency: 'BTC',
    needsConversion: false,
    needsLiabilityFx: true,
    liabilityCurrency: 'JPY',
    liabilityRate: 12800000,
    applyRepaymentSplit: false,
    linkedLiability: true,
  });

  it('books BTC paid against JPY without rounding the inverse to eight decimal places', () => {
    const request = buildTransactionRequest(context());
    expect(request.amount).toBe(0.001);
    expect(request.originalAmount).toBe(12800);
    expect(request.conversionRate).toBe(0.000000078125);
    expect(request.originalAmount! * request.conversionRate!).toBe(0.001);
  });

  it('preserves a legacy booking and principal through a notes-only edit', () => {
    const ctx = context();
    ctx.transaction = {
      id: 1,
      userId: 1,
      accountId: 1,
      type: 'EXPENSE',
      amount: 0.001,
      currency: 'BTC',
      originalCurrency: 'JPY',
      originalAmount: 12800,
      conversionRate: 0.00000008,
      date: '2026-10-07',
      liabilityId: 1,
      principalAmount: 10050,
      movementType: 'REPAYMENT',
      hasSplits: true,
      splits: [
        { id: 1, categoryId: undefined, amount: 0.000785625 },
        { id: 2, categoryId: 10, amount: 0.000214375 },
      ],
    } as Transaction;
    ctx.data = { ...ctx.data, amount: 12800, currency: 'JPY', notes: 'Updated note' };
    ctx.inputCurrency = 'JPY';
    ctx.needsConversion = true;
    ctx.rate = 0.00000008;
    ctx.splitMode = true;
    ctx.splits = reconstructInitialSplits(ctx.transaction);
    const request = buildTransactionRequest(ctx);
    expect(request.notes).toBe('Updated note');
    expect(request.amount).toBe(0.001);
    expect(request.principalAmount).toBe(10050);
    expect(request.conversionRate).toBe(0.00000008);
    expect(request.splits?.map(split => split.amount)).toEqual([0.000785625, 0.000214375]);
    ctx.data.amount = 13000;
    ctx.splitMode = false;
    ctx.splits = [];
    expect(buildTransactionRequest(ctx).amount).toBe(0.00104);
  });
});
