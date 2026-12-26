import { useTranslation } from 'react-i18next';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import type { PendingTransactionEdit } from '@/types/transaction';
import { formatExactNumber } from '@/utils/format';

type Field = PendingTransactionEdit['changes'][number]['field'];

const fieldLabels = {
  date: 'detail.fields.date',
  amount: 'detail.amountLabel',
  category: 'detail.fields.category',
  payee: 'detail.fields.payee',
  description: 'detail.fields.description',
  notes: 'detail.sections.notes',
  tags: 'detail.sections.tags',
  paymentMethod: 'detail.fields.paymentMethod',
  isReconciled: 'detail.badges.reconciled',
} as const;

export function TransactionEditComparison({
  changes,
  currency,
}: Pick<PendingTransactionEdit, 'changes'> & { currency: string }) {
  const { t } = useTranslation('transactions');
  const { date } = useDateFormatter();
  const display = (field: Field, value: string): string => {
    if (!value) return t('common:none');
    if (field === 'date') return date(value);
    if (field === 'amount') return `${formatExactNumber(value)} ${currency}`;
    if (field === 'paymentMethod') return t(`form.paymentMethods.${value}`, value);
    if (field === 'isReconciled') return t(value === 'true' ? 'common:yes' : 'common:no');
    return value;
  };

  return (
    <dl className="my-3 divide-y divide-border border-y border-border">
      {changes.map(({ field, before, after }) => (
        <div
          key={field}
          className="grid gap-x-3 gap-y-1 py-2 @min-[15rem]/review:grid-cols-2 @min-[36rem]/review:grid-cols-[1fr_2fr_2fr]"
        >
          <dt className="font-medium @min-[15rem]/review:col-span-2 @min-[36rem]/review:col-span-1">
            {t(fieldLabels[field])}
          </dt>
          <dd className="min-w-0 text-text-secondary">
            <span className="block text-xs">{t('aiReview.before')}</span>
            <bdi className="whitespace-pre-wrap wrap-anywhere tabular-nums">
              {display(field, before)}
            </bdi>
          </dd>
          <dd className="min-w-0">
            <span className="block text-xs text-text-secondary">{t('aiReview.after')}</span>
            <bdi className="whitespace-pre-wrap wrap-anywhere font-medium tabular-nums">
              {display(field, after)}
            </bdi>
          </dd>
        </div>
      ))}
    </dl>
  );
}
