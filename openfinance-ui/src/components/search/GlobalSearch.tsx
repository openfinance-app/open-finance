/**
 * GlobalSearch - Search bar component for top navigation with autocomplete
 *
 * Features:
 * - Real-time search with debounce (300ms)
 * - Dropdown with grouped results (max 5 per type)
 * - Keyboard navigation (arrow keys, enter, escape)
 * - Recent searches
 * - Navigate to full results page
 * - Loading and empty states
 */

import { SearchFailure } from '@/components/search/SearchFailure';
import { Button } from '@/components/ui/Button';
import React, { useState, useRef, useEffect, forwardRef, useImperativeHandle } from 'react';
import { SEARCH_BLUR_DELAY_MS } from '@/constants/timing';
import { useNavigate, useSearchParams } from 'react-router';
import { Search, X, Clock, TrendingUp, Loader, ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useSearchWithDebounce } from '../../hooks/useSearch';
import { SearchResultAmount } from '@/components/search/SearchResultAmount';
import { RegexToggle } from '@/components/ui/RegexToggle';
import type { SearchResult } from '../../types/search';
import { getResultTypeDisplayName, getResultRoute, getResultSubtitle } from '@/types/search';
import { Icon } from '../icons/Icon';

export interface GlobalSearchHandle {
  /** Focuses the search input and opens the dropdown */
  focus: () => void;
}

