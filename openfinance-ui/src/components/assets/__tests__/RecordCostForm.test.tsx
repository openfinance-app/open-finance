import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockAuthentication, renderWithProviders } from '@/test/test-utils';
import { RecordCostForm } from '@/components/assets/RecordCostForm';

const { save, accountState, mutationState } = vi.hoisted(() => ({
  save: vi.fn(),
  mutationState: { error: null as unknown },
  accountState: {
    data: [
      { id: 1, name: 'Checking', currency: 'USD' },
      { id: 2, name: 'Euro account', currency: 'EUR' },
    ],
    isLoading: false,
    isError: false,
  },
}));
vi.mock('@/hooks/useAccounts', () => ({ useAccounts: () => accountState }));
vi.mock('@/hooks/useTransactions', () => ({
  useCreateTransaction: () => ({ mutateAsync: save, isPending: false, error: mutationState.error }),
}));

beforeEach(() => {
  mockAuthentication();
  mutationState.error = null;
  save.mockReset().mockResolvedValue({ id: 12 });
  Element.prototype.scrollIntoView = vi.fn();
});

async function fillCost(): Promise<void> {
  fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Engine repair' } });
  fireEvent.change(screen.getByLabelText('Amount (USD)'), {
    target: { value: '120.000000000000000001' },
  });
  await userEvent.click(screen.getByLabelText('Paid from'));
  expect(screen.queryByRole('option', { name: /Euro account/ })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('option', { name: /Checking/ }));
}

describe('Record cost from the item', () => {
  it.each(['asset', 'property'] as const)(
    'records a %s cost with exactly one target and an exact amount',
    async kind => {
      const close = vi.fn();
      renderWithProviders(
        <RecordCostForm
          target={{ id: 7, name: 'My item', currency: 'USD', kind }}
          onClose={close}
        />
      );

      expect(screen.getByText(/already imported or recorded/i)).toBeVisible();
      expect(screen.getByRole('link', { name: 'Open transactions' })).toBeVisible();
      await fillCost();
      await userEvent.click(screen.getByRole('button', { name: 'Save expense' }));
      await waitFor(() => expect(save).toHaveBeenCalledOnce());
      expect(save.mock.calls[0][0]).toEqual({
        accountId: 1,
        type: 'EXPENSE',
        amount: '120.000000000000000001',
        currency: 'USD',
        description: 'Engine repair',
        date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        movementType: 'MAINTENANCE',
        ...(kind === 'asset' ? { assetId: 7 } : { realEstateId: 7 }),
      });
      expect(close).toHaveBeenCalledOnce();
      expect(close).toHaveBeenCalledWith('MAINTENANCE');
    }
  );

  it.each(['0', '7.50'])(
    'keeps cost separate from a chosen value increase of %s',
    async valuationChange => {
      renderWithProviders(
        <RecordCostForm
          target={{ id: 7, name: 'Home', currency: 'USD', kind: 'property' }}
          onClose={vi.fn()}
        />
      );
      await fillCost();
      await userEvent.selectOptions(
        screen.getByLabelText('What was this cost for?'),
        'CAPITAL_IMPROVEMENT'
      );
      const adjust = screen.getByRole('checkbox', {
        name: 'Also update the estimated market value',
      });
      expect(adjust).toHaveAccessibleDescription(/Leave this off to keep its valuation/);
      await userEvent.click(screen.getByRole('button', { name: /Spending more/ }));
      expect(adjust).not.toBeChecked();
      expect(save).not.toHaveBeenCalled();
      if (valuationChange !== '0') {
        await userEvent.click(adjust);
        fireEvent.change(screen.getByLabelText('Market-value increase (USD)'), {
          target: { value: valuationChange },
        });
      }
      await userEvent.click(screen.getByRole('button', { name: 'Save expense' }));
      await waitFor(() =>
        expect(save).toHaveBeenCalledWith(
          expect.objectContaining({
            amount: '120.000000000000000001',
            movementType: 'CAPITAL_IMPROVEMENT',
            valuationChange,
          })
        )
      );
    }
  );

  it.each([
    new Error('Offline'),
    { isAxiosError: true, response: { status: 500 } },
    { isAxiosError: true, response: { data: { message: 'Account was closed' } } },
  ])('keeps entries and the form open when saving fails: %j', async error => {
    mutationState.error = error;
    save.mockRejectedValue(error);
    const close = vi.fn();
    renderWithProviders(
      <RecordCostForm
        target={{ id: 7, name: 'Car', currency: 'USD', kind: 'asset' }}
        onClose={close}
      />
    );
    await fillCost();
    await userEvent.click(screen.getByRole('button', { name: 'Save expense' }));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Description')).toHaveValue('Engine repair');
    expect(screen.getByRole('alert')).not.toBeEmptyDOMElement();
  });

  it('blocks empty or invalid costs without posting an expense', async () => {
    renderWithProviders(
      <RecordCostForm
        target={{ id: 7, name: 'Car', currency: 'USD', kind: 'asset' }}
        onClose={vi.fn()}
      />
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save expense' }));
    expect(await screen.findByText('Enter an amount greater than zero.')).toBeVisible();
    expect(save).not.toHaveBeenCalled();
  });
});
