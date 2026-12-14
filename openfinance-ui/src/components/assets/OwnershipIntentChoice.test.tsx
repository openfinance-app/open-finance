import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders, mockAuthentication } from '@/test/test-utils';
import i18n from '@/test/i18n-test';
import { OwnershipIntentChoice } from '@/components/assets/OwnershipIntentChoice';

const intents = ['PURCHASE', 'BUY', 'GIFT', 'PLANNED'] as const;

describe('OwnershipIntentChoice', () => {
  beforeEach(() => {
    mockAuthentication();
  });

  it('offers all four ownership intents as non-submit buttons and reports the pick', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    renderWithProviders(<OwnershipIntentChoice onSelect={onSelect} onBack={vi.fn()} />);

    for (const intent of intents) {
      const button = screen.getByRole('button', {
        name: i18n.t(`assets:ownership.intents.${intent}`),
      });
      expect(button).toHaveAttribute('type', 'button');
      await user.click(button);
      expect(onSelect).toHaveBeenLastCalledWith(intent);
    }
    expect(onSelect).toHaveBeenCalledTimes(4);
  });

  it('shows what each intent does before it is selected', () => {
    const onSelect = vi.fn();
    renderWithProviders(<OwnershipIntentChoice onSelect={onSelect} onBack={vi.fn()} />);
    expect(screen.getByText('What are you recording?')).toBeInTheDocument();
    for (const intent of intents) {
      const hint = i18n.t(`assets:ownership.intentHints.${intent}`);
      const choice = screen.getByRole('button', {
        name: i18n.t(`assets:ownership.intents.${intent}`),
      });
      expect(choice).toHaveAccessibleDescription(hint);
      expect(screen.getByText(hint)).toBeVisible();
      expect(choice).toHaveAttribute('type', 'button');
    }
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('calls onBack from the previous-step button without selecting an intent', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onBack = vi.fn();
    renderWithProviders(<OwnershipIntentChoice onSelect={onSelect} onBack={onBack} />);

    const back = screen.getByRole('button', { name: i18n.t('assets:ownership.previous') });
    expect(back).toHaveAttribute('type', 'button');
    await user.click(back);

    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });
});
