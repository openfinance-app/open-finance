import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import {
  useGlobalSearch,
  useAdvancedSearch,
  useSavedSearches,
  useSearchWithDebounce,
} from './useSearch';
import apiClient from '@/services/apiClient';

vi.mock('@/services/apiClient');
const profile = vi.hoisted(() => ({ id: 1 as number | undefined }));
vi.mock('@/context/AuthContext', () => ({
  useAuthContext: () => ({ user: profile.id ? { id: profile.id } : null }),
}));
const mockedApiClient = apiClient as any;

const mockSessionStorage = {
  getItem: vi.fn(),
  setItem: vi.fn(),
  removeItem: vi.fn(),
  clear: vi.fn(),
  key: vi.fn(),
  length: 0,
};
Object.defineProperty(window, 'sessionStorage', { value: mockSessionStorage });

// Mock localStorage for saved/recent searches
const localStorageData: Record<string, string> = {};
const mockLocalStorage = {
  getItem: vi.fn((key: string) => localStorageData[key] ?? null),
  setItem: vi.fn((key: string, value: string) => {
    localStorageData[key] = value;
  }),
  removeItem: vi.fn((key: string) => {
    delete localStorageData[key];
  }),
  clear: vi.fn(() => {
    Object.keys(localStorageData).forEach(k => delete localStorageData[k]);
  }),
  key: vi.fn(),
  length: 0,
};
Object.defineProperty(window, 'localStorage', { value: mockLocalStorage });

