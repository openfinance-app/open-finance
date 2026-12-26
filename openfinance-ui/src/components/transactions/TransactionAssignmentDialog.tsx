import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { CategoryCombobox } from '@/components/ui/CategorySelect';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import { PayeeCombobox } from '@/components/ui/PayeeSelector';
import {
  ReviewCategorySelector,
  ReviewPayeeSelector,
} from '@/components/transactions/ReviewSelectors';
import type { ImportTransactionDTO } from '@/types/import';
import type { ReviewReason } from '@/types/transaction-review';
import { categoryPath, type CategoryPathNode } from '@/utils/category-path';
import { reviewSplitAmount } from '@/utils/import-review';
import { needsCategory, reviewCategory } from '@/utils/transaction-review';

interface Props {
  original: ImportTransactionDTO[];
  rows: ImportTransactionDTO[];
  indices: number[];
  reason: ReviewReason;
  categories: CategoryPathNode[];
  onApply: (next: ImportTransactionDTO[], mappings: Record<string, number>) => void;
  onClose: () => void;
}

export function TransactionAssignmentDialog({
  original,
  rows,
  indices,
  reason,
  categories,
  onApply,
  onClose,
}: Props) {
  const { t } = useTranslation('transactions');
  const single = indices.length === 1;
  const first = indices[0];
  const row = rows[first];
  const showPayee = indices.some(index => !original[index].payee);
  const canCategorize = (index: number): boolean =>
    needsCategory(original[index]) &&
    (reason === 'uncategorized' || !original[index].splits.length);
  const showCategory = indices.some(canCategorize);
  const individualSplits = single && showCategory && !!row.splits.length;
  const [payee, setPayee] = useState(single ? row.payee : '');
  const [category, setCategory] = useState(single ? (row.category ?? '') : '');
  const [lines, setLines] = useState(row.splits.map(split => split.category));
  const [mappings, setMappings] = useState<Record<string, number>>({});
  const invalidCategory =
    showCategory &&
    (individualSplits ? lines : [category]).some(
      (name, index) =>
        (!individualSplits || !original[first].splits[index].category) &&
        !!name.trim() &&
        !reviewCategory(name, categories, mappings)
    );
  const invalidPayee = payee.trim().length > 100;
  const disabled =
    invalidCategory || invalidPayee || (!single && !payee.trim() && !category.trim());

  function categoryInput(value: string, label: string, change: (name: string) => void) {
    if (!single) {
      return (
        <ReviewCategorySelector
          value={value}
          label={t('import:review.table.category')}
          categoryId={mappings[value]}
          onChange={(name, id) => {
            setMappings(id == null ? {} : { [name]: id });
            change(name);
          }}
        />
      );
    }
    return (
      <CategoryCombobox
        value={value}
        placeholder={label}
        className="min-h-10"
        onInputChange={change}
        onValueChange={(name, id) => {
          const path = categoryPath(categories, id, 'display') || name;
          if (id != null) setMappings(current => ({ ...current, [path]: id }));
          change(path);
        }}
      />
    );
  }

  function apply(): void {
    const next = [...rows];
    for (const index of indices) {
      const current = { ...rows[index] };
      if (!original[index].payee && (single || payee.trim())) current.payee = payee.trim();
      if (canCategorize(index) && (single || category.trim())) {
        if (!current.splits.length) current.category = category.trim() || null;
        else
          current.splits = current.splits.map((split, position) => {
            const source = original[index].splits[position];
            if (source.category || source.transferLine) return split;
            return { ...split, category: (single ? lines[position] : category).trim() };
          });
      }
      next[index] = current;
    }
    onApply(next, mappings);
  }

  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('review.edit', { count: indices.length })}</DialogTitle>
          <p className="text-sm text-text-secondary [overflow-wrap:anywhere]">
            {single ? (
              <>
                {[row.accountName, row.description || row.memo || row.payee]
                  .filter(Boolean)
                  .join(' · ')}
                {row.amount != null && (
                  <>
                    {' '}
                    · <ConvertedAmount amount={row.amount} currency={row.currency} inline />
                  </>
                )}
              </>
            ) : (
              t('review.bulkHint')
            )}
          </p>
        </DialogHeader>
        {showCategory && !individualSplits && (
          <div className="space-y-1">
            <p className="text-sm font-medium">{t('import:review.table.category')}</p>
            {categoryInput(category, t('import:review.table.noCategory'), setCategory)}
          </div>
        )}
        {individualSplits &&
          row.splits.map((split, index) => {
            const source = original[first].splits[index];
            if (source.transferLine || source.category) return null;
            const label = t('splitForm.categoryLabel', { index: index + 1 });
            return (
              <div key={index} className="space-y-1">
                <p className="text-sm font-medium">
                  {label} ·{' '}
                  <ConvertedAmount
                    amount={reviewSplitAmount(row, split)}
                    currency={row.currency}
                    inline
                  />
                  {split.memo && ' · ' + split.memo}
                </p>
                {categoryInput(lines[index], label, name =>
                  setLines(current => current.map((line, i) => (i === index ? name : line)))
                )}
              </div>
            );
          })}
        {invalidCategory && (
          <p role="alert" className="text-sm text-error">
            {t('review.invalidCategory')}
          </p>
        )}
        {showPayee && (
          <div className="space-y-1">
            <p className="text-sm font-medium">{t('import:review.table.payee')}</p>
            {single ? (
              <PayeeCombobox
                value={payee}
                onValueChange={setPayee}
                onInputChange={setPayee}
                placeholder={t('import:review.table.payee')}
                className="min-h-10"
              />
            ) : (
              <ReviewPayeeSelector
                label={t('import:review.table.payee')}
                value={payee}
                onChange={setPayee}
              />
            )}
            {invalidPayee && (
              <p role="alert" className="text-sm text-error">
                {t('review.invalidPayee')}
              </p>
            )}
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('common:cancel')}
          </Button>
          <Button type="button" disabled={disabled} onClick={apply}>
            {single
              ? t('review.apply')
              : t('import:review.bulkAction.applyButton', { count: indices.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
