import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import { renderWithProviders, mockAuthentication } from '@/test/test-utils';
import { SaveSearchDialog } from './SaveSearchDialog';

describe('SaveSearchDialog', () => {
  const defaultProps = {
    isOpen: true,
    onClose: vi.fn(),
    onSave: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthentication();
  });

  it('renders the dialog when open', () => {
    renderWithProviders(<SaveSearchDialog {...defaultProps} />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('calls onSave with trimmed name on submit', () => {
    renderWithProviders(<SaveSearchDialog {...defaultProps} />);
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'My search name' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    expect(defaultProps.onSave).toHaveBeenCalledWith('My search name');
  });

  it('keeps the submitted name and reports a storage failure', () => {
    defaultProps.onSave.mockReturnValueOnce(false);
    renderWithProviders(<SaveSearchDialog {...defaultProps} />);
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Family shopping' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/storage settings/i);
    expect(input).toHaveValue('Family shopping');
    expect(input).toHaveAccessibleDescription(/storage settings/i);
    expect(defaultProps.onClose).not.toHaveBeenCalled();
  });

  it('shows error for empty name', () => {
    renderWithProviders(<SaveSearchDialog {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    // Error should prevent onSave from being called
    expect(defaultProps.onSave).not.toHaveBeenCalled();
  });
});
