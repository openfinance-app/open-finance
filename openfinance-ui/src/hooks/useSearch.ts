/**
 * Custom hooks for global search functionality
 */

import { useProfileList } from '@/hooks/useProfileList';
import { useQuery, useMutation } from '@tanstack/react-query';
import { useState, useCallback, useEffect } from 'react';
import apiClient from '@/services/apiClient';
import { buildEncryptionHeaders } from '@/utils/encryption';
import { SEARCH_DEBOUNCE_MS } from '@/constants/timing';
import type { GlobalSearchResponse, AdvancedSearchRequest, SavedSearch } from '@/types/search';

const SEARCH_KEYS = {
  all: ['search'] as const,
  global: (query: string, limit: number, regex: boolean) =>
    [...SEARCH_KEYS.all, 'global', query, limit, regex] as const,
};

/**
 * Hook for global search with debounce
 */
export const useGlobalSearch = (
  query: string,
  limit: number = 50,
  enabled: boolean = true,
  regex: boolean = false
) => {
  return useQuery({
    queryKey: SEARCH_KEYS.global(query, limit, regex),
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<GlobalSearchResponse>('/search', {
        signal,
        params: { q: query, limit, regex },
        headers: buildEncryptionHeaders(),
      });

      return response.data;
    },
    enabled: enabled && query.length >= 2, // Only search when query is at least 2 characters
    staleTime: 30000, // 30 seconds
    gcTime: 300000, // 5 minutes
  });
};

/**
 * Hook for advanced search with filters
 */
export const useAdvancedSearch = () => {
  return useMutation({
    mutationFn: async (request: AdvancedSearchRequest) => {
      const response = await apiClient.post<GlobalSearchResponse>('/search/advanced', request, {
        headers: buildEncryptionHeaders(),
      });

      return response.data;
    },
  });
};

function isSearchTerm(value: unknown): value is string {
  return typeof value === 'string';
}

function isSavedSearch(value: unknown): value is SavedSearch {
  if (!value || typeof value !== 'object') return false;
  const { id, name, createdAt, lastUsed, filters } = value as Partial<SavedSearch>;
  const validDate = (date: unknown) =>
    typeof date === 'string' && Number.isFinite(Date.parse(date));
  const validList = (items: unknown, type: 'number' | 'string') =>
    items === undefined || (Array.isArray(items) && items.every(item => typeof item === type));
  return (
    typeof id === 'string' &&
    typeof name === 'string' &&
    validDate(createdAt) &&
    (lastUsed === undefined || validDate(lastUsed)) &&
    typeof filters?.query === 'string' &&
    validList(filters.tags, 'string') &&
    validList(filters.entityTypes, 'string') &&
    validList(filters.accountIds, 'number') &&
    validList(filters.categoryIds, 'number')
  );
}

export function useSavedSearches() {
  const {
    items: savedSearches,
    update,
    unavailable: storageUnavailable,
  } = useProfileList('saved-searches', isSavedSearch);

  const saveSearch = useCallback(
    (name: string, filters: AdvancedSearchRequest): SavedSearch | false => {
      const next = { id: crypto.randomUUID(), name, filters, createdAt: new Date().toISOString() };
      return update(current => [...current, next]) && next;
    },
    [update]
  );

  const deleteSearch = useCallback(
    (id: string) => update(current => current.filter(search => search.id !== id)),
    [update]
  );

  const updateLastUsed = useCallback(
    (id: string) =>
      update(current =>
        current.map(search =>
          search.id === id ? { ...search, lastUsed: new Date().toISOString() } : search
        )
      ),
    [update]
  );

  return { savedSearches, saveSearch, deleteSearch, updateLastUsed, storageUnavailable };
}

export function useSearchWithDebounce(initialQuery = '', enabled = true) {
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);
  const [isRegex, setIsRegex] = useState(false);
  const {
    items,
    update,
    unavailable: recentUnavailable,
  } = useProfileList('recent-searches', isSearchTerm);
  const isDebouncing = query !== debouncedQuery;

  useEffect(() => {
    if (!isDebouncing) return;
    const timer = setTimeout(() => setDebouncedQuery(query), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query, isDebouncing]);

  const updateQuery = useCallback((next: string) => {
    setQuery(next);
    if (next.trim().length < 2) setDebouncedQuery(next);
  }, []);

  const searchResult = useGlobalSearch(
    debouncedQuery.trim(),
    50,
    enabled && !isDebouncing,
    isRegex
  );

  const saveRecentSearch = useCallback(
    (value: string) => {
      const term = value.trim();
      if (term.length < 2) return;
      update(current => [term, ...current.filter(q => q !== term)].slice(0, 10));
    },
    [update]
  );

  const getRecentSearches = useCallback(() => items, [items]);
  return {
    query,
    debouncedQuery,
    isDebouncing,
    updateQuery,
    isRegex,
    setIsRegex,
    searchResult,
    saveRecentSearch,
    getRecentSearches,
    recentUnavailable,
  };
}
