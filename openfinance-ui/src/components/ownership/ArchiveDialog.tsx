import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ArchiveItem } from '@/components/ownership/use-archive-action';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { DateInput } from '@/components/ui/DateInput';
import { useChangeArchive, type ArchivableResource } from '@/hooks/useOwnershipRemoval';
import { useToday } from '@/hooks/useReportingCalendar';
import { apiErrorMessage } from '@/utils/api-error';

export function ArchiveDialog({
  resource,
  item,
  onCancel,
  onComplete,
  restore,
}: {
  resource: ArchivableResource;
  item: ArchiveItem;
  restore: boolean;
  onCancel: () => void;
  onComplete: () => void;
}) {
  const { t } = useTranslation('common');
  const today = useToday();
  const fieldId = useId();
  const form = useRef<HTMLFormElement>(null);
  const [date, setDate] = useState(today);
  const change = useChangeArchive(resource, onComplete);
  const action = restore ? 'restore' : 'archive';
  const planned = item.acquisitionType === 'PLANNED';
  const dated = resource === 'real-estate' && !restore && !planned;
  const invalidDate =
    dated && (!date || date > today || (item.purchaseDate != null && date < item.purchaseDate));
  const confirm = () => {
    if (change.isPending || invalidDate || (dated && !form.current?.reportValidity())) return;
    change.mutate({ id: item.id, restore, date: dated ? date : undefined });
  };
  return (
    <ConfirmationDialog
      open
      onOpenChange={open => !open && onCancel()}
      onConfirm={confirm}
      title={t(`ownership.${action}Title.${resource}`)}
      description={t(`ownership.${action}Description.${planned ? 'plan' : resource}`, {
        name: item.name,
      })}
      confirmText={t(`ownership.${action}`)}
      confirmDisabled={invalidDate}
      loading={change.isPending}
      variant="info"
    >
      {dated && (
        <form
          ref={form}
          className="space-y-1"
          onSubmit={event => {
            event.preventDefault();
            confirm();
          }}
        >
          <label htmlFor={fieldId} className="text-sm font-medium">
            {t('ownership.effectiveDate')}
          </label>
          <DateInput
            id={fieldId}
            required
            value={date}
            onChange={setDate}
            min={item.purchaseDate}
            max={today}
            disabled={change.isPending}
          />
        </form>
      )}
      {change.error && (
        <p role="alert" className="text-sm text-error">
          {apiErrorMessage(change.error, t('errors.saveFailed'))}
        </p>
      )}
    </ConfirmationDialog>
  );
}
