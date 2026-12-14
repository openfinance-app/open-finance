import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import userEvent from '@testing-library/user-event';
import { mockAuthentication, renderWithProviders } from '@/test/test-utils';

describe('HelpTooltip', () => {
  beforeEach(() => {
    mockAuthentication();
    // Mock scrollIntoView as it's not implemented in jsdom
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('renders the info icon button', () => {
    renderWithProviders(<HelpTooltip text="Test help text" />);

    const button = screen.getByRole('button', { name: 'Test help text' });
    expect(button).toBeInTheDocument();
    expect(button).toHaveClass('cursor-help');
  });

  it('has correct aria-label for accessibility', () => {
    renderWithProviders(<HelpTooltip text="Test help text" />);

    const button = screen.getByRole('button', { name: 'Test help text' });
    expect(button).toHaveAttribute('aria-label', 'Test help text');
  });

  it('shows the help text when the trigger receives focus', async () => {
    renderWithProviders(<HelpTooltip text="Test help text" />);

    const button = screen.getByRole('button', { name: 'Test help text' });
    fireEvent.focus(button);

    await waitFor(() => {
      expect(screen.getByRole('tooltip', { name: 'Test help text' })).toBeInTheDocument();
    });
  });

  it('only shows the current hint when focus moves before the panel opens', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <HelpTooltip text="First hint" />
        <HelpTooltip text="Second hint" />
      </>
    );

    await user.tab();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Second hint' })).toHaveFocus();
    expect(await screen.findByRole('tooltip', { name: 'Second hint' })).toBeVisible();
    expect(screen.queryByRole('tooltip', { name: 'First hint' })).not.toBeInTheDocument();
  });

  it('renders the Info icon from lucide-react', () => {
    const { container } = renderWithProviders(<HelpTooltip text="Test help text" />);

    const svg = container.querySelector('svg');
    expect(svg).toBeInTheDocument();
    expect(svg).toHaveAttribute('aria-hidden', 'true');
  });

  it('opens and closes help with touch taps', async () => {
    const user = userEvent.setup();
    renderWithProviders(<HelpTooltip text="Touch help" />);
    const trigger = screen.getByRole('button', { name: 'Touch help' });
    await user.pointer({ keys: '[TouchA]', target: trigger });
    await waitFor(() => expect(screen.getByRole('tooltip', { name: 'Touch help' })).toBeVisible());
    await user.pointer({ keys: '[TouchA]', target: trigger });
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
  });

  it('keeps the first tap open if the browser focuses the button before click', async () => {
    const user = userEvent.setup();
    renderWithProviders(<HelpTooltip text="Account help" />);
    const trigger = screen.getByRole('button', { name: 'Account help' });
    await user.pointer({ keys: '[TouchA>]', target: trigger });
    fireEvent.focus(trigger);
    await user.pointer({ keys: '[/TouchA]', target: trigger });
    expect(await screen.findByRole('tooltip')).toBeVisible();
    await user.pointer({ keys: '[TouchA]', target: trigger });
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
  });

  it('applies custom className to the button', () => {
    renderWithProviders(<HelpTooltip text="Test help text" className="custom-test-class" />);

    const button = screen.getByRole('button', { name: 'Test help text' });
    expect(button).toHaveClass('custom-test-class');
  });

  it('is a button of type button to prevent form submission', () => {
    renderWithProviders(<HelpTooltip text="Test help text" />);

    const button = screen.getByRole('button', { name: 'Test help text' });
    expect(button).toHaveAttribute('type', 'button');
  });

  it('handles focus, Escape and keyboard activation inside a selectable row', async () => {
    const user = userEvent.setup();
    const onRowAction = vi.fn();
    const onSubmit = vi.fn();
    renderWithProviders(
      <form onSubmit={onSubmit}>
        <div
          onClick={onRowAction}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.key === ' ') onRowAction();
          }}
        >
          <HelpTooltip label="About this entry" text="This entry is linked to a loan." />
        </div>
      </form>
    );
    const trigger = screen.getByRole('button', { name: 'About this entry' });
    expect(trigger).toHaveAccessibleDescription('This entry is linked to a loan.');
    await user.tab();
    expect(trigger).toHaveFocus();
    expect(await screen.findByRole('tooltip')).toHaveTextContent('This entry is linked to a loan.');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('tooltip')).toBeVisible();
    await user.keyboard(' ');
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    expect(onRowAction).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
