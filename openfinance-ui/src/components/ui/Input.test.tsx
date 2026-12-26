import userEvent from '@testing-library/user-event';
import { renderWithProviders, mockAuthentication } from '@/test/test-utils';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import { Input } from '@/components/ui/Input';

describe('Input', () => {
  beforeEach(() => {
    mockAuthentication();
  });

  it('renders a text input by default', () => {
    renderWithProviders(<Input placeholder="Enter text" />);
    const input = screen.getByPlaceholderText('Enter text');
    expect(input).toBeInTheDocument();
    expect(input).toHaveAttribute('type', 'text');
  });

  it('renders a label when provided', () => {
    renderWithProviders(<Input label="Email" />);
    expect(screen.getByText('Email')).toBeInTheDocument();
  });

  it('shows required indicator', () => {
    renderWithProviders(<Input label="Name" required />);
    expect(screen.getByRole('textbox', { name: 'Name' })).toBeRequired();
    expect(screen.getByText('*')).toBeVisible();
  });

  it('shows error message with alert role', () => {
    renderWithProviders(<Input label="Email" error="Invalid email" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid email');
  });

  it('sets aria-invalid when error present', () => {
    renderWithProviders(<Input label="Email" error="Bad" />);
    const input = screen.getByRole('textbox');
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });

  it('sets aria-invalid=false when no error', () => {
    renderWithProviders(<Input label="Email" />);
    const input = screen.getByRole('textbox');
    expect(input).toHaveAttribute('aria-invalid', 'false');
  });

  it('shows help on demand for a field without a visible label', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Input help="Enter your email address" />);
    expect(screen.getByRole('textbox')).toHaveAccessibleDescription('Enter your email address');
    expect(screen.getByText('Enter your email address')).not.toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Enter your email address' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Enter your email address');
  });

  it('keeps instructions visible and makes additional context optional', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <Input
        label="Date"
        helperText="Use the date on your statement."
        help="How dates are calculated"
      />
    );
    const field = screen.getByRole('textbox', { name: 'Date' });
    expect(screen.getByText('Use the date on your statement.')).toBeVisible();
    expect(field).toHaveAccessibleDescription(
      'Use the date on your statement. How dates are calculated'
    );
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'How dates are calculated' }));
    expect(await screen.findByRole('tooltip')).toBeVisible();
  });

  it('hides helper text when error is present', () => {
    renderWithProviders(<Input helperText="Helper" help="Context" error="Error" />);
    expect(screen.queryByText('Helper')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeVisible();
    expect(screen.getByRole('textbox')).toHaveAccessibleDescription('Error');
  });

  it('renders icon', () => {
    renderWithProviders(<Input icon={<span data-testid="icon">🔍</span>} />);
    expect(screen.getByTestId('icon')).toBeInTheDocument();
  });

  it('handles value changes', () => {
    const onChange = vi.fn();
    renderWithProviders(<Input onChange={onChange} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'test' } });
    expect(onChange).toHaveBeenCalled();
  });

  it('forwards ref', () => {
    const ref = { current: null as HTMLInputElement | null };
    renderWithProviders(<Input ref={ref} />);
    expect(ref.current).toBeInstanceOf(HTMLInputElement);
  });

  it('applies custom className', () => {
    const { container } = renderWithProviders(<Input className="custom-input" />);
    const input = container.querySelector('input');
    expect(input?.className).toContain('custom-input');
  });

  it('associates help with the right field when labels repeat', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <span id="currency">Euros</span>
        <Input label="Amount" aria-describedby="currency" help="Before fees" />
        <Input label="Amount" help="After fees" />
      </>
    );
    const [before, after] = screen.getAllByRole('textbox', { name: 'Amount' });
    expect(before.id).not.toEqual(after.id);
    expect(before).toHaveAccessibleDescription('Euros Before fees');
    expect(after).toHaveAccessibleDescription('After fees');
    await user.click(screen.getAllByText('Amount')[1]);
    expect(after).toHaveFocus();
  });
});
