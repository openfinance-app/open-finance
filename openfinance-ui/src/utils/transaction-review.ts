import type { ImportTransactionDTO } from '@/types/import';
import type {
  ReviewedAssignment,
  ReviewReason,
  TransactionReviewEntry,
} from '@/types/transaction-review';
import type { ReviewCategory } from '@/types/bank';
import { categoryPath, matchingCategories, type CategoryPathNode } from '@/utils/category-path';
import { postedReviewRows } from '@/utils/posted-bank-review';

export function needsCategory(row: ImportTransactionDTO): boolean {
  if (row.transfer) return false;
  return row.splits.length
    ? row.splits.some(split => !split.transferLine && !split.category)
    : !row.category;
}

export function reviewRows(entries: TransactionReviewEntry[], categories: CategoryPathNode[]) {
  const original = postedReviewRows(
    entries.map(entry => entry.transaction),
    categories
  );
  const proposed = original.map((row, index) => {
    const entry = entries[index];
    const suggested =
      categoryPath(categories, entry.categoryId ?? undefined, 'display') || entry.category;
    const category = row.splits.length
      ? null
      : row.category || (!row.transfer && suggested) || null;
    const payee = row.payee || entry.payee || '';
    const suggestedValue = category !== row.category || payee !== row.payee;
    return {
      ...row,
      category,
      payee,
      // Import rules may also tag or skip a row. These aren't assignment suggestions.
      validationErrors: entry.validationErrors.filter(
        error =>
          !error.startsWith('RULE_SKIP:') &&
          (suggestedValue || !/^(RULE_MATCH|AUTO-MATCH|AI_MATCH):/.test(error))
      ),
    };
  });
  return { original, proposed };
}

export function sameAssignments(
  before: ImportTransactionDTO,
  after: ImportTransactionDTO
): boolean {
  return (
    before.payee === after.payee &&
    before.category === after.category &&
    before.splits.every((split, index) => split.category === after.splits[index].category)
  );
}

export function reviewCategory(
  value: string,
  categories: CategoryPathNode[],
  mappings: Record<string, number>
): ReviewCategory | undefined {
  const path = value.trim();
  if (!path) return;
  if (typeof mappings[path] === 'number') return { id: mappings[path] };
  const matches = matchingCategories(categories, path);
  if (matches.length === 1) return { id: matches[0].id };
  if (
    matches.length ||
    path.length > 255 ||
    path.split(':').some(part => !part.trim() || part.trim().length > 100)
  )
    return;
  return { path };
}

/** Only explicit, complete assignments leave the editor. Never serialize a booking or a bank flag. */
export function reviewedAssignment(
  reason: ReviewReason,
  entry: TransactionReviewEntry,
  original: ImportTransactionDTO,
  row: ImportTransactionDTO,
  categories: CategoryPathNode[],
  mappings: Record<string, number>
): ReviewedAssignment | undefined {
  const { id, accountId, updatedAt, splits } = entry.transaction;
  if (!updatedAt) return;
  const assignment: ReviewedAssignment = { id, accountId, updatedAt };
  if (!original.payee && row.payee.trim()) {
    if (row.payee.trim().length > 100) return;
    assignment.payee = row.payee.trim();
  }
  if (needsCategory(original)) {
    if (!original.splits.length && row.category) {
      assignment.category = reviewCategory(row.category, categories, mappings);
      if (!assignment.category) return;
    } else if (original.splits.length && reason === 'uncategorized') {
      assignment.splits = [];
      for (const [index, split] of original.splits.entries()) {
        if (split.transferLine || split.category) continue;
        const splitId = splits?.[index].id;
        const choice = reviewCategory(row.splits[index].category, categories, mappings);
        if (!splitId || !choice) return;
        assignment.splits.push({ id: splitId, category: choice });
      }
    }
  }
  if (
    reason === 'missing-payee'
      ? !assignment.payee
      : !assignment.category && !assignment.splits?.length
  )
    return;
  return assignment;
}
