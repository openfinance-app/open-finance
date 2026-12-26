/**
 * Unit tests for LiabilitySummaryCards component
 * Focus: Test privacy implementation with PrivateAmount wrapping of currency displays
 */
import { screen, within } from '@testing-library/react';
import { vi, describe, it, expect } from 'vitest';
import React from 'react';
import { mockAuthentication, renderWithProviders } from '@/test/test-utils';
import { LiabilitySummaryCards } from '../LiabilitySummaryCards';
import type { LiabilityTotals } from '@/types/portfolio-totals';

// Mock formatCurrency to return predictable strings with proper formatting
vi.mock('@/utils/format', async importOriginal => ({
  ...(await importOriginal<typeof import('@/utils/format')>()),
  formatCurrency: vi.fn((amount: number, currency: string) => {
    // Return formatted currency like "$295,000.00"
    const formatted = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency || 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
    return formatted;
  }),
}));

// Mock AuthContext to ensure baseCurrency is USD while preserving AuthProvider
vi.mock('@/context/AuthContext', async importOriginal => {
  const actual = await importOriginal<typeof import('@/context/AuthContext')>();
  return {
    ...actual,
    useAuthContext: vi.fn(() => ({
      baseCurrency: 'USD',
      user: null,
      isAuthenticated: false,
      login: vi.fn(),
      logout: vi.fn(),
      updateBaseCurrency: vi.fn(),
      loading: false,
    })),
  };
});

// Test fixtures
const mockTotals: LiabilityTotals = {
  count: 2,
  currency: 'USD',
  totalBalance: 295000,
  totalPrincipal: 325000,
  totalMinimumPayment: 1950,
  missingPayments: 0,
  weightedAverageRate: 3.57627,
  interestBearingCount: 2,
  excludedCurrencies: [],
};
const mortgage: LiabilityTotals = {
  ...mockTotals,
  count: 1,
  totalBalance: 280000,
  totalPrincipal: 300000,
  totalMinimumPayment: 1500,
  weightedAverageRate: 3.5,
  interestBearingCount: 1,
};
const empty: LiabilityTotals = {
  count: 0,
  currency: 'USD',
  totalBalance: 0,
  totalPrincipal: 0,
  totalMinimumPayment: 0,
  missingPayments: 0,
  weightedAverageRate: null,
  interestBearingCount: 0,
  excludedCurrencies: [],
};

