/** Bulk edits store comma-separated text while review and tag chips use arrays. */
export function parseTags(text: string): string[] {
  return text
    .split(',')
    .map(name => name.trim())
    .filter(Boolean);
}

export function hasOverlongTag(tags: string | readonly string[]): boolean {
  const names = typeof tags === 'string' ? parseTags(tags) : tags;
  return names.some(name => name.length > 50);
}
