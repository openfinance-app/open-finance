import userEvent from '@testing-library/user-event';
import { renderWithProviders, mockAuthentication } from '@/test/test-utils';
import { describe, it, expect, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { Label } from '@/components/ui/Label';

describe('Label', () => {
  beforeEach(() => {
    mockAuthentication();
  });

  it('renders text content', () => {
    renderWithProviders(<Label>Username</Label>);
    expect(screen.getByText('Username')).toBeInTheDocument();
  });

  it('is rendered as a label element', () => {
    const { container } = renderWithProviders(<Label>Email</Label>);
    expect(container.querySelector('label')).toBeInTheDocument();
  });

  it('applies htmlFor attribute', () => {
    renderWithProviders(<Label htmlFor="email-input">Email</Label>);
    expect(screen.getByText('Email')).toHaveAttribute('for', 'email-input');
  });

  it('passes through className', () => {
    const { container } = renderWithProviders(<Label className="custom-label">L</Label>);
    const label = container.querySelector('label') as HTMLElement;
    expect(label.className).toContain('custom-label');
  });

  it('forwards ref', () => {
    const ref = { current: null as HTMLLabelElement | null };
    renderWithProviders(<Label ref={ref}>Ref Label</Label>);
    expect(ref.current).toBeInstanceOf(HTMLLabelElement);
  });

  it('leaves a checkbox unchanged when its help is opened', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <Label htmlFor="rollover" help="Carry unused funds forward" descriptionId="rollover-help">
          Rollover
        </Label>
        <input id="rollover" type="checkbox" aria-describedby="rollover-help" />
      </>
    );
    const checkbox = screen.getByRole('checkbox', { name: 'Rollover' });
    expect(checkbox).toHaveAccessibleDescription('Carry unused funds forward');
    await user.click(screen.getByRole('button', { name: 'Carry unused funds forward' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Carry unused funds forward');
    expect(checkbox).not.toBeChecked();
    await user.click(screen.getByText('Rollover'));
    expect(checkbox).toBeChecked();
  });
});
