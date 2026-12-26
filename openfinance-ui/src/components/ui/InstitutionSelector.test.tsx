import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderWithProviders, mockAuthentication, screen, fireEvent } from '@/test/test-utils';

vi.mock('@/hooks/useInstitutions', () => ({
  useInstitutions: vi.fn(),
}));

import { InstitutionSelector } from './InstitutionSelector';
import { useInstitutions } from '@/hooks/useInstitutions';

const mockUseInstitutions = useInstitutions as ReturnType<typeof vi.fn>;

const mockInstitutions = [
  { id: 1, name: 'BNP Paribas', country: 'FR', logo: null, bic: 'BNPA' },
  { id: 2, name: 'Deutsche Bank', country: 'DE', logo: 'https://example.com/db.png', bic: 'DEUT' },
  { id: 3, name: 'Chase', country: 'US', logo: null, bic: 'CHAS' },
];

describe('InstitutionSelector', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthentication();
    Element.prototype.scrollIntoView = vi.fn();
    mockUseInstitutions.mockReturnValue({
      data: mockInstitutions,
      isLoading: false,
      isError: false,
    });
  });

  it('renders loading state', () => {
    mockUseInstitutions.mockReturnValue({ data: undefined, isLoading: true, isError: false });
    renderWithProviders(<InstitutionSelector onValueChange={vi.fn()} />);
    expect(screen.getByText(/loading/i)).toBeInTheDocument();
  });

  it('renders error state', () => {
    mockUseInstitutions.mockReturnValue({ data: undefined, isLoading: false, isError: true });
    renderWithProviders(<InstitutionSelector onValueChange={vi.fn()} />);
    expect(screen.getByText(/failed|error/i)).toBeInTheDocument();
  });

  it('renders institutions when loaded', () => {
    renderWithProviders(<InstitutionSelector onValueChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('combobox'));
    expect(screen.getByText('BNP Paribas')).toBeInTheDocument();
    expect(screen.getByText('Deutsche Bank')).toBeInTheDocument();
    expect(screen.getByText('Chase')).toBeInTheDocument();
  });

  it('shows None option when allowNone is true', () => {
    renderWithProviders(<InstitutionSelector onValueChange={vi.fn()} allowNone={true} />);
    fireEvent.click(screen.getByRole('combobox'));
    expect(screen.getByRole('option', { name: 'None' })).toBeInTheDocument();
  });

  it('hides None option when allowNone is false', () => {
    renderWithProviders(<InstitutionSelector onValueChange={vi.fn()} allowNone={false} />);
    fireEvent.click(screen.getByRole('combobox'));
    expect(screen.queryByRole('option', { name: 'None' })).not.toBeInTheDocument();
  });

  it('shows search input', () => {
    renderWithProviders(<InstitutionSelector onValueChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('combobox'));
    expect(screen.getByRole('combobox', { name: /search/i })).toBeInTheDocument();
  });

  it('groups institutions by country', () => {
    renderWithProviders(<InstitutionSelector onValueChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('combobox'));
    expect(screen.getByText('France')).toBeInTheDocument();
    expect(screen.getByText('Germany')).toBeInTheDocument();
    expect(screen.getByText('United States')).toBeInTheDocument();
  });

  it('renders with disabled state', () => {
    renderWithProviders(<InstitutionSelector onValueChange={vi.fn()} disabled={true} />);
    expect(screen.getByRole('combobox')).toBeDisabled();
  });

  it('renders None text when no value selected', () => {
    renderWithProviders(<InstitutionSelector onValueChange={vi.fn()} />);
    expect(screen.getAllByText('None').length).toBeGreaterThanOrEqual(1);
  });

  it('renders empty institutions list', () => {
    mockUseInstitutions.mockReturnValue({ data: [], isLoading: false, isError: false });
    renderWithProviders(<InstitutionSelector onValueChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('combobox'));
    // Should still render the None option
    expect(screen.getByRole('option', { name: 'None' })).toBeInTheDocument();
  });
});
