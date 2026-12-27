import { openRecordActions, recordAction, chooseRecordAction } from '@/test/record-actions';
/**
 * Unit tests for LiabilityList component
 * Task: Test liability list display with progress bars and responsive cards
 *
 * Requirement 2.1: Test card activation opens the unified dialog
 */
import { screen, fireEvent, waitFor, within } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import React from 'react';
import { mockAuthentication, renderWithProviders, userEvent } from '@/test/test-utils';
import { BulkSelection } from '@/components/bulk/BulkSelection';
import { LiabilityList } from '../LiabilityList';
import * as useLiabilitiesModule from '@/hooks/useLiabilities';
import type { Liability } from '@/types/liability';

// Mock the hooks
vi.mock('@/hooks/useLiabilities', async importOriginal => {
  const actual = await importOriginal<typeof useLiabilitiesModule>();
  return {
    ...actual,
  };
});

// Mock Lucide icons
vi.mock('lucide-react', async importOriginal => ({
  ...(await importOriginal<typeof import('lucide-react')>()),
  Pencil: () => <div data-testid="pencil-icon" />,
  Trash2: () => <div data-testid="trash2-icon" />,
  CreditCard: () => <div data-testid="credit-card-icon" />,
}));

// Mock VisibilityContext
vi.mock('@/context/VisibilityContext', () => ({
  VisibilityProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useVisibility: vi.fn(() => ({ isAmountsVisible: true })),
}));

import { useVisibility } from '@/context/VisibilityContext';

// Mock UI components
vi.mock('@/components/ui/Badge', () => ({
  Badge: ({
    children,
    variant,
    size,
  }: React.ComponentProps<typeof import('@/components/ui/Badge').Badge>) => (
    <span data-testid="badge" data-variant={variant} data-size={size}>
      {children}
    </span>
  ),
}));

vi.mock('@/components/ConfirmationDialog', () => ({
  ConfirmationDialog: ({
    open,
    onOpenChange,
    onConfirm,
    title,
    description,
    confirmText,
    variant,
    children,
  }: React.ComponentProps<typeof import('@/components/ConfirmationDialog').ConfirmationDialog>) =>
    open ? (
      <div data-testid="confirmation-dialog">
        <h2>{title}</h2>
        <p>{description}</p>
        {children}
        <button onClick={onConfirm} data-variant={variant}>
          {confirmText}
        </button>
        <button onClick={() => onOpenChange(false)}>Cancel</button>
      </div>
    ) : null,
}));

// Test fixtures
const mockLiability: Liability = {
  id: 1,
  name: 'Home Mortgage',
  type: 'MORTGAGE' as const,
  principal: 300000,
  currentBalance: 280000,
  interestRate: 3.5,
  startDate: '2020-01-01',
  endDate: '2050-01-01',
  minimumPayment: 1500,
  currency: 'EUR',
  insurancePercentage: 0.5,
  additionalFees: 600,
  monthlyInsuranceCost: 125,
  totalInsuranceCost: 45000,
  totalCost: 520000,
  principalPaid: 20000,
  interestPaid: 35000,
  createdAt: '2020-01-01T00:00:00Z',
  updatedAt: '2024-01-01T00:00:00Z',
};

