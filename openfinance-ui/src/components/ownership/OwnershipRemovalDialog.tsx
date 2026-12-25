import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Undo2 } from 'lucide-react';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { DetailAction } from '@/components/ui/DetailPanel';
import {
  useOwnershipRemoval,
  useRemovalReview,
  type OwnershipResource,
  type PurchaseUndo,
} from '@/hooks/useOwnershipRemoval';
import { apiErrorMessage } from '@/utils/api-error';

interface Item {
  id: number;
  name: string;
  purchaseDate: string;
  acquisitionType?: string;
  soldDate?: string;
}
interface Props {
  resource: OwnershipResource;
  item: Item;
  onCancel: () => void;
  onComplete: () => void;
  onDelete: (id: number) => void | Promise<void>;
  undoPurchase?: boolean;
}

export function UndoPurchaseButton({
  resource,
  item,
  onSelect,
}: Pick<Props, 'resource' | 'item'> & {
  onSelect: () => void;
}) {
  const { t } = useTranslation('common');
  const review = useRemovalReview(
    resource,
    item.id,
    item.acquisitionType === 'PURCHASE' && !item.soldDate
  );
  if (!review.data?.purchase?.canUndo) return null;
  return <DetailAction action={{ label: t('ownership.undoPurchase'), icon: Undo2, onSelect }} />;
}

function PurchaseEffects({ purchase }: { purchase: PurchaseUndo }) {
  const { t } = useTranslation('common');
  return (
    <ul className="list-disc space-y-2 ps-5 text-sm text-text-secondary">
      {purchase.payment !== 'NONE' && <li>{t(`ownership.payment.${purchase.payment}`)}</li>}
      {purchase.financing !== 'NONE' && <li>{t(`ownership.financing.${purchase.financing}`)}</li>}
      <li>{t('ownership.recalculate')}</li>
    </ul>
  );
}

export function OwnershipRemovalDialog({
  resource,
  item,
  onCancel,
  onComplete,
  onDelete,
  undoPurchase = false,
}: Props) {
  const { t } = useTranslation(['common', 'history', 'assets', 'realEstate']);
  const [undo, setUndo] = useState(undoPurchase);
  const review = useRemovalReview(resource, item.id);
  const removal = useOwnershipRemoval(resource, item.id, onComplete);
  const { canDelete, blockedReason, linkedDebt, purchase } = review.data ?? {};
  const { date } = useDateFormatter();
  const name = item.name;
  const property = resource === 'real-estate';
  const unavailable = purchase && !purchase.canUndo;
  const failed = review.isError;
  const reviewing = review.isPending || review.isFetching;
  const blocked = !reviewing && !failed && (undo ? !purchase?.canUndo : !canDelete);
  const canReviewPurchase = blocked && !undo && purchase?.canUndo;
  const deleting = !failed && !reviewing && !undo && canDelete;

  const confirm = () => {
    if (removal.isPending || reviewing) return;
    if (failed) {
      void review.refetch();
    } else if (canReviewPurchase) {
      // Reviewing a blocked deletion never submits an undo.
      setUndo(true);
    } else if (undo && purchase?.canUndo) {
      removal.mutate({ historyId: purchase.historyId });
    } else if (deleting) {
      removal.mutate({ remove: () => onDelete(item.id) });
    }
  };

  function description(): string {
    if (failed) return apiErrorMessage(review.error, t('ownership.reviewFailed'));
    if (reviewing) return t('ownership.checking', { name });
    if (blocked) {
      if (undo) return t('ownership.cannotUndo', { name });
      return t(`ownership.blocked.${blockedReason ?? 'UNKNOWN'}`, { name });
    }
    if (undo)
      return t(purchase?.restoresPlan ? 'ownership.returnPlan' : 'ownership.removePurchase', {
        name,
      });
    if (item.acquisitionType === 'PLANNED') return t('ownership.removePlan', { name });
    return t(property ? 'realEstate:card.deleteConfirm' : 'assets:detail.deleteConfirm.message', {
      name,
      date: date(item.purchaseDate),
    });
  }

  return (
    <ConfirmationDialog
      key={undo ? 'undo' : 'delete'}
      open
      onOpenChange={open => !open && onCancel()}
      onConfirm={confirm}
      title={
        undo
          ? t('ownership.undoPurchase')
          : blocked
            ? t('ownership.cannotDelete')
            : t(property ? 'realEstate:card.deleteTitle' : 'assets:detail.deleteConfirm.title')
      }
      description={description()}
      confirmText={
        failed
          ? t('ownership.retry')
          : canReviewPurchase
            ? t('ownership.reviewPurchase')
            : undo
              ? t('ownership.undoPurchase')
              : t('delete')
      }
      cancelText={undo ? t('ownership.keepPurchase') : undefined}
      loading={removal.isPending}
      confirmDisabled={reviewing}
      hideConfirm={blocked && !canReviewPurchase}
      variant={failed || blocked ? 'warning' : 'danger'}
      reversible={deleting}
    >
      {deleting && linkedDebt && (
        <p className="text-sm text-text-secondary">{t('ownership.keepDebt')}</p>
      )}
      {undo && purchase?.canUndo && !failed && <PurchaseEffects purchase={purchase} />}
      {blocked && unavailable && (
        <p className="text-sm text-text-secondary">
          {t('ownership.undoUnavailable')}{' '}
          {t(`history:unavailableReasons.${purchase.unavailableReason}`, {
            defaultValue: t('history:unavailable'),
          })}
        </p>
      )}
      {removal.error && (
        <p role="alert" className="text-sm text-error">
          {apiErrorMessage(
            removal.error,
            t(
              undo ? 'history:actionError' : property ? 'errors.deleteFailed' : 'assets:deleteError'
            )
          )}
        </p>
      )}
    </ConfirmationDialog>
  );
}
