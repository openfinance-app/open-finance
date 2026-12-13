import { useContext } from 'react';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import { BulkContext } from '@/components/bulk/bulk-context';
import { Button } from '@/components/ui/Button';
import { useConfirmBankSync } from '@/hooks/useBankConnections';
import type { Transaction } from '@/types/transaction';

export function ConfirmBankSync({
  ids,
  onConfirmed,
  disabled,
  bulk,
}: {
  ids: number[];
  onConfirmed: () => void;
  disabled?: boolean;
  bulk?: boolean;
}) {
  const { t } = useTranslation('transactions');
  const confirm = useConfirmBankSync();
  return (
    <>
      {confirm.isError && (
        <p role="alert" className="text-sm text-error">
          {t('bankReview.error')}
        </p>
      )}
      <Button
        type="button"
        disabled={disabled || ids.length === 0}
        isLoading={confirm.isPending}
        onClick={() => confirm.mutate(ids, { onSuccess: onConfirmed })}
      >
        <Check className="size-4 mr-1.5 shrink-0" aria-hidden="true" />
        {bulk ? t('bankReview.selection', { count: ids.length }) : t('bankReview.confirm')}
      </Button>
    </>
  );
}

export function ConfirmBankSelection({ rows }: { rows: Transaction[] }) {
  const selection = useContext(BulkContext);
  if (!selection) return null;
  const ids = rows
    .filter(row => row.bankReviewPending && selection.selected.has(row.id))
    .map(row => row.id);
  if (!ids.length) return null;
  return (
    <ConfirmBankSync ids={ids} onConfirmed={selection.clear} disabled={selection.locked} bulk />
  );
}
