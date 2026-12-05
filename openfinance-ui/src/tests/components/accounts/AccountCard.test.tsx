import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import { renderWithProviders, mockAuthentication, userEvent } from '@/test/test-utils';
import { AccountCard } from '@/components/accounts/AccountCard';
import type { Account } from '@/types/account';
import { useInterestEstimate } from '@/hooks/useAccounts';

// ---------------------------------------------------------------------------
// Mock hooks
// ---------------------------------------------------------------------------
vi.mock('@/hooks/useSecondaryConversion', () => ({
  useSecondaryConversion: () => ({
    convert: (amount: number) => amount * 1.1,
    secondaryCurrency: 'EUR',
    secondaryExchangeRate: 1.1,
  }),
}));

vi.mock('@/hooks/useAccounts', () => ({
  useInterestEstimate: vi.fn(() => ({ data: null })),
}));

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const baseAccount: Account = {
  id: 1,
  userId: 1,
  name: 'Checking Account',
  type: 'CHECKING',
  currency: 'USD',
  balance: 5000,
  isActive: true,
  createdAt: '2026-01-01T00:00:00Z',
};

const mockOnEdit = vi.fn();
const mockOnDelete = vi.fn();
const mockOnClose = vi.fn();
const mockOnReopen = vi.fn();
const mockOnViewDetail = vi.fn();

