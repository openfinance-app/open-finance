export interface CategoryPathNode {
  id: number;
  name: string;
  canonicalName?: string;
  parentId?: number | null;
}

/** Prefer exact roots and nested paths; leave ambiguous bare leaf names for the caller. */
export function matchingCategories<T extends CategoryPathNode>(categories: T[], path: string): T[] {
  const normalize = (value: string) =>
    value
      .split(':')
      .map(part => part.trim().toLowerCase())
      .join(':');
  const requested = normalize(path);
  const matches = categories.filter(category =>
    (path.includes(':')
      ? [categoryPath(categories, category.id), categoryPath(categories, category.id, 'display')]
      : [category.canonicalName || category.name, category.name]
    ).some(name => normalize(name) === requested)
  );
  if (!path.includes(':')) {
    // A root name is a complete path, even when a nested category shares its leaf name.
    const roots = matches.filter(category => category.parentId == null);
    if (roots.length === 1) return roots;
  }
  if (matches.length > 0 || !path.includes(' > ')) return matches;
  // Earlier Skrooge imports stored display separators in rule actions. Prefer exact
  // names above, so a literal ">" in a category name remains unambiguous.
  return categories.filter(category =>
    [categoryPath(categories, category.id), categoryPath(categories, category.id, 'display')].some(
      fullPath => normalize(fullPath.replaceAll(':', ' > ')) === requested
    )
  );
}

/** Use the full canonical path when a rule persists a category reference by name. */
export function categoryPath(
  categories: CategoryPathNode[],
  id?: number,
  names: 'canonical' | 'display' = 'canonical',
  separator = ':'
): string {
  const segments: string[] = [];
  const visited = new Set<number>();
  let category = categories.find(candidate => candidate.id === id);
  while (category && !visited.has(category.id)) {
    visited.add(category.id);
    segments.unshift(names === 'display' ? category.name : category.canonicalName || category.name);
    category = categories.find(candidate => candidate.id === category?.parentId);
  }
  return segments.join(separator);
}

/** Transaction labels use localized paths, while imports and rules keep their own separators. */
export function transactionCategoryLabel(
  categories: CategoryPathNode[],
  transaction: {
    hasSplits?: boolean;
    splits?: readonly unknown[] | null;
    categoryId?: number | null;
    category?: CategoryPathNode;
    categoryName?: string | null;
  }
): string {
  // An imported payment may still carry the category it had before it was split.
  if (transaction.hasSplits || transaction.splits?.length) return '';
  const id = transaction.categoryId ?? transaction.category?.id;
  const path = id == null ? '' : categoryPath(categories, id, 'display', ' > ');
  return path || transaction.category?.name || transaction.categoryName || '';
}
