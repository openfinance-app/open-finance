/** Keep whitespace intact when mapping search hits back to the original text. */
function foldSearchText(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

export function normalizeSearchText(value: string): string {
  return foldSearchText(value).trim();
}

/** Prepare a picker filter once per query. A cleared filter shows every option. */
export function createSearchMatcher(
  query: string
): (...fields: (string | null | undefined)[]) => boolean {
  if (!query.trim()) return () => true;
  const needle = normalizeSearchText(query);
  return (...fields) =>
    needle.length > 0 &&
    fields.some(field => field != null && foldSearchText(field).includes(needle));
}

type MatchRange = { start: number; end: number };

/** Search in folded text, but highlight the original characters, including combining marks. */
export function searchMatchRanges(text: string, query: string, isRegex: boolean): MatchRange[] {
  if (isRegex) {
    try {
      return Array.from(text.matchAll(new RegExp(query, 'gi')))
        .filter(match => match[0].length > 0)
        .map(match => ({ start: match.index, end: match.index + match[0].length }));
    } catch {
      return [];
    }
  }

  const needle = normalizeSearchText(query);
  if (!needle) return [];
  const folded = foldSearchText(text);
  const ranges: MatchRange[] = [];
  let index = folded.indexOf(needle);
  if (index < 0) return ranges;

  // A combining mark and a ligature can cancel each other's changes to total length.
  const offsets: MatchRange[] = [];
  if (folded.length !== text.length || /\p{M}/u.test(text)) {
    for (const match of text.matchAll(/\P{M}\p{M}*/gu)) {
      const span = { start: match.index, end: match.index + match[0].length };
      const length = foldSearchText(match[0]).length;
      for (let i = 0; i < length; i++) offsets.push(span);
    }
  }
  while (index >= 0) {
    const start = offsets[index]?.start ?? index;
    const end = offsets[index + needle.length - 1]?.end ?? index + needle.length;
    if (start >= (ranges.at(-1)?.end ?? 0)) ranges.push({ start, end });
    index = folded.indexOf(needle, index + needle.length);
  }
  return ranges;
}

/**
 * Shared helper for optional-regex text matching used by client-side search/filter
 * features (Budgets, Categories) and by search inputs that need to preview/validate
 * a pattern before sending it to the backend.
 *
 * Mirrors the backend's `RegexSearchUtil`: case- and accent-insensitive partial match by default,
 * or a case-insensitive regex `find`-style match when `isRegex` is true. Invalid
 * patterns are treated as "no match" rather than throwing, so mid-typing malformed
 * regex simply yields an empty result set.
 */
export function matchesQuery(
  text: string | null | undefined,
  query: string | null | undefined,
  isRegex: boolean
): boolean {
  if (!text || !query) return false;

  if (isRegex) {
    try {
      return new RegExp(query, 'i').test(text);
    } catch {
      return false;
    }
  }

  const needle = normalizeSearchText(query);
  return needle.length > 0 && foldSearchText(text).includes(needle);
}

/**
 * Returns true if `pattern` is a syntactically valid regular expression.
 * Useful for showing inline validation feedback on a regex-enabled search input.
 */
export function isValidRegex(pattern: string): boolean {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}
