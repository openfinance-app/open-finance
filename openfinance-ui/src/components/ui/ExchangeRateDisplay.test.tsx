import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import { ExchangeRateDisplay, ExchangeRateInline } from './ExchangeRateDisplay';
import { renderWithProviders, mockAuthentication } from '@/test/test-utils';
import { useLatestExchangeRate } from '@/hooks/useCurrency';

const defaultRate = {
  data: undefined,
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
  isFetching: false,
};

// Mock hooks
vi.mock('@/hooks/useCurrency', () => ({
  useLatestExchangeRate: vi.fn().mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
    isFetching: false,
  }),
}));

vi.mock('@/components/ui/ConvertedAmount', () => ({
  ConvertedAmount: ({
    amount,
    currency,
    convertedAmount,
    baseCurrency,
  }: {
    amount: number;
    currency: string;
    convertedAmount?: number;
    baseCurrency?: string;
  }) => (
    <span data-testid="converted-amount">
      {amount} {currency}
      {convertedAmount !== undefined && convertedAmount !== null
        ? ` ≈ ${convertedAmount} ${baseCurrency}`
        : ''}
    </span>
  ),
}));

vi.mock('@/utils/currency', async importOriginal => {
  const actual = await importOriginal<typeof import('@/utils/currency')>();
  return {
    ...actual,
    formatExchangeRate: (rate: number) => rate.toFixed(4),
  };
});

