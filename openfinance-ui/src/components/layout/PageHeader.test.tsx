import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PageHeader } from '@/components/layout/PageHeader';
import { renderWithProviders, mockAuthentication } from '@/test/test-utils';

describe('PageHeader', () => {
  beforeEach(() => {
    mockAuthentication();
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('renders title', () => {
    renderWithProviders(<PageHeader title="Transactions" />);
    expect(screen.getByRole('heading', { name: 'Transactions' })).toBeInTheDocument();
  });

  it('renders description when provided', () => {
    renderWithProviders(<PageHeader title="Budget" description="Manage your monthly budgets" />);
    expect(screen.getByText('Manage your monthly budgets')).toBeInTheDocument();
  });

  it('does not render description when not provided', () => {
    renderWithProviders(<PageHeader title="Budget" />);
    const heading = screen.getByRole('heading', { name: 'Budget' });
    const sibling = heading.nextElementSibling;
    // If there's no description, no <p> tag sibling
    expect(sibling).toBeNull();
  });

  it('renders action buttons when provided', () => {
    renderWithProviders(<PageHeader title="Assets" actions={<button>Add Asset</button>} />);
    expect(screen.getByRole('button', { name: 'Add Asset' })).toBeInTheDocument();
  });

  it('applies custom className', () => {
    const { container } = renderWithProviders(<PageHeader title="Test" className="my-class" />);
    expect(container.querySelector('.my-class')).not.toBeNull();
  });

  it('renders ReactNode description', () => {
    renderWithProviders(
      <PageHeader
        title="Dashboard"
        description={<span data-testid="custom-desc">Custom JSX</span>}
      />
    );
    expect(screen.getByTestId('custom-desc')).toBeInTheDocument();
  });

  it('keeps status visible and help separate from the page heading and actions', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <PageHeader
        title="History"
        help="Undo recent changes."
        description="3 changes"
        actions={<button type="button">Undo</button>}
      />
    );
    expect(screen.getByRole('heading', { name: 'History', level: 1 })).toBeVisible();
    expect(screen.getByText('3 changes')).toBeVisible();
    expect(screen.getByRole('button', { name: /undo/i })).toBeVisible();
    const trigger = screen.getByRole('button', { name: 'About History' });
    expect(trigger).toHaveAccessibleDescription('Undo recent changes.');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    await user.click(trigger);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Undo recent changes.');
  });
});
