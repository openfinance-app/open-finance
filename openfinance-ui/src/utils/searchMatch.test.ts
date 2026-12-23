import { describe, it, expect } from 'vitest';
import { createSearchMatcher, isValidRegex, matchesQuery, searchMatchRanges } from './searchMatch';

describe('createSearchMatcher', () => {
  it('can match any of several optional fields without joining unrelated fields', () => {
    const matches = createSearchMatcher('  veloc  ');
    expect(matches(undefined, 'EUR', null, 'Vélocité')).toBe(true);
    expect(matches('vélo', 'café')).toBe(false);
    expect(matches(undefined, null)).toBe(false);
  });

  it('restores all options after clearing the filter and rejects a lone accent', () => {
    expect(createSearchMatcher('  ')('Crédit')).toBe(true);
    expect(createSearchMatcher('\u0301')('Crédit')).toBe(false);
  });
});

describe('searchMatchRanges', () => {
  it('maps matches to their original offsets even when two length changes cancel out', () => {
    const text = 'e\u0301 vélo ﬂeur';
    const [range] = searchMatchRanges(text, 'velo', false);
    expect(text.slice(range.start, range.end)).toBe('vélo');
  });

  it('only highlights nonempty, valid regular expression matches', () => {
    expect(searchMatchRanges('Vélo et velo', '^v[ée]lo', true)).toEqual([{ start: 0, end: 4 }]);
    expect(searchMatchRanges('Vélo', '^velo', true)).toEqual([]);
    expect(searchMatchRanges('Vélo', '^', true)).toEqual([]);
    expect(searchMatchRanges('Vélo', '[', true)).toEqual([]);
  });
});

describe('matchesQuery', () => {
  it('returns false for null/undefined text or query', () => {
    expect(matchesQuery(null, 'foo', false)).toBe(false);
    expect(matchesQuery('foo', null, false)).toBe(false);
    expect(matchesQuery(undefined, undefined, false)).toBe(false);
    expect(matchesQuery('foo', '', false)).toBe(false);
  });

  it('performs case-insensitive substring match when regex is disabled', () => {
    expect(matchesQuery('Grocery Store', 'grocery', false)).toBe(true);
    expect(matchesQuery('Grocery Store', 'STORE', false)).toBe(true);
    expect(matchesQuery('Grocery Store', 'restaurant', false)).toBe(false);
  });

  it('ignores accents in either direction and preserves literal punctuation', () => {
    expect(matchesQuery('Réparation de Vélo', 'velo', false)).toBe(true);
    expect(matchesQuery('VELO', 'vélo', false)).toBe(true);
    expect(matchesQuery('Ve\u0301lo', 'VÉLO', false)).toBe(true);
    expect(matchesQuery('Crédit [été]', ' [ete] ', false)).toBe(true);
    expect(matchesQuery('Vélo', 'v.lo', false)).toBe(false);
    expect(matchesQuery('Vélo', '\u0301', false)).toBe(false);
  });

  it('keeps accents significant in explicit regular expressions', () => {
    expect(matchesQuery('vélo', '^velo$', true)).toBe(false);
    expect(matchesQuery('vélo', '^v[ée]lo$', true)).toBe(true);
  });

  it('performs regex match when regex is enabled', () => {
    expect(matchesQuery('Bank of America', 'boa|taxi', true)).toBe(false);
    expect(matchesQuery('Taxi ride', 'boa|taxi', true)).toBe(true);
    expect(matchesQuery('BOA transfer', 'boa|taxi', true)).toBe(true);
  });

  it('supports basic wildcards like .* and character classes', () => {
    expect(matchesQuery('Invoice #12345', '\\d+', true)).toBe(true);
    expect(matchesQuery('No digits here', '\\d+', true)).toBe(false);
    expect(matchesQuery('Coffee Shop', 'co.*shop', true)).toBe(true);
  });

  it('treats invalid regex patterns as no match rather than throwing', () => {
    expect(() => matchesQuery('anything', '(unclosed', true)).not.toThrow();
    expect(matchesQuery('anything', '(unclosed', true)).toBe(false);
  });
});

describe('isValidRegex', () => {
  it('returns true for valid patterns', () => {
    expect(isValidRegex('boa|taxi')).toBe(true);
    expect(isValidRegex('^start')).toBe(true);
    expect(isValidRegex('')).toBe(true);
  });

  it('returns false for invalid patterns', () => {
    expect(isValidRegex('(unclosed')).toBe(false);
    expect(isValidRegex('[a-')).toBe(false);
  });
});