describe('ExchangeRateDisplay', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mockAuthentication();
    const { useLatestExchangeRate } = await import('@/hooks/useCurrency');
    (useLatestExchangeRate as ReturnType<typeof vi.fn>).mockReturnValue(defaultRate);
  });

  it.each([true, false])(
    'refresh requests work in compact mode %s and lock while fetching',
    compact => {
      const refetch = vi.fn();
      const hook = useLatestExchangeRate as ReturnType<typeof vi.fn>;
      hook.mockReturnValue({
        ...defaultRate,
        data: { rate: 0.9, inverseRate: 1 / 0.9, fromCurrency: 'USD', toCurrency: 'EUR' },
        refetch,
      });
      const { rerender } = renderWithProviders(
        <ExchangeRateDisplay from="USD" to="EUR" compact={compact} showRefresh />
      );
      const button = compact
        ? screen.getByTitle('Refresh exchange rate')
        : screen.getByRole('button', { name: 'Refresh' });
      fireEvent.click(button);
      expect(refetch).toHaveBeenCalledOnce();
      hook.mockReturnValue({
        ...defaultRate,
        data: { rate: 0.9, inverseRate: 1 / 0.9 },
        refetch,
        isFetching: true,
      });
      rerender(<ExchangeRateDisplay from="USD" to="EUR" compact={compact} showRefresh />);
      expect(
        compact
          ? screen.getByTitle('Refresh exchange rate')
          : screen.getByRole('button', { name: 'Refresh' })
      ).toBeDisabled();
    }
  );
  it('retries a failed rate request through the displayed recovery action', () => {
    const refetch = vi.fn();
    (useLatestExchangeRate as ReturnType<typeof vi.fn>).mockReturnValue({
      ...defaultRate,
      isError: true,
      refetch,
    });
    renderWithProviders(<ExchangeRateDisplay from="USD" to="EUR" showRefresh />);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it('renders "Same currency" when from and to are the same', () => {
    renderWithProviders(<ExchangeRateDisplay from="EUR" to="EUR" />);
    expect(screen.getByText('Same currency')).toBeInTheDocument();
  });

  it('renders loading state', async () => {
    const { useLatestExchangeRate } = await import('@/hooks/useCurrency');
    (useLatestExchangeRate as any).mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      refetch: vi.fn(),
      isFetching: false,
    });

    renderWithProviders(<ExchangeRateDisplay from="USD" to="EUR" />);
    expect(screen.getByText('Loading exchange rate...')).toBeInTheDocument();
  });

  it('renders error state', async () => {
    const { useLatestExchangeRate } = await import('@/hooks/useCurrency');
    (useLatestExchangeRate as any).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      refetch: vi.fn(),
      isFetching: false,
    });

    renderWithProviders(<ExchangeRateDisplay from="USD" to="EUR" />);
    expect(screen.getByText('Unable to load exchange rate')).toBeInTheDocument();
  });

  it('renders error state with retry button when showRefresh is true', async () => {
    const { useLatestExchangeRate } = await import('@/hooks/useCurrency');
    (useLatestExchangeRate as any).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      refetch: vi.fn(),
      isFetching: false,
    });

    renderWithProviders(<ExchangeRateDisplay from="USD" to="EUR" showRefresh />);
    expect(screen.getByText('Retry')).toBeInTheDocument();
  });

  it('renders compact mode with rate', async () => {
    const { useLatestExchangeRate } = await import('@/hooks/useCurrency');
    (useLatestExchangeRate as any).mockReturnValue({
      data: {
        rate: 0.85,
        inverseRate: 1.1765,
        rateDate: '2026-05-01',
        source: 'ECB',
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
      isFetching: false,
    });

    renderWithProviders(<ExchangeRateDisplay from="USD" to="EUR" compact />);
    expect(screen.getByText(/1 USD = 0\.8500 EUR/)).toBeInTheDocument();
  });

  it('renders compact mode with amount conversion', async () => {
    const { useLatestExchangeRate } = await import('@/hooks/useCurrency');
    (useLatestExchangeRate as any).mockReturnValue({
      data: {
        rate: 0.85,
        inverseRate: 1.1765,
        rateDate: '2026-05-01',
        source: 'ECB',
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
      isFetching: false,
    });

    renderWithProviders(<ExchangeRateDisplay from="USD" to="EUR" amount={100} compact />);
    expect(screen.getByText(/100 USD ≈ 85 EUR/)).toBeInTheDocument();
    expect(screen.getByText(/1 USD = 0\.8500 EUR/)).toBeInTheDocument();
  });

  it('renders full mode with exchange rate info', async () => {
    const { useLatestExchangeRate } = await import('@/hooks/useCurrency');
    (useLatestExchangeRate as any).mockReturnValue({
      data: {
        rate: 0.85,
        inverseRate: 1.1765,
        rateDate: '2026-05-01',
        source: 'ECB',
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
      isFetching: false,
    });

    renderWithProviders(<ExchangeRateDisplay from="USD" to="EUR" />);
    expect(screen.getByText('Exchange Rate')).toBeInTheDocument();
    expect(screen.getByText('Source: ECB')).toBeInTheDocument();
  });

  it('renders full mode with amount conversion', async () => {
    const { useLatestExchangeRate } = await import('@/hooks/useCurrency');
    (useLatestExchangeRate as any).mockReturnValue({
      data: {
        rate: 0.85,
        inverseRate: 1.1765,
        rateDate: '2026-05-01',
        source: 'ECB',
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
      isFetching: false,
    });

    renderWithProviders(<ExchangeRateDisplay from="USD" to="EUR" amount={100} />);
    expect(screen.getByTestId('converted-amount')).toBeInTheDocument();
    expect(screen.getByText('100 USD ≈ 85 EUR')).toBeInTheDocument();
  });

  it('renders refresh button when showRefresh is true in full mode', async () => {
    const { useLatestExchangeRate } = await import('@/hooks/useCurrency');
    (useLatestExchangeRate as any).mockReturnValue({
      data: {
        rate: 0.85,
        inverseRate: 1.1765,
        rateDate: '2026-05-01',
        source: 'ECB',
      },
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
      isFetching: false,
    });

    renderWithProviders(<ExchangeRateDisplay from="USD" to="EUR" showRefresh />);
    expect(screen.getByText('Refresh')).toBeInTheDocument();
  });
});

describe('ExchangeRateInline', () => {
  it('does not show a cached latest rate while a caller is loading a dated rate', () => {
    vi.mocked(useLatestExchangeRate).mockReturnValue({
      ...defaultRate,
      data: { rate: 0.9 },
    } as ReturnType<typeof useLatestExchangeRate>);
    renderWithProviders(<ExchangeRateInline from="USD" to="EUR" fetchRate={false} />);
    expect(screen.getByText('Rate unavailable')).toBeInTheDocument();
    expect(screen.queryByText(/1 USD =/)).not.toBeInTheDocument();
  });
  beforeEach(async () => {
    vi.clearAllMocks();
    mockAuthentication();
    const { useLatestExchangeRate } = await import('@/hooks/useCurrency');
    (useLatestExchangeRate as ReturnType<typeof vi.fn>).mockReturnValue(defaultRate);
  });

  it('omits a redundant same-currency exchange rate', () => {
    renderWithProviders(<ExchangeRateInline from="EUR" to="EUR" />);
    expect(screen.queryByText(/1 EUR|unavailable|Loading/)).not.toBeInTheDocument();
  });
  it.each(['loading', 'error', 'available'] as const)(
    'shows the fetched inline rate state: %s',
    state => {
      (useLatestExchangeRate as ReturnType<typeof vi.fn>).mockReturnValue({
        ...defaultRate,
        isLoading: state === 'loading',
        isError: state === 'error',
        data: { rate: 0.9 },
      });
      renderWithProviders(<ExchangeRateInline from="USD" to="EUR" />);
      expect(
        screen.getByText(
          state === 'loading'
            ? 'Loading rate...'
            : state === 'error'
              ? 'Rate unavailable'
              : '1 USD = 0.9000 EUR'
        )
      ).toBeVisible();
    }
  );

  it('renders a provided fixed rate with the hint and does not depend on the fetched rate', () => {
    // Fixed-rate mode ignores the fetched rate (mocked to undefined above).
    // formatExchangeRate is mocked to toFixed(4) in this file, so 0.9 renders as "0.9000".
    renderWithProviders(
      <ExchangeRateInline from="USD" to="EUR" rate={0.9} hint="rate at time of transaction" />
    );
    expect(screen.getByText(/1\s*USD\s*=\s*0\.9000\s*EUR/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'rate at time of transaction' })).toBeVisible();
    expect(screen.getByText('1 USD = 0.9000 EUR')).toHaveAccessibleDescription(
      'rate at time of transaction'
    );
  });
});