describe('useSearch hooks', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    vi.clearAllMocks();
    profile.id = 1;
    mockSessionStorage.getItem.mockReturnValue('test-encryption-key');
    // Clear localStorage mock data
    Object.keys(localStorageData).forEach(k => delete localStorageData[k]);
  });

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  // ── useGlobalSearch ─────────────────────────────────────────────────
  describe('useGlobalSearch', () => {
    const mockSearchResponse = {
      query: 'test',
      totalResults: 2,
      resultsByType: {
        TRANSACTION: [
          { id: 1, title: 'Test Transaction', resultType: 'TRANSACTION', createdAt: '2024-01-01' },
        ],
        ACCOUNT: [{ id: 2, title: 'Test Account', resultType: 'ACCOUNT', createdAt: '2024-01-01' }],
      },
      countsPerType: { TRANSACTION: 1, ACCOUNT: 1 },
      executionTimeMs: 50,
      hasMore: false,
      limit: 50,
    };

    it('should search when query is at least 2 characters', async () => {
      mockedApiClient.get.mockResolvedValue({ data: mockSearchResponse });

      const { result } = renderHook(() => useGlobalSearch('test'), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toEqual(mockSearchResponse);
      expect(mockedApiClient.get).toHaveBeenCalledWith('/search', {
        signal: expect.any(AbortSignal),
        params: { q: 'test', limit: 50, regex: false },
        headers: { 'X-Encryption-Session': 'test-encryption-key' },
      });
    });

    it('should not search when query is less than 2 characters', () => {
      const { result } = renderHook(() => useGlobalSearch('t'), { wrapper });
      expect(result.current.fetchStatus).toBe('idle');
      expect(mockedApiClient.get).not.toHaveBeenCalled();
    });

    it('should not search when disabled', () => {
      const { result } = renderHook(() => useGlobalSearch('test', 50, false), { wrapper });
      expect(result.current.fetchStatus).toBe('idle');
    });

    it('loads the full results page even when the same keyword is cached by the top bar', async () => {
      mockedApiClient.get
        .mockResolvedValueOnce({ data: { ...mockSearchResponse, query: 'velo', limit: 50 } })
        .mockResolvedValueOnce({ data: { ...mockSearchResponse, query: 'velo', limit: 100 } });

      const { result, rerender } = renderHook((limit: number) => useGlobalSearch('velo', limit), {
        wrapper,
        initialProps: 50,
      });
      await waitFor(() => expect(result.current.data?.limit).toBe(50));
      rerender(100);
      await waitFor(() => expect(result.current.data?.limit).toBe(100));
    });

    it('should pass custom limit parameter', async () => {
      mockedApiClient.get.mockResolvedValue({ data: mockSearchResponse });

      const { result } = renderHook(() => useGlobalSearch('test', 10), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(mockedApiClient.get).toHaveBeenCalledWith('/search', {
        signal: expect.any(AbortSignal),
        params: { q: 'test', limit: 10, regex: false },
        headers: { 'X-Encryption-Session': 'test-encryption-key' },
      });
    });

    it('should throw error when encryption key is missing', async () => {
      mockSessionStorage.getItem.mockReturnValue(null);

      const { result } = renderHook(() => useGlobalSearch('test'), { wrapper });

      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(result.current.error?.message).toContain('Encryption key not found');
    });
  });

  // ── useAdvancedSearch ─────────────────────────────────────────────────
  describe('useAdvancedSearch', () => {
    it('should perform advanced search mutation', async () => {
      const mockResponse = {
        query: 'rent',
        totalResults: 1,
        resultsByType: {
          TRANSACTION: [
            { id: 1, title: 'Rent', resultType: 'TRANSACTION', createdAt: '2024-01-01' },
          ],
        },
        countsPerType: { TRANSACTION: 1 },
        executionTimeMs: 30,
        hasMore: false,
        limit: 50,
      };
      mockedApiClient.post.mockResolvedValue({ data: mockResponse });

      const { result } = renderHook(() => useAdvancedSearch(), { wrapper });

      await act(async () => {
        result.current.mutate({
          query: 'rent',
          entityTypes: ['TRANSACTION'],
          minAmount: 500,
        });
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toEqual(mockResponse);
      expect(mockedApiClient.post).toHaveBeenCalledWith(
        '/search/advanced',
        { query: 'rent', entityTypes: ['TRANSACTION'], minAmount: 500 },
        { headers: { 'X-Encryption-Session': 'test-encryption-key' } }
      );
    });

    it('should throw error when encryption key is missing', async () => {
      mockSessionStorage.getItem.mockReturnValue(null);

      const { result } = renderHook(() => useAdvancedSearch(), { wrapper });

      await act(async () => {
        result.current.mutate({ query: 'test' });
      });

      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(result.current.error?.message).toContain('Encryption key not found');
    });
  });

  // ── useSavedSearches ─────────────────────────────────────────────────
  describe('useSavedSearches', () => {
    it('should return empty array when no saved searches exist', () => {
      const { result } = renderHook(() => useSavedSearches(), { wrapper });
      expect(result.current.savedSearches).toEqual([]);
    });

    it('should load saved searches from localStorage', () => {
      const existing = [
        { id: '1', name: 'My Search', filters: { query: 'test' }, createdAt: '2024-01-01' },
      ];
      localStorageData['saved-searches:1'] = JSON.stringify(existing);

      const { result } = renderHook(() => useSavedSearches(), { wrapper });
      expect(result.current.savedSearches).toEqual(existing);
    });

    it('should save a new search', () => {
      const { result } = renderHook(() => useSavedSearches(), { wrapper });

      act(() => {
        result.current.saveSearch('My Filter', { query: 'rent', minAmount: 100 });
      });

      expect(result.current.savedSearches).toHaveLength(1);
      expect(result.current.savedSearches[0].name).toBe('My Filter');
      expect(result.current.savedSearches[0].filters).toEqual({ query: 'rent', minAmount: 100 });
      expect(mockLocalStorage.setItem).toHaveBeenCalledWith('saved-searches:1', expect.any(String));
    });

    it('should delete a saved search', () => {
      const existing = [
        { id: '1', name: 'Search 1', filters: { query: 'a' }, createdAt: '2024-01-01' },
        { id: '2', name: 'Search 2', filters: { query: 'b' }, createdAt: '2024-01-02' },
      ];
      localStorageData['saved-searches:1'] = JSON.stringify(existing);

      const { result } = renderHook(() => useSavedSearches(), { wrapper });

      act(() => {
        result.current.deleteSearch('1');
      });

      expect(result.current.savedSearches).toHaveLength(1);
      expect(result.current.savedSearches[0].id).toBe('2');
    });

    it('should update lastUsed timestamp', () => {
      const existing = [
        { id: '1', name: 'Search 1', filters: { query: 'a' }, createdAt: '2024-01-01' },
      ];
      localStorageData['saved-searches:1'] = JSON.stringify(existing);

      const { result } = renderHook(() => useSavedSearches(), { wrapper });

      act(() => {
        result.current.updateLastUsed('1');
      });

      expect(result.current.savedSearches[0].lastUsed).toBeDefined();
    });

    it('isolates searches on profile switches and never attributes old unowned data', () => {
      localStorageData['recent-searches'] = JSON.stringify(['private']);
      localStorageData['saved-searches'] = JSON.stringify([
        { id: 'legacy', name: 'original', filters: { query: 'private' }, createdAt: '2024-01-01' },
      ]);
      const { result, rerender } = renderHook(
        () => ({ saved: useSavedSearches(), recent: useSearchWithDebounce() }),
        { wrapper }
      );
      expect(result.current.saved.savedSearches).toEqual([]);
      expect(result.current.recent.getRecentSearches()).toEqual([]);
      act(() => {
        result.current.saved.saveSearch('Bills', { query: 'energy' });
        result.current.recent.saveRecentSearch('energy');
      });
      profile.id = 2;
      rerender();
      expect(result.current.saved.savedSearches).toEqual([]);
      expect(result.current.recent.getRecentSearches()).toEqual([]);
      act(() => {
        result.current.saved.saveSearch('Car', { query: 'service' });
        result.current.recent.saveRecentSearch('service');
      });
      profile.id = undefined;
      rerender();
      expect(result.current.saved.savedSearches).toEqual([]);
      expect(result.current.recent.getRecentSearches()).toEqual([]);
      expect(result.current.saved.saveSearch('Invalid', { query: 'invalid' })).toBe(false);
      expect(localStorageData['saved-searches']).toContain('original');
      expect(localStorageData['recent-searches']).toContain('private');
      profile.id = 1;
      rerender();
      expect(result.current.saved.savedSearches.map(s => s.name)).toEqual(['Bills']);
      expect(result.current.recent.getRecentSearches()).toEqual(['energy']);
    });

    it('reacts to another tab and reads the latest value before each change', () => {
      const { result } = renderHook(() => useSavedSearches(), { wrapper });
      localStorageData['saved-searches:1'] = JSON.stringify([
        { id: 'first', name: 'Other', filters: { query: 'work' }, createdAt: '2024-01-01' },
      ]);
      act(() => {
        window.dispatchEvent(new Event('storage'));
      });
      expect(result.current.savedSearches).toHaveLength(1);
      act(() => {
        result.current.saveSearch('Second', { query: 'rent' });
        result.current.saveSearch('Third', { query: 'food' });
      });
      expect(result.current.savedSearches.map(s => s.name)).toEqual(['Other', 'Second', 'Third']);
      expect(new Set(result.current.savedSearches.map(s => s.id)).size).toBe(3);
    });

    it('reports a storage failure without erasing a saved search or leaking its contents', () => {
      const { result } = renderHook(() => useSavedSearches(), { wrapper });
      act(() => {
        result.current.saveSearch('Bills', { query: 'rent' });
      });
      mockLocalStorage.setItem.mockImplementationOnce(() => {
        throw new Error('private data');
      });
      expect(result.current.deleteSearch(result.current.savedSearches[0].id)).toBe(false);
      expect(result.current.savedSearches).toHaveLength(1);
    });

    it('keeps damaged browser data intact when the next search is saved', () => {
      localStorageData['saved-searches:1'] = '[{}]';
      localStorageData['recent-searches:1'] = '[{}]';
      const { result } = renderHook(
        () => ({ saved: useSavedSearches(), recent: useSearchWithDebounce() }),
        { wrapper }
      );
      expect(result.current.saved.storageUnavailable).toBe(true);
      expect(result.current.recent.recentUnavailable).toBe(true);
      expect(result.current.saved.saveSearch('Bills', { query: 'rent' })).toBe(false);
      result.current.recent.saveRecentSearch('rent');
      expect(localStorageData['saved-searches:1']).toBe('[{}]');
      expect(localStorageData['recent-searches:1']).toBe('[{}]');
    });

    it('should handle corrupted localStorage gracefully', () => {
      localStorageData['saved-searches:1'] = 'invalid-json{{{';

      const { result } = renderHook(() => useSavedSearches(), { wrapper });
      expect(result.current.savedSearches).toEqual([]);
    });
  });

  // ── useSearchWithDebounce ─────────────────────────────────────────────────
  describe('useSearchWithDebounce', () => {
    it('should initialize with empty query by default', () => {
      const { result } = renderHook(() => useSearchWithDebounce(), { wrapper });

      expect(result.current.query).toBe('');
      expect(result.current.debouncedQuery).toBe('');
      expect(result.current.isDebouncing).toBe(false);
    });

    it('should initialize with provided initial query', () => {
      const { result } = renderHook(() => useSearchWithDebounce('initial'), { wrapper });

      expect(result.current.query).toBe('initial');
      expect(result.current.debouncedQuery).toBe('initial');
    });

    it('should update query immediately and set debouncing', () => {
      const { result } = renderHook(() => useSearchWithDebounce(), { wrapper });

      act(() => {
        result.current.updateQuery('search term');
      });

      expect(result.current.query).toBe('search term');
      expect(result.current.isDebouncing).toBe(true);
    });

    it('should update debounced query after delay', async () => {
      vi.useFakeTimers();

      const { result } = renderHook(() => useSearchWithDebounce(), { wrapper });

      act(() => {
        result.current.updateQuery('delayed');
      });

      expect(result.current.debouncedQuery).toBe('');

      act(() => {
        vi.advanceTimersByTime(300);
      });

      expect(result.current.debouncedQuery).toBe('delayed');
      expect(result.current.isDebouncing).toBe(false);

      vi.useRealTimers();
    });

    it('cancels the previous timer so a partial query cannot replace the latest text', () => {
      vi.useFakeTimers();
      try {
        const { result } = renderHook(() => useSearchWithDebounce(), { wrapper });
        act(() => result.current.updateQuery('re'));
        act(() => vi.advanceTimersByTime(180));
        act(() => result.current.updateQuery('rent'));
        act(() => vi.advanceTimersByTime(135));
        expect(result.current.debouncedQuery).toBe('');
        expect(mockedApiClient.get).not.toHaveBeenCalled();
        act(() => result.current.updateQuery(''));
        act(() => vi.advanceTimersByTime(350));
        expect(mockedApiClient.get).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it('should save recent search to localStorage', () => {
      const { result } = renderHook(() => useSearchWithDebounce(), { wrapper });

      act(() => {
        result.current.saveRecentSearch('my search');
      });

      expect(mockLocalStorage.setItem).toHaveBeenCalledWith(
        'recent-searches:1',
        expect.stringContaining('my search')
      );
    });

    it('should not save searches shorter than 2 characters', () => {
      const { result } = renderHook(() => useSearchWithDebounce(), { wrapper });

      act(() => {
        result.current.saveRecentSearch('a');
      });

      expect(mockLocalStorage.setItem).not.toHaveBeenCalledWith(
        'recent-searches:1',
        expect.any(String)
      );
    });

    it('should get recent searches from localStorage', () => {
      localStorageData['recent-searches:1'] = JSON.stringify(['search1', 'search2']);

      const { result } = renderHook(() => useSearchWithDebounce(), { wrapper });

      const recent = result.current.getRecentSearches();
      expect(recent).toEqual(['search1', 'search2']);
    });

    it('should limit recent searches to 10', () => {
      const existingRecent = Array.from({ length: 10 }, (_, i) => `search${i}`);
      localStorageData['recent-searches:1'] = JSON.stringify(existingRecent);

      const { result } = renderHook(() => useSearchWithDebounce(), { wrapper });

      act(() => {
        result.current.saveRecentSearch('new search');
      });

      const savedData = JSON.parse(localStorageData['recent-searches:1']);
      expect(savedData).toHaveLength(10);
      expect(savedData[0]).toBe('new search');
    });

    it('should deduplicate recent searches', () => {
      localStorageData['recent-searches:1'] = JSON.stringify(['existing', 'other']);

      const { result } = renderHook(() => useSearchWithDebounce(), { wrapper });

      act(() => {
        result.current.saveRecentSearch('existing');
      });

      const savedData = JSON.parse(localStorageData['recent-searches:1']);
      // 'existing' should appear only once, at the front
      expect(savedData.filter((s: string) => s === 'existing')).toHaveLength(1);
      expect(savedData[0]).toBe('existing');
    });
  });
});
