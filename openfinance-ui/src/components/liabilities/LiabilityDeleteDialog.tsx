import { useState } from 'react';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { useTranslation } from 'react-i18next';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import type { Liability } from '@/types/liability';
import { apiErrorMessage } from '@/utils/api-error';

interface LiabilityDeleteDialogProps {
  liability: Liability;
  onDelete: (id: number) => void | Promise<void>;
  onCancel: () => void;
  onDeleted: () => void;
}

export function LiabilityDeleteDialog({
  liability,
  onDelete,
  onCancel,
  onDeleted,
}: LiabilityDeleteDialogProps) {
  const { t } = useTranslation('liabilities');
  const { date } = useDateFormatter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const confirm = async () => {
    if (pending || liability.convertedFromAccountId != null) return;
    setPending(true);
    setError(undefined);
    try {
      await onDelete(liability.id);
      onDeleted();
    } catch (error) {
      setError(apiErrorMessage(error, t('deleteError')));
      setPending(false);
    }
  };

  return (
    <ConfirmationDialog
      open
      onOpenChange={open => !open && onCancel()}
      onConfirm={confirm}
      title={t('dialogs.deleteTitle')}
      reversible
      description={t('dialogs.deleteDescription', {
        name: liability.name,
        date: date(liability.startDate),
      })}
      confirmText={t('dialogs.deleteConfirm')}
      loading={pending}
      variant="danger"
    >
      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
    </ConfirmationDialog>
  );
}
