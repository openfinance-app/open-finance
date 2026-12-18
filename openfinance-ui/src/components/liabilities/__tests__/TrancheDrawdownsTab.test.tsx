/**
 * Unit tests for TrancheDrawdownsTab (Task 8)
 *
 * Verifies the Drawdowns tab of the liability detail dialog: tranche rows with
 * T{n} label, status badge, planned/drawn/remaining amounts, linked property
 * label and interest-only flag. Since Task 9 also covers the "Add tranche"
 * form with the interest-only fields.
 */
import { screen, act, fireEvent, waitFor, within } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { mockAuthentication, renderWithProviders } from '@/test/test-utils';
import { TrancheDrawdownsTab } from '../TrancheDrawdownsTab';
import * as useTranchesModule from '@/hooks/useTranches';
import * as useLiabilitiesModule from '@/hooks/useLiabilities';
import * as useAccountsModule from '@/hooks/useAccounts';
import type { Liability, LiabilityTranche } from '@/types/liability';

vi.mock('@/hooks/useTranches', async importOriginal => {
  const actual = await importOriginal<typeof useTranchesModule>();
  return {
    ...actual,
    useTranches: vi.fn(() => ({ data: [], isLoading: false, error: null })),
    useCreateTranche: vi.fn(),
    useReverseDirectDraw: vi.fn(),
  };
});

vi.mock('@/hooks/useLiabilities', async importOriginal => {
  const actual = await importOriginal<typeof useLiabilitiesModule>();
  return { ...actual, useDisburseLiability: vi.fn() };
});

vi.mock('@/hooks/useAccounts', async importOriginal => {
  const actual = await importOriginal<typeof useAccountsModule>();
  return { ...actual, useAccounts: vi.fn() };
});

const mockUseTranches = vi.mocked(useTranchesModule.useTranches);
const mockUseCreateTranche = vi.mocked(useTranchesModule.useCreateTranche);
const mockUseDisburseLiability = vi.mocked(useLiabilitiesModule.useDisburseLiability);
const mockUseAccounts = vi.mocked(useAccountsModule.useAccounts);

const mockLiability: Liability = {
  id: 5,
  name: 'Construction loan',
  type: 'LOAN',
  principal: 150000,
  currentBalance: 90000,
  currency: 'USD',
  startDate: '2025-01-01',
  createdAt: '2025-01-01T00:00:00Z',
  updatedAt: '2025-01-01T00:00:00Z',
};

const mockTranches: LiabilityTranche[] = [
  {
    id: 1,
    liabilityId: 5,
    trancheNo: 1,
    plannedAmount: 100000,
    drawnAmount: 100000,
    remaining: 40000,
    status: 'DRAWN',
    realEstateId: 7,
    currency: 'USD',
  },
  {
    id: 2,
    liabilityId: 5,
    trancheNo: 2,
    plannedAmount: 50000,
    drawnAmount: null,
    remaining: 0,
    status: 'PLANNED',
    interestOnly: true,
    currency: 'USD',
  },
  {
    id: 3,
    liabilityId: 5,
    trancheNo: 3,
    plannedAmount: 20000,
    drawnAmount: null,
    remaining: 0,
    status: 'PLANNED',
    realEstateId: 8,
    currency: 'USD',
  },
];

const mockAccounts = [
  {
    id: 3,
    name: 'Checking',
    currency: 'USD',
    type: 'CHECKING',
    balance: 5000,
    userId: 1,
    isActive: true,
    createdAt: '2025-01-01',
  },
];

