import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '@/test/i18n-test';

const mockMutate = vi.fn();
const mockSetTheme = vi.fn();
const mockSetDisplayMode = vi.fn();
const mockSetNumberFormat = vi.fn();
const mockSetOverrideEnabled = vi.fn();
const mockSetDecimalPlaces = vi.fn();

let mockSettings: any = {
  dateFormat: 'MM/DD/YYYY',
  language: 'en',
};
let mockIsLoading = false;
let mockError: any = null;
let mockOverrideEnabled = false;
let mockDecimalPlaces = 2;

vi.mock('@/hooks/useUserSettings', () => ({
  useUserSettings: () => ({
    data: mockSettings,
    isLoading: mockIsLoading,
    error: mockError,
  }),
  useUpdateUserSettings: () => ({
    mutate: mockMutate,
  }),
}));

vi.mock('@/context/ThemeContext', () => ({
  useTheme: () => ({
    theme: 'light',
    setTheme: mockSetTheme,
  }),
}));

vi.mock('@/context/CurrencyDisplayContext', () => ({
  useCurrencyDisplay: () => ({
    displayMode: 'base',
    setDisplayMode: mockSetDisplayMode,
  }),
}));

vi.mock('@/context/NumberFormatContext', () => ({
  useNumberFormat: () => ({
    numberFormat: '1,234.56',
    setNumberFormat: mockSetNumberFormat,
  }),
}));

vi.mock('@/context/DecimalPlacesContext', () => ({
  useDecimalPlaces: () => ({
    overrideEnabled: mockOverrideEnabled,
    decimalPlaces: mockDecimalPlaces,
    effectiveDecimals: mockOverrideEnabled ? mockDecimalPlaces : null,
    isLoading: false,
    setOverrideEnabled: mockSetOverrideEnabled,
    setDecimalPlaces: mockSetDecimalPlaces,
  }),
}));

vi.mock('@/components/settings/LanguageSelector', () => ({
  LanguageSelector: () => <div data-testid="language-selector">LanguageSelector</div>,
}));

import { DisplaySettings } from './DisplaySettings';

function Wrapper({ children }: { children: React.ReactNode }) {
  return <I18nextProvider i18n={i18n}>{children}</I18nextProvider>;
}

describe('DisplaySettings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSettings = { dateFormat: 'MM/DD/YYYY', language: 'en' };
    mockIsLoading = false;
    mockError = null;
    mockOverrideEnabled = false;
    mockDecimalPlaces = 2;
  });

  it('renders loading skeleton', () => {
    mockIsLoading = true;
    const { container } = render(<DisplaySettings />, { wrapper: Wrapper });
    expect(container.querySelector('.animate-pulse')).toBeInTheDocument();
  });

  it('renders error state', () => {
    mockError = new Error('fail');
    render(<DisplaySettings />, { wrapper: Wrapper });
    // Component renders error div with text-error class
    const { container } = render(<DisplaySettings />, { wrapper: Wrapper });
    expect(container.querySelector('.text-error')).toBeInTheDocument();
  });

  it('renders theme section', () => {
    render(<DisplaySettings />, { wrapper: Wrapper });
    expect(screen.getByText('Display Settings')).toBeInTheDocument();
  });

  it('uses one control per theme with a preview and accessible description', () => {
    render(<DisplaySettings />, { wrapper: Wrapper });
    const dark = screen.getByRole('button', { name: 'Dark theme', pressed: false });
    expect(dark).toHaveAccessibleDescription('Dark background with light text');
    expect(screen.getByRole('button', { name: 'Light theme', pressed: true })).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Dark background with light text' })
    ).not.toBeInTheDocument();
    expect(mockSetTheme).not.toHaveBeenCalled();
    fireEvent.click(dark);
    expect(mockSetTheme).toHaveBeenCalledWith('dark');
  });

  it('renders date format options', () => {
    render(<DisplaySettings />, { wrapper: Wrapper });
    expect(screen.getByText('MM/DD/YYYY')).toBeInTheDocument();
    expect(screen.getByText('DD/MM/YYYY')).toBeInTheDocument();
    expect(screen.getByText('YYYY-MM-DD')).toBeInTheDocument();
  });

  it('calls updateSettings on date format change', () => {
    render(<DisplaySettings />, { wrapper: Wrapper });
    const ddmmButton = screen.getByText('DD/MM/YYYY').closest('button');
    fireEvent.click(ddmmButton!);
    expect(mockMutate).toHaveBeenCalledWith({ dateFormat: 'DD/MM/YYYY' }, expect.any(Object));
  });

  it('renders number format examples', () => {
    render(<DisplaySettings />, { wrapper: Wrapper });
    expect(screen.getByText('US / UK style')).toBeInTheDocument();
    expect(screen.getByText('European style')).toBeInTheDocument();
  });

  it('calls setNumberFormat on number format change', () => {
    render(<DisplaySettings />, { wrapper: Wrapper });
    const euroButton = screen.getByText('European style').closest('button');
    fireEvent.click(euroButton!);
    expect(mockSetNumberFormat).toHaveBeenCalledWith('1.234,56');
  });

  it('renders currency display mode section', () => {
    render(<DisplaySettings />, { wrapper: Wrapper });
    expect(screen.getByText('Currency Display')).toBeInTheDocument();
  });

  it('renders language selector', () => {
    render(<DisplaySettings />, { wrapper: Wrapper });
    expect(screen.getByTestId('language-selector')).toBeInTheDocument();
  });

  it('shows success message on theme change', async () => {
    render(<DisplaySettings />, { wrapper: Wrapper });
    const darkButton = screen.getByLabelText('Dark theme');
    fireEvent.click(darkButton);
    await waitFor(() => {
      expect(screen.getByText('Theme updated successfully')).toBeInTheDocument();
    });
  });

  it('shows success on date format update', async () => {
    mockMutate.mockImplementation((_data: any, opts: any) => opts.onSuccess());
    render(<DisplaySettings />, { wrapper: Wrapper });
    const isoButton = screen.getByText('YYYY-MM-DD').closest('button');
    fireEvent.click(isoButton!);
    await waitFor(() => {
      expect(screen.getByText('Date format updated successfully')).toBeInTheDocument();
    });
  });

  it('shows error and reverts on date format failure', async () => {
    mockMutate.mockImplementation((_data: any, opts: any) => opts.onError());
    render(<DisplaySettings />, { wrapper: Wrapper });
    const ddmmButton = screen.getByText('DD/MM/YYYY').closest('button');
    fireEvent.click(ddmmButton!);
    await waitFor(() => {
      expect(screen.getByText(/Failed to update date format/)).toBeInTheDocument();
    });
  });
});

