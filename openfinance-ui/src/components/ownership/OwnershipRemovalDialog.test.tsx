import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { mockAuthentication, renderWithProviders } from '@/test/test-utils';
import i18n from '@/test/i18n-test';
import {
  OwnershipRemovalDialog,
  UndoPurchaseButton,
} from '@/components/ownership/OwnershipRemovalDialog';
import type { PurchaseUndo, RemovalReview } from '@/hooks/useOwnershipRemoval';

const item = { id: 42, name: 'B504', purchaseDate: '2024-12-25', acquisitionType: 'PURCHASE' };
const purchase: PurchaseUndo = {
  historyId: 71,
  canUndo: true,
  restoresPlan: false,
  payment: 'CREATED',
  financing: 'NEW_LOAN',
};
const reviewUrl = '/api/v1/real-estate/42/removal';
const onDelete = vi.fn();
const onComplete = vi.fn();
const undo = vi.fn();
function setup(review: RemovalReview, directUndo = false, failFirstReview = false) {
  server.use(
    http.get(reviewUrl, () => {
      if (failFirstReview) {
        failFirstReview = false;
        return HttpResponse.json({ message: 'Unavailable' }, { status: 503 });
      }
      return HttpResponse.json(review);
    }),
    http.post('/api/v1/history/:id/undo', ({ params }) => {
      undo(params.id);
      return HttpResponse.json({});
    })
  );
  renderWithProviders(
    <OwnershipRemovalDialog
      resource="real-estate"
      item={item}
      onDelete={onDelete}
      onCancel={vi.fn()}
      onComplete={onComplete}
      undoPurchase={directUndo}
    />
  );
}
const actions = () => within(screen.getByRole('dialog'));

describe('Ownership correction', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mockAuthentication();
    Element.prototype.scrollIntoView = vi.fn();
    await i18n.changeLanguage('en');
  });
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it.each(['en', 'fr'])('shows eligibility, recalculation and debt retention in %s', async lang => {
    await i18n.changeLanguage(lang);
    setup({ canDelete: true, linkedDebt: true });
    expect(await screen.findByText(i18n.t('common:confirmDialog.undoHint'))).toBeVisible();
    expect(screen.getByText(i18n.t('common:ownership.keepDebt'))).toBeVisible();
    expect(screen.getByText(/B504.*2024/)).toBeVisible();
    expect(screen.getByRole('dialog')).not.toHaveTextContent(
      /irreversible|irréversible|cannot be undone/i
    );
    await userEvent.click(actions().getByRole('button', { name: i18n.t('common:delete') }));
    await waitFor(() => expect(onComplete).toHaveBeenCalledOnce());
    expect(onDelete).toHaveBeenCalledExactlyOnceWith(42);
    expect(undo).not.toHaveBeenCalled();
  });

  it('requires an explicit purchase confirmation to reverse a funded purchase', async () => {
    setup({ canDelete: false, blockedReason: 'FINANCING', linkedDebt: true, purchase });
    const review = await screen.findByRole('button', { name: 'Review purchase' });
    expect(actions().queryByRole('button', { name: 'Delete' })).toBeNull();
    await userEvent.click(review);
    expect(undo).not.toHaveBeenCalled();
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByText(/Remove the loan created/)).toBeVisible();
    expect(screen.getByText(/Remove the purchase payment/)).toBeVisible();
    await userEvent.click(actions().getByRole('button', { name: 'Undo purchase' }));
    await waitFor(() => expect(onComplete).toHaveBeenCalledOnce());
    expect(undo).toHaveBeenCalledExactlyOnceWith('71');
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('explains which plan, existing loan and bank transaction are preserved', async () => {
    setup(
      {
        canDelete: false,
        blockedReason: 'PAYMENTS',
        linkedDebt: true,
        purchase: { ...purchase, payment: 'LINKED', financing: 'LINKED', restoresPlan: true },
      },
      true
    );
    expect(await screen.findByText(/restore the original plan/)).toBeVisible();
    expect(screen.getByText(/Keep the original bank transaction/)).toBeVisible();
    expect(screen.getByText(/Keep the existing loan/)).toBeVisible();
    expect(screen.queryByText(/Remove the loan created/)).toBeNull();
  });

  it.each(['expired', 'changed', 'dependencies'])(
    'explains unavailable undo (%s) and offers no destructive fallback',
    async reason => {
      setup({
        canDelete: false,
        blockedReason: 'PAYMENTS',
        linkedDebt: true,
        purchase: { ...purchase, canUndo: false, unavailableReason: reason },
      });
      expect(await screen.findByText(/Purchase undo is unavailable/)).toHaveTextContent(
        i18n.t(`history:unavailableReasons.${reason}`)
      );
      expect(
        actions().queryByRole('button', { name: /Delete|Undo purchase|Review purchase/ })
      ).toBeNull();
    }
  );

  it('checks eligibility again when undo is opened directly', async () => {
    setup({ canDelete: true, linkedDebt: false }, true);
    expect(await screen.findByText(/can no longer be reversed/)).toBeVisible();
    expect(actions().queryByRole('button', { name: /Delete|Undo purchase/ })).toBeNull();
  });

  it('keeps confirmations unavailable until a failed review is retried', async () => {
    setup({ canDelete: true, linkedDebt: false }, false, true);
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(actions().queryByRole('button', { name: 'Delete' })).toBeNull();
    await userEvent.click(retry);
    await waitFor(() => expect(actions().getByRole('button', { name: 'Delete' })).toBeEnabled());
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('offers Undo purchase in the record details for eligible purchases', async () => {
    const review: RemovalReview = {
      canDelete: false,
      blockedReason: 'PAYMENTS',
      linkedDebt: false,
      purchase,
    };
    server.use(http.get(reviewUrl, () => HttpResponse.json(review)));
    const select = vi.fn();
    renderWithProviders(
      <UndoPurchaseButton resource="real-estate" item={item} onSelect={select} />
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Undo purchase' }));
    expect(select).toHaveBeenCalledOnce();
  });
});
