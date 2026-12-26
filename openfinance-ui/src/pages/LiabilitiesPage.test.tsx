import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import i18n from '@/test/i18n-test';
import {
  renderWithProviders,
  mockAuthentication,
  clearAuthentication,
  userEvent,
  createTestQueryClient,
} from '@/test/test-utils';
import { AuthProvider } from '@/context/AuthContext';
import { NumberFormatProvider } from '@/context/NumberFormatContext';
import { DecimalPlacesProvider } from '@/context/DecimalPlacesContext';
import { CurrencyDisplayProvider } from '@/context/CurrencyDisplayContext';
import { VisibilityProvider } from '@/context/VisibilityContext';
import LiabilitiesPage from '@/pages/LiabilitiesPage';
import type { Liability } from '@/types/liability';

// ---------------------------------------------------------------------------
// Mock liability data
// ---------------------------------------------------------------------------
const mockLiability: Liability = {
  id: 1,
  userId: 1,
  name: 'Mortgage',
  liabilityType: 'MORTGAGE',
  principalAmount: 250000,
  currentBalance: 240000,
  interestRate: 3.5,
  currency: 'USD',
  startDate: '2020-01-01',
  createdAt: '2020-01-01T00:00:00Z',
};

let mockPagedResponse: any = {
  content: [mockLiability],
  totalElements: 1,
  totalPages: 1,
  number: 0,
  size: 20,
};
let mockIsLoading = false;
let mockError: Error | null = null;
const mockCreateMutateAsync = vi.fn();
const mockUpdateMutateAsync = vi.fn();
const mockDeleteMutateAsync = vi.fn();

// ---------------------------------------------------------------------------
// Mock hooks
// ---------------------------------------------------------------------------
vi.mock('@/hooks/useLiabilities', () => ({
  useLiabilities: () => ({ data: [], isLoading: false, error: null }),
  useLiabilitiesPaged: () => ({
    data: mockPagedResponse,
    isLoading: mockIsLoading,
    error: mockError,
  }),
  useLiability: () => ({ data: null, isLoading: false, error: null }),
  useCreateLiability: () => ({
    mutate: vi.fn(),
    mutateAsync: mockCreateMutateAsync,
    isPending: false,
  }),
  useUpdateLiability: () => ({
    mutate: vi.fn(),
    mutateAsync: mockUpdateMutateAsync,
    isPending: false,
  }),
  useDeleteLiability: () => ({
    mutate: vi.fn(),
    mutateAsync: mockDeleteMutateAsync,
    isPending: false,
  }),
  useAmortizationSchedule: () => ({ data: null, isLoading: false }),
  useLiabilityTotals: () => ({
    data: { count: mockPagedResponse?.totalElements ?? 0 },
    isLoading: mockIsLoading,
    error: mockError,
  }),
  useLiabilityBreakdown: () => ({ data: null, isLoading: false }),
  useLiabilityTransactions: () => ({ data: [], isLoading: false }),
  getLiabilityTypeName: (type: string) => type,
  getLiabilityTypeBadgeVariant: () => 'default',
  calculateTotalInterest: () => 0,
  calculateMonthsRemaining: () => 0,
  formatCurrency: (amount: number, currency = 'USD') => `${currency} ${amount}`,
}));

vi.mock('@/components/liabilities/LiabilityForm', () => ({
  LiabilityForm: ({ serverError, onSubmit, onCancel, liability }: any) => (
    <div data-testid="liability-form">
      {serverError && <p role="alert">{serverError}</p>}
      {liability && <span data-testid="editing-name">{liability.name}</span>}
      <button
        onClick={() =>
          onSubmit({
            name: 'Test',
            liabilityType: 'MORTGAGE',
            principalAmount: 100000,
            currency: 'USD',
            interestRate: 5,
            startDate: '2024-01-01',
          })
        }
      >
        Submit
      </button>
      <button onClick={onCancel}>Cancel</button>
    </div>
  ),
}));

vi.mock('@/components/liabilities/LiabilityList', () => ({
  LiabilityList: ({ liabilities, onEdit, onDelete, onViewDetails }: any) => (
    <div data-testid="liability-list">
      {liabilities.map((l: any) => (
        <div key={l.id} data-testid={`liability-${l.id}`}>
          <span>{l.name}</span>
          <button onClick={() => onEdit(l)}>Edit</button>
          <button onClick={() => onDelete(l.id)}>Delete</button>
          <button onClick={() => onViewDetails(l)}>View Details</button>
        </div>
      ))}
    </div>
  ),
}));