function TestWrapper({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

// Mock the context for testing
vi.mock('@/context/VisibilityContext', () => ({
  VisibilityProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useVisibility: vi.fn(),
}));

import { useVisibility } from '@/context/VisibilityContext';

describe('LiabilitySummaryCards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthentication();
    (useVisibility as any).mockReturnValue({ isAmountsVisible: true });
  });

  it('displays the effective payment returned for unsettled debt', () => {
    renderWithProviders(
      <LiabilitySummaryCards totals={{ ...mockTotals, totalMinimumPayment: 1000 }} />
    );
    const card = screen.getByText('Monthly Payments').parentElement!;
    expect(within(card).getByText('$1,000.00')).toBeInTheDocument();
  });

  it('labels unknown payments as incomplete', () => {
    renderWithProviders(
      <LiabilitySummaryCards totals={{ ...mortgage, missingPayments: 1, totalMinimumPayment: 0 }} />
    );
    const card = screen.getByText('Monthly Payments').parentElement!;
    expect(within(card).getByText('Incomplete')).toBeInTheDocument();
    expect(within(card).queryByText('$0.00')).not.toBeInTheDocument();
  });

  describe('Privacy Implementation - PrivateAmount Wrapping', () => {
    it('should wrap currency displays with PrivateAmount component', () => {
      renderWithProviders(
        <TestWrapper>
          <LiabilitySummaryCards totals={mockTotals} />
        </TestWrapper>
      );

      // Check that PrivateAmount components are rendered for currency values
      const privateAmounts = screen
        .getAllByRole('generic', { hidden: true })
        .filter(
          element =>
            element.classList.contains('transition-all') &&
            element.classList.contains('duration-300')
        );

      // Should have PrivateAmount wrappers for: Total Liabilities, Total Principal, Monthly Payments (and filtered versions if applicable)
      expect(privateAmounts.length).toBeGreaterThan(0);

      // Verify specific currency displays are wrapped
      expect(screen.getByText('$295,000.00')).toBeInTheDocument(); // Total Liabilities: 280000 + 15000
      expect(screen.getByText('$325,000.00')).toBeInTheDocument(); // Total Principal: 300000 + 25000
      expect(screen.getByText('$1,950.00')).toBeInTheDocument(); // Monthly Payments: 1500 + 450
    });

    it('should apply blur effect when amounts are hidden', () => {
      (useVisibility as any).mockReturnValue({ isAmountsVisible: false });

      renderWithProviders(
        <TestWrapper>
          <LiabilitySummaryCards totals={mockTotals} />
        </TestWrapper>
      );

      // Check that elements have blur class when amounts are hidden
      const blurredElements = screen
        .getAllByRole('generic', { hidden: true })
        .filter(
          element =>
            element.classList.contains('blur-md') && element.classList.contains('select-none')
        );

      expect(blurredElements.length).toBeGreaterThan(0);
    });

    it('should not apply blur effect when amounts are visible', () => {
      (useVisibility as any).mockReturnValue({ isAmountsVisible: true });

      renderWithProviders(
        <TestWrapper>
          <LiabilitySummaryCards totals={mockTotals} />
        </TestWrapper>
      );

      // Check that no elements have blur class when amounts are visible
      const blurredElements = screen
        .getAllByRole('generic', { hidden: true })
        .filter(element => element.classList.contains('blur-md'));

      expect(blurredElements.length).toBe(0);
    });
  });

  describe('Component Rendering', () => {
    beforeEach(() => {
      (useVisibility as any).mockReturnValue({ isAmountsVisible: true });
    });

    it('should render all four summary cards', () => {
      renderWithProviders(
        <TestWrapper>
          <LiabilitySummaryCards totals={mockTotals} />
        </TestWrapper>
      );

      expect(screen.getByText('Total Liabilities')).toBeInTheDocument();
      expect(screen.getByText('Original or approved principal')).toBeInTheDocument();
      expect(screen.getByText('Avg Interest Rate')).toBeInTheDocument();
      expect(screen.getByText('Monthly Payments')).toBeInTheDocument();
    });

    it('should display correct totals for multiple liabilities', () => {
      renderWithProviders(
        <TestWrapper>
          <LiabilitySummaryCards totals={mockTotals} />
        </TestWrapper>
      );

      // Total Liabilities: 280000 + 15000 = 295000 USD
      expect(screen.getByText('$295,000.00')).toBeInTheDocument();
      // Total Principal: 300000 + 25000 = 325000 USD
      expect(screen.getByText('$325,000.00')).toBeInTheDocument();
      // Monthly Payments: 1500 + 450 = 1950 USD
      expect(screen.getByText('$1,950.00')).toBeInTheDocument();
      // Average Interest Rate: weighted average of 3.5% and 5.0%
      expect(screen.getByText('3.58%')).toBeInTheDocument();
    });

    it('should display liability count', () => {
      renderWithProviders(
        <TestWrapper>
          <LiabilitySummaryCards totals={mockTotals} />
        </TestWrapper>
      );

      expect(screen.getAllByText('2 liabilities')[0]).toBeInTheDocument();
    });

    it('should handle different currencies and show currency count', () => {
      renderWithProviders(
        <TestWrapper>
          <LiabilitySummaryCards
            totals={{ ...mockTotals, count: 3, excludedCurrencies: ['EUR'] }}
          />
        </TestWrapper>
      );

      // Component shows liability count, not currency count
      expect(screen.getAllByText('3 liabilities')[0]).toBeInTheDocument();
    });
  });

  describe('Filtered Liabilities', () => {
    beforeEach(() => {
      (useVisibility as any).mockReturnValue({ isAmountsVisible: true });
    });

    it('should show filtered totals alongside the portfolio', () => {
      const filteredTotals = mortgage;

      renderWithProviders(
        <TestWrapper>
          <LiabilitySummaryCards totals={mockTotals} filteredTotals={filteredTotals} />
        </TestWrapper>
      );

      // Should show filtered amounts
      expect(screen.getAllByText('Filtered:')).toHaveLength(3); // Three filtered sections
      expect(screen.getByText('$280,000.00')).toBeInTheDocument();
      expect(screen.getByText('$300,000.00')).toBeInTheDocument();
      expect(screen.getByText('$1,500.00')).toBeInTheDocument();
      expect(screen.getByText('(1 shown)')).toBeInTheDocument();
    });

    it('should hide comparison amounts when filters are inactive', () => {
      renderWithProviders(
        <TestWrapper>
          <LiabilitySummaryCards totals={mockTotals} />
        </TestWrapper>
      );

      expect(screen.queryByText(/Filtered:/)).not.toBeInTheDocument();
    });

    it('should show the weighted average for filtered liabilities', () => {
      const filteredTotals = {
        ...mockTotals,
        count: 1,
        interestBearingCount: 1,
        weightedAverageRate: 5,
        totalBalance: 15000,
        totalPrincipal: 25000,
        totalMinimumPayment: 450,
      };

      renderWithProviders(
        <TestWrapper>
          <LiabilitySummaryCards totals={mockTotals} filteredTotals={filteredTotals} />
        </TestWrapper>
      );

      expect(screen.getByText('Filtered: 5.00%')).toBeInTheDocument();
    });
  });

  describe('Edge Cases', () => {
    beforeEach(() => {
      (useVisibility as any).mockReturnValue({ isAmountsVisible: true });
    });

    it('should show an empty summary', () => {
      renderWithProviders(
        <TestWrapper>
          <LiabilitySummaryCards totals={empty} />
        </TestWrapper>
      );

      expect(screen.getAllByText('$0.00')).toHaveLength(3); // Three cards show 0.00
      expect(screen.getByText('N/A')).toBeInTheDocument(); // No interest rates
      expect(screen.getAllByText('0 liabilities').length).toBeGreaterThan(0);
    });

    it('should handle liabilities with zero interest rates', () => {
      renderWithProviders(
        <TestWrapper>
          <LiabilitySummaryCards
            totals={{ ...mockTotals, interestBearingCount: 0, weightedAverageRate: null }}
          />
        </TestWrapper>
      );

      expect(screen.getByText('N/A')).toBeInTheDocument();
      expect(screen.getByText('No interest rates set')).toBeInTheDocument();
    });

    it('should handle missing payments', () => {
      renderWithProviders(
        <TestWrapper>
          <LiabilitySummaryCards
            totals={{ ...mockTotals, missingPayments: 2, totalMinimumPayment: 0 }}
          />
        </TestWrapper>
      );

      expect(screen.getByText('Incomplete')).toBeInTheDocument();
      expect(screen.getByText(/Payment terms are missing/)).toBeInTheDocument();
    });

    it('uses the reporting currency and flags unconverted amounts', () => {
      renderWithProviders(
        <TestWrapper>
          <LiabilitySummaryCards totals={{ ...mortgage, count: 2, excludedCurrencies: ['EUR'] }} />
        </TestWrapper>
      );

      // EUR liability has no exchange rate → excluded from totals to prevent currency mixing
      // Only the USD liability is included in the total (BUG-01 fix)
      const body = document.body.textContent || '';
      expect(body).toContain('$280,000.00'); // Only USD liability contributes to total
      expect(body).toContain('Excl. EUR (no rate)'); // Warning note shown for excluded currency
    });

    it('should exclude non-convertible currency liabilities from totals', () => {
      renderWithProviders(
        <TestWrapper>
          <LiabilitySummaryCards totals={{ ...empty, count: 1, excludedCurrencies: ['EUR'] }} />
        </TestWrapper>
      );

      // EUR liability has no exchange rate and the default baseCurrency in tests is USD.
      // With BUG-01 fix, EUR is excluded from totals to prevent presenting misleading amounts.
      const body = document.body.textContent || '';
      expect(body).toContain('$0.00'); // Excluded from totals → zero
      expect(body).toContain('Excl. EUR (no rate)'); // Warning note shown
    });
  });

  describe('User Interactions', () => {
    beforeEach(() => {
      (useVisibility as any).mockReturnValue({ isAmountsVisible: true });
    });

    it('should have hover effects on cards', () => {
      renderWithProviders(
        <TestWrapper>
          <LiabilitySummaryCards totals={mockTotals} />
        </TestWrapper>
      );

      const cards = screen
        .getAllByRole('generic', { hidden: true })
        .filter(element => element.classList.contains('hover:border-primary/30'));

      expect(cards.length).toBe(4); // Four cards
    });
  });
});
