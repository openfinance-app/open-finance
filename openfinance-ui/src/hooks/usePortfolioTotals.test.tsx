import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { useAccountsSearch, useAccountTotals } from '@/hooks/useAccounts';
import { useAssetsSearch, useAssetTotals } from '@/hooks/useAssets';
import { useLiabilitiesPaged, useLiabilityTotals } from '@/hooks/useLiabilities';
import { usePropertiesSearch, usePropertyTotals } from '@/hooks/useRealEstate';
import { createTestQueryClient, mockAuthentication, renderWithProviders } from '@/test/test-utils';
import apiClient from '@/services/apiClient';
import { decimalValue } from '@/utils/exact-decimal';

vi.mock('@/services/apiClient', () => ({ default: { get: vi.fn() } }));
vi.mock('@/hooks/useSecurityConfig', async original => ({
  ...(await original<typeof import('@/hooks/useSecurityConfig')>()),
  useSecurityConfig: () => ({ data: { encryptionEnabled: true } }),
}));

function Portfolio({ page = 0, keyword = 'a&b', enabled = true }) {
  const criteria = { page, size: page ? 10 : 20, sort: page ? 'name,desc' : 'name,asc' };
  const filter = {
    ...criteria,
    keyword,
    keywordRegex: true,
    amountCurrencyMode: 'NATIVE' as const,
  };
  const account = {
    ...filter,
    balanceExact: '0.00',
    isActive: false,
    capital: 'available' as const,
  };
  const liability = {
    ...criteria,
    search: keyword,
    searchRegex: true,
    balanceMin: 0,
    archiveStatus: 'active' as const,
  };
  const asset = {
    ...filter,
    valueMin: 0,
    group: 'PHYSICAL' as const,
    purchaseDateFrom: '2025-01-01',
  };
  const property = { ...filter, priceMin: 0, isActive: true, hasMortgage: false };
  useAccountsSearch(account);
  useLiabilitiesPaged(liability);
  useAssetsSearch(asset);
  usePropertiesSearch(property);
  const accounts = useAccountTotals(account, enabled);
  const assets = useAssetTotals(asset, enabled);
  const properties = usePropertyTotals(property, enabled);
  const loans = useLiabilityTotals(liability, enabled);
  const all = [accounts, assets, properties, loans];
  if (all.some(q => q.isError)) return <p role="alert">Failed</p>;
  if (!all.every(q => q.isSuccess)) return <p>Loading</p>;
  return <output>{decimalValue(accounts.data, 'totalBalance')}</output>;
}

const get = vi.mocked(apiClient.get);
const requests = () =>
  get.mock.calls.filter(([url]) =>
    /^\/(accounts|assets|real-estate|liabilities)\/(totals|search|paged)/.test(url)
  );
const summaries = () => requests().filter(([url]) => url.includes('/totals'));

const totals = {
  count: 2,
  currency: 'EUR',
  totalBalance: 9007199254740992,
  exactValues: { totalBalance: '9007199254740992.01' },
  byCurrency: { EUR: { nativeTotal: 9007199254740992, baseCurrencyTotal: 9007199254740992 } },
  totalValue: 200,
  totalCost: 150,
  totalGain: 50,
  assetCount: 2,
  excludedFromPerformance: 0,
  priceUpdates: { count: 0, staleCount: 0 },
  hasPerformance: true,
  missingCurrencies: [],
  totalMortgageDebt: 120,
  totalEquity: 80,
  totalRentalIncome: 0,
  excludedCount: 0,
  totalPrincipal: 120,
  totalMinimumPayment: 300,
  missingPayments: 0,
  interestBearingCount: 2,
  excludedCurrencies: [],
};

describe('Portfolio summary requests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthentication();
    get.mockResolvedValue({ data: totals });
  });

  it.each([
    ['/accounts/totals', { ...totals, byCurrency: null }],
    ['/assets/totals', []],
    ['/assets/totals', { ...totals, exactValues: { totalValue: 'invalid' } }],
    ['/assets/totals', { ...totals, missingCurrencies: undefined }],
    ['/liabilities/totals', { ...totals, excludedCurrencies: null }],
    ['/real-estate/totals', { ...totals, totalEquity: null }],
  ] as const)(
    'reports an incomplete %s response instead of rendering partial figures',
    async (endpoint, data) => {
      get.mockImplementation(url =>
        Promise.resolve({ data: url.startsWith(endpoint) ? data : totals })
      );
      renderWithProviders(<Portfolio />);
      expect(await screen.findByRole('alert')).toHaveTextContent('Failed');
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    }
  );

  it('accepts a complete account response even when a foreign currency cannot be converted', async () => {
    const missingRate = {
      count: 1,
      currency: 'EUR',
      totalBalance: null,
      byCurrency: { GBP: { nativeTotal: 100, baseCurrencyTotal: null } },
    };
    get.mockImplementation(async url => ({
      data: url.startsWith('/accounts/totals') ? missingRate : totals,
    }));
    renderWithProviders(<Portfolio />);
    expect(await screen.findByRole('status')).toBeEmptyDOMElement();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('uses the same filters as each list without retrieving more rows or rounding the result', async () => {
    const { mockEncryptionKey } = mockAuthentication();
    renderWithProviders(<Portfolio />);
    expect(await screen.findByText('9007199254740992.01')).toBeVisible();
    expect(requests()).toHaveLength(8);
    expect(summaries()).toHaveLength(4);
    for (const [url, options] of summaries()) {
      const [path, query] = url.split('?');
      const list = requests().find(([request]) =>
        request.startsWith(
          path.replace('/totals', path.startsWith('/liabilities') ? '/paged?' : '/search?')
        )
      );
      const filters = new URLSearchParams(list?.[0].split('?')[1]);
      for (const field of ['sort', 'size', 'page']) filters.delete(field);
      expect(Object.fromEntries(new URLSearchParams(query))).toEqual(Object.fromEntries(filters));
      expect([...filters.values()]).toContain('a&b');
      expect(options?.headers).toMatchObject({ 'X-Encryption-Session': mockEncryptionKey });
      expect(options?.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it('does not request disabled comparisons or repeat totals when paging or sorting', async () => {
    const { rerender } = renderWithProviders(<Portfolio enabled={false} />, {
      queryClient: createTestQueryClient(),
    });
    await waitFor(() => expect(requests()).toHaveLength(4));
    expect(summaries()).toHaveLength(0);
    rerender(<Portfolio />);
    expect(await screen.findByText('9007199254740992.01')).toBeVisible();
    rerender(<Portfolio page={1} />);
    await waitFor(() => expect(requests()).toHaveLength(12));
    expect(summaries()).toHaveLength(4);
    rerender(<Portfolio page={1} keyword="new" />);
    await waitFor(() => expect(summaries()).toHaveLength(8));
  });

  it('cancels obsolete summary requests when the search changes', async () => {
    get.mockImplementation(() => new Promise(() => {}));
    const { rerender } = renderWithProviders(<Portfolio />, {
      queryClient: createTestQueryClient(),
    });
    await waitFor(() => expect(summaries()).toHaveLength(4));
    const signals = summaries().map(([, options]) => options?.signal);
    rerender(<Portfolio keyword="replacement" />);
    await waitFor(() => expect(signals.every(signal => signal?.aborted)).toBe(true));
  });
});
