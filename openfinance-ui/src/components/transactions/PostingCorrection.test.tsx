import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { TransactionForm } from '@/components/transactions/TransactionForm';
import { mockAuthentication, renderWithProviders } from '@/test/test-utils';
import apiClient from '@/services/apiClient';
import type { Account } from '@/types/account';
import type { Transaction } from '@/types/transaction';

vi.mock('@/services/apiClient', () => ({ default: { get: vi.fn() } }));
vi.mock('@/hooks/useAssets', () => ({
  useAssets: () => ({
    isSuccess: true,
    data: [
      { id: 8, accountId: 1, name: 'Bitcoin', currency: 'EUR', type: 'CRYPTO' },
      { id: 9, accountId: 2, name: 'Cardano', currency: 'EUR', type: 'CRYPTO' },
    ],
  }),
}));
vi.mock('@/hooks/useRealEstate', () => ({
  useProperties: () => ({
    data: [
      { id: 9, name: 'Apartment', isActive: true, currency: 'EUR', purchaseDate: '2025-06-17' },
    ],
  }),
}));
vi.mock('@/hooks/useLiabilities', () => ({
  useLiabilities: () => ({ data: [] }),
  useRepaymentPreview: () => ({}),
}));
vi.mock('@/hooks/useTransactionTags', () => ({ useTagSuggestions: () => [] }));
vi.mock('@/hooks/useCurrency', () => ({
  useExchangeRate: () => ({}),
  useLatestExchangeRate: () => ({}),
}));
vi.mock('@/hooks/usePayees', () => ({ useActivePayees: () => ({ data: [] }) }));
vi.mock('@/hooks/useInvestmentQuote', () => ({ useInvestmentQuote: () => ({}) }));
vi.mock('@/components/ui/AccountSelector', () => ({
  AccountSelector: ({ id, disabled }: { id: string; disabled: boolean }) => (
    <button type="button" id={id} disabled={disabled} />
  ),
}));
vi.mock('@/components/ui/CategorySelect', () => ({ CategorySelect: () => null }));
vi.mock('@/components/ui/CurrencySelector', () => ({ CurrencySelector: () => null }));
vi.mock('@/components/ui/PayeeSelector', () => ({ PayeeSelector: () => null }));

const base: Transaction = {
  id: 12,
  userId: 1,
  accountId: 1,
  date: '2025-06-17',
  type: 'EXPENSE',
  currency: 'EUR',
  amount: 200,
  isReconciled: false,
  createdAt: '2025-06-17',
};
const pair: Transaction = {
  ...base,
  transferId: 'a',
  toAccountId: 2,
  transferDate: base.date,
  transferAmount: 200,
  transferCurrency: 'EUR',
};
const sale: Transaction = {
  ...pair,
  assetId: 8,
  investmentQuantity: -0.00589432,
  investmentCash: false,
  transferAmount: 439.36,
  transferCurrency: 'USD',
  amount: 377.65,
  exactValues: { amount: '377.6497915456392' },
};
function tradeQuote(
  rate = '74539.556725797038504865701217443233485796495609332374',
  overrides = {}
) {
  vi.mocked(apiClient.get).mockResolvedValue({
    data: {
      date: pair.date,
      source: 'RECORDED',
      recordedSource: 'RECORDED',
      rate: Number(rate),
      recordedRate: Number(rate),
      fee: 0,
      discrepancy: false,
      cashDecimals: 2,
      exactValues: { rate, recordedRate: rate },
      ...overrides,
    },
  });
}
const purchase = {
  kind: 'PURCHASE',
  currency: 'EUR',
  amount: 200,
  purchasePrice: 1000,
  loanId: 7,
  balance: 700,
  draw: 800,
  minDraw: 100,
  maxDraw: 800,
  exactValues: { amount: '200.000000000000000001', purchasePrice: '1000.000000000000000001' },
};
const payment = { ...base, realEstateId: 9, exactValues: { amount: '200.000000000000000001' } };

