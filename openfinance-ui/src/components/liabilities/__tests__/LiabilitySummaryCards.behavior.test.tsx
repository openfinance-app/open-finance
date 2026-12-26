import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { LiabilitySummaryCards } from '@/components/liabilities/LiabilitySummaryCards';
import type { LiabilityTotals } from '@/types/portfolio-totals';
import { mockAuthentication, renderWithProviders } from '@/test/test-utils';
import i18n from '@/test/i18n-test';

vi.mock('@/context/AuthContext', async original => ({
  ...(await original<typeof import('@/context/AuthContext')>()),
  useAuthContext: () => ({ baseCurrency: 'EUR' }),
}));
const totals: LiabilityTotals = {
  currency: 'EUR',
  count: 1,
  totalBalance: 100,
  totalPrincipal: 1000,
  totalMinimumPayment: 10,
  missingPayments: 0,
  interestBearingCount: 1,
  weightedAverageRate: 4,
  excludedCurrencies: [],
};

function card(key: string) {
  return screen.getByText(i18n.t(`summary.${key}`, { ns: 'liabilities' })).parentElement!;
}

describe('Debt totals distinguish known payments, missing rates and filtered amounts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthentication();
  });

  it.each([0, 10, 15])('shows a known monthly payment of %s including zero', payment => {
    renderWithProviders(
      <LiabilitySummaryCards totals={{ ...totals, totalMinimumPayment: payment }} />
    );
    expect(card('monthlyPayments')).toHaveTextContent(`€${payment.toFixed(2)}`);
    if (!payment)
      expect(card('monthlyPayments')).toHaveTextContent(
        i18n.t('summary.noPaymentsSet', { ns: 'liabilities' })
      );
  });

  it('displays all excluded currencies and keeps converted totals separate', () => {
    renderWithProviders(
      <LiabilitySummaryCards totals={{ ...totals, count: 3, excludedCurrencies: ['GBP', 'USD'] }} />
    );
    expect(card('totalLiabilities')).toHaveTextContent('€100.00');
    expect(card('totalLiabilities')).toHaveTextContent('Excl. GBP, USD (no rate)');
    expect(card('originalPrincipal')).toHaveTextContent('€1,000.00');
    expect(card('monthlyPayments')).toHaveTextContent('€10.00');
  });

  it('keeps global and filtered payments and debt exact beyond safe integer precision', () => {
    const exact = '9007199254740992.02';
    const large = {
      ...totals,
      totalBalance: Number(exact),
      totalPrincipal: Number(exact),
      totalMinimumPayment: Number(exact),
      exactValues: { totalBalance: exact, totalPrincipal: exact, totalMinimumPayment: exact },
    };
    renderWithProviders(<LiabilitySummaryCards totals={large} filteredTotals={large} />);
    for (const key of ['totalLiabilities', 'originalPrincipal', 'monthlyPayments']) {
      expect(within(card(key)).getAllByText('€9,007,199,254,740,992.02')).toHaveLength(2);
    }
  });

  it('shows how many positive balances contribute to the weighted rate', () => {
    renderWithProviders(
      <LiabilitySummaryCards
        totals={{ ...totals, count: 3, interestBearingCount: 2, weightedAverageRate: 8 }}
      />
    );
    expect(card('avgInterestRate')).toHaveTextContent('8.00%');
    expect(card('avgInterestRate')).toHaveTextContent(
      i18n.t('summary.withInterest', { ns: 'liabilities', count: 2 })
    );
  });

  it('preserves filtered amounts when both counts match', () => {
    renderWithProviders(
      <LiabilitySummaryCards totals={totals} filteredTotals={{ ...totals, totalBalance: 25 }} />
    );
    expect(card('totalLiabilities')).toHaveTextContent('€100.00');
    expect(within(card('totalLiabilities')).getByText('€25.00')).toBeInTheDocument();
  });

  it('shows the empty filtered set without erasing the global totals', () => {
    renderWithProviders(
      <LiabilitySummaryCards
        totals={totals}
        filteredTotals={{
          ...totals,
          count: 0,
          totalBalance: 0,
          totalPrincipal: 0,
          totalMinimumPayment: 0,
          weightedAverageRate: null,
          interestBearingCount: 0,
        }}
      />
    );
    expect(card('totalLiabilities')).toHaveTextContent('€100.00');
    expect(card('totalLiabilities')).toHaveTextContent('€0.00');
    expect(card('avgInterestRate')).toHaveTextContent('N/A');
    expect(card('avgInterestRate')).not.toHaveTextContent(/NaN|Infinity/);
    expect(card('monthlyPayments')).toHaveTextContent('€0.00');
  });

  it('marks a filtered payment total as incomplete independently of global display', () => {
    renderWithProviders(
      <LiabilitySummaryCards
        totals={{ ...totals, count: 2, missingPayments: 1 }}
        filteredTotals={{ ...totals, totalMinimumPayment: 0, missingPayments: 1 }}
      />
    );
    expect(
      within(card('monthlyPayments')).getAllByText(
        i18n.t('summary.incompletePayments', { ns: 'liabilities' }),
        { exact: false }
      )
    ).toHaveLength(2);
    expect(card('monthlyPayments')).toHaveTextContent(
      i18n.t('summary.missingPayments', { ns: 'liabilities', count: 1 })
    );
    expect(card('monthlyPayments')).not.toHaveTextContent('€10.00');
  });
});