export const GlobalSearch = forwardRef<GlobalSearchHandle>((_, ref) => {
  const { t } = useTranslation([
    'navigation',
    'errors',
    'transactions',
    'budgets',
    'accounts',
    'recurring',
  ]);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [isOpen, setIsOpen] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const searchRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useImperativeHandle(ref, () => ({
    focus() {
      inputRef.current?.focus();
      setIsOpen(true);
      setIsFocused(true);
    },
  }));

  const {
    query,
    isDebouncing,
    updateQuery,
    isRegex,
    setIsRegex,
    searchResult,
    saveRecentSearch,
    getRecentSearches,
    recentUnavailable,
  } = useSearchWithDebounce('', isOpen);

  const recentSearches = getRecentSearches();
  const waiting = isDebouncing || searchResult.isLoading;
  const canSearch = query.trim().length >= 2;
  const failed = !waiting && canSearch && Boolean(searchResult.error);
  const incomplete = !waiting && canSearch && !!searchResult.data?.incompleteTypes?.length;

  // BUG-005: Sync the top-bar input with the ?q= URL param when navigating to /search
  useEffect(() => {
    const q = searchParams.get('q');
    if (q && q.trim().length >= 2 && q !== query) {
      updateQuery(q);
      setIsOpen(false);
    }
    // Only run on searchParams change, not on every query change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setIsFocused(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Flatten results for keyboard navigation
  const flatResults: SearchResult[] = [];
  if (canSearch && !waiting && !failed && searchResult.data?.resultsByType) {
    Object.entries(searchResult.data.resultsByType).forEach(([_type, results]) => {
      flatResults.push(...results.slice(0, 5)); // Max 5 per type
    });
  }

  // BUG-006: Use a unified navigable list — recent searches when no query, results otherwise
  const showingRecent = !waiting && query.length === 0 && recentSearches.length > 0;
  const navigableLength = showingRecent ? Math.min(recentSearches.length, 5) : flatResults.length;

  // Handle keyboard navigation
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isOpen) {
      if (e.key === 'Enter' && canSearch) {
        handleViewAllResults();
      }
      return;
    }

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setSelectedIndex(prev => (prev < navigableLength - 1 ? prev + 1 : prev));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setSelectedIndex(prev => (prev > 0 ? prev - 1 : -1));
        break;
      case 'Enter':
        e.preventDefault();
        if (selectedIndex >= 0) {
          if (showingRecent) {
            handleRecentSearchClick(recentSearches[selectedIndex]);
          } else if (flatResults[selectedIndex]) {
            handleResultClick(flatResults[selectedIndex]);
          }
        } else if (canSearch) {
          handleViewAllResults();
        }
        break;
      case 'Escape':
        e.preventDefault();
        setIsOpen(false);
        inputRef.current?.blur();
        break;
    }
  };

  // Handle search input change
  const handleSearchChange = (value: string) => {
    updateQuery(value);
    setIsOpen(true);
    setSelectedIndex(-1);
  };

  // Handle result click - navigate to detail page
  const handleResultClick = (result: SearchResult) => {
    saveRecentSearch(query);
    setIsOpen(false);
    updateQuery('');
    const route = getResultRoute(result);
    navigate(route);
  };

  // Handle view all results
  const handleViewAllResults = () => {
    if (!canSearch) return;
    saveRecentSearch(query);
    setIsOpen(false);
    navigate(`/search?q=${encodeURIComponent(query.trim())}${isRegex ? '&regex=true' : ''}`);
  };

  // Handle recent search click
  const handleRecentSearchClick = (recentQuery: string) => {
    handleSearchChange(recentQuery);
    inputRef.current?.focus();
  };

  // Handle clear search
  const handleClear = () => {
    updateQuery('');
    setIsOpen(false);
    inputRef.current?.focus();
  };

  // Show dropdown when there are results, loading, or some query text/recent searches and focused
  const showDropdown =
    isOpen &&
    (flatResults.length > 0 ||
      waiting ||
      recentUnavailable ||
      query.length > 0 ||
      (isFocused && query.length === 0 && recentSearches.length > 0));

  return (
    <div ref={searchRef} className="relative w-full max-w-2xl">
      {/* Search Input */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-text-muted" />
        <input
          ref={inputRef}
          type="text"
          maxLength={200}
          aria-label={t('common:search')}
          placeholder={t('search.placeholder')}
          value={query}
          onChange={e => handleSearchChange(e.target.value)}
          onFocus={() => {
            setIsOpen(true);
            setIsFocused(true);
          }}
          onBlur={() => {
            // Need a slight delay to allow clicks to register inside the dropdown
            setTimeout(() => setIsFocused(false), SEARCH_BLUR_DELAY_MS);
          }}
          onKeyDown={handleKeyDown}
          className="w-full text-ellipsis pl-10 pr-20 py-2 @max-2xl/topbar:py-1.5 border border-border rounded-lg
                     bg-background/60 shadow-slot text-text-primary
                     focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent
                     placeholder:text-text-muted"
        />
        <RegexToggle
          enabled={isRegex}
          onChange={setIsRegex}
          className="absolute right-11 top-1/2 md:right-9 -translate-y-1/2"
        />
        {waiting && (
          <Loader className="absolute right-3 top-1/2 -translate-y-1/2 h-5 w-5 text-text-muted animate-spin" />
        )}
        {!waiting && query && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={handleClear}
            aria-label={t('common:clear')}
            className="absolute right-0 top-1/2 -translate-y-1/2 text-text-secondary hover:text-text-primary md:right-1"
          >
            <X className="h-5 w-5" />
          </Button>
        )}
      </div>

      {/* Dropdown */}
      {showDropdown && (
        <div
          role="region"
          aria-label={t('common:search')}
          className="absolute z-50 mt-2 w-full bg-surface rounded-lg shadow-lg border border-border max-h-[min(24rem,var(--menu-height))] overflow-y-auto overscroll-contain"
        >
          {/* Query Too Short or Loading */}
          {recentUnavailable && query.length === 0 && (
            <p role="status" className="p-3 text-sm text-text-secondary">
              {t('common:searchStorageError')}
            </p>
          )}
          {query.length > 0 && !canSearch ? (
            <div className="p-4 text-center text-text-secondary">
              <p className="text-sm">{t('search.typeMinChars')}</p>
            </div>
          ) : waiting ? (
            <div className="p-4 text-center text-text-secondary flex items-center justify-center gap-2">
              <Loader className="h-4 w-4 animate-spin" />
              <p className="text-sm">{t('search.searching')}</p>
            </div>
          ) : null}

          {/* Recent Searches (when no query) */}
          {!waiting && query.length === 0 && recentSearches.length > 0 && (
            <div className="p-2">
              <div className="px-3 py-2 text-xs font-semibold text-text-secondary uppercase">
                {t('search.recentSearches')}
              </div>
              {recentSearches.slice(0, 5).map((recentQuery, index) => (
                <button
                  key={index}
                  onClick={() => handleRecentSearchClick(recentQuery)}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-md text-left ${
                    index === selectedIndex ? 'bg-primary/10' : 'hover:bg-surface-elevated'
                  }`}
                >
                  <Clock className="h-4 w-4 text-text-muted flex-shrink-0" />
                  <span className="text-sm text-text-secondary truncate">{recentQuery}</span>
                </button>
              ))}
            </div>
          )}

          {(failed || incomplete) && (
            <SearchFailure
              incompleteTypes={failed ? undefined : searchResult.data?.incompleteTypes}
              onRetry={searchResult.refetch}
              retrying={searchResult.isFetching}
            />
          )}
          {/* Search Results */}
          {flatResults.length > 0 && (
            <>
              {Object.entries(searchResult.data?.resultsByType || {}).map(([type, results]) => (
                <div key={type} className="p-2">
                  <div className="px-3 py-2 text-xs font-semibold text-text-secondary uppercase flex items-center gap-2">
                    <Icon name={results[0]?.icon || 'Search'} className="h-4 w-4" />
                    {getResultTypeDisplayName(type as any, key => t(`errors:${key}`))}
                    <span className="text-text-muted">
                      ({searchResult.data?.countsPerType[type] || 0})
                    </span>
                  </div>
                  {results.slice(0, 5).map((result, _index) => {
                    const globalIndex = flatResults.indexOf(result);
                    const subtitle = getResultSubtitle(result, t);
                    const isSelected = globalIndex === selectedIndex;
                    return (
                      <button
                        key={`${result.resultType}-${result.id}`}
                        onClick={() => handleResultClick(result)}
                        className={`w-full flex items-start gap-3 px-3 py-2 rounded-md text-left transition-colors group ${
                          isSelected ? 'bg-primary/10' : 'hover:bg-surface-elevated'
                        }`}
                      >
                        <div
                          className={`flex-shrink-0 h-8 w-8 rounded-full flex items-center justify-center`}
                          style={{ backgroundColor: result.color || '#6b7280' }}
                        >
                          <Icon name={result.icon || 'Search'} className="h-4 w-4 text-white" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-col items-stretch gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                            <div className="min-w-0 text-sm font-medium text-text-primary [overflow-wrap:anywhere]">
                              {result.title}
                            </div>
                            {result.amount != null && (
                              <span className="text-sm font-semibold text-text-primary whitespace-nowrap">
                                <SearchResultAmount result={result} />
                              </span>
                            )}
                          </div>
                          {subtitle && (
                            <div className="text-xs text-text-secondary truncate">{subtitle}</div>
                          )}
                          {result.snippet && (
                            <div className="text-xs text-text-muted mt-1 line-clamp-1">
                              {result.snippet}
                            </div>
                          )}
                        </div>
                        <ArrowRight className="h-4 w-4 text-text-muted group-hover:text-primary flex-shrink-0 self-center opacity-0 group-hover:opacity-100 transition-opacity" />
                      </button>
                    );
                  })}
                </div>
              ))}

              {/* View All Results Button */}
              <div className="p-2 border-t border-border">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleViewAllResults}
                  className="w-full gap-2 text-primary"
                >
                  <TrendingUp className="h-4 w-4" />
                  {t('search.viewAllResults', { count: searchResult.data?.totalResults })}
                </Button>
              </div>
            </>
          )}

          {/* No Results Fallback */}
          {!waiting && !failed && !incomplete && canSearch && flatResults.length === 0 && (
            <div className="p-8 text-center" aria-live="polite">
              <Search className="h-12 w-12 text-text-muted mx-auto mb-3" />
              <p className="text-text-secondary font-medium">{t('search.noResults', { query })}</p>
              <p className="text-sm text-text-muted mt-1">{t('search.tryDifferent')}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

GlobalSearch.displayName = 'GlobalSearch';
