/**
 * AssetForm Validation Tests
 * TASK-13.2.3: Form validation tests for AssetForm component
 *
 * Tests the AssetForm's Zod validation, rendering, and user interactions.
 * Complex child components (CurrencySelector, AccountSelector, ExchangeRateDisplay)
 * are mocked to isolate form logic testing.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { ComponentProps } from 'react';
import { screen, waitFor, fireEvent } from '@testing-library/react';
import {
  renderWithProviders,
  mockAuthentication,
  clearAuthentication,
  userEvent,
} from '@/test/test-utils';
import type { Asset } from '@/types/asset';
import { AssetForm } from '@/components/assets/AssetForm';
import type { CurrencySelector } from '@/components/ui/CurrencySelector';
import type { AccountSelector } from '@/components/ui/AccountSelector';

// Mock complex child components that use their own hooks internally
vi.mock('@/components/ui/CurrencySelector', () => ({
  CurrencySelector: ({
    value,
    onValueChange,
    placeholder,
    disabled,
  }: ComponentProps<typeof CurrencySelector>) => (
    <select
      disabled={disabled}
      aria-label="Currency"
      data-testid="currency-selector"
      value={value || ''}
      onChange={e => onValueChange(e.target.value)}
    >
      <option value="">{placeholder || 'Select currency'}</option>
      <option value="USD">USD</option>
      <option value="EUR">EUR</option>
      <option value="USDT">USDT</option>
    </select>
  ),
}));

vi.mock('@/components/ui/AccountSelector', () => ({
  AccountSelector: ({
    value,
    onValueChange,
    placeholder,
    disabled,
  }: ComponentProps<typeof AccountSelector>) => (
    <select
      disabled={disabled}
      aria-label="Linked account"
      data-testid="account-selector"
      value={value || ''}
      onChange={e => onValueChange(e.target.value ? Number(e.target.value) : undefined)}
    >
      <option value="">{placeholder || 'Select account'}</option>
      <option value="1">Account 1</option>
    </select>
  ),
}));

vi.mock('@/components/ui/ExchangeRateDisplay', () => ({
  ExchangeRateInline: () => <span data-testid="exchange-rate-inline" />,
}));

const mockOnSubmit = vi.fn();
const mockOnCancel = vi.fn();

describe('AssetForm', () => {
  beforeEach(() => {
    clearAuthentication();
    mockAuthentication();
    mockOnSubmit.mockClear();
    mockOnCancel.mockClear();
  });

  it.each([
    { quantity: 0, purchasePrice: 0, currentPrice: 0 },
    { quantity: 0, purchasePrice: 0, currentPrice: 30 },
    { quantity: 1, purchasePrice: 0, currentPrice: 0 },
  ])(
    'edits a holding with $quantity units and prices $purchasePrice/$currentPrice',
    async values => {
      const asset: Asset = {
        id: 1,
        userId: 1,
        accountId: 1,
        name: 'Imported holding',
        type: 'STOCK',
        currency: 'EUR',
        purchaseDate: '2024-01-01',
        lastUpdated: '',
        createdAt: '',
        updatedAt: '',
        totalValue: 0,
        totalCost: 0,
        unrealizedGain: 0,
        gainPercentage: 0,
        holdingDays: 0,
        ...values,
      };
      renderWithProviders(
        <AssetForm asset={asset} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
      );
      fireEvent.change(screen.getByLabelText(/Asset Name/i), {
        target: { value: 'Renamed holding' },
      });
      await userEvent.setup().click(screen.getByRole('button', { name: /update asset/i }));
      await waitFor(() =>
        expect(mockOnSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            name: 'Renamed holding',
            quantity: String(values.quantity),
            purchasePrice: String(values.purchasePrice),
            currentPrice: String(values.currentPrice),
          })
        )
      );
    }
  );

  it.each(['0.00000001', '0.0000005'])(
    'saves a crypto quantity of %s in a supported four-letter currency',
    async quantity => {
      const user = userEvent.setup();
      renderWithProviders(<AssetForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);
      await waitFor(() =>
        expect(screen.getByLabelText(/Purchase Date/i, { selector: 'input' })).toHaveValue()
      );
      fireEvent.change(screen.getByLabelText(/Asset Name/i), {
        target: { value: 'Fractional crypto' },
      });
      await user.selectOptions(screen.getByLabelText(/Asset Type/i), 'CRYPTO');
      await user.selectOptions(screen.getByRole('combobox', { name: 'Currency' }), 'USDT');
      for (const [label, value] of [
        [/Quantity/i, quantity],
        [/Purchase Price/i, '60000'],
        [/Current Price/i, '80000'],
      ] as const) {
        fireEvent.change(screen.getByLabelText(label), { target: { value } });
      }
      await user.click(screen.getByRole('button', { name: /Create Asset/i }));
      await waitFor(() => expect(mockOnSubmit).toHaveBeenCalled());
      expect(mockOnSubmit.mock.calls[0][0]).toMatchObject({ currency: 'USDT', quantity });
    }
  );

  it('still requires a positive quantity for physical assets', async () => {
    renderWithProviders(
      <AssetForm initialType="VEHICLE" onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );
    fireEvent.change(screen.getByLabelText(/Asset Name/i), { target: { value: 'Car' } });
    fireEvent.change(screen.getByLabelText(/Quantity/i), { target: { value: '0' } });
    await userEvent.setup().click(screen.getByRole('button', { name: /create asset/i }));
    await waitFor(() => expect(screen.getByText(/at least 0.00000001/i)).toBeInTheDocument());
    expect(mockOnSubmit).not.toHaveBeenCalled();
  });

  it('starts a physical item with one unit and keeps optional inventory details collapsed', async () => {
    renderWithProviders(
      <AssetForm
        initialType="VEHICLE"
        kind="physical"
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );
    expect(screen.getByLabelText(/Quantity/i)).toHaveValue('1');
    expect(screen.queryByRole('option', { name: 'Stock' })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Brand$/i).closest('details')).not.toHaveAttribute('open');
    fireEvent.change(screen.getByLabelText(/Asset Name/i), { target: { value: 'Family car' } });
    fireEvent.change(screen.getByLabelText(/Purchase price per item/i), {
      target: { value: '123.000000000000000001' },
    });
    await userEvent.click(screen.getByRole('button', { name: /Create Asset/i }));
    await waitFor(() =>
      expect(mockOnSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'VEHICLE',
          quantity: '1',
          purchasePrice: '123.000000000000000001',
          currentPrice: '123.000000000000000001',
        })
      )
    );
  });

  it('keeps the entered manual price while previewing and saving automatic depreciation', async () => {
    renderWithProviders(
      <AssetForm
        initialType="VEHICLE"
        kind="physical"
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );
    const user = userEvent.setup();
    expect(screen.getByRole('radio', { name: 'Manual' })).toBeChecked();
    fireEvent.change(screen.getByLabelText(/Asset Name/i), { target: { value: 'Family car' } });
    fireEvent.change(screen.getByLabelText(/Purchase price per item/i), {
      target: { value: '15000' },
    });
    fireEvent.change(screen.getByLabelText(/Estimated value per item/i), {
      target: { value: '12300' },
    });
    await user.click(screen.getByRole('radio', { name: 'Automatic' }));
    expect(screen.queryByLabelText(/Estimated value per item/i)).not.toBeInTheDocument();
    expect(screen.getByText('Estimated total today')).toBeVisible();
    expect(screen.queryByLabelText(/Annual rate|Residual value/)).not.toBeInTheDocument();
    expect(screen.getByText(/estimate updates daily/)).toBeVisible();
    await user.click(screen.getByText(/Physical Asset Details/i));
    await user.selectOptions(screen.getByLabelText(/^Condition$/), 'GOOD');
    expect(screen.queryByLabelText(/Useful Life/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Manual' }));
    expect(screen.getByLabelText(/Estimated value per item/i)).toHaveValue('12,300');
    await user.click(screen.getByRole('radio', { name: 'Automatic' }));
    await user.click(screen.getByRole('button', { name: /Create Asset/i }));
    await waitFor(() =>
      expect(mockOnSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          valuationMode: 'AUTOMATIC',
          condition: 'GOOD',
          currentPrice: '0',
          purchasePrice: '15000',
        })
      )
    );
  });

  it('requires a positive acquisition value and keeps the last known price of a collectible', async () => {
    renderWithProviders(
      <AssetForm initialType="COLLECTIBLE" onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );
    const user = userEvent.setup();
    fireEvent.change(screen.getByLabelText(/Asset Name/i), { target: { value: 'Camera' } });
    await user.click(screen.getByRole('radio', { name: 'Automatic' }));
    await user.click(screen.getByRole('button', { name: /Create Asset/i }));
    expect(await screen.findByText(/positive acquisition value/)).toBeVisible();
    expect(screen.getByText(/last known value/)).toBeVisible();
    expect(screen.queryByLabelText(/Annual rate|Residual value/)).not.toBeInTheDocument();
    expect(mockOnSubmit).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Purchase price per item/i), {
      target: { value: '1200' },
    });
    await user.click(screen.getByRole('button', { name: /Create Asset/i }));
    await waitFor(() =>
      expect(mockOnSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ valuationMode: 'AUTOMATIC', purchasePrice: '1200' })
      )
    );
    const submitted = mockOnSubmit.mock.calls[0][0];
    expect(submitted).not.toHaveProperty('depreciationRate');
    expect(submitted).not.toHaveProperty('residualPercent');
  });

  it('keeps a planned physical item out of current value without requiring users to zero it manually', async () => {
    renderWithProviders(
      <AssetForm initialType="VEHICLE" onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );
    fireEvent.change(screen.getByLabelText(/Asset Name/i), { target: { value: 'Next car' } });
    fireEvent.change(screen.getByLabelText(/Purchase price per item/i), {
      target: { value: '25000' },
    });
    await userEvent.selectOptions(screen.getByLabelText(/acquisition/i), 'PLANNED');
    expect(screen.queryByRole('radio', { name: 'Automatic' })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Estimated value per item/i)).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: /Create Asset/i }));
    await waitFor(() =>
      expect(mockOnSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ acquisitionType: 'PLANNED', currentPrice: '0' })
      )
    );
  });

  describe('Rendering', () => {
    it('should render all required form fields', () => {
      renderWithProviders(<AssetForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      expect(screen.getByLabelText(/Asset Name/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Asset Type/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Quantity/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Purchase Price/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Current Price/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Purchase Date/i, { selector: 'input' })).toBeInTheDocument();
    });

    it('should show "Create Asset" button for new asset', () => {
      renderWithProviders(<AssetForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      expect(screen.getByRole('button', { name: /create asset/i })).toBeInTheDocument();
    });

    it('should show Cancel button', () => {
      renderWithProviders(<AssetForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      expect(screen.getByRole('button', { name: /cancel/i })).toBeInTheDocument();
    });

    it('should render asset type options', () => {
      renderWithProviders(<AssetForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const typeSelect = screen.getByLabelText(/Asset Type/i) as HTMLSelectElement;
      // STOCK, ETF, CRYPTO, BOND, MUTUAL_FUND, COMMODITY, VEHICLE, JEWELRY, COLLECTIBLE, ELECTRONICS, FURNITURE, OTHER = 12
      expect(typeSelect.options.length).toBeGreaterThanOrEqual(10);
    });

    it('should show symbol field for financial assets', () => {
      renderWithProviders(<AssetForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      // Default type is STOCK, so symbol should be visible
      expect(screen.getByLabelText(/Symbol/i)).toBeInTheDocument();
    });

    it('should render notes field', () => {
      renderWithProviders(<AssetForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      expect(screen.getByLabelText(/Notes/i)).toBeInTheDocument();
    });
  });

  describe('Validation', () => {
    it('should show error when name is empty on submit', async () => {
      const user = userEvent.setup();
      renderWithProviders(<AssetForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      // Wait for useEffect/reset to complete - purchase date gets set by defaultValues
      const purchaseDateInput = screen.getByLabelText(/Purchase Date/i, { selector: 'input' });
      await waitFor(() => {
        expect(purchaseDateInput).toHaveValue();
      });

      // Ensure the name field is empty (it should be by default after reset)
      const nameInput = screen.getByLabelText(/Asset Name/i);
      await user.clear(nameInput);

      // Set currency to valid value via mock selector (Controller-based)
      const currencySelector = screen.getByTestId('currency-selector');
      fireEvent.change(currencySelector, { target: { value: 'USD' } });

      // Set valid numeric values so only name validation fails
      const quantityInput = screen.getByLabelText(/Quantity/i);
      await user.clear(quantityInput);
      await user.type(quantityInput, '10');

      const purchasePriceInput = screen.getByLabelText(/Purchase Price/i);
      await user.clear(purchasePriceInput);
      await user.type(purchasePriceInput, '100');

      const currentPriceInput = screen.getByLabelText(/Current Price/i);
      await user.clear(currentPriceInput);
      await user.type(currentPriceInput, '100');

      const submitButton = screen.getByRole('button', { name: /create asset/i });
      await user.click(submitButton);

      await waitFor(() => {
        expect(screen.getByText(/Name is required/i)).toBeInTheDocument();
      });
      expect(mockOnSubmit).not.toHaveBeenCalled();
    });

    it('should show error when quantity is negative', async () => {
      const user = userEvent.setup();
      renderWithProviders(<AssetForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      // Wait for useEffect/reset to complete
      const purchaseDateInput = screen.getByLabelText(/Purchase Date/i, { selector: 'input' });
      await waitFor(() => {
        expect(purchaseDateInput).toHaveValue();
      });

      // Fill required name
      const nameInput = screen.getByLabelText(/Asset Name/i);
      await user.type(nameInput, 'Test Asset');

      // Set currency to valid value
      const currencySelector = screen.getByTestId('currency-selector');
      fireEvent.change(currencySelector, { target: { value: 'USD' } });

      // Negative units remain invalid, including for holdings.
      const quantityInput = screen.getByLabelText(/Quantity/i);
      fireEvent.change(quantityInput, { target: { value: '-1' } });

      // Set valid purchase and current prices so only quantity fails
      const purchasePriceInput = screen.getByLabelText(/Purchase Price/i);
      fireEvent.change(purchasePriceInput, { target: { value: '100' } });

      const currentPriceInput = screen.getByLabelText(/Current Price/i);
      fireEvent.change(currentPriceInput, { target: { value: '100' } });

      // Submit via fireEvent.submit on the form for reliable async handling
      const form = document.querySelector('form')!;
      fireEvent.submit(form);

      await waitFor(
        () => {
          expect(screen.getByText(/at least 0/i)).toBeInTheDocument();
        },
        { timeout: 3000 }
      );
      expect(mockOnSubmit).not.toHaveBeenCalled();
    });

    it('should show error when purchase price is negative', async () => {
      const user = userEvent.setup();
      renderWithProviders(<AssetForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      // Wait for useEffect/reset to complete
      const purchaseDateInput = screen.getByLabelText(/Purchase Date/i, { selector: 'input' });
      await waitFor(() => {
        expect(purchaseDateInput).toHaveValue();
      });

      // Fill required fields
      const nameInput = screen.getByLabelText(/Asset Name/i);
      await user.type(nameInput, 'Test Asset');

      // Set currency to valid value
      const currencySelector = screen.getByTestId('currency-selector');
      fireEvent.change(currencySelector, { target: { value: 'USD' } });

      // Set quantity to valid value
      const quantityInput = screen.getByLabelText(/Quantity/i);
      fireEvent.change(quantityInput, { target: { value: '10' } });

      // Set purchase price to 0
      const purchasePriceInput = screen.getByLabelText(/Purchase Price/i);
      fireEvent.change(purchasePriceInput, { target: { value: '-1' } });

      // Set current price to valid value
      const currentPriceInput = screen.getByLabelText(/Current Price/i);
      fireEvent.change(currentPriceInput, { target: { value: '100' } });

      // Submit via fireEvent.submit on the form for reliable async handling
      const form = document.querySelector('form')!;
      fireEvent.submit(form);

      await waitFor(
        () => {
          expect(screen.getByText(/at least 0/i)).toBeInTheDocument();
        },
        { timeout: 3000 }
      );
      expect(mockOnSubmit).not.toHaveBeenCalled();
    });

    it('should show error when current price is negative', async () => {
      const user = userEvent.setup();
      renderWithProviders(<AssetForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      // Wait for useEffect/reset to complete
      const purchaseDateInput = screen.getByLabelText(/Purchase Date/i, { selector: 'input' });
      await waitFor(() => {
        expect(purchaseDateInput).toHaveValue();
      });

      // Fill required fields
      const nameInput = screen.getByLabelText(/Asset Name/i);
      await user.type(nameInput, 'Test Asset');

      // Set currency to valid value
      const currencySelector = screen.getByTestId('currency-selector');
      fireEvent.change(currencySelector, { target: { value: 'USD' } });

      // Set quantity to valid value
      const quantityInput = screen.getByLabelText(/Quantity/i);
      fireEvent.change(quantityInput, { target: { value: '10' } });

      // Set purchase price to valid value
      const purchasePriceInput = screen.getByLabelText(/Purchase Price/i);
      fireEvent.change(purchasePriceInput, { target: { value: '100' } });

      // Set current price to 0
      const currentPriceInput = screen.getByLabelText(/Current Price/i);
      fireEvent.change(currentPriceInput, { target: { value: '-1' } });

      // Submit via fireEvent.submit on the form for reliable async handling
      const form = document.querySelector('form')!;
      fireEvent.submit(form);

      await waitFor(
        () => {
          expect(screen.getByText(/at least 0/i)).toBeInTheDocument();
        },
        { timeout: 3000 }
      );
      expect(mockOnSubmit).not.toHaveBeenCalled();
    });
  });

  describe('Submission', () => {
    it('retains exact quantity and prices when saving an existing asset', async () => {
      const asset = {
        id: 1,
        userId: 1,
        name: 'Precise asset',
        type: 'VEHICLE',
        acquisitionType: 'PURCHASE',
        quantity: 2,
        purchasePrice: 10006858.91125675,
        currentPrice: 10006858.91125675,
        currency: 'EUR',
        purchaseDate: '2026-01-01',
        exactValues: {
          quantity: '2.000000000000000001',
          purchasePrice: '10006858.9112567483',
          currentPrice: '10006858.9112567484',
        },
      } as Asset;
      renderWithProviders(
        <AssetForm asset={asset} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
      );
      await userEvent.setup().click(screen.getByRole('button', { name: /update asset/i }));
      await waitFor(() =>
        expect(mockOnSubmit).toHaveBeenCalledWith(expect.objectContaining(asset.exactValues))
      );
    });

    it('sends explicit null after clearing an existing linked account', async () => {
      const asset: Asset = {
        id: 1,
        userId: 1,
        name: 'Car',
        type: 'VEHICLE',
        acquisitionType: 'PURCHASE',
        quantity: 1,
        purchasePrice: 1000,
        currentPrice: 1000,
        currency: 'EUR',
        purchaseDate: '2026-01-01',
        accountId: 1,
        lastUpdated: '',
        createdAt: '',
        updatedAt: '',
        totalValue: 1000,
        totalCost: 1000,
        unrealizedGain: 0,
        gainPercentage: 0,
        holdingDays: 0,
      };
      renderWithProviders(
        <AssetForm asset={asset} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
      );
      await userEvent
        .setup()
        .selectOptions(screen.getByRole('combobox', { name: 'Linked account' }), '');
      fireEvent.submit(screen.getByRole('button', { name: /update asset/i }).closest('form')!);
      await waitFor(() =>
        expect(mockOnSubmit).toHaveBeenCalledWith(expect.objectContaining({ accountId: null }))
      );
    });

    it('should call onCancel when Cancel button is clicked', async () => {
      const user = userEvent.setup();
      renderWithProviders(<AssetForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const cancelButton = screen.getByRole('button', { name: /cancel/i });
      await user.click(cancelButton);

      expect(mockOnCancel).toHaveBeenCalledTimes(1);
    });
  });

  describe('Loading state', () => {
    it('should disable Cancel button when isLoading is true', () => {
      renderWithProviders(
        <AssetForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} isLoading={true} />
      );

      expect(screen.getByRole('button', { name: /cancel/i })).toBeDisabled();
    });
  });

  describe('Physical asset fields', () => {
    it('should show physical asset fields when type is VEHICLE', async () => {
      renderWithProviders(<AssetForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const typeSelect = screen.getByLabelText(/Asset Type/i);
      fireEvent.change(typeSelect, { target: { value: 'VEHICLE' } });

      await waitFor(() => {
        expect(screen.getByLabelText(/Condition/i, { selector: 'select' })).toBeInTheDocument();
        expect(screen.getByLabelText(/Brand/i, { selector: 'input' })).toBeInTheDocument();
        expect(screen.getByLabelText(/Model/i, { selector: 'input' })).toBeInTheDocument();
      });
    });

    it('should hide symbol field for physical asset types', async () => {
      renderWithProviders(<AssetForm onSubmit={mockOnSubmit} onCancel={mockOnCancel} />);

      const typeSelect = screen.getByLabelText(/Asset Type/i);
      fireEvent.change(typeSelect, { target: { value: 'JEWELRY' } });

      await waitFor(() => {
        expect(screen.queryByLabelText(/Symbol/i)).not.toBeInTheDocument();
      });
    });
  });
  it('saves a zero-cost physical asset with zero current value and an expired warranty', async () => {
    const asset: Asset = {
      id: 1,
      userId: 1,
      name: 'Gifted car',
      type: 'VEHICLE',
      acquisitionType: 'GIFT',
      quantity: 1,
      purchasePrice: 0,
      currentPrice: 0,
      currency: 'EUR',
      purchaseDate: '2020-01-01',
      warrantyExpiration: '2021-01-01',
      lastUpdated: '',
      createdAt: '',
      updatedAt: '',
      totalValue: 0,
      totalCost: 0,
      unrealizedGain: 0,
      gainPercentage: 0,
      holdingDays: 0,
    };
    renderWithProviders(
      <AssetForm asset={asset} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );
    await userEvent.setup().click(screen.getByRole('button', { name: /update asset/i }));
    await waitFor(() =>
      expect(mockOnSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          acquisitionType: 'GIFT',
          purchasePrice: '0',
          currentPrice: '0',
          warrantyExpiration: '2021-01-01',
        })
      )
    );
  });
  it('sends explicit clears for ordinary physical-asset metadata', async () => {
    const asset: Asset = {
      id: 1,
      userId: 1,
      name: 'Asset ' + 'a'.repeat(180),
      type: 'ELECTRONICS',
      quantity: 1,
      purchasePrice: 500,
      currentPrice: 400,
      currency: 'EUR',
      purchaseDate: '2020-01-01',
      notes: 'n'.repeat(800),
      serialNumber: 'serial',
      brand: 'b'.repeat(180),
      model: 'model',
      condition: 'GOOD',
      warrantyExpiration: '2027-01-01',
      usefulLifeYears: 5,
      lastUpdated: '',
      createdAt: '',
      updatedAt: '',
      totalValue: 400,
      totalCost: 500,
      unrealizedGain: -100,
      gainPercentage: -20,
      holdingDays: 1,
    };
    renderWithProviders(
      <AssetForm asset={asset} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /update asset/i }));
    await waitFor(() =>
      expect(mockOnSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ notes: asset.notes, brand: asset.brand, name: asset.name })
      )
    );
    mockOnSubmit.mockClear();
    for (const label of [
      /^Notes/i,
      /^Serial Number/i,
      /^Brand$/i,
      /^Model$/i,
      /^Warranty/i,
      /^Useful Life/i,
    ]) {
      const input = screen.getByLabelText(label);
      const details = input.closest('details');
      if (details) details.open = true;
      fireEvent.change(input, { target: { value: '' } });
    }
    await user.selectOptions(screen.getByLabelText(/^Condition/i), '');
    await user.click(screen.getByRole('button', { name: /update asset/i }));
    await waitFor(() =>
      expect(mockOnSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          notes: '',
          serialNumber: '',
          brand: '',
          model: '',
          condition: null,
          warrantyExpiration: null,
          usefulLifeYears: null,
        })
      )
    );
  });
  it('updates the default purchase valuation until the user explicitly changes it', async () => {
    renderWithProviders(
      <AssetForm
        purchaseMode
        initialType="VEHICLE"
        onSubmit={mockOnSubmit}
        onCancel={mockOnCancel}
      />
    );
    fireEvent.change(screen.getByLabelText(/Asset Name/i), { target: { value: 'Car' } });
    fireEvent.change(screen.getByLabelText(/Purchase price per item/i), {
      target: { value: '123.000000000000000001' },
    });
    expect(screen.getByLabelText(/Estimated value per item/i)).toHaveValue(
      '123.000000000000000001'
    );
    fireEvent.change(screen.getByLabelText(/Estimated value per item/i), {
      target: { value: '99.000000000000000001' },
    });
    fireEvent.change(screen.getByLabelText(/Purchase price per item/i), {
      target: { value: '150' },
    });
    expect(screen.getByLabelText(/Estimated value per item/i)).toHaveValue('99.000000000000000001');
    fireEvent.click(screen.getByRole('button', { name: /Create Asset/i }));
    await waitFor(() =>
      expect(mockOnSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ purchasePrice: '150', currentPrice: '99.000000000000000001' })
      )
    );
  });

  it.each(['', '0', '0.123456789012345678'])(
    'preserves an optional gift received value %s',
    async received => {
      renderWithProviders(
        <AssetForm initialType="VEHICLE" onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
      );
      fireEvent.change(screen.getByLabelText(/Asset Name/i), { target: { value: 'Gift' } });
      await userEvent.selectOptions(screen.getByLabelText(/acquisition/i), 'GIFT');
      fireEvent.change(screen.getByLabelText('Total value when received'), {
        target: { value: received },
      });
      fireEvent.click(screen.getByRole('button', { name: /Create Asset/i }));
      await waitFor(() =>
        expect(mockOnSubmit).toHaveBeenCalledWith(
          expect.objectContaining({ acquisitionType: 'GIFT', receivedValue: received || null })
        )
      );
    }
  );

  it('rejects a negative gift valuation without submitting it', async () => {
    renderWithProviders(
      <AssetForm initialType="VEHICLE" onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );
    fireEvent.change(screen.getByLabelText(/Asset Name/i), { target: { value: 'Gift' } });
    await userEvent.selectOptions(screen.getByLabelText(/acquisition/i), 'GIFT');
    fireEvent.change(screen.getByLabelText('Total value when received'), {
      target: { value: '-1' },
    });
    fireEvent.submit(screen.getByLabelText(/Asset Name/i).closest('form')!);
    await waitFor(() => expect(screen.getByText(/valid price|at least 0/i)).toBeInTheDocument());
    expect(mockOnSubmit).not.toHaveBeenCalled();
  });

  it.each(['PURCHASE', 'GIFT', 'PLANNED'] as const)(
    'accepts a future date only for PLANNED ownership (%s)',
    async acquisition => {
      renderWithProviders(
        <AssetForm initialType="VEHICLE" onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
      );
      fireEvent.change(screen.getByLabelText(/Asset Name/i), { target: { value: 'Future car' } });
      await userEvent.selectOptions(screen.getByLabelText(/acquisition/i), acquisition);
      const date = document.getElementById('purchaseDate')!;
      fireEvent.change(date, { target: { value: '2099-01-01' } });
      fireEvent.submit(date.closest('form')!);
      if (acquisition === 'PLANNED')
        await waitFor(() =>
          expect(mockOnSubmit).toHaveBeenCalledWith(
            expect.objectContaining({ purchaseDate: '2099-01-01', currentPrice: '0' })
          )
        );
      else {
        expect(await screen.findByText(/Choose a date on or before/)).toBeInTheDocument();
        expect(mockOnSubmit).not.toHaveBeenCalled();
      }
    }
  );

  it('validates currency and notes before submitting an otherwise valid physical item', async () => {
    renderWithProviders(
      <AssetForm initialType="VEHICLE" onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );
    fireEvent.change(screen.getByLabelText(/Asset Name/i), { target: { value: 'Car' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Currency' }), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText(/Notes/i), { target: { value: 'n'.repeat(1001) } });
    fireEvent.click(screen.getByRole('button', { name: /Create Asset/i }));
    expect(await screen.findByText('Notes are too long')).toBeInTheDocument();
    expect(mockOnSubmit).not.toHaveBeenCalled();
  });

  it('locks investment-ledger ownership fields while allowing a current-price correction', async () => {
    const asset: Asset = {
      id: 1,
      userId: 1,
      accountId: 1,
      name: 'Ledger holding',
      type: 'STOCK',
      quantity: 2,
      purchasePrice: 10,
      currentPrice: 20,
      currency: 'EUR',
      purchaseDate: '2024-01-01',
      lastUpdated: '',
      createdAt: '',
      updatedAt: '',
      totalValue: 40,
      totalCost: 20,
      unrealizedGain: 20,
      gainPercentage: 100,
      holdingDays: 1,
      investmentTracked: true,
    };
    renderWithProviders(
      <AssetForm asset={asset} onSubmit={mockOnSubmit} onCancel={mockOnCancel} />
    );
    expect(screen.getByRole('combobox', { name: 'Linked account' })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: 'Currency' })).toBeDisabled();
    expect(screen.getByLabelText(/Purchase Date/i, { selector: 'input' })).toBeDisabled();
    expect(screen.getByLabelText(/Quantity/i, { selector: 'input' })).toHaveAttribute('readonly');
    expect(screen.getByText(/edit the linked transactions to correct them/i)).toBeVisible();
    expect(screen.getByLabelText(/Quantity/i, { selector: 'input' })).toHaveAccessibleDescription(
      /investment ledger/i
    );
    expect(screen.queryByRole('option', { name: /Vehicle/i })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Current Price/i), {
      target: { value: '20.000000000000000001' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Update Asset/i }));
    await waitFor(() =>
      expect(mockOnSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          currentPrice: '20.000000000000000001',
          accountId: 1,
          quantity: '2',
          purchasePrice: '10',
        })
      )
    );
  });
});
