import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import BorrowingCapacityCard from './BorrowingCapacityCard';
import { renderWithProviders, mockAuthentication } from '@/test/test-utils';
import i18n from '@/test/i18n-test';
import type { IBorrowingCapacity } from '@/types/dashboard';

vi.mock('@/components/ui/ConvertedAmount', () => ({
  ConvertedAmount: ({ amount, currency }: any) => (
    <span data-testid="converted-amount">
      {amount} {currency}
    </span>
  ),
}));

vi.mock('@/hooks/useSecondaryConversion', () => ({
  useSecondaryConversion: () => ({
    convert: (v: number) => v,
    secondaryCurrency: 'USD',
    secondaryExchangeRate: 1,
  }),
}));

const excellentCapacity: IBorrowingCapacity = {
  availableBorrowingCapacity: 69674.27,
  debtToIncomeRatio: 15,
  monthlyIncome: 5000,
  monthlyExpenses: 3000,
  monthlyDebtPayments: 750,
  recommendedMaxBorrowing: 776.68,
  financialHealthStatus: 'EXCELLENT',
  analysisPeriod: 90,
  analysisMonths: 3,
  borrowingTermYears: 10,
  estimatedTotalRepayable: 93201.6,
  borrowingRatePercent: 6.09,
  borrowingRateFallback: false,
  borrowingLoanType: 'PERSONAL_LOAN',
  debtToIncomeCeilingPercent: 40,
  currency: 'EUR',
};

const poorCapacity: IBorrowingCapacity = {
  ...excellentCapacity,
  debtToIncomeRatio: 55,
  financialHealthStatus: 'POOR',
  availableBorrowingCapacity: 0,
  recommendedMaxBorrowing: 0,
  estimatedTotalRepayable: 0,
  borrowingRatePercent: null,
  borrowingLoanType: null,
  borrowingTermYears: 0,
};

describe('BorrowingCapacityCard', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    vi.clearAllMocks();
    mockAuthentication();
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('does not describe an empty financial history as excellent', () => {
    renderWithProviders(
      <BorrowingCapacityCard
        capacity={{
          ...excellentCapacity,
          monthlyIncome: 0,
          debtToIncomeRatio: 0,
          financialHealthStatus: 'INSUFFICIENT_DATA',
        }}
      />
    );
    expect(screen.getByText(/Add income and expense transactions/)).toBeInTheDocument();
    expect(screen.queryByText(/Excellent financial position/)).not.toBeInTheDocument();
  });

  it('shows the terms, estimated principal and repayment details in three visible rows', () => {
    renderWithProviders(<BorrowingCapacityCard capacity={excellentCapacity} />);
    expect(screen.getByText('Borrowing Capacity')).toBeInTheDocument();
    expect(screen.getByText('No salary recorded · 3-month income average')).toBeInTheDocument();
    const terms = screen.getByText('Personal loan · 10 years at 6.09% fixed');
    const summary = terms.parentElement!;
    expect(summary.children).toHaveLength(3);
    expect(summary.children[0]).toBe(terms);
    expect(summary.children[1]).toHaveTextContent('Estimated principal 69674.27 EUR');
    expect(summary.children[2]).toHaveTextContent('Repay 93201.6 EUR · excl. fees & insurance');
    expect(summary.children[2]).toBeVisible();
  });

  it('identifies the salary payment and distinguishes the ceiling from the current debt ratio', () => {
    renderWithProviders(
      <BorrowingCapacityCard
        capacity={{
          ...excellentCapacity,
          salaryPaymentDate: '2026-09-28',
          debtToIncomeCeilingPercent: 35,
          debtToIncomeRatio: 15.56,
        }}
      />
    );
    expect(screen.getByText(/Latest salary payment/)).toHaveTextContent('2026');
    expect(screen.getByText('15.6%')).toBeInTheDocument();
    expect(screen.getByText('Borrowing ceiling of 35% of income')).toBeInTheDocument();
    expect(screen.queryByText(/income average/)).not.toBeInTheDocument();
  });

  it('shows the mortgage term in French with the full configured rate', async () => {
    await i18n.changeLanguage('fr');
    localStorage.setItem('open_finance_number_format', '1 234,56');
    renderWithProviders(
      <BorrowingCapacityCard
        capacity={{
          ...excellentCapacity,
          borrowingTermYears: 20,
          borrowingRatePercent: 3.375,
          borrowingLoanType: 'MORTGAGE',
        }}
      />
    );
    expect(screen.getByText('Prêt immobilier · 20 ans à 3,375 % fixe')).toBeInTheDocument();
  });

  it.each([
    ['en', 'Personal loan · 10 years · 7.82% default fixed rate'],
    ['fr', 'Prêt perso · 10 ans · 7,82 % fixe par défaut'],
  ])('labels the fallback beside the estimated rate in %s', async (language, label) => {
    await i18n.changeLanguage(language);
    localStorage.setItem('open_finance_number_format', language === 'fr' ? '1 234,56' : '1,234.56');
    renderWithProviders(
      <BorrowingCapacityCard
        capacity={{ ...excellentCapacity, borrowingRatePercent: 7.82, borrowingRateFallback: true }}
      />
    );
    expect(screen.getByText(label)).toBeVisible();
    expect(screen.getByText('69674.27 EUR')).toBeVisible();
  });

  it('renders financial health status badge', () => {
    renderWithProviders(<BorrowingCapacityCard capacity={excellentCapacity} />);
    expect(screen.getByText('EXCELLENT')).toBeInTheDocument();
  });

  it('renders debt-to-income ratio', () => {
    renderWithProviders(<BorrowingCapacityCard capacity={excellentCapacity} />);
    expect(screen.getByText('15.0%')).toBeInTheDocument();
  });

  it('renders financial breakdown sections', () => {
    renderWithProviders(<BorrowingCapacityCard capacity={excellentCapacity} />);
    expect(screen.getByText('Monthly Income')).toBeInTheDocument();
    expect(screen.getByText('Monthly Expenses')).toBeInTheDocument();
    expect(screen.getByText('Monthly Debt Payments')).toBeInTheDocument();
    expect(screen.getByText('Maximum new monthly payment')).toBeInTheDocument();
  });

  it('renders excellent insight for low DTI', () => {
    renderWithProviders(<BorrowingCapacityCard capacity={excellentCapacity} />);
    expect(screen.getByText('Insight:')).toBeInTheDocument();
  });

  it('renders poor health status', () => {
    renderWithProviders(<BorrowingCapacityCard capacity={poorCapacity} />);
    expect(screen.getByText(/Poor/i)).toBeInTheDocument();
    expect(screen.queryByText(/years at|Repay /)).not.toBeInTheDocument();
    expect(screen.getByText('55.0%')).toBeInTheDocument();
  });

  it('renders converted amounts', () => {
    renderWithProviders(<BorrowingCapacityCard capacity={excellentCapacity} />);
    const amounts = screen.getAllByTestId('converted-amount');
    // Should have: available capacity, income, expenses, debt, recommended
    expect(amounts.length).toBeGreaterThanOrEqual(5);
  });
});
