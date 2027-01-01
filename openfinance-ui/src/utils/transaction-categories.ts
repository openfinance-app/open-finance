import type { TransactionFilters } from '@/types/transaction';

type CategoryFilters = Pick<
  TransactionFilters,
  'categoryId' | 'categoryIds' | 'noCategory' | 'includeSubcategories'
>;

/** Preserve single-category links. Null represents an actual uncategorized allocation. */
export function categoryFilters(
  values: readonly (number | null)[],
  includeSubcategories = false
): CategoryFilters {
  const ids = [
    ...new Set(
      values.filter((id): id is number => id !== null && Number.isSafeInteger(id) && id > 0)
    ),
  ];
  return {
    categoryId: ids.length === 1 ? ids[0] : undefined,
    categoryIds: ids.length > 1 ? ids : undefined,
    noCategory: values.includes(null) || undefined,
    includeSubcategories: (ids.length > 0 && includeSubcategories) || undefined,
  };
}

export function categoryFiltersFromLink(params: URLSearchParams): CategoryFilters {
  const single = params.get('category') || params.get('categoryId');
  const ids = params.getAll('categoryIds').flatMap(value => value.split(',').map(Number));
  if (single) ids.unshift(Number(single));
  return categoryFilters(
    params.get('noCategory') === '1' ? [...ids, null] : ids,
    params.get('includeSubcategories') === 'true'
  );
}
