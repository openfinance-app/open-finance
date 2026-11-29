import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import EstimatedInterestCard from './EstimatedInterestCard';
import { renderWithProviders, mockAuthentication } from '@/test/test-utils';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import type { IEstimatedInterestSummary } from '@/types/dashboard';

// Mock ConvertedAmount
vi.mock('../ui/ConvertedAmount', () => ({
  ConvertedAmount: ({ amount, currency }: any) => (
    <span data-testid="converted-amount">
      {amount} {currency}
    </span>
  ),
}));

// Mock useSecondaryConversion
vi.mock('@/hooks/useSecondaryConversion', () => ({
  useSecondaryConversion: () => ({
    convert: (v: number) => v,
    secondaryCurrency: 'USD',
    secondaryExchangeRate: 1,
  }),
}));

// Mock SimpleSelect to render a plain <select>
vi.mock('../ui/SimpleSelect', () => ({
  SimpleSelect: ({ value, onChange, children }: any) => (
    <select data-testid="filter-select" value={value} onChange={onChange}>
      {children}
    </select>
  ),
}));

const mockNavigate = vi.fn();
vi.mock('react-router', async importOriginal => {
  const actual = await importOriginal<typeof import('react-router')>();
  return { ...actual, useNavigate: () => mockNavigate };
});

const baseSummary: IEstimatedInterestSummary = {
  totalEarned: 1250.5,
  totalProjected: 1500,
  currency: 'EUR',
  accounts: [
    {
      accountId: 1,
      accountName: 'Savings Account',
      interestEarned: 800,
      projectedInterest: 2000,
    },
    {
      accountId: 2,
      accountName: 'Loan Account',
      interestEarned: 450.5,
      projectedInterest: -500,
    },
  ],
};

const emptySummary: IEstimatedInterestSummary = {
  totalEarned: 0,
  totalProjected: 0,
  currency: 'EUR',
  accounts: [],
};

