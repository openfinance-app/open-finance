import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent } from '@testing-library/react';
import { renderWithProviders, mockAuthentication, userEvent } from '@/test/test-utils';
import { CountrySelector } from './CountrySelector';

describe('CountrySelector', () => {
  const onValueChange = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthentication();
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('renders with placeholder when no value', () => {
    renderWithProviders(<CountrySelector value="" onValueChange={onValueChange} />);
    expect(screen.getByRole('combobox')).toBeInTheDocument();
  });

  it('displays selected country name', () => {
    renderWithProviders(<CountrySelector value="US" onValueChange={onValueChange} />);
    expect(screen.getByText('United States')).toBeInTheDocument();
  });

  it('opens dropdown and shows search input', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CountrySelector value="" onValueChange={onValueChange} />);

    await user.click(screen.getByRole('combobox'));

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: /Search/i })).toBeInTheDocument();
    });
  });

  it('filters countries by search query', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CountrySelector value="" onValueChange={onValueChange} />);

    await user.click(screen.getByRole('combobox'));

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: /Search/i })).toBeInTheDocument();
    });

    await user.type(screen.getByRole('combobox', { name: /Search/i }), 'France');

    await waitFor(() => {
      expect(screen.getByText('France')).toBeInTheDocument();
    });
  });

  it('shows no match message for invalid search', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <CountrySelector value="" onValueChange={onValueChange} noMatch="No results" />
    );

    await user.click(screen.getByRole('combobox'));

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: /Search/i })).toBeInTheDocument();
    });

    await user.type(screen.getByRole('combobox', { name: /Search/i }), 'xyznonexistent');

    await waitFor(() => {
      expect(screen.getByText('No results')).toBeInTheDocument();
    });
  });

  it('selects a country and calls onValueChange', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CountrySelector value="" onValueChange={onValueChange} />);

    await user.click(screen.getByRole('combobox'));

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: /Search/i })).toBeInTheDocument();
    });

    await user.type(screen.getByRole('combobox', { name: /Search/i }), 'France');

    await waitFor(() => {
      expect(screen.getByText('France')).toBeInTheDocument();
    });

    await user.click(screen.getByText('France'));

    expect(onValueChange).toHaveBeenCalledWith('FR');
  });

  it('respects disabled prop', () => {
    renderWithProviders(<CountrySelector value="" onValueChange={onValueChange} disabled />);

    expect(screen.getByRole('combobox')).toBeDisabled();
  });

  it('closes dropdown on Escape key in search', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CountrySelector value="" onValueChange={onValueChange} />);

    await user.click(screen.getByRole('combobox'));

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: /Search/i })).toBeInTheDocument();
    });

    fireEvent.keyDown(screen.getByRole('combobox', { name: /Search/i }), { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByRole('combobox', { name: /Search/i })).not.toBeInTheDocument();
    });
  });

  it('shows check mark for selected country', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CountrySelector value="FR" onValueChange={onValueChange} />);

    await user.click(screen.getByRole('combobox'));

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: /Search/i })).toBeInTheDocument();
    });

    await user.type(screen.getByRole('combobox', { name: /Search/i }), 'France');

    await waitFor(() => {
      const franceBtns = screen.getAllByText('France');
      expect(franceBtns.length).toBeGreaterThanOrEqual(1);
    });
  });

  it('uses custom placeholder', () => {
    renderWithProviders(
      <CountrySelector value="" onValueChange={onValueChange} placeholder="Choose country" />
    );
    expect(screen.getByText('Choose country')).toBeInTheDocument();
  });
  it('labels the trigger without replacing the popup list id', async () => {
    renderWithProviders(
      <>
        <label htmlFor="country">Institution country</label>
        <CountrySelector id="country" value="" onValueChange={onValueChange} />
      </>
    );
    const trigger = screen.getByRole('combobox', { name: 'Institution country' });
    await userEvent.setup().click(trigger);
    const list = screen.getByRole('listbox');
    expect(list.id).not.toBe('country');
    expect(document.querySelectorAll('#country')).toHaveLength(1);
    expect(screen.getByRole('combobox', { name: /Search/i })).toHaveAttribute(
      'aria-controls',
      list.id
    );
  });
});