describe('LiabilityList', () => {
  const mockOnEdit = vi.fn();
  const mockOnDelete = vi.fn();
  const mockOnViewDetails = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthentication();
    Element.prototype.scrollIntoView = vi.fn();
  });

  describe('Opening details from a card', () => {
    it('opens the clicked card, including clicks on the balance area', async () => {
      const second = { ...mockLiability, id: 2, name: 'Car loan' };
      renderWithProviders(
        <LiabilityList
          liabilities={[mockLiability, second]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      await userEvent.click(screen.getAllByText('Current Balance')[1]);
      expect(mockOnViewDetails).toHaveBeenCalledExactlyOnceWith(second);
    });

    it.each(['click', '{Enter}', ' '])('activates the title once with %j', async key => {
      renderWithProviders(
        <LiabilityList
          liabilities={[mockLiability]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      const title = screen.getByRole('button', { name: mockLiability.name });
      if (key === 'click') await userEvent.click(title);
      else {
        title.focus();
        await userEvent.keyboard(key);
      }
      expect(mockOnViewDetails).toHaveBeenCalledExactlyOnceWith(mockLiability);
    });

    it('keeps selection, web links and the edit/delete menu independent of details', async () => {
      renderWithProviders(
        <BulkSelection resource="liabilities" items={[{ id: 1, label: mockLiability.name }]}>
          <LiabilityList
            liabilities={[{ ...mockLiability, notes: 'https://example.com' }]}
            onEdit={mockOnEdit}
            onDelete={mockOnDelete}
            onViewDetails={mockOnViewDetails}
          />
        </BulkSelection>
      );
      const checkbox = screen.getByRole('checkbox', { name: /Home Mortgage/ });
      await userEvent.click(checkbox);
      expect(checkbox).toBeChecked();
      await userEvent.click(screen.getByRole('link'));
      const menu = await openRecordActions();
      expect(menu.getAllByRole('menuitem')).toHaveLength(3);
      expect(menu.getByRole('menuitem', { name: 'Archive' })).toBeInTheDocument();
      expect(menu.queryByRole('menuitem', { name: /view liability details/i })).toBeNull();
      await chooseRecordAction(/edit liability/i);
      expect(mockOnEdit).toHaveBeenCalledOnce();
      expect(mockOnViewDetails).not.toHaveBeenCalled();
    });

    it('keeps the name as plain text without a details callback', () => {
      renderWithProviders(
        <LiabilityList liabilities={[mockLiability]} onEdit={mockOnEdit} onDelete={mockOnDelete} />
      );

      expect(screen.queryByRole('button', { name: mockLiability.name })).toBeNull();
      expect(screen.getByText(mockLiability.name)).toBeVisible();
    });
  });

  describe('Calendar/Schedule Button', () => {
    it('does NOT render separate Calendar/schedule button (regression test)', () => {
      renderWithProviders(
        <LiabilityList
          liabilities={[mockLiability]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      // Should not have any calendar or schedule related buttons
      const buttons = screen.getAllByRole('button');
      const hasCalendarButton = buttons.some(
        button =>
          button.textContent?.toLowerCase().includes('calendar') ||
          button.textContent?.toLowerCase().includes('schedule')
      );
      expect(hasCalendarButton).toBe(false);
    });
  });

  describe('Edit and Delete Buttons', () => {
    it('renders Edit and Delete buttons correctly', async () => {
      renderWithProviders(
        <LiabilityList
          liabilities={[mockLiability]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      expect(await recordAction(/edit liability/i)).toBeInTheDocument();
      expect(await recordAction(/delete liability/i)).toBeInTheDocument();
      expect(screen.getByTestId('pencil-icon')).toBeInTheDocument();
      expect(screen.getByTestId('trash2-icon')).toBeInTheDocument();
    });

    it('calls onEdit with correct liability when Edit button is clicked', async () => {
      renderWithProviders(
        <LiabilityList
          liabilities={[mockLiability]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      await chooseRecordAction(/edit liability/i);

      expect(mockOnEdit).toHaveBeenCalledTimes(1);
      expect(mockOnEdit).toHaveBeenCalledWith(mockLiability);
    });

    it('opens delete confirmation dialog when Delete button is clicked', async () => {
      renderWithProviders(
        <LiabilityList
          liabilities={[mockLiability]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      await chooseRecordAction(/delete liability/i);

      expect(mockOnViewDetails).not.toHaveBeenCalled();
      expect(screen.getByTestId('confirmation-dialog')).toBeInTheDocument();
      expect(screen.getByText('Delete Liability')).toBeInTheDocument();
      expect(
        screen.getByText(/Home Mortgage.*Net worth will be recalculated/i)
      ).toBeInTheDocument();
    });
  });

  describe('Empty State', () => {
    it('shows empty state when liabilities array is empty', () => {
      renderWithProviders(
        <LiabilityList
          liabilities={[]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      expect(
        screen.getByText('No liabilities found. Create your first liability!')
      ).toBeInTheDocument();
      expect(screen.getByTestId('credit-card-icon')).toBeInTheDocument();
    });
  });

  describe('Progress Bar Calculation', () => {
    it('calculates progress percentage correctly', () => {
      renderWithProviders(
        <LiabilityList
          liabilities={[mockLiability]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      // Principal: 300000, Current Balance: 280000
      // Paid: 300000 - 280000 = 20000
      // Progress: (20000 / 300000) * 100 = 6.67%
      expect(screen.getByText('Paid Off')).toBeInTheDocument();
      expect(screen.getByText('6.7%')).toBeInTheDocument();
      expect(screen.getByRole('progressbar', { name: 'Paid Off' })).toHaveAttribute(
        'aria-valuetext',
        '6.7%'
      );
    });

    it('shows 0% progress when principal is 0', () => {
      const zeroPrincipalLiability = { ...mockLiability, principal: 0 };

      renderWithProviders(
        <LiabilityList
          liabilities={[zeroPrincipalLiability]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      expect(screen.getByText('0.0%')).toBeInTheDocument();
    });
  });

  describe('Liability Display', () => {
    it('displays liability name and type badge', () => {
      renderWithProviders(
        <LiabilityList
          liabilities={[mockLiability]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      expect(screen.getByText('Home Mortgage')).toBeInTheDocument();
      expect(screen.getByText('Mortgage')).toHaveAttribute('data-variant', 'info');
    });

    it.each([
      ['PAID', 'Paid', 'success'],
      ['ACTIVE', 'Outstanding', 'secondary'],
      ['UNDRAWN', 'Undrawn', 'secondary'],
      ['NO_BALANCE', 'No outstanding balance', 'secondary'],
    ] as const)('shows %s as a compact status badge', (fundingStatus, label, variant) => {
      renderWithProviders(
        <LiabilityList
          liabilities={[{ ...mockLiability, fundingStatus }]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
        />
      );

      const status = screen.getByText(label);
      expect(status).toHaveAttribute('data-variant', variant);
      expect(status).toHaveAttribute('data-size', 'sm');
    });

    it('displays notes when present', () => {
      const liabilityWithNotes = { ...mockLiability, notes: 'Primary home loan' };
      renderWithProviders(
        <LiabilityList
          liabilities={[liabilityWithNotes]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      expect(screen.getByText('Primary home loan')).toBeInTheDocument();
    });

    it('displays balance information', () => {
      renderWithProviders(
        <LiabilityList
          liabilities={[mockLiability]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      expect(screen.getByText('Current Balance')).toBeInTheDocument();
      // Check currency appears in body text (may be split by PrivateAmount)
      const body = document.body.textContent || '';
      expect(body).toContain('€280,000');
      expect(screen.getByText('Original or approved principal')).toBeInTheDocument();
      expect(body).toContain('€300,000');
    });

    it('displays interest rate when present', () => {
      renderWithProviders(
        <LiabilityList
          liabilities={[mockLiability]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      // When both interestRate and insurancePercentage are present, column is labelled "Interest / Insurance"
      expect(screen.getByText('Interest / Insurance')).toBeInTheDocument();
      expect(screen.getByText(/3\.50%/)).toBeInTheDocument();
    });

    it('displays monthly payment when present and > 0', () => {
      renderWithProviders(
        <LiabilityList
          liabilities={[mockLiability]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      expect(screen.getByText('Monthly Payment')).toBeInTheDocument();
      // Check currency appears in body text (may be split by PrivateAmount)
      const body = document.body.textContent || '';
      expect(body).toContain('€1,500');
    });

    it('displays insurance rate when present and > 0', () => {
      renderWithProviders(
        <LiabilityList
          liabilities={[mockLiability]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      // Insurance rate is shown inline with interest rate: "3.50% / 0.50%"
      // The column header is "Interest / Insurance" (checked in the interest rate test)
      expect(screen.getByText(/0\.50%/)).toBeInTheDocument();
    });

    it('does not display insurance rate when 0 or undefined', () => {
      const liabilityWithoutInsurance = { ...mockLiability, insurancePercentage: undefined };
      const liabilityWithZeroInsurance = { ...mockLiability, insurancePercentage: 0 };

      const { rerender } = renderWithProviders(
        <LiabilityList
          liabilities={[liabilityWithoutInsurance]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      expect(screen.queryByText('Insurance Rate')).not.toBeInTheDocument();
      expect(screen.queryByText('0.00%')).not.toBeInTheDocument();

      rerender(
        <LiabilityList
          liabilities={[liabilityWithZeroInsurance]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      expect(screen.queryByText('Insurance Rate')).not.toBeInTheDocument();
    });

    it('displays end date information', () => {
      renderWithProviders(
        <LiabilityList
          liabilities={[mockLiability]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      expect(screen.getByText(/in \d+ months/)).toBeInTheDocument();
      expect(screen.getByText(/Contract ends/)).toHaveAttribute('datetime', mockLiability.endDate);
    });
  });

  describe('Institution Logo', () => {
    it('renders the institution logo when available', () => {
      const liabilityWithLogo: Liability = {
        ...mockLiability,
        institution: { id: 1, name: 'BNP Paribas', logo: 'data:image/png;base64,abc' },
      };

      renderWithProviders(
        <LiabilityList
          liabilities={[liabilityWithLogo]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      const logo = document.querySelector('img[src="data:image/png;base64,abc"]');
      expect(logo).toBeVisible();
      fireEvent.error(logo!);
      expect(logo).not.toBeVisible();
      expect(screen.getByText('BNP Paribas')).toBeVisible();
    });

    it('does not render a logo when the institution has none', () => {
      const liabilityWithInstitutionNoLogo: Liability = {
        ...mockLiability,
        institution: { id: 1, name: 'BNP Paribas' },
      };

      renderWithProviders(
        <LiabilityList
          liabilities={[liabilityWithInstitutionNoLogo]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      expect(document.querySelector('img')).not.toBeInTheDocument();
      // Institution name is still shown in the subline
      expect(screen.getByText(/BNP Paribas/)).toBeInTheDocument();
    });
  });

  describe('Multiple Liabilities', () => {
    it('shows correct count when multiple liabilities', () => {
      const liabilities = [mockLiability, { ...mockLiability, id: 2, name: 'Car Loan' }];

      renderWithProviders(
        <LiabilityList
          liabilities={liabilities}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      expect(screen.getByText('Showing 2 liabilities')).toBeInTheDocument();
    });
  });

  describe('Privacy Implementation - PrivateAmount Wrapping', () => {
    function setVisibility(isAmountsVisible: boolean): void {
      vi.mocked(useVisibility).mockReturnValue({
        isAmountsVisible,
        toggleAmountsVisibility: vi.fn(),
        setAmountsVisible: vi.fn(),
      });
    }

    it('should wrap currency displays with PrivateAmount when amounts are visible', () => {
      setVisibility(true);

      renderWithProviders(
        <LiabilityList
          liabilities={[mockLiability]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      // Check that PrivateAmount components are present (they have transition classes)
      const privateAmounts = document.querySelectorAll('.transition-all.duration-300');
      expect(privateAmounts.length).toBeGreaterThan(0);
    });

    it('should apply blur effect to currency displays when amounts are hidden', () => {
      setVisibility(false);

      renderWithProviders(
        <LiabilityList
          liabilities={[mockLiability]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      // Check that PrivateAmount components have blur classes
      const blurredAmounts = document.querySelectorAll('.blur-md.select-none');
      expect(blurredAmounts.length).toBeGreaterThan(0);
    });

    it('should set aria-hidden when amounts are hidden', () => {
      setVisibility(false);

      renderWithProviders(
        <LiabilityList
          liabilities={[mockLiability]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      // Check that PrivateAmount spans have aria-hidden=true
      const hiddenSpans = document.querySelectorAll('span[aria-hidden="true"]');
      expect(hiddenSpans.length).toBeGreaterThan(0);
    });
  });

  describe('Delete confirmation', () => {
    it('keeps the confirmation open and reports a failed deletion', async () => {
      mockOnDelete.mockRejectedValueOnce(new Error('Request failed'));
      renderWithProviders(
        <LiabilityList liabilities={[mockLiability]} onEdit={mockOnEdit} onDelete={mockOnDelete} />
      );
      await chooseRecordAction(/delete liability/i);
      fireEvent.click(screen.getByText('Delete'));
      await waitFor(() =>
        expect(screen.getByRole('alert')).toHaveTextContent(/could not be deleted/i)
      );
      expect(screen.getByTestId('confirmation-dialog')).toBeInTheDocument();
    });

    it.each([
      { balance: 10000, effective: 110, expected: /110/ },
      { balance: 0, effective: 0, expected: /0/ },
    ])(
      'displays the effective payment for balance $balance',
      ({ balance, effective, expected }) => {
        renderWithProviders(
          <LiabilityList
            liabilities={[
              {
                ...mockLiability,
                currentBalance: balance,
                minimumPayment: 1000,
                effectiveMonthlyPayment: effective,
              },
            ]}
            onEdit={mockOnEdit}
            onDelete={mockOnDelete}
          />
        );
        const payment = screen.getByText('Monthly Payment').parentElement!;
        expect(within(payment).getByText(expected)).toBeInTheDocument();
        expect(payment).not.toHaveTextContent('1,000');
      }
    );

    it('calls onDelete when confirmation is confirmed', async () => {
      renderWithProviders(
        <LiabilityList
          liabilities={[mockLiability]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      await chooseRecordAction(/delete liability/i);
      expect(screen.getByTestId('confirmation-dialog')).toBeInTheDocument();

      // Click the confirm button inside the dialog
      const confirmBtn = screen.getByText('Delete');
      fireEvent.click(confirmBtn);
      expect(mockOnDelete).toHaveBeenCalledWith(1);
    });

    it('closes dialog when Cancel is clicked', async () => {
      renderWithProviders(
        <LiabilityList
          liabilities={[mockLiability]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          onViewDetails={mockOnViewDetails}
        />
      );

      await chooseRecordAction(/delete liability/i);
      expect(screen.getByTestId('confirmation-dialog')).toBeInTheDocument();

      fireEvent.click(screen.getByText('Cancel'));
      expect(screen.queryByTestId('confirmation-dialog')).not.toBeInTheDocument();
    });
  });

  describe('Highlighted liability', () => {
    it('renders highlighted liability with highlight styling', () => {
      Element.prototype.scrollIntoView = vi.fn();

      renderWithProviders(
        <LiabilityList
          liabilities={[mockLiability]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          highlightedId={1}
        />
      );

      // Check that the highlighted card has special styling
      const body = document.body.innerHTML;
      expect(body).toContain('ring');
    });

    it('applies highlight styling to matching liability', () => {
      renderWithProviders(
        <LiabilityList
          liabilities={[mockLiability]}
          onEdit={mockOnEdit}
          onDelete={mockOnDelete}
          highlightedId={1}
        />
      );

      // The highlighted card should have ring styling
      const cards = document.querySelectorAll('[class*="ring"]');
      expect(cards.length).toBeGreaterThan(0);
    });
  });

  describe('Liability without end date', () => {
    it('does not show remaining months when endDate is undefined', () => {
      const noEndDate = { ...mockLiability, endDate: undefined };
      renderWithProviders(
        <LiabilityList liabilities={[noEndDate]} onEdit={mockOnEdit} onDelete={mockOnDelete} />
      );
      expect(screen.queryByText(/in \d+ months/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Contract ends/)).not.toBeInTheDocument();
    });
  });

  describe('Liability with past end date', () => {
    it('shows overdue text for past end dates', () => {
      const pastEnd = { ...mockLiability, endDate: '2020-01-01' };
      renderWithProviders(
        <LiabilityList liabilities={[pastEnd]} onEdit={mockOnEdit} onDelete={mockOnDelete} />
      );
      // Should show ended/overdue text since end date is in the past
      expect(screen.getByText(/Ends|Ended/)).toBeInTheDocument();
    });
  });

  describe('Single liability count', () => {
    it('shows singular text for one liability', () => {
      renderWithProviders(
        <LiabilityList liabilities={[mockLiability]} onEdit={mockOnEdit} onDelete={mockOnDelete} />
      );
      expect(screen.getByText(/Showing 1 liabilit/)).toBeInTheDocument();
    });
  });
});