describe('DisplaySettings — decimal places card', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSettings = { dateFormat: 'MM/DD/YYYY', language: 'en' };
    mockIsLoading = false;
    mockError = null;
    mockOverrideEnabled = false;
    mockDecimalPlaces = 2;
  });

  it('renders the decimal places card', () => {
    render(<DisplaySettings />, { wrapper: Wrapper });
    expect(screen.getByText('Decimal Places')).toBeInTheDocument();
  });

  it('enables the override when the toggle is clicked', () => {
    render(<DisplaySettings />, { wrapper: Wrapper });
    const toggle = screen.getByRole('switch', {
      name: /custom number of decimal places/i,
    });
    fireEvent.click(toggle);
    expect(mockSetOverrideEnabled).toHaveBeenCalledWith(true);
  });

  it('persists the chosen decimal places when a value is selected', () => {
    // Override must be enabled for the selector buttons to be interactive.
    mockOverrideEnabled = true;
    render(<DisplaySettings />, { wrapper: Wrapper });
    fireEvent.click(screen.getByRole('button', { name: '4' }));
    expect(mockSetDecimalPlaces).toHaveBeenCalledWith(4);
  });
});

it('waits for persistence and reports a failed number preference save', async () => {
  let rejectSave: (error: Error) => void = () => {};
  mockSetNumberFormat.mockImplementationOnce(
    () =>
      new Promise<void>((_, reject) => {
        rejectSave = reject;
      })
  );
  render(<DisplaySettings />, { wrapper: Wrapper });
  fireEvent.click(screen.getByRole('button', { name: /european style/i }));
  expect(screen.queryByText(/number format updated/i)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /european style/i })).toBeDisabled();
  rejectSave(new Error('offline'));
  expect(await screen.findByText('Unable to save number format.')).toBeInTheDocument();
  expect(screen.queryByText(/number format updated/i)).not.toBeInTheDocument();
});

it('reports decimal preference failures without a success banner', async () => {
  mockSetOverrideEnabled.mockRejectedValueOnce(new Error('offline'));
  render(<DisplaySettings />, { wrapper: Wrapper });
  fireEvent.click(screen.getByRole('switch'));
  expect(await screen.findByText('Unable to save decimal places.')).toBeInTheDocument();
  expect(screen.queryByText(/decimal places updated/i)).not.toBeInTheDocument();
});