describe('AccountCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useInterestEstimate).mockReturnValue({ data: null } as unknown as ReturnType<
      typeof useInterestEstimate
    >);
    mockAuthentication();
    Element.prototype.scrollIntoView = vi.fn();
  });

  describe('Rendering', () => {
    it('converts interest figures using the same rate as the balance', () => {
      vi.mocked(useInterestEstimate).mockReturnValue({
        data: { historicalAccumulated: 100, estimate: 200 },
      } as unknown as ReturnType<typeof useInterestEstimate>);
      renderWithProviders(
        <AccountCard
          account={{
            ...baseAccount,
            isInterestEnabled: true,
            balanceInBaseCurrency: 4000,
            baseCurrency: 'EUR',
            exchangeRate: 0.8,
            isConverted: true,
          }}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
        />
      );
      expect(screen.getByText('€80.00')).toBeVisible();
      expect(screen.getByText('€160.00')).toBeVisible();
      expect(screen.queryByText('$100.00')).not.toBeInTheDocument();
    });

    it('should render account name', () => {
      renderWithProviders(
        <AccountCard account={baseAccount} onEdit={mockOnEdit} onDelete={mockOnDelete} />
      );
      expect(screen.getByText('Checking Account')).toBeInTheDocument();
    });

    it('should render account type label', () => {
      renderWithProviders(
        <AccountCard account={baseAccount} onEdit={mockOnEdit} onDelete={mockOnDelete} />
      );
      // The type label is translated ("Checking"), account name is "Checking Account"
      expect(screen.getByText('Checking')).toBeInTheDocument();
    });

    it('should render balance', () => {
      renderWithProviders(
        <AccountCard account={baseAccount} onEdit={mockOnEdit} onDelete={mockOnDelete} />
      );
      expect(screen.getByText(/5,000|5000/)).toBeInTheDocument();
    });

    it('should render institution name when provided', () => {
      const accountWithInstitution: Account = {
        ...baseAccount,
        institution: { id: 1, name: 'Chase Bank' },
      };
      renderWithProviders(
        <AccountCard account={accountWithInstitution} onEdit={mockOnEdit} onDelete={mockOnDelete} />
      );
      expect(screen.getByText('Chase Bank')).toBeInTheDocument();
    });

    it('should render institution logo when provided', () => {
      const accountWithLogo: Account = {
        ...baseAccount,
        institution: { id: 1, name: 'Chase Bank', logo: 'https://example.com/logo.png' },
      };
      renderWithProviders(
        <AccountCard account={accountWithLogo} onEdit={mockOnEdit} onDelete={mockOnDelete} />
      );
      // The logo img has alt="" so it's presentation role; use querySelector
      const logo = document.querySelector('img[src="https://example.com/logo.png"]');
      expect(logo).toBeInTheDocument();
    });

    it('should use type icon when no institution logo is provided', () => {
      renderWithProviders(
        <AccountCard account={baseAccount} onEdit={mockOnEdit} onDelete={mockOnDelete} />
      );
      // No img element for type icons (they are SVG/lucide)
      expect(screen.queryByRole('img')).not.toBeInTheDocument();
    });
  });

  it('shows lifetime earnings and the current calendar-year projection on interest accounts', () => {
    vi.mocked(useInterestEstimate).mockReturnValue({
      data: { estimate: 375.32, yearToDate: 294.51, historicalAccumulated: 789.66 },
    } as ReturnType<typeof useInterestEstimate>);
    renderWithProviders(
      <AccountCard
        account={{ ...baseAccount, isInterestEnabled: true }}
        onEdit={mockOnEdit}
        onDelete={mockOnDelete}
      />
    );
    expect(useInterestEstimate).toHaveBeenCalledWith(1);
    expect(screen.getByText('Total earned')).toBeInTheDocument();
    expect(screen.getByText('$789.66')).toBeInTheDocument();
    expect(screen.getByText('Proj. 1Y Net')).toBeInTheDocument();
    expect(screen.getByText('$375.32')).toBeInTheDocument();
    expect(screen.queryByText('Earned to date')).not.toBeInTheDocument();
    expect(screen.queryByText('$294.51')).not.toBeInTheDocument();
  });

  describe('Different account types', () => {
    const types: Account['type'][] = [
      'CHECKING',
      'SAVINGS',
      'CREDIT_CARD',
      'INVESTMENT',
      'CASH',
      'OTHER',
    ];

    types.forEach(type => {
      it(`should render ${type} account without errors`, () => {
        const account = { ...baseAccount, type };
        renderWithProviders(
          <AccountCard account={account} onEdit={mockOnEdit} onDelete={mockOnDelete} />
        );
        expect(screen.getByText('Checking Account')).toBeInTheDocument();
      });
    });
  });

  describe('Negative balance', () => {
    it('should render negative balance', () => {
      const account = { ...baseAccount, balance: -500 };
      renderWithProviders(
        <AccountCard account={account} onEdit={mockOnEdit} onDelete={mockOnDelete} />
      );
      expect(screen.getByText(/500/)).toBeInTheDocument();
    });
  });

  describe('Actions', () => {
    function renderCard(account: Account = baseAccount) {
      renderWithProviders(
        <AccountCard
          account={account}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onReopen={mockOnReopen}
          onClose={mockOnClose}
          onViewDetail={mockOnViewDetail}
        />
      );
      return screen.getByRole('button', { name: 'Actions for Checking Account' });
    }

    it.each([
      ['Edit account', mockOnEdit],
      ['Close account', mockOnClose],
      ['Delete account permanently', mockOnDelete],
    ] as const)('runs %s for the chosen account without opening details', async (name, action) => {
      const trigger = renderCard();
      const user = userEvent.setup();
      await user.click(trigger);
      expect(screen.queryByRole('menuitem', { name: 'Reopen account' })).not.toBeInTheDocument();
      await user.click(screen.getByRole('menuitem', { name }));
      expect(action).toHaveBeenCalledWith(baseAccount);
      expect(mockOnViewDetail).not.toHaveBeenCalled();
    });

    it('offers reopen for a closed account and supports keyboard selection', async () => {
      const account = { ...baseAccount, isActive: false };
      const trigger = renderCard(account);
      const user = userEvent.setup();
      trigger.focus();
      await user.keyboard('{ArrowDown}');
      expect(screen.queryByRole('menuitem', { name: 'Close account' })).not.toBeInTheDocument();
      await user.keyboard('{ArrowDown}{Enter}');
      expect(mockOnReopen).toHaveBeenCalledWith(account);
      expect(mockOnViewDetail).not.toHaveBeenCalled();
    });

    it('keeps converted accounts read-only', async () => {
      const user = userEvent.setup();
      await user.click(
        renderCard({ ...baseAccount, isActive: false, liabilityConvertedAt: '2026-01-05' })
      );
      expect(screen.getByRole('menuitem', { name: 'Edit account' })).toHaveAttribute(
        'aria-disabled',
        'true'
      );
      expect(screen.getByRole('menuitem', { name: 'Delete account permanently' })).toHaveAttribute(
        'aria-disabled',
        'true'
      );
      expect(screen.queryByRole('menuitem', { name: 'Reopen account' })).not.toBeInTheDocument();
    });

    it('omits reopen when no callback is available', async () => {
      renderWithProviders(
        <AccountCard
          account={{ ...baseAccount, isActive: false }}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
        />
      );
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Actions for Checking Account' }));
      expect(screen.queryByRole('menuitem', { name: 'Reopen account' })).not.toBeInTheDocument();
    });

    it('opens details from the card body and the account name', async () => {
      renderCard();
      fireEvent.click(screen.getByText('Checking', { exact: true }));
      const name = screen.getByRole('button', { name: 'Checking Account', exact: true });
      name.focus();
      await userEvent.setup().keyboard('{Enter}');
      expect(mockOnViewDetail).toHaveBeenCalledTimes(2);
      expect(mockOnViewDetail).toHaveBeenCalledWith(baseAccount);
    });
  });

  describe('Interest estimate', () => {
    it('should render without error when isInterestEnabled is true', () => {
      const accountWithInterest: Account = { ...baseAccount, isInterestEnabled: true };
      renderWithProviders(
        <AccountCard account={accountWithInterest} onEdit={mockOnEdit} onDelete={mockOnDelete} />
      );
      expect(screen.getByText('Checking Account')).toBeInTheDocument();
    });
  });
});