describe('EstimatedInterestCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthentication();
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('renders title and subtitle', () => {
    renderWithProviders(<EstimatedInterestCard summary={baseSummary} period="MONTHLY" />);
    expect(screen.getByText('Estimated Interest')).toBeInTheDocument();
  });

  it('uses each entity’s institution logo even when account and liability IDs match', async () => {
    server.use(
      http.get('/api/v1/institutions', () =>
        HttpResponse.json([
          { id: 11, logo: '/savings-bank.svg' },
          { id: 22, logo: '/lender.svg' },
        ])
      )
    );
    const summary = {
      ...baseSummary,
      accounts: [
        { ...baseSummary.accounts[0], accountId: 1, institutionId: 11 },
        { ...baseSummary.accounts[1], accountId: 1, institutionId: 22 },
        { ...baseSummary.accounts[0], accountId: 3, accountName: 'Unbranded' },
      ],
    };
    renderWithProviders(<EstimatedInterestCard summary={summary} period="1M" />);
    const savings = within(screen.getByRole('button', { name: /Savings Account/ }));
    const loan = within(screen.getByRole('button', { name: /Loan Account/ }));
    expect(await savings.findByAltText('')).toHaveAttribute('src', '/savings-bank.svg');
    const logo = loan.getByAltText('');
    expect(logo).toHaveAttribute('src', '/lender.svg');
    fireEvent.error(logo);
    expect(loan.queryByAltText('')).toBeNull();
    expect(screen.getByRole('button', { name: /Unbranded/ }).querySelector('img')).toBeNull();
  });

  it('renders total earned amount', () => {
    renderWithProviders(<EstimatedInterestCard summary={baseSummary} period="MONTHLY" />);
    expect(screen.getByText('Total Earned')).toBeInTheDocument();
    // Total earned should show as converted amount
    const amounts = screen.getAllByTestId('converted-amount');
    expect(amounts.length).toBeGreaterThanOrEqual(1);
  });

  it('labels the projection as the current calendar year independently of the selected period', () => {
    const { rerender } = renderWithProviders(
      <EstimatedInterestCard summary={baseSummary} period="YTD" />
    );
    const label = `Projected for ${new Date().getFullYear()}`;
    expect(screen.getByText(`${label}:`)).toBeInTheDocument();
    expect(screen.queryByText(/Projected Next Year/)).not.toBeInTheDocument();
    rerender(<EstimatedInterestCard summary={baseSummary} period="1M" />);
    expect(screen.getByText(`${label}:`)).toBeInTheDocument();
  });

  it('keeps the calendar-year projection consistent when filtering accounts and liabilities', async () => {
    const user = userEvent.setup();
    renderWithProviders(<EstimatedInterestCard summary={baseSummary} period="YTD" />);
    const projection = screen.getByText(`Projected for ${new Date().getFullYear()}:`);
    expect(projection).toHaveTextContent('1500 EUR');
    await user.selectOptions(screen.getByRole('combobox'), 'ACCOUNTS');
    expect(projection).toHaveTextContent('2000 EUR');
    await user.selectOptions(screen.getByRole('combobox'), 'LIABILITIES');
    expect(projection).toHaveTextContent('-500 EUR');
  });

  it('renders account breakdown', () => {
    renderWithProviders(<EstimatedInterestCard summary={baseSummary} period="MONTHLY" />);
    expect(screen.getByText('Savings Account')).toBeInTheDocument();
    expect(screen.getByText('Loan Account')).toBeInTheDocument();
  });

  it('renders no data message when accounts are empty', () => {
    renderWithProviders(<EstimatedInterestCard summary={emptySummary} period="MONTHLY" />);
    expect(screen.getByText('No interest data available for this period.')).toBeInTheDocument();
  });

  it('renders filter select with options', () => {
    renderWithProviders(<EstimatedInterestCard summary={baseSummary} period="MONTHLY" />);
    const select = screen.getByTestId('filter-select');
    expect(select).toBeInTheDocument();
  });

  it('filters accounts when filter type changes', async () => {
    const user = userEvent.setup();
    renderWithProviders(<EstimatedInterestCard summary={baseSummary} period="MONTHLY" />);
    const select = screen.getByTestId('filter-select');
    await user.selectOptions(select, 'LIABILITIES');
    // After filtering to liabilities, only negative projectedInterest accounts show
    expect(screen.getByText('Loan Account')).toBeInTheDocument();
  });
});

describe('EstimatedInterestCard navigation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthentication();
  });

  it('opens account details for positive projected interest', async () => {
    const user = userEvent.setup();
    renderWithProviders(<EstimatedInterestCard summary={baseSummary} period="MONTHLY" />);
    await user.click(screen.getByRole('button', { name: 'View details for Savings Account' }));
    expect(mockNavigate).toHaveBeenCalledWith('/accounts?recordId=1');
  });

  it('opens liability details for negative projected interest', async () => {
    const user = userEvent.setup();
    renderWithProviders(<EstimatedInterestCard summary={baseSummary} period="MONTHLY" />);
    await user.click(screen.getByRole('button', { name: 'View details for Loan Account' }));
    expect(mockNavigate).toHaveBeenCalledWith('/liabilities?recordId=2');
  });

  it('keeps repaid loans in the liabilities filter and opens their details', async () => {
    const user = userEvent.setup();
    const summary: IEstimatedInterestSummary = {
      totalEarned: -2,
      totalProjected: 0,
      currency: 'EUR',
      accounts: [
        {
          accountId: 10,
          accountName: 'Repaid loan',
          interestEarned: -2,
          projectedInterest: 0,
          sourceType: 'LIABILITY',
        },
      ],
    };
    renderWithProviders(<EstimatedInterestCard summary={summary} period="1Y" />);
    await user.selectOptions(screen.getByRole('combobox'), 'LIABILITIES');
    await user.click(screen.getByRole('button', { name: 'View details for Repaid loan' }));
    expect(mockNavigate).toHaveBeenCalledWith('/liabilities?recordId=10');
    await user.selectOptions(screen.getByRole('combobox'), 'ACCOUNTS');
    expect(
      screen.queryByRole('button', { name: 'View details for Repaid loan' })
    ).not.toBeInTheDocument();
  });
});
