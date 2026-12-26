/**
 * Hook for fetching transaction tags
 */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import apiClient from '@/services/apiClient';

interface TagInfo {
  tag: string;
  count: number;
}

/**
 * Fetches all tags for the authenticated user
 */
export function useTransactionTags() {
  return useQuery<TagInfo[]>({
    queryKey: ['transaction-tags'],
    queryFn: async () => {
      const response = await apiClient.get<TagInfo[]>('/transactions/tags');
      return response.data;
    },
    staleTime: 5 * 60 * 1000, // 5 minutes
  });
}

/** Search all existing tags, including infrequent tags used only on splits. */
export function useTagSuggestions(): string[] {
  const { data } = useTransactionTags();
  return useMemo(() => data?.map(item => item.tag) ?? [], [data]);
}

/** Fetches popular tags for autocomplete. */
export function usePopularTags(limit: number = 20) {
  return useQuery<string[]>({
    queryKey: ['transaction-tags-popular', limit],
    queryFn: async () => {
      const response = await apiClient.get<string[]>('/transactions/tags/popular', {
        params: { limit },
      });
      return response.data;
    },
    staleTime: 5 * 60 * 1000, // 5 minutes
  });
}
