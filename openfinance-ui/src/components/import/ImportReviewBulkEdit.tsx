import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { LinkedText } from '@/components/ui/LinkedText';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { DateInput } from '@/components/ui/DateInput';
import { BulkTagInput } from '@/components/bulk/BulkTagInput';
import {
  ReviewCategorySelector,
  ReviewPayeeSelector,
} from '@/components/transactions/ReviewSelectors';
import { NumberInput } from '@/components/ui/NumberInput';
import type { ImportTransactionDTO } from '@/types/import';
import { equalDecimals } from '@/utils/exact-decimal';
import { getCurrencySymbol } from '@/utils/currency';
import { hasOverlongTag } from '@/utils/transaction-tags';
import {
  hasMixedAllocation,
  MAX_IMPORT_AMOUNT,
  reviewedAmountChanges,
  updateReviewedDateAndAmount,
} from '@/utils/import-review';

interface Props {
  transactions: ImportTransactionDTO[];
  selected: Set<number>;
  partners: Map<number, number>;
  today: string;
  baseCurrency: string;
  onApply: (rows: ImportTransactionDTO[]) => void;
  onCategory: (name: string, id?: number) => void;
  onClear: () => void;
  onRemove?: () => void;
  posted: boolean;
  onDraftChange?: (editing: boolean) => void;
}

interface BulkTextDraft {
  text: string;
  clear: boolean;
}

function BulkTextField({
  label,
  clearLabel,
  draft,
  onChange,
  maxLength,
  disabled,
}: {
  label: string;
  clearLabel: string;
  draft: BulkTextDraft;
  onChange: (draft: BulkTextDraft) => void;
  maxLength: number;
  disabled: boolean;
}) {
  const id = useId();
  return (
    <div>
      <label className="review-bulk-label" htmlFor={id}>
        {label}
      </label>
      <textarea
        id={id}
        rows={1}
        className="block min-h-10 w-full resize-y rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
        disabled={disabled || draft.clear}
        value={draft.clear ? '' : draft.text}
        maxLength={maxLength}
        onChange={e => onChange({ ...draft, text: e.target.value })}
      />
      {!draft.clear && !disabled && <LinkedText text={draft.text} linksOnly />}
      <label className="mt-1 inline-flex items-center gap-2 text-xs text-text-secondary">
        <input
          type="checkbox"
          checked={draft.clear}
          disabled={disabled}
          onChange={e => onChange({ ...draft, clear: e.target.checked })}
        />
        {clearLabel}
      </label>
    </div>
  );
}

