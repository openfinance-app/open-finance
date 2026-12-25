import type { PostedChanges, PostedReviewRow, ReviewCategory } from '@/types/bank';
import type { ImportTransactionDTO } from '@/types/import';
import type { Transaction } from '@/types/transaction';
import { categoryPath, type CategoryPathNode } from '@/utils/category-path';
import { decimalField, ExactDecimal } from '@/utils/exact-decimal';

/** Ledger expenses store a positive magnitude. The shared review editor uses signed amounts. */
export function postedReviewRows(
  entries: Transaction[],
  categories: CategoryPathNode[]
): ImportTransactionDTO[] {
  return entries.map(entry => {
    const amount = new ExactDecimal(decimalField(entry, 'amount')).abs();
    return {
      transactionDate: entry.date,
      amount: (entry.type === 'EXPENSE' ? amount.negated() : amount).toFixed(),
      currency: entry.currency,
      transfer: !!entry.transferId || entry.type === 'TRANSFER',
      toAccountName: entry.toAccountName,
      payee: entry.payee ?? '',
      description: entry.description ?? '',
      memo: entry.notes ?? null,
      category: categoryPath(categories, entry.categoryId, 'display') || entry.categoryName || null,
      tags: entry.tags ?? [],
      splits: (entry.splits ?? []).map(split => ({
        transferLine: split.transferTransactionId != null || split.toAccountId != null,
        direction: split.direction,
        category: categoryPath(categories, split.categoryId, 'display') || split.categoryName || '',
        sourceCategoryId: split.categoryId,
        amount: decimalField(split, 'amount'),
        memo: split.description ?? '',
        tags: split.tags ?? [],
      })),
      accountName: entry.accountName ?? null,
      clearedStatus: '',
      referenceNumber: null,
      lineNumber: null,
      validationErrors: [],
      potentialDuplicate: false,
      sourceFileName: '',
      rawData: null,
    };
  });
}

// Keep IDs and timestamps outside the editable model. The editor never adds, removes or
// reorders posted rows, even while the user is filtering the table.
export function postedReviewUpdates(
  entries: Transaction[],
  original: ImportTransactionDTO[],
  edited: ImportTransactionDTO[],
  mappings: Record<string, number>,
  confirm: number[]
): PostedReviewRow[] {
  const selected = new Set(confirm);
  function category(name: string | null): ReviewCategory {
    if (!name) return {};
    return typeof mappings[name] === 'number' ? { id: mappings[name] } : { path: name };
  }
  return entries.flatMap((entry, index) => {
    const previous = original[index];
    const row = edited[index];
    const changes: PostedChanges = {};
    if (previous !== row) {
      if (previous.payee !== row.payee) changes.payee = row.payee;
      if (previous.description !== row.description) changes.description = row.description ?? '';
      if (previous.memo !== row.memo) changes.notes = row.memo ?? '';
      if (previous.tags?.join(',') !== row.tags?.join(','))
        changes.tags = row.tags?.join(',') ?? '';
      if (!row.splits.length && previous.category !== row.category)
        changes.category = category(row.category);
      if (
        previous.transactionDate !== row.transactionDate ||
        previous.amount !== row.amount ||
        JSON.stringify(previous.splits) !== JSON.stringify(row.splits)
      ) {
        changes.booking = {
          date: row.transactionDate ?? '',
          amount: decimalField(row, 'amount'),
          splits: row.splits.map(split => ({
            category: split.sourceCategoryId
              ? { id: split.sourceCategoryId }
              : category(split.category),
            amount: decimalField(split, 'amount'),
            description: split.memo,
            tags: split.tags?.join(',') ?? '',
          })),
        };
      }
    }
    const changed = Object.keys(changes).length > 0;
    if (!changed && !selected.has(index)) return [];
    return [
      {
        id: entry.id,
        accountId: entry.accountId,
        updatedAt: entry.updatedAt ?? '',
        confirm: selected.has(index),
        ...(changed && { changes }),
      },
    ];
  });
}
