import { useTranslation } from 'react-i18next';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { useDeleteProperty } from '@/hooks/useRealEstate';
import type { RealEstateProperty } from '@/types/realEstate';
import { apiErrorMessage } from '@/utils/api-error';

interface PropertyDeleteDialogProps {
  property: RealEstateProperty;
  onCancel: () => void;
  onDeleted: () => void;
}

export function PropertyDeleteDialog({ property, onCancel, onDeleted }: PropertyDeleteDialogProps) {
  const { t } = useTranslation('realEstate');
  const { t: tc } = useTranslation('common');
  const deletion = useDeleteProperty();
  const confirm = async () => {
    if (deletion.isPending) return;
    try {
      await deletion.mutateAsync(property.id);
    } catch {
      // The mutation exposes the server error below. Keep the dialog open for retry.
      return;
    }
    onDeleted();
  };
  return (
    <ConfirmationDialog
      open
      onOpenChange={open => !open && onCancel()}
      onConfirm={confirm}
      title={t('card.deleteTitle')}
      description={t('card.deleteConfirm', { name: property.name })}
      confirmText={tc('delete')}
      loading={deletion.isPending}
      variant="danger"
    >
      {deletion.error && (
        <p role="alert" className="text-sm text-error">
          {apiErrorMessage(deletion.error, tc('errors.deleteFailed'))}
        </p>
      )}
    </ConfirmationDialog>
  );
}