vi.mock('@/components/liabilities/LiabilityFilters', () => ({
  LiabilityFilters: ({ onFiltersChange }: any) => (
    <div data-testid="liability-filters">
      <button onClick={() => onFiltersChange({ type: 'MORTGAGE', search: '' })}>
        Apply Filter
      </button>
      <button onClick={() => onFiltersChange({ balanceExact: 0, amountCurrencyMode: 'NATIVE' })}>
        Exact Zero
      </button>
    </div>
  ),
}));

vi.mock('@/components/liabilities/LiabilitySummaryCards', () => ({
  LiabilitySummaryCards: () => <div data-testid="summary-cards">Summary</div>,
}));

vi.mock('@/components/liabilities/LiabilityDetailDialog', () => ({
  LiabilityDetailDialog: ({ liability, onClose }: any) =>
    liability ? (
      <div data-testid="liability-detail-dialog">
        dialog-{liability.id}
        <div data-testid="detail-dialog">
          <span>{liability.name} Details</span>
          <button onClick={onClose}>Close</button>
        </div>
      </div>
    ) : null,
}));

describe('LiabilitiesPage', () => {
  it('offers clearing amount filters when an exact-zero search has no matches', async () => {
    mockPagedResponse = { content: [], totalElements: 0, totalPages: 0, number: 0, size: 20 };
    const user = userEvent.setup();
    renderWithProviders(<LiabilitiesPage />);
    await user.click(screen.getByRole('button', { name: 'Filters' }));
    await user.click(screen.getByRole('button', { name: 'Exact Zero' }));
    expect(screen.getByRole('button', { name: /clear filters/i })).toBeInTheDocument();
  });

  beforeEach(() => {
    clearAuthentication();
    mockAuthentication();
    Element.prototype.scrollIntoView = vi.fn();
    vi.clearAllMocks();
    mockPagedResponse = {
      content: [mockLiability],
      totalElements: 1,
      totalPages: 1,
      number: 0,
      size: 20,
    };
    mockIsLoading = false;
    mockError = null;
  });

  it('renders the page heading and description', () => {
    renderWithProviders(<LiabilitiesPage />);
    expect(screen.getByRole('heading', { name: 'Liabilities' })).toBeInTheDocument();
    expect(screen.getByText(/track and manage/i)).toBeVisible();
  });

  it('displays liability names from data', () => {
    renderWithProviders(<LiabilitiesPage />);
    expect(screen.getByText('Mortgage')).toBeInTheDocument();
  });

  it('shows summary cards when liabilities exist', () => {
    renderWithProviders(<LiabilitiesPage />);
    expect(screen.getByTestId('summary-cards')).toBeInTheDocument();
  });

  it('shows error state', () => {
    mockError = new Error('Network error');
    renderWithProviders(<LiabilitiesPage />);
    expect(screen.getByText(/failed to load liabilities/i)).toBeInTheDocument();
  });

  it('shows loading skeletons', () => {
    mockIsLoading = true;
    renderWithProviders(<LiabilitiesPage />);
    expect(screen.queryByTestId('liability-list')).not.toBeInTheDocument();
  });

  it('shows empty state when no liabilities and no filters', () => {
    mockPagedResponse = { content: [], totalElements: 0, totalPages: 0, number: 0, size: 20 };
    renderWithProviders(<LiabilitiesPage />);
    expect(screen.getByText(/no liabilities yet/i)).toBeInTheDocument();
  });

  it('opens create dialog and submits', async () => {
    const user = userEvent.setup();
    mockCreateMutateAsync.mockResolvedValue({});
    renderWithProviders(<LiabilitiesPage />);

    await user.click(screen.getByRole('button', { name: /add liability/i }));
    await waitFor(() => expect(screen.getByTestId('liability-form')).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: /submit/i }));
    expect(mockCreateMutateAsync).toHaveBeenCalled();
  });

  it('opens edit dialog with existing data', async () => {
    const user = userEvent.setup();
    renderWithProviders(<LiabilitiesPage />);

    await user.click(screen.getByRole('button', { name: 'Edit' }));
    await waitFor(() => expect(screen.getByTestId('editing-name')).toHaveTextContent('Mortgage'));
  });

  it('submits edit form calling updateLiability', async () => {
    const user = userEvent.setup();
    mockUpdateMutateAsync.mockResolvedValue({});
    renderWithProviders(<LiabilitiesPage />);

    await user.click(screen.getByRole('button', { name: 'Edit' }));
    await waitFor(() => expect(screen.getByTestId('liability-form')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /submit/i }));
    expect(mockUpdateMutateAsync).toHaveBeenCalled();
  });

  it('calls deleteLiability on delete', async () => {
    const user = userEvent.setup();
    mockDeleteMutateAsync.mockResolvedValue({});
    renderWithProviders(<LiabilitiesPage />);

    await user.click(screen.getByRole('button', { name: /delete/i }));
    expect(mockDeleteMutateAsync).toHaveBeenCalledWith(1);
  });

  it('opens detail dialog on view details', async () => {
    const user = userEvent.setup();
    renderWithProviders(<LiabilitiesPage />);

    await user.click(screen.getByRole('button', { name: /view details/i }));
    expect(screen.getByTestId('detail-dialog')).toBeInTheDocument();
    expect(screen.getByText('Mortgage Details')).toBeInTheDocument();
  });

  it('closes detail dialog', async () => {
    const user = userEvent.setup();
    renderWithProviders(<LiabilitiesPage />);

    await user.click(screen.getByRole('button', { name: /view details/i }));
    await user.click(screen.getByRole('button', { name: /close/i }));
    expect(screen.queryByTestId('detail-dialog')).not.toBeInTheDocument();
  });

  it('toggles filter panel', async () => {
    const user = userEvent.setup();
    renderWithProviders(<LiabilitiesPage />);

    expect(screen.queryByTestId('liability-filters')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /filters/i }));
    expect(screen.getByTestId('liability-filters')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /filters/i }));
    expect(screen.queryByTestId('liability-filters')).not.toBeInTheDocument();
  });

  it('cancels form dialog', async () => {
    const user = userEvent.setup();
    renderWithProviders(<LiabilitiesPage />);

    await user.click(screen.getByRole('button', { name: /add liability/i }));
    await waitFor(() => expect(screen.getByTestId('liability-form')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /cancel/i }));
    await waitFor(() => expect(screen.queryByTestId('liability-form')).not.toBeInTheDocument());
  });
});