describe('TrancheDrawdownsTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthentication();
    vi.mocked(useTranchesModule.useReverseDirectDraw).mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
      error: null,
    } as unknown as ReturnType<typeof useTranchesModule.useReverseDirectDraw>);
    mockUseTranches.mockReturnValue({
      data: mockTranches,
      isLoading: false,
      error: null,
    } as unknown as ReturnType<typeof useTranchesModule.useTranches>);
    mockUseCreateTranche.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({}),
      isLoading: false,
      isError: false,
    } as any);
    mockUseDisburseLiability.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({}),
      isLoading: false,
      isError: false,
    } as any);
    mockUseAccounts.mockReturnValue({
      data: mockAccounts,
      isLoading: false,
      isError: false,
    } as any);
  });

  it('renders one row per tranche with its T{n} label and status badge', () => {
    renderWithProviders(<TrancheDrawdownsTab liability={mockLiability} />);

    expect(screen.getByText('T1')).toBeInTheDocument();
    expect(screen.getByText('T2')).toBeInTheDocument();
    expect(screen.getByText('Drawn')).toBeInTheDocument();
    expect(screen.getAllByText('Planned')).toHaveLength(2); // T2 + T3
  });

  it('renders planned, drawn and remaining amounts for each tranche', () => {
    renderWithProviders(<TrancheDrawdownsTab liability={mockLiability} />);

    expect(screen.getAllByText('$100,000.00').length).toBeGreaterThanOrEqual(2); // planned + drawn of T1
    expect(screen.getByText('$40,000.00')).toBeInTheDocument(); // remaining T1
    expect(screen.getAllByText('$50,000.00').length).toBeGreaterThanOrEqual(1); // planned amount of T2
  });

  it('shows the property name only on its own tranche and keeps other IDs out of the label', () => {
    renderWithProviders(
      <TrancheDrawdownsTab
        liability={{ ...mockLiability, linkedPropertyId: 7, linkedPropertyName: 'Harbor house' }}
      />
    );

    expect(screen.getByText('Harbor house')).toBeVisible();
    expect(screen.getByText('Linked property')).toBeVisible();
    expect(screen.queryByText(/Property #/)).not.toBeInTheDocument();
  });

  it('shows the interest-only flag on interest-only tranches', () => {
    renderWithProviders(<TrancheDrawdownsTab liability={mockLiability} />);

    expect(screen.getByText('Interest-only')).toBeInTheDocument();
  });

  it('renders the empty state when the liability has no tranches', () => {
    mockUseTranches.mockReturnValue({
      data: [],
      isLoading: false,
      error: null,
    } as unknown as ReturnType<typeof useTranchesModule.useTranches>);

    renderWithProviders(<TrancheDrawdownsTab liability={mockLiability} />);

    expect(screen.getByText(/no planned drawdowns/i)).toBeInTheDocument();
  });

  // ── Add tranche (Task 9: interest-only UI) ────────────────────────────────

  it('opens the add-tranche form from the empty state', () => {
    mockUseTranches.mockReturnValue({
      data: [],
      isLoading: false,
      error: null,
    } as unknown as ReturnType<typeof useTranchesModule.useTranches>);

    renderWithProviders(<TrancheDrawdownsTab liability={mockLiability} />);

    fireEvent.click(screen.getByRole('button', { name: /add tranche/i }));

    expect(screen.getByLabelText(/planned amount/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Interest-only')).toBeInTheDocument();
  });

  it('creates an interest-only tranche with its end date', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({});
    mockUseCreateTranche.mockReturnValue({
      mutateAsync,
      isLoading: false,
      isError: false,
    } as any);

    renderWithProviders(<TrancheDrawdownsTab liability={mockLiability} />);

    fireEvent.click(screen.getByRole('button', { name: /add tranche/i }));

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/planned amount/i), {
        target: { value: '50000' },
      });
      const interestOnly = screen.getByLabelText('Interest-only') as HTMLInputElement;
      interestOnly.click();
      fireEvent.change(screen.getByLabelText('Interest-only until'), {
        target: { value: '2027-06-01' },
      });
    });
    await act(async () => {
      screen.getByRole('button', { name: /^add$/i }).click();
    });

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(mutateAsync).toHaveBeenCalledWith({
      liabilityId: 5,
      request: expect.objectContaining({
        plannedAmount: '50000',
        interestOnly: true,
        interestOnlyUntil: '2027-06-01',
        currency: 'USD',
      }),
    });
  });

  it('creates an open-ended interest-only tranche without an end date (until is optional)', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({});
    mockUseCreateTranche.mockReturnValue({
      mutateAsync,
      isLoading: false,
      isError: false,
    } as any);

    renderWithProviders(<TrancheDrawdownsTab liability={mockLiability} />);

    fireEvent.click(screen.getByRole('button', { name: /add tranche/i }));

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/planned amount/i), {
        target: { value: '40000' },
      });
      const interestOnly = screen.getByLabelText('Interest-only') as HTMLInputElement;
      interestOnly.click();
    });
    await act(async () => {
      screen.getByRole('button', { name: /^add$/i }).click();
    });

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(mutateAsync).toHaveBeenCalledWith({
      liabilityId: 5,
      request: expect.objectContaining({
        plannedAmount: '40000',
        interestOnly: true,
        interestOnlyUntil: undefined,
      }),
    });
  });

  it('creates a plain tranche without the interest-only fields', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({});
    mockUseCreateTranche.mockReturnValue({
      mutateAsync,
      isLoading: false,
      isError: false,
    } as any);

    renderWithProviders(<TrancheDrawdownsTab liability={mockLiability} />);

    fireEvent.click(screen.getByRole('button', { name: /add tranche/i }));

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/planned amount/i), {
        target: { value: '25000' },
      });
    });
    await act(async () => {
      screen.getByRole('button', { name: /^add$/i }).click();
    });

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(mutateAsync).toHaveBeenCalledWith({
      liabilityId: 5,
      request: expect.objectContaining({ plannedAmount: '25000', interestOnly: false }),
    });
  });

  // ── Draw action (tranche drawdown) ────────────────────────────────────────

  it('preserves the exact planned amount when drawing an undrawn tranche', async () => {
    const exact = '10006858.9112567483';
    mockUseTranches.mockReturnValue({
      data: [
        {
          ...mockTranches[1],
          plannedAmount: Number(exact),
          remaining: 0,
          exactValues: { plannedAmount: exact },
        },
      ],
      isLoading: false,
      error: null,
    } as unknown as ReturnType<typeof useTranchesModule.useTranches>);
    const mutateAsync = vi.fn().mockResolvedValue({});
    mockUseDisburseLiability.mockReturnValue({
      mutateAsync,
      isPending: false,
      isError: false,
    } as unknown as ReturnType<typeof useLiabilitiesModule.useDisburseLiability>);
    renderWithProviders(
      <TrancheDrawdownsTab liability={{ ...mockLiability, principal: 11000000 }} />
    );
    fireEvent.click(screen.getByRole('button', { name: /^draw$/i }));
    fireEvent.change(screen.getByLabelText(/account/i), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: /confirm disbursement/i }));
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        liabilityId: 5,
        request: expect.objectContaining({ amount: exact, trancheId: 2, toAccountId: 3 }),
      })
    );
  });

  it('shows a Draw action on PLANNED tranches only', () => {
    renderWithProviders(<TrancheDrawdownsTab liability={mockLiability} />);

    const drawButtons = screen.getAllByRole('button', { name: /^draw$/i });
    expect(drawButtons).toHaveLength(2); // T2 and T3 are PLANNED
  });

  it('draws a PLANNED tranche using its planned amount even though outstanding principal is zero', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({});
    mockUseDisburseLiability.mockReturnValue({
      mutateAsync,
      isLoading: false,
      isError: false,
    } as any);

    renderWithProviders(<TrancheDrawdownsTab liability={mockLiability} />);

    // T2 row (PLANNED) — open its draw form
    const row = screen.getByText('T2').closest('.divide-y > div') as HTMLElement;
    await act(async () => {
      withinRow(row, /^draw$/i).click();
    });

    // Amount prefilled with the remaining planned amount (NumberInput groups thousands)
    const prefilled = (screen.getByLabelText(/amount/i) as HTMLInputElement).value;
    expect(Number(prefilled.replace(/,/g, ''))).toBe(50000);

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2025-06-15' } });
      fireEvent.change(screen.getByLabelText(/account/i), { target: { value: '3' } });
    });
    expect(
      screen.getByText('Cash change', { selector: 'dt' }).nextElementSibling
    ).toHaveTextContent('$50,000.00');
    expect(screen.getByText('New debt balance').nextElementSibling).toHaveTextContent(
      '$140,000.00'
    );
    await act(async () => {
      screen.getByRole('button', { name: /confirm disbursement/i }).click();
    });

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(mutateAsync).toHaveBeenCalledWith({
      liabilityId: 5,
      request: {
        trancheId: 2,
        toAccountId: 3,
        amount: '50000',
        date: '2025-06-15',
        directRealEstateId: undefined,
        capitalizePropertyCost: false,
        increasePropertyValue: false,
      },
    });
  });

  it('routes the drawdown directly to the linked property when that route is chosen', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({});
    mockUseDisburseLiability.mockReturnValue({
      mutateAsync,
      isLoading: false,
      isError: false,
    } as any);

    renderWithProviders(<TrancheDrawdownsTab liability={mockLiability} />);

    // T3 row (PLANNED with linked property)
    const row = screen.getByText('T3').closest('.divide-y > div') as HTMLElement;
    await act(async () => {
      withinRow(row, /^draw$/i).click();
    });

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/route/i), { target: { value: 'property' } });
      fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '15000' } });
    });
    expect(
      screen.getByText('Cash change', { selector: 'dt' }).nextElementSibling
    ).toHaveTextContent('$0.00');
    expect(screen.getByText('New debt balance').nextElementSibling).toHaveTextContent(
      '$105,000.00'
    );
    expect(screen.getByText('Change in item value').nextElementSibling).toHaveTextContent('$0.00');
    await act(async () => {
      screen.getByRole('button', { name: /confirm disbursement/i }).click();
    });

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(mutateAsync).toHaveBeenCalledWith({
      liabilityId: 5,
      request: {
        trancheId: 3,
        toAccountId: undefined,
        amount: '15000',
        date: expect.any(String),
        directRealEstateId: 8,
        capitalizePropertyCost: false,
        increasePropertyValue: false,
      },
    });
  });
  it.each(['loading', 'error'])('does not offer draw or create actions while data is %s', state => {
    mockUseTranches.mockReturnValue({
      data: undefined,
      isLoading: state === 'loading',
      error: state === 'error' ? new Error('Unavailable') : null,
    } as unknown as ReturnType<typeof useTranchesModule.useTranches>);
    renderWithProviders(<TrancheDrawdownsTab liability={mockLiability} />);
    expect(screen.queryByRole('button', { name: /add tranche/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^draw$/i })).not.toBeInTheDocument();
    if (state === 'error') expect(screen.getByText(/failed to load/i)).toBeInTheDocument();
  });

  it.each(['', '0', '-1'])('rejects invalid planned amount %s even on form submission', amount => {
    renderWithProviders(<TrancheDrawdownsTab liability={mockLiability} />);
    fireEvent.click(screen.getByRole('button', { name: /add tranche/i }));
    const input = screen.getByLabelText(/planned amount/i);
    fireEvent.change(input, { target: { value: amount } });
    fireEvent.submit(input.closest('form')!);
    expect(mockUseCreateTranche().mutateAsync).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^add$/i })).toBeDisabled();
  });

  it('retains a failed creation for retry and discards an unchecked interest-only end date', async () => {
    const mutateAsync = vi
      .fn()
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({});
    mockUseCreateTranche.mockReturnValue({
      mutateAsync,
      isError: true,
      isPending: false,
    } as unknown as ReturnType<typeof useTranchesModule.useCreateTranche>);
    renderWithProviders(<TrancheDrawdownsTab liability={mockLiability} />);
    fireEvent.click(screen.getByRole('button', { name: /add tranche/i }));
    fireEvent.change(screen.getByLabelText(/planned amount/i), {
      target: { value: '0.123456789012345678' },
    });
    fireEvent.change(screen.getByLabelText(/planned date/i), { target: { value: '2026-06-01' } });
    fireEvent.click(screen.getByLabelText('Interest-only'));
    fireEvent.change(screen.getByLabelText('Interest-only until'), {
      target: { value: '2027-06-01' },
    });
    fireEvent.click(screen.getByLabelText('Interest-only'));
    fireEvent.click(screen.getByRole('button', { name: /^add$/i }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByLabelText(/planned amount/i)).toHaveValue('0.123456789012345678');
    fireEvent.click(screen.getByRole('button', { name: /^add$/i }));
    await waitFor(() => expect(screen.queryByLabelText(/planned amount/i)).not.toBeInTheDocument());
    expect(mutateAsync).toHaveBeenLastCalledWith({
      liabilityId: 5,
      request: {
        plannedAmount: '0.123456789012345678',
        plannedDate: '2026-06-01',
        interestOnly: false,
        interestOnlyUntil: undefined,
        currency: 'USD',
      },
    });
  });

  it('shows capitalized costs, dated interest-only phases, reversals and inherited currency', () => {
    mockUseTranches.mockReturnValue({
      data: [
        {
          ...mockTranches[0],
          currency: undefined,
          capitalizedAmount: 50,
          interestOnly: true,
          interestOnlyUntil: '2026-06-01',
          reversedDate: '2026-06-15',
          directDisbursement: true,
          status: 'CANCELLED',
        },
      ],
      isLoading: false,
      error: null,
    } as unknown as ReturnType<typeof useTranchesModule.useTranches>);
    renderWithProviders(<TrancheDrawdownsTab liability={mockLiability} />);
    expect(screen.getByText('Added to property cost')).toBeInTheDocument();
    expect(screen.getByText(/Interest-only \(/)).toHaveTextContent('2026');
    expect(screen.getByText(/2026-06-15/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reverse/i })).not.toBeInTheDocument();
    expect(screen.getAllByText('$100,000.00')).toHaveLength(2);
  });

  it.each(['success', 'error', 'cancel'])(
    'handles a direct-draw reversal %s without rebooking the draw',
    async outcome => {
      const mutate = vi.fn((_request, options) => {
        if (outcome === 'success') options.onSuccess();
      });
      vi.mocked(useTranchesModule.useReverseDirectDraw).mockReturnValue({
        mutate,
        isPending: false,
        error: outcome === 'error' ? new Error('Conflict') : null,
      } as unknown as ReturnType<typeof useTranchesModule.useReverseDirectDraw>);
      mockUseTranches.mockReturnValue({
        data: [{ ...mockTranches[0], directDisbursement: true }],
        isLoading: false,
        error: null,
      } as unknown as ReturnType<typeof useTranchesModule.useTranches>);
      renderWithProviders(<TrancheDrawdownsTab liability={mockLiability} />);
      fireEvent.click(screen.getByRole('button', { name: /reverse/i }));
      const date = screen.getByLabelText(/reversal date/i);
      fireEvent.change(date, { target: { value: '2026-06-20' } });
      const form = date.closest('form')!;
      if (outcome === 'cancel') {
        fireEvent.click(within(form).getByRole('button', { name: /cancel/i }));
        expect(mutate).not.toHaveBeenCalled();
      } else {
        fireEvent.submit(form);
        expect(mutate).toHaveBeenCalledWith(
          { trancheId: 1, date: '2026-06-20' },
          expect.any(Object)
        );
      }
      if (outcome === 'error') expect(screen.getByRole('alert')).toBeInTheDocument();
      else expect(screen.queryByLabelText(/reversal date/i)).not.toBeInTheDocument();
      expect(mockUseDisburseLiability().mutateAsync).not.toHaveBeenCalled();
    }
  );
});

/** Finds a button by name within a tranche row. */
function withinRow(row: HTMLElement, name: RegExp): HTMLElement {
  const button = Array.from(row.querySelectorAll('button')).find(b =>
    name.test(b.textContent ?? '')
  );
  if (!button) throw new Error(`Button ${name} not found in row`);
  return button;
}
