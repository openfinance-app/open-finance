import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderWithProviders, mockAuthentication, screen, fireEvent } from '@/test/test-utils';

vi.mock('@/hooks/useAccounts', () => ({
  useAccounts: vi.fn(),
}));

vi.mock('@/components/ui/ConvertedAmount', () => ({
  ConvertedAmount: () => <span data-testid="converted-amount" />,
}));

import { AccountSelector } from './AccountSelector';
import { useAccounts } from '@/hooks/useAccounts';

const mockUseAccounts = useAccounts as ReturnType<typeof vi.fn>;

const mockAccounts = [
  {
    id: 1,
    name: 'Checking Account',
    type: 'CHECKING',
    balance: 1500,
    institution: { name: 'Bank A' },
  },
  { id: 2, name: 'Savings Account', type: 'SAVINGS', balance: 5000, institution: null },
  {
    id: 3,
    name: 'Investment Account',
    type: 'INVESTMENT',
    balance: 25000,
    institution: { name: 'Broker B' },
  },
];

describe('AccountSelector', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthentication();
    Element.prototype.scrollIntoView = vi.fn();
    mockUseAccounts.mockReturnValue({
      data: mockAccounts,
      isLoading: false,
      isError: false,
    });
  });

  it('renders loading state', () => {
    mockUseAccounts.mockReturnValue({ data: undefined, isLoading: true, isError: false });
    renderWithProviders(<AccountSelector onValueChange={vi.fn()} />);
    expect(screen.getByText(/loading/i)).toBeInTheDocument();
  });

  it('renders error state', () => {
    mockUseAccounts.mockReturnValue({ data: undefined, isLoading: false, isError: true });
    renderWithProviders(<AccountSelector onValueChange={vi.fn()} />);
    expect(screen.getByText(/failed/i)).toBeInTheDocument();
  });

  it('renders accounts when loaded', () => {
    renderWithProviders(<AccountSelector onValueChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('combobox'));
    expect(screen.getByText('Checking Account')).toBeInTheDocument();
    expect(screen.getByText('Savings Account')).toBeInTheDocument();
    expect(screen.getByText('Investment Account')).toBeInTheDocument();
  });

  it('shows selected account name', () => {
    renderWithProviders(<AccountSelector value={1} onValueChange={vi.fn()} />);
    const elements = screen.getAllByText('Checking Account');
    expect(elements.length).toBeGreaterThanOrEqual(1);
  });

  it('shows institution name for selected account', () => {
    renderWithProviders(<AccountSelector value={1} onValueChange={vi.fn()} />);
    expect(screen.getByText('(Bank A)')).toBeInTheDocument();
  });

  it('shows None option when allowNone is true', () => {
    renderWithProviders(<AccountSelector onValueChange={vi.fn()} allowNone={true} />);
    fireEvent.click(screen.getByRole('combobox'));
    expect(screen.getByRole('option', { name: 'None' })).toBeInTheDocument();
  });

  it('hides None option when allowNone is false', () => {
    renderWithProviders(<AccountSelector onValueChange={vi.fn()} allowNone={false} />);
    fireEvent.click(screen.getByRole('combobox'));
    expect(screen.queryByRole('option', { name: 'None' })).not.toBeInTheDocument();
  });

  it('shows search input in dropdown', () => {
    renderWithProviders(<AccountSelector onValueChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('combobox'));
    expect(screen.getByPlaceholderText(/search/i)).toBeInTheDocument();
  });

  it('renders with disabled state', () => {
    renderWithProviders(<AccountSelector onValueChange={vi.fn()} disabled={true} />);
    expect(screen.getByRole('combobox')).toBeDisabled();
  });

  it('groups accounts by type', () => {
    renderWithProviders(<AccountSelector onValueChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('combobox'));
    // Each account type should create a group header
    expect(screen.getByText('Checking')).toBeInTheDocument();
    expect(screen.getByText('Savings')).toBeInTheDocument();
    expect(screen.getByText('Investment')).toBeInTheDocument();
  });

  it('displays the placeholder for a missing selection', () => {
    renderWithProviders(<AccountSelector value={999} onValueChange={vi.fn()} />);
    expect(screen.getByRole('combobox')).toHaveTextContent('Search accounts');
  });

  it('handles null accounts data', () => {
    mockUseAccounts.mockReturnValue({ data: null, isLoading: false, isError: true });
    renderWithProviders(<AccountSelector onValueChange={vi.fn()} />);
    expect(screen.getByText(/failed/i)).toBeInTheDocument();
  });
});