function openForm(transaction: Transaction, converted = false) {
  const accounts: Account[] = [1, 2].map(id => ({
    id,
    userId: 1,
    name: 'Account ' + id,
    createdAt: '2024-01-01',
    type: 'CHECKING',
    currency: id === 1 ? 'EUR' : (transaction.transferCurrency ?? 'EUR'),
    balance: 0,
    isActive: !converted || id !== 1,
    liabilityConvertedAt: converted && id === 1 ? '2026-11-22' : undefined,
  }));
  const onSubmit = vi.fn();
  renderWithProviders(
    <TransactionForm
      transaction={transaction}
      accounts={accounts}
      categories={[]}
      onCancel={vi.fn()}
      onSubmit={onSubmit}
    />
  );
  return { onSubmit, save: screen.getByRole('button', { name: /update transaction/i }) };
}

function change(label: RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe('Correcting a linked transaction', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockAuthentication();
    localStorage.setItem('open_finance_amounts_visible', 'true');
    Element.prototype.scrollIntoView = vi.fn();
  });

  it.each([
    ['PRICE', /adjust the purchase price/i],
    ['FINANCING', /adjust the loan balance/i],
    ['PAYMENT', /change only the payment/i],
  ] as const)('reviews the original amounts before submitting %s', async (action, label) => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: purchase });
    const { save, onSubmit } = openForm(payment);
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(save).toBeEnabled();
    change(/^amount/i, '250');
    expect(save).toBeDisabled();
    const option = await screen.findByRole('radio', { name: label });
    expect(apiClient.get).toHaveBeenCalledWith(
      '/transactions/12/correction',
      expect.objectContaining({ headers: expect.anything() })
    );
    expect(screen.getByText(/1,050.00/)).toBeInTheDocument();
    expect(screen.getByText(/650.00/)).toBeInTheDocument();
    fireEvent.click(option);
    expect(save).toBeEnabled();
    change(/^amount/i, '260');
    expect(option).not.toBeChecked();
    expect(save).toBeDisabled();
    change(/^amount/i, '250');
    expect(option).not.toBeChecked();
    change(/^amount/i, '260');
    fireEvent.click(option);
    fireEvent.click(save);
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: '260',
          realEstateId: 9,
          correction: {
            action,
            amount: purchase.exactValues.amount,
            loanId: 7,
            purchasePrice: purchase.exactValues.purchasePrice,
            balance: '700',
            draw: '800',
          },
        })
      )
    );
  });

  it('can retry a failed lookup and never offers to rebalance a separate bank deposit', async () => {
    vi.mocked(apiClient.get).mockRejectedValue(new Error('offline'));
    const { save } = openForm(payment);
    change(/^amount/i, '250');
    const retry = await screen.findByRole('button', { name: 'Retry' });
    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        kind: 'PURCHASE',
        amount: 200,
        purchasePrice: 1000,
        currency: 'EUR',
        exactValues: purchase.exactValues,
      },
    });
    fireEvent.click(retry);
    expect(save).toBeDisabled();
    expect(await screen.findByRole('radio', { name: /adjust the purchase price/i })).toBeEnabled();
    expect(screen.queryByRole('radio', { name: /adjust the loan/i })).not.toBeInTheDocument();
  });

  it('requires explicit consent to change debt and keeps a converted account closed', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        kind: 'CONVERTED_DRAW',
        amount: 57500,
        loanId: 7,
        currency: 'EUR',
        balance: 192500,
        draw: 192500,
        minDraw: 0,
        maxDraw: 215000,
        earliestDate: base.date,
        latestDate: '2026-11-22',
      },
    });
    const { save, onSubmit } = openForm({ ...pair, amount: 57500, transferAmount: 57500 }, true);
    expect(screen.getByLabelText(/from account/i)).toBeDisabled();
    change(/sent amount/i, '57501');
    expect(save).toBeDisabled();
    const confirmation = await screen.findByRole('checkbox', { name: /original draw/i });
    expect(screen.getByText(/192,501.00/)).toBeInTheDocument();
    fireEvent.click(confirmation);
    change(/sent amount/i, '82000');
    expect(save).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(/loan limit/i);
    change(/sent amount/i, '57502');
    fireEvent.click(screen.getByRole('checkbox', { name: /original draw/i }));
    fireEvent.click(save);
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: '57502',
          correction: expect.objectContaining({
            action: 'FINANCING',
            loanId: 7,
            balance: '192500',
            amount: '57500',
          }),
        })
      )
    );
  });

  it('allows metadata on settled loans without changing the amount or either posting date', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: { kind: 'LOCKED', currency: 'EUR', amount: 200 },
    });
    const { save, onSubmit } = openForm(pair, true);
    await screen.findByText(/loan history is closed/i);
    expect(screen.getByLabelText(/sent amount/i)).toHaveAttribute('readonly');
    expect(screen.getByLabelText(/date sent/i)).toBeDisabled();
    expect(screen.getByLabelText(/date received/i)).toBeDisabled();
    change(/^description/i, 'Archive note');
    fireEvent.click(save);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0][0].correction).toBeUndefined();
  });

  it('keeps the original car loan split read-only when annotating its statement', async () => {
    const { save, onSubmit } = openForm(
      {
        ...base,
        type: 'INCOME',
        hasSplits: true,
        splits: [
          {
            id: 1,
            transactionId: 12,
            amount: 210,
            direction: 'INCOME',
            toAccountId: 2,
            transferTransactionId: 20,
            transferAmount: 210,
            transferCurrency: 'EUR',
          },
          { id: 2, transactionId: 12, amount: 10, direction: 'EXPENSE', categoryId: 6 },
        ],
      },
      true
    );
    expect(screen.getByText(/loan history is closed/i)).toBeVisible();
    expect(screen.getByLabelText(/^amount/i)).toHaveAttribute('readonly');
    expect(screen.getByLabelText(/^date/i)).toBeDisabled();
    expect(screen.getByLabelText(/^type/i)).toBeDisabled();
    expect(screen.queryByRole('button', { name: /remove split/i })).toBeNull();
    change(/^description/i, 'Confirmed statement');
    fireEvent.click(save);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      type: 'INCOME',
      amount: 200,
      description: 'Confirmed statement',
      splits: [
        expect.objectContaining({ toAccountId: 2, transferTransactionId: 20 }),
        expect.objectContaining({ categoryId: 6 }),
      ],
    });
    expect(vi.mocked(apiClient.get).mock.calls.map(([url]) => url)).not.toContain(
      '/transactions/12/correction'
    );
  });

  it('previews the corrected deposit at the recorded rate when the proceeds are in a third currency', async () => {
    tradeQuote();
    openForm({
      ...sale,
      transferAmount: 392.531046206336,
      transferCurrency: 'EUR',
      transferOriginalCurrency: 'USD',
      transferOriginalAmount: 439.36,
      transferConversionRate: 0.8934155276,
    });
    await screen.findByLabelText(/sale proceeds/i);
    expect(screen.getByText(/392.53 EUR/)).toBeVisible();
    change(/sale proceeds/i, '440.36');
    expect(screen.getByText(/393.42 EUR/)).toBeVisible();
    expect(screen.queryByText(/392.53 EUR/)).toBeNull();
  });

  it.each(['RECORDED', 'HISTORICAL_CLOSE'] as const)(
    'links the USD proceeds to the units sold with %s pricing',
    async investmentPriceSource => {
      tradeQuote();
      const { save, onSubmit } = openForm({ ...sale, investmentPriceSource });
      expect(await screen.findByLabelText(/units sold \(bitcoin\)/i)).toHaveValue('0.00589432');
      expect(screen.getByLabelText(/sale proceeds \(USD\)/i)).toHaveValue('439.36');
      change(/sale proceeds/i, '440.36');
      expect(screen.queryByLabelText(/sent amount/i)).not.toBeInTheDocument();
      expect(screen.getByText(/sale price per bitcoin/i)).toBeVisible();
      fireEvent.click(save);
      await waitFor(() =>
        expect(onSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            amount: '377.6497915456392',
            receivedAmount: '440.36',
            execution: expect.objectContaining({ source: 'RECORDED', fixed: 'RECEIVED', fee: '0' }),
            investment: {
              assetId: 8,
              operation: 'REMOVE',
              pricing: 'QUANTITY',
              quantity: '0.005907735695557174',
            },
          })
        )
      );
    }
  );

  function discrepancy() {
    const rate = '61133.0529530569912681921875';
    const recordedRate = '74539.556725797038504865701217443233485796495609332374';
    tradeQuote(rate, {
      source: 'HISTORICAL',
      recordedRate: Number(recordedRate),
      historicalRate: Number(rate),
      discrepancy: true,
      maximumSent: 0.00589432,
      exactValues: { rate, recordedRate, historicalRate: rate },
    });
  }

  it('distinguishes the dated estimate from the imported credit and preserves the fill on metadata edits', async () => {
    discrepancy();
    const { save, onSubmit } = openForm(sale);
    expect(await screen.findByText(/74,539.56 USD.+21.9%.+61,133.05 USD/)).toBeVisible();
    expect(screen.getByLabelText(/sale proceeds/i)).toHaveValue('439.36');
    expect(apiClient.get).toHaveBeenCalledWith(
      '/transactions/transfers/a/pricing',
      expect.objectContaining({
        params: { date: pair.date, receiptDate: pair.date },
        headers: expect.anything(),
      })
    );
    change(/^description/i, 'Statement confirmed');
    fireEvent.click(save);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0][0].execution).toBeUndefined();
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      receivedAmount: '439.36',
      investment: expect.objectContaining({ quantity: '0.00589432' }),
    });
  });

  it('can explicitly apply a historical estimate, restore the receipt or enter both actual amounts', async () => {
    discrepancy();
    const { save, onSubmit } = openForm(sale);
    fireEvent.click(await screen.findByRole('button', { name: /apply estimate/i }));
    expect(screen.getByLabelText(/sale proceeds/i)).toHaveValue('360.34');
    expect(screen.getByLabelText(/units sold/i)).toHaveValue('0.00589432');
    fireEvent.click(screen.getByRole('button', { name: /restore recorded/i }));
    expect(screen.getByLabelText(/sale proceeds/i)).toHaveValue('439.36');
    change(/sale proceeds/i, '440.36');
    expect(screen.getByText(/at most 0.00589432 units/i)).toBeVisible();
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /restore recorded/i }));
    change(/trade calculation/i, 'actual');
    change(/sale proceeds/i, '440.36');
    expect(screen.getByLabelText(/units sold/i)).toHaveValue('0.00589432');
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      execution: { fixed: 'BOTH', source: 'MANUAL', fee: '0' },
      receivedAmount: '440.36',
      investment: expect.objectContaining({ quantity: '0.00589432' }),
    });
  });

  it('blocks a swap shortfall and updates the opposite field from the same original price in either direction', async () => {
    tradeQuote('0.004450147058823529411764705882352941176470588235', {
      cashDecimals: 18,
      minimumReceived: 0.00453915,
      maximumSent: 1.02,
    });
    const { save } = openForm({
      ...sale,
      amount: 460,
      exactValues: undefined,
      investmentQuantity: -1.02,
      transferInvestmentQuantity: 0.00453915,
      transferAssetId: 9,
      transferCurrency: 'EUR',
    });
    await screen.findByLabelText(/units sent/i);
    change(/units sent/i, '0.918');
    expect(screen.getByLabelText(/units received/i)).toHaveValue('0.004085235');
    expect(screen.getByLabelText(/trade value/i)).toHaveValue('414');
    expect(screen.getByText(/later transactions require at least 0.00453915/i)).toBeVisible();
    expect(save).toBeDisabled();
    change(/trade value/i, '400');
    change(/units received/i, '0.0090783');
    expect(screen.getByLabelText(/trade value/i)).toHaveValue('400');
    expect(screen.getByLabelText(/units sent/i)).toHaveValue('2.04');
    expect(screen.getByText(/at most 1.02 units/i)).toBeVisible();
    expect(save).toBeDisabled();
    change(/units received/i, '0.00453915');
    expect(screen.getByLabelText(/units sent/i)).toHaveValue('1.02');
    fireEvent.click(screen.getByRole('button', { name: /restore recorded/i }));
    expect(screen.getByLabelText(/trade value/i)).toHaveValue('460');
    expect(save).toBeEnabled();
    expect(
      vi.mocked(apiClient.get).mock.calls.filter(([url]) => url.endsWith('/pricing'))
    ).toHaveLength(1);
  });

  it('uses the saved execution price when only the fee changes on a rounded sale', async () => {
    tradeQuote('1.2345', { source: 'MANUAL', recordedSource: 'MANUAL' });
    const { save, onSubmit } = openForm({
      ...sale,
      investmentQuantity: -3,
      transferAmount: 3.7,
    });
    await screen.findByLabelText(/units sold/i);
    change(/trade calculation/i, 'price');
    expect(screen.getByLabelText(/price per unit/i)).toHaveValue('1.2345');
    change(/^fee /i, '0.01');
    expect(screen.getByLabelText(/sale proceeds/i)).toHaveValue('3.69');
    fireEvent.click(save);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0][0].execution).toMatchObject({
      source: 'MANUAL',
      fixed: 'SENT',
      rate: '1.2345',
      fee: '0.01',
    });
  });

  it('can confirm a different estimate when both credits round to the same cent', async () => {
    tradeQuote('1.2', {
      source: 'HISTORICAL',
      recordedRate: 1,
      historicalRate: 1.2,
      discrepancy: true,
      exactValues: { recordedRate: '1', rate: '1.2', historicalRate: '1.2' },
    });
    const { save, onSubmit } = openForm({
      ...sale,
      investmentQuantity: -0.01,
      transferAmount: 0.01,
    });
    fireEvent.click(await screen.findByRole('button', { name: /apply estimate/i }));
    expect(screen.getByLabelText(/sale proceeds/i)).toHaveValue('0.01');
    expect(screen.getByRole('button', { name: /restore recorded/i })).toBeVisible();
    fireEvent.click(save);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0][0].execution).toMatchObject({
      source: 'HISTORICAL',
      rate: '1.2',
    });
  });

  it('keeps a converted debit exact when correcting only the purchased quantity', async () => {
    tradeQuote('10');
    const { save, onSubmit } = openForm({
      ...pair,
      amount: 90.01,
      exactValues: { amount: '90.010000000000000001' },
      originalAmount: 100,
      originalCurrency: 'USD',
      conversionRate: 0.9,
      transferAmount: 90.01,
      investmentReceipt: { assetId: 9, quantity: 10, unitsPerAmount: 0.1, exchangeRate: 1 },
    });
    await screen.findByLabelText(/units received/i);
    expect(screen.getByLabelText(/sent amount.*USD/i)).toHaveValue('100');
    expect(screen.getByText(/90[.,]01/)).toBeVisible();
    change(/trade calculation/i, 'actual');
    change(/units received/i, '12');
    fireEvent.click(save);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      amount: '90.010000000000000001',
      originalCurrency: 'USD',
      receivedQuantity: '12',
      execution: { source: 'MANUAL', fixed: 'BOTH' },
    });
  });

  it('lets a buyer fix a fee and price, then solve for the cash needed to buy a quantity', async () => {
    tradeQuote('10');
    const { save, onSubmit } = openForm({
      ...pair,
      amount: 100,
      transferAmount: 100,
      investmentReceipt: { assetId: 9, quantity: 10, unitsPerAmount: 0.1, exchangeRate: 1 },
    });
    await screen.findByLabelText(/units received/i);
    change(/trade calculation/i, 'price');
    change(/price per unit/i, '12');
    change(/^fee /i, '4');
    expect(screen.getByLabelText(/units received/i)).toHaveValue('8');
    change(/units received/i, '9');
    expect(screen.getByLabelText(/sent amount/i)).toHaveValue('112');
    fireEvent.click(save);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      amount: '112',
      receivedQuantity: '9',
      execution: { source: 'MANUAL', fixed: 'RECEIVED', rate: '12', fee: '4' },
    });
  });

  it('shows a failed pricing check, retries and retains the original credit', async () => {
    vi.mocked(apiClient.get).mockRejectedValueOnce(new Error('offline'));
    const { save } = openForm(sale);
    expect(await screen.findByText(/couldn’t load the trade price/i)).toBeVisible();
    expect(screen.queryByLabelText(/units sold/i)).toBeNull();
    expect(save).toBeEnabled();
    tradeQuote();
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(await screen.findByLabelText(/sale proceeds/i)).toHaveValue('439.36');
  });
  it('shows both quantities for a swap and allows explicitly correcting both fills', async () => {
    tradeQuote('17067.278328967548419495378601772553916312653537643019', { cashDecimals: 18 });
    const { save, onSubmit } = openForm({
      ...sale,
      transferAssetId: 9,
      transferInvestmentQuantity: 100.6,
      transferCurrency: 'EUR',
    });
    expect(screen.getByLabelText(/to account/i)).toBeDisabled();
    expect(screen.queryByLabelText(/funding source/i)).not.toBeInTheDocument();
    await screen.findByLabelText(/units sent/i);
    change(/units sent/i, '0.005');
    expect(screen.getByLabelText(/units received/i)).toHaveValue('85.336391644837742097');
    change(/trade calculation/i, 'actual');
    change(/units received/i, '');
    expect(save).toBeDisabled();
    change(/units received/i, '101');
    expect(screen.getByText(/20,200 Cardano/i)).toBeVisible();
    expect(screen.getByLabelText(/trade value/i)).toHaveAccessibleDescription(
      /cost of the units received.+no cash moves/i
    );
    change(/trade value/i, '381');
    fireEvent.click(save);
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: '381',
          receivedQuantity: '101',
          execution: { source: 'MANUAL', fixed: 'BOTH', rate: '20200', fee: '0' },
          investment: { assetId: 8, operation: 'REMOVE', pricing: 'QUANTITY', quantity: '0.005' },
        })
      )
    );
  });

  it('uses the cash debit to reprice units while keeping a separate imported valuation visible', async () => {
    tradeQuote('0.531411530815109343936381709741550695825049701789');
    const { save, onSubmit } = openForm({
      ...pair,
      amount: 53.46,
      transferAmount: 74.1578003941,
      investmentReceipt: {
        assetId: 9,
        quantity: 100.6,
        exchangeRate: 1,
        unitsPerAmount: 100.6 / 53.46,
        exactValues: { unitsPerAmount: '1.881780770669659558548447437336326225215113' },
      },
    });
    await screen.findByLabelText(/units received/i);
    expect(screen.getByText('53.46 EUR')).toBeVisible();
    expect(screen.getByText('74.16 EUR')).toBeVisible();
    change(/sent amount/i, '54.46');
    expect(screen.getByText('54.46 EUR')).toBeVisible();
    expect(screen.getByLabelText(/units received/i)).toHaveValue('102.481780770669659559');
    fireEvent.click(save);
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: '54.46',
          receivedQuantity: '102.481780770669659559',
          execution: expect.objectContaining({ fixed: 'SENT', source: 'RECORDED' }),
        })
      )
    );
  });
});