export function ImportReviewBulkEdit({
  transactions,
  selected,
  partners,
  today,
  baseCurrency,
  onApply,
  onCategory,
  onClear,
  onRemove,
  posted,
  onDraftChange,
}: Props) {
  const { t } = useTranslation('import');
  const id = useId();
  const [category, setCategory] = useState<{ name: string; id?: number }>({ name: '' });
  const [payee, setPayee] = useState('');
  const [draftTags, setDraftTags] = useState<string[]>([]);
  const [date, setDate] = useState('');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState<BulkTextDraft>({ text: '', clear: false });
  const [notes, setNotes] = useState<BulkTextDraft>({ text: '', clear: false });

  const rows = Array.from(selected, index => transactions[index]);
  const hasTransactions = rows.some(row => !row.openingBalance);
  const tags = hasTransactions ? draftTags : [];
  const mergedTags = (row: ImportTransactionDTO) => [...new Set([...(row.tags ?? []), ...tags])];
  const invalidTags =
    tags.length > 0 &&
    (hasOverlongTag(tags) ||
      rows.some(row => !row.openingBalance && mergedTags(row).join(',').length > 500));
  const mixed = [...selected].some(index => {
    const other = partners.get(index);
    return (
      hasMixedAllocation(transactions[index]) ||
      (other != null && hasMixedAllocation(transactions[other]))
    );
  });
  const invalidZero = hasTransactions && !mixed && equalDecimals(amount, 0);
  const editDescription = hasTransactions && (description.clear || !!description.text.trim());
  const editNotes = hasTransactions && (notes.clear || !!notes.text.trim());
  const hasPostedSplits = posted && rows.some(row => row.splits.length);
  const allSplit = !!hasPostedSplits && rows.every(row => row.splits.length);
  const canApply =
    !invalidZero &&
    !invalidTags &&
    !!(
      date ||
      (!mixed && amount) ||
      editDescription ||
      editNotes ||
      (!allSplit && category.name.trim()) ||
      payee.trim() ||
      tags.length
    );
  const currencies = [
    ...new Set(rows.map(row => row.currency || row.reviewCurrency || baseCurrency)),
  ];
  const hasPair = [...selected].some(index => partners.has(index));
  const amountHelp = [
    currencies.length > 1 && t('review.bulkAction.nativeAmounts'),
    mixed ? t('review.table.mixedAmounts') : hasPair && t('review.bulkAction.transferAmounts'),
  ]
    .filter(Boolean)
    .join(' ');
  const editing = canApply || invalidZero || invalidTags;
  useEffect(() => {
    onDraftChange?.(editing);
    return () => onDraftChange?.(false);
  }, [editing, onDraftChange]);

  function apply(): void {
    if (!canApply) return;
    const amounts =
      amount && !mixed
        ? reviewedAmountChanges(transactions, partners, selected, amount)
        : new Map<number, string>();
    const updated = transactions.map((row, index) => {
      const amountChange = amounts.get(index);
      const other = partners.get(index);
      if (
        date &&
        other != null &&
        selected.has(other) &&
        (hasMixedAllocation(row) || hasMixedAllocation(transactions[other]))
      ) {
        if (!selected.has(index)) return updateReviewedDateAndAmount(row, date);
      }
      if (!selected.has(index))
        return amountChange === undefined
          ? row
          : updateReviewedDateAndAmount(row, row.transactionDate, amountChange);
      return {
        ...updateReviewedDateAndAmount(row, date || row.transactionDate, amountChange),
        ...(category.name.trim() &&
          !(posted && row.splits.length) && { category: category.name.trim() }),
        ...(payee.trim() && { payee: payee.trim() }),
        ...(editDescription &&
          !row.openingBalance && { description: description.clear ? '' : description.text }),
        ...(editNotes && !row.openingBalance && { memo: notes.clear ? null : notes.text }),
        ...(tags.length > 0 && !row.openingBalance && { tags: mergedTags(row) }),
      };
    });
    if (category.id != null) onCategory(category.name, category.id);
    onApply(updated);
  }

  return (
    <section
      aria-labelledby={`${id}-selected`}
      className="review-bulk space-y-3 rounded-lg border border-primary/30 bg-surface-elevated p-3"
    >
      <div className="flex items-center gap-2">
        <span id={`${id}-selected`} className="mr-auto text-sm font-semibold text-primary">
          {t('review.bulkAction.selected', { count: selected.size })}
        </span>
        {onRemove && (
          <Button
            type="button"
            size="icon-sm"
            variant="danger-ghost"
            onClick={onRemove}
            aria-label={t('review.actions.removeSelected')}
            title={t('review.actions.removeSelected')}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        )}
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          onClick={onClear}
          aria-label={t('review.actions.clearSelection')}
          title={t('review.actions.clearSelection')}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
      <div className="review-bulk-fields">
        <div>
          <div className="review-bulk-label">
            {t('review.table.category')}
            {hasPostedSplits && <HelpTooltip text={t('bank:postedReview.splitHint')} />}
          </div>
          <ReviewCategorySelector
            label={t('review.table.category')}
            value={category.name}
            categoryId={category.id}
            disabled={allSplit}
            onChange={(name, id) => setCategory({ name, id })}
            placeholder={t('review.bulkAction.setCategory')}
          />
        </div>
        <div>
          <span className="review-bulk-label">{t('review.table.payee')}</span>
          <ReviewPayeeSelector
            label={t('review.table.payee')}
            value={payee}
            onChange={setPayee}
            placeholder={t('review.bulkAction.setPayee')}
          />
        </div>
        <div>
          <label className="review-bulk-label" htmlFor={`${id}-tags`}>
            {t('review.details.tags')}
          </label>
          <BulkTagInput
            className="min-h-10 bg-surface px-3 py-2"
            id={`${id}-tags`}
            disabled={!hasTransactions}
            aria-label={t('review.bulkAction.addTags')}
            onChange={setDraftTags}
            aria-invalid={invalidTags}
            aria-describedby={invalidTags ? id + '-tag-error' : undefined}
          />
          {invalidTags && (
            <p id={id + '-tag-error'} role="alert" className="mt-1 text-xs text-error">
              {t('review.details.tagLength')}
            </p>
          )}
        </div>
        <BulkTextField
          label={t('review.table.description')}
          clearLabel={t('review.bulkAction.clearDescription')}
          draft={description}
          onChange={setDescription}
          maxLength={255}
          disabled={!hasTransactions}
        />
        <div>
          <label className="review-bulk-label" htmlFor={`${id}-date`}>
            {t('review.table.date')}
          </label>
          <DateInput form={id} id={`${id}-date`} value={date} max={today} onChange={setDate} />
        </div>
        <div>
          <div className="review-bulk-label">
            <label htmlFor={`${id}-amount`}>
              {t('review.table.amount')}{' '}
              {currencies.length === 1 && (
                <span
                  className="font-normal text-text-secondary"
                  title={currencies[0]}
                  aria-hidden="true"
                >
                  {getCurrencySymbol(currencies[0])}
                </span>
              )}
            </label>
            {amountHelp && <HelpTooltip text={amountHelp} descriptionId={id + '-amount-hint'} />}
          </div>
          <NumberInput
            id={`${id}-amount`}
            form={id}
            value={mixed ? '' : amount}
            disabled={mixed}
            onChange={setAmount}
            calculable
            min={`-${MAX_IMPORT_AMOUNT}`}
            max={MAX_IMPORT_AMOUNT}
            maxFractionDigits={18}
            error={invalidZero ? t('validation.amountZero') : undefined}
            aria-describedby={
              [currencies.length === 1 && id + '-currency', amountHelp && id + '-amount-hint']
                .filter(Boolean)
                .join(' ') || undefined
            }
          />
          {currencies.length === 1 && (
            <span id={id + '-currency'} hidden>
              {currencies[0]}
            </span>
          )}
        </div>
        <div className="review-bulk-notes">
          <BulkTextField
            label={t('review.table.notes')}
            clearLabel={t('review.bulkAction.clearNotes')}
            draft={notes}
            onChange={setNotes}
            maxLength={1000}
            disabled={!hasTransactions}
          />
        </div>
        <form
          id={id}
          className="flex items-start justify-end sm:self-center"
          onSubmit={event => {
            event.preventDefault();
            apply();
          }}
        >
          <Button type="submit" size="sm" className="w-full sm:w-auto" disabled={!canApply}>
            {t('review.bulkAction.applyButton', { count: selected.size })}
          </Button>
        </form>
      </div>
    </section>
  );
}