// ---------------------------------------------------------------------------
// Deep-link tests: need MemoryRouter with initialEntries (renderWithProviders
// hardcodes BrowserRouter without initialEntries)
// ---------------------------------------------------------------------------
const highlightLiability: Liability = {
  id: 7,
  userId: 1,
  name: 'Car Loan',
  liabilityType: 'LOAN',
  principalAmount: 20000,
  currentBalance: 15000,
  interestRate: 5.5,
  currency: 'EUR',
  startDate: '2023-06-01',
  createdAt: '2023-06-01T00:00:00Z',
};

function renderPage(search = '') {
  return render(
    <QueryClientProvider client={createTestQueryClient()}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[`/liabilities${search}`]}>
          <AuthProvider>
            <NumberFormatProvider>
              <DecimalPlacesProvider>
                <CurrencyDisplayProvider>
                  <VisibilityProvider>
                    <LiabilitiesPage />
                  </VisibilityProvider>
                </CurrencyDisplayProvider>
              </DecimalPlacesProvider>
            </NumberFormatProvider>
          </AuthProvider>
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>
  );
}

describe('LiabilitiesPage deep links', () => {
  beforeEach(() => {
    clearAuthentication();
    mockAuthentication();
    Element.prototype.scrollIntoView = vi.fn();
    vi.clearAllMocks();
    mockPagedResponse = {
      content: [highlightLiability],
      totalElements: 1,
      totalPages: 1,
      number: 0,
      size: 20,
    };
    mockIsLoading = false;
    mockError = null;
  });

  it('auto-opens the detail dialog for ?highlight=', async () => {
    renderPage('?highlight=7');
    expect(await screen.findByTestId('liability-detail-dialog')).toHaveTextContent('dialog-7');
  });

  it('does not open the dialog for an unknown highlight id', async () => {
    renderPage('?highlight=999');
    expect(screen.queryByTestId('liability-detail-dialog')).not.toBeInTheDocument();
  });
  it.each([
    { isAxiosError: true, response: { data: { message: 'Loan changed elsewhere' } } },
    { isAxiosError: true, response: { status: 500 } },
    { isAxiosError: true, response: { data: {} } },
    { isAxiosError: true },
    new Error('offline'),
  ])('keeps rejected edits open for correction or retry: %j', async error => {
    mockUpdateMutateAsync.mockRejectedValueOnce(error);
    renderWithProviders(<LiabilitiesPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(await screen.findByRole('alert')).not.toBeEmptyDOMElement();
    expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled();
    mockUpdateMutateAsync.mockResolvedValueOnce({ id: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
