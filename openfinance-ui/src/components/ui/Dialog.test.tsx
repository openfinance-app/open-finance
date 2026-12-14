import { beforeEach, describe, it, expect } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockAuthentication, renderWithProviders } from '@/test/test-utils';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';

describe('Dialog', () => {
  beforeEach(() => {
    mockAuthentication();
  });

  it('renders its title and content when open', () => {
    renderWithProviders(
      <Dialog open={true}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Test Title</DialogTitle>
          </DialogHeader>
          <p>Dialog body</p>
        </DialogContent>
      </Dialog>
    );
    expect(screen.getByText('Test Title')).toBeInTheDocument();
    expect(screen.getByText('Dialog body')).toBeInTheDocument();
  });

  it('focuses the first field without opening help and keeps help reachable by keyboard', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <Dialog defaultOpen>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New amount</DialogTitle>
          </DialogHeader>
          <Input label="Amount" help="How the amount is calculated" />
        </DialogContent>
      </Dialog>
    );
    expect(screen.getByRole('textbox', { name: 'Amount' })).toHaveFocus();
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    await user.tab({ shift: true });
    expect(await screen.findByRole('tooltip')).toHaveTextContent('How the amount is calculated');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    expect(screen.getByRole('dialog')).toBeVisible();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('renders nothing when closed', () => {
    renderWithProviders(
      <Dialog open={false}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Hidden</DialogTitle>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    );
    expect(screen.queryByText('Hidden')).not.toBeInTheDocument();
  });
});
