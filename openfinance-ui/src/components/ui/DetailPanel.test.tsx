import { useState } from 'react';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockAuthentication, renderWithProviders } from '@/test/test-utils';
import { DetailPanel } from '@/components/ui/DetailPanel';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/Dialog';
import { RecordTitleButton } from '@/components/RecordTitleButton';

function List() {
  const [view, setView] = useState(false);
  const [editing, setEditing] = useState(false);
  const [removed, setRemoved] = useState(false);
  return (
    <main>
      <h1>Accounts</h1>
      {!removed && (
        <div className="selection-item">
          <RecordTitleButton onActivate={() => setView(true)}>Savings</RecordTitleButton>
        </div>
      )}
      <button>Outside the dialog</button>
      {view && (
        <DetailPanel
          header={<h2>Savings</h2>}
          label="Savings"
          closing={false}
          onClose={() => setView(false)}
          onAnimationEnd={vi.fn()}
        >
          <button onClick={() => setEditing(true)}>Edit</button>
          <button
            onClick={() => {
              setRemoved(true);
              setView(false);
            }}
          >
            Remove
          </button>
          <Dialog open={editing} onOpenChange={setEditing}>
            <DialogContent>
              <DialogTitle>Edit account</DialogTitle>
              <input aria-label="Name" />
            </DialogContent>
          </Dialog>
        </DetailPanel>
      )}
    </main>
  );
}

describe('record details', () => {
  beforeEach(() => {
    mockAuthentication();
    Element.prototype.scrollIntoView = vi.fn();
  });
  it('keeps focus inside, dismisses only the top dialog and restores the actual record trigger', async () => {
    const user = userEvent.setup();
    renderWithProviders(<List />);
    const title = screen.getByRole('button', { name: 'Savings' });
    await user.tab();
    expect(title).toHaveFocus();
    await user.keyboard('{Enter}');
    const panel = screen.getByRole('dialog', { name: 'Savings' });
    expect(screen.queryByRole('button', { name: 'Outside the dialog' })).not.toBeInTheDocument();
    for (const shift of [true, false, false, false, false]) {
      await user.tab({ shift });
      expect(panel.contains(document.activeElement)).toBe(true);
    }
    const edit = screen.getByRole('button', { name: 'Edit' });
    await user.click(edit);
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(edit).toHaveFocus());
    expect(panel).toBeVisible();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(title).toHaveFocus());
  });

  it('focuses the list heading when the opened record is gone', async () => {
    const user = userEvent.setup();
    renderWithProviders(<List />);
    await user.click(screen.getByRole('button', { name: 'Savings' }));
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Accounts' })).toHaveFocus());
  });
});
