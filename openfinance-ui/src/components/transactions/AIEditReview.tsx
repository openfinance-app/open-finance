import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useVisibility } from '@/context/VisibilityContext';
import { TransactionEditComparison } from '@/components/transactions/TransactionEditComparison';
import { useReviewTransactionEdit } from '@/hooks/useTransactionEdits';
import type { PendingTransactionEdit } from '@/types/transaction';

export function AIEditReview({
  edit,
  currency,
}: {
  edit: PendingTransactionEdit;
  currency: string;
}) {
  const { t } = useTranslation('transactions');
  const { isAmountsVisible } = useVisibility();
  const review = useReviewTransactionEdit(edit.id);
  const title = useId();

  return (
    <section
      aria-labelledby={title}
      className="@container/review col-span-full min-w-0 cursor-auto rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm text-text-primary"
      onClick={event => event.stopPropagation()}
    >
      <h3 id={title} className="flex items-center gap-2 font-semibold">
        <Sparkles aria-hidden className="size-4 shrink-0 text-primary-strong" />
        {t('aiReview.title')}
      </h3>
      {!isAmountsVisible ? (
        <p className="mt-1 text-text-secondary">{t('aiReview.hidden')}</p>
      ) : (
        <>
          <p className="mt-1 text-text-secondary">
            {t(edit.stale ? 'aiReview.stale' : 'aiReview.hint')}
          </p>
          <TransactionEditComparison currency={currency} changes={edit.changes} />
          {review.isError && (!edit.stale || review.variables === 'discard') && (
            <p role="alert" className="mb-2 text-error">
              {t('aiReview.error')}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={review.isPending}
              isLoading={review.isPending && review.variables === 'discard'}
              onClick={() => review.mutate('discard')}
            >
              {t('aiReview.discard')}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={edit.stale || review.isPending}
              isLoading={review.isPending && review.variables === 'approve'}
              onClick={() => review.mutate('approve')}
            >
              <Check aria-hidden className="size-4" />
              {t('aiReview.approve')}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
