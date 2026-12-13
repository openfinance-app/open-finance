import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { ListChecks, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { bankReviewAction, bankReviewPath, postedBankReviewPath } from '@/constants/bank';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import type { BankReview } from '@/types/bank';
import { formatBankBatchName } from '@/utils/import-files';

export function BankReviewRows({
  reviews,
  posted,
  accountId,
}: {
  reviews: BankReview[];
  posted: number;
  accountId: number;
}) {
  const { t } = useTranslation('bank');
  const { date } = useDateFormatter();
  const navigate = useNavigate();
  if (!reviews.length && !posted) return null;
  return (
    <ul className="space-y-2">
      {reviews.map(review => (
        <li key={review.id} className="flex items-center flex-wrap gap-2 sm:gap-3">
          {review.importing ? (
            <Loader2 className="size-4 animate-spin text-primary" aria-hidden="true" />
          ) : (
            <ListChecks className="size-4 text-primary" aria-hidden="true" />
          )}
          <div className="flex-[1_1_12rem] min-w-0 text-sm">
            <p className="font-medium break-words">
              {review.importing
                ? t('posting')
                : review.count
                  ? t('pending', { count: review.count })
                  : t('opening.title')}
            </p>
            <p className="text-xs text-text-secondary break-words">
              {formatBankBatchName(review.name, date)}
            </p>
          </div>
          <Button
            size="sm"
            variant={review.importing ? 'secondary' : 'primary'}
            onClick={() => navigate(bankReviewPath(review.id))}
          >
            {t(bankReviewAction(review))}
          </Button>
        </li>
      ))}
      {posted > 0 && (
        <li className="flex flex-wrap justify-between items-center gap-2">
          <span className="text-sm text-text-secondary flex-[1_1_13rem]">
            {t('posted', { count: posted })}
          </span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => navigate(postedBankReviewPath(accountId))}
          >
            {t('reviewPosted', { count: posted })}
          </Button>
        </li>
      )}
    </ul>
  );
}
