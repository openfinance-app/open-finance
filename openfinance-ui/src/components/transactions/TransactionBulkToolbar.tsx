import { useContext, useEffect, useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import { useTranslation } from 'react-i18next';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { ConfirmBankSelection } from '@/components/bank/ConfirmBankSync';
import { BulkToolbar } from '@/components/bulk/BulkSelection';
import { BulkContext } from '@/components/bulk/bulk-context';
import { TransactionEditComparison } from '@/components/transactions/TransactionEditComparison';
import { Button } from '@/components/ui/Button';
import { useVisibility } from '@/context/VisibilityContext';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { useReviewTransactionEdits, type EditDecision } from '@/hooks/useTransactionEdits';
import type { PendingTransactionEdit, Transaction } from '@/types/transaction';

type SelectionEntry = { transaction: Transaction; edit: PendingTransactionEdit };

export function TransactionBulkToolbar({
  rows,
  pendingEdits,
  showEdits,
}: {
  rows: Transaction[];
  pendingEdits?: ReadonlyMap<number, PendingTransactionEdit>;
  showEdits?: boolean;
}) {
  const { t } = useTranslation('transactions');
  const { isAmountsVisible } = useVisibility();
  const selection = useContext(BulkContext);
  const review = useReviewTransactionEdits();
  const entries = rows.flatMap(transaction => {
    const edit = pendingEdits?.get(transaction.id);
    return edit && selection?.selected.has(transaction.id) ? [{ transaction, edit }] : [];
  });
  const stale = entries.some(({ edit }) => edit.stale);
  const status = isAxiosError(review.error) ? review.error.response?.status : undefined;
  const { isSuccess, isError, reset } = review;
  const selectedIds = Array.from(selection?.selected ?? []).join(',');
  const feedbackSelection = useRef<string | null>(null);

  // Success clears the checkboxes, while a conflict keeps them available to retry.
  // Dismiss either result when the user starts a different selection.
  useEffect(() => {
    if (!isSuccess && !isError) feedbackSelection.current = null;
    else if (feedbackSelection.current === null) feedbackSelection.current = selectedIds;
    else if (feedbackSelection.current !== selectedIds) reset();
  }, [isSuccess, isError, reset, selectedIds]);

  return (
    <>
      <BulkToolbar
        showSelectVisible={showEdits && isAmountsVisible && !!pendingEdits?.size && rows.length > 1}
      >
        <ConfirmBankSelection rows={rows} />
        {selection && isAmountsVisible && entries.length > 0 && (
          <ReviewSelection
            // A refreshed or replaced suggestion needs a fresh confirmation.
            key={entries.map(({ edit }) => `${edit.id}:${edit.stale}`).join(',')}
            entries={entries}
            stale={stale}
            locked={selection.locked}
            busy={review.isPending}
            onConfirm={(decision, close) =>
              review.mutate(
                { decision, ids: entries.map(({ edit }) => edit.id) },
                { onSuccess: selection.clear, onSettled: close }
              )
            }
          />
        )}
      </BulkToolbar>
      {isAmountsVisible && stale && (
        <p role="status" className="mb-4 text-sm text-text-secondary">
          {t('aiReview.staleSelection')}
        </p>
      )}
      {isError && (
        <p role="alert" className="mb-4 text-sm text-error">
          {t(status === 409 || status === 404 ? 'aiReview.changed' : 'aiReview.error')}
        </p>
      )}
      {isSuccess && 'ids' in review.variables && (
        <p role="status" className="mb-4 text-sm text-success">
          {t(review.variables.decision === 'approve' ? 'aiReview.approved' : 'aiReview.discarded', {
            count: review.variables.ids.length,
          })}
        </p>
      )}
    </>
  );
}

function ReviewSelection({
  entries,
  stale,
  locked,
  busy,
  onConfirm,
}: {
  entries: SelectionEntry[];
  stale: boolean;
  locked: boolean;
  busy: boolean;
  onConfirm: (decision: EditDecision, close: () => void) => void;
}) {
  const { t } = useTranslation('transactions');
  const { date } = useDateFormatter();
  const [dialog, setDialog] = useState<EditDecision>();
  const count = entries.length;
  const approve = t('aiReview.bulkApprove', { count });
  const discard = t('aiReview.bulkDiscard', { count });
  const approving = dialog === 'approve';
  const close = () => setDialog(undefined);

  return (
    <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
      <Button
        type="button"
        disabled={locked || busy || stale}
        className="px-3 text-balance text-sm sm:px-4 sm:text-base"
        onClick={() => setDialog('approve')}
      >
        {approve}
      </Button>
      <Button
        type="button"
        variant="secondary"
        disabled={locked || busy}
        className="px-3 text-balance text-sm sm:px-4 sm:text-base"
        onClick={() => setDialog('discard')}
      >
        {discard}
      </Button>
      {dialog && (
        <ConfirmationDialog
          open
          onOpenChange={open => {
            if (!open) close();
          }}
          title={approving ? approve : discard}
          description={t(approving ? 'aiReview.approveHint' : 'aiReview.discardHint')}
          variant={approving ? 'info' : 'warning'}
          loading={busy}
          confirmDisabled={locked || (approving && stale)}
          onConfirm={() => onConfirm(dialog, close)}
        >
          <ul className="@container/review max-h-[52dvh] space-y-4 overflow-y-auto pe-2 text-sm wrap-anywhere">
            {entries.map(({ transaction, edit }) => (
              <li key={edit.id}>
                <p className="font-semibold">
                  {transaction.description || transaction.payee || `#${transaction.id}`}
                </p>
                <p className="text-xs text-text-secondary">
                  {date(transaction.date)} · {transaction.accountName}
                </p>
                {edit.stale && <p className="text-warning">{t('aiReview.stale')}</p>}
                <TransactionEditComparison currency={transaction.currency} changes={edit.changes} />
              </li>
            ))}
          </ul>
        </ConfirmationDialog>
      )}
    </div>
  );
}
