import { SearchFailure } from '@/components/search/SearchFailure';
import { Button } from '@/components/ui/Button';
import { useViewState } from '@/hooks/useViewState';
/**
 * SearchResultsPage Component
 * Task 12.4.7: Create SearchResultsPage component
 * Task 12.4.8: Add saved searches UI
 *
 * Display search results with advanced filters and result grouping
 */
import { useState, useEffect, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Search, ChevronDown, ChevronUp, ExternalLink } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { EmptyState } from '@/components/layout/EmptyState';
import { LoadingSkeleton } from '@/components/LoadingComponents';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { RegexToggle } from '@/components/ui/RegexToggle';
import { AdvancedFilterPanel } from '@/components/search/AdvancedFilterPanel';
import { SavedSearchesDropdown } from '@/components/search/SavedSearchesDropdown';
import { SaveSearchDialog } from '@/components/search/SaveSearchDialog';
import { useAdvancedSearch, useGlobalSearch, useSavedSearches } from '@/hooks/useSearch';
import { SearchResultAmount } from '@/components/search/SearchResultAmount';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import {
  type SearchResult,
  type AdvancedSearchRequest,
  type SavedSearch,
  getResultTypeDisplayName,
  getResultTypeIcon,
  getResultSubtitle,
  getResultRoute,
  highlightMatch,
} from '@/types/search';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { Icon } from '@/components/icons/Icon';

export default function SearchResultsPage() {
  const { t } = useTranslation([
    'errors',
    'common',
    'navigation',
    'transactions',
    'budgets',
    'accounts',
    'recurring',
  ]);
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryParam = searchParams.get('q') || '';

  useDocumentTitle(queryParam ? `${t('common:search')}: ${queryParam}` : t('common:search'));

  // State
  const [filters, setFilters] = useViewState<AdvancedSearchRequest>('filters', {
    query: queryParam,
    limit: 100,
    regex: searchParams.get('regex') === 'true' || undefined,
  });
  const query = filters.query;
  const [expandedTypes, setExpandedTypes] = useViewState<Set<string> | null>(
    'expandedTypes',
    null,
    Boolean(queryParam)
  );
  const [appliedFilters, setAppliedFilters] = useViewState<AdvancedSearchRequest | null>(
    'appliedFilters',
    null
  );
  const hasAppliedFilters = appliedFilters?.query === queryParam;
  const queryInput = useRef<HTMLInputElement>(null);
  const [invalidQuery, setInvalidQuery] = useViewState('invalidQuery', false, true);
  const [isSaveDialogOpen, setIsSaveDialogOpen] = useState(false);

  // Saved searches
  const { savedSearches, saveSearch, deleteSearch, updateLastUsed, storageUnavailable } =
    useSavedSearches();

  // Use simple search for initial load from URL, advanced search for filtered results
  const simpleSearch = useGlobalSearch(
    queryParam,
    100,
    queryParam.length >= 2 && !hasAppliedFilters,
    !!filters.regex
  );
  const advancedSearch = useAdvancedSearch();

  // Re-run the last applied search after returning; keep result data in TanStack Query.
  const runAdvancedSearch = advancedSearch.mutate;
  useEffect(() => {
    if (hasAppliedFilters && appliedFilters) runAdvancedSearch(appliedFilters);
  }, [hasAppliedFilters, appliedFilters, runAdvancedSearch]);

  // Update query from URL param
  useEffect(() => {
    const q = searchParams.get('q') || '';
    setFilters(prev => ({
      ...prev,
      query: q,
      regex: searchParams.get('regex') === 'true' || undefined,
    }));
  }, [searchParams, setFilters]);

  const isLoading = hasAppliedFilters ? advancedSearch.isPending : simpleSearch.isLoading;
  const error = hasAppliedFilters ? advancedSearch.error : simpleSearch.error;
  const searchResults =
    isLoading || error ? undefined : hasAppliedFilters ? advancedSearch.data : simpleSearch.data;

  const incomplete = !!searchResults?.incompleteTypes?.length;
  useEffect(() => {
    if (expandedTypes === null && searchResults && searchResults.totalResults > 0) {
      setExpandedTypes(new Set(Object.keys(searchResults.resultsByType)));
    }
  }, [searchResults, expandedTypes, setExpandedTypes]);

  // Handlers
  const handleQueryChange = (newQuery: string) => {
    setFilters(prev => ({ ...prev, query: newQuery }));
    setInvalidQuery(false);
  };

  const handleQuerySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (query.trim().length >= 2) {
      setAppliedFilters(null);
      setExpandedTypes(null);
      setSearchParams({ q: query.trim(), ...(filters.regex ? { regex: 'true' } : {}) });
      setFilters(prev => ({ ...prev, query: query.trim() }));
    }
  };

  const handleFiltersChange = (newFilters: AdvancedSearchRequest) => {
    setFilters(newFilters);
    setInvalidQuery(false);
  };

  const handleApplyFilters = (override?: AdvancedSearchRequest) => {
    if (!validateQuery()) return;
    const toSearch = { ...(override ?? filters), query: query.trim() };
    setFilters(toSearch);
    setExpandedTypes(null);
    setAppliedFilters(toSearch);
    if (
      toSearch.query !== queryParam ||
      !!toSearch.regex !== (searchParams.get('regex') === 'true')
    ) {
      setSearchParams({ q: toSearch.query, ...(toSearch.regex ? { regex: 'true' } : {}) });
    }
  };

  function validateQuery() {
    if (query.trim().length >= 2) return true;
    setInvalidQuery(true);
    queryInput.current?.focus();
    return false;
  }

  const handleSaveSearch = () => {
    if (validateQuery()) setIsSaveDialogOpen(true);
  };

  const handleSaveSearchConfirm = (name: string) => {
    if (saveSearch(name, { ...filters, query: query.trim() }) === false) return false;
    setIsSaveDialogOpen(false);
    return true;
  };

  const handleLoadSavedSearch = (search: SavedSearch) => {
    // Update filters with saved search
    setFilters(search.filters);
    setInvalidQuery(false);

    // Update URL if query changed
    if (search.filters.query) {
      setSearchParams({
        q: search.filters.query,
        ...(search.filters.regex ? { regex: 'true' } : {}),
      });
    }

    // Execute search
    setExpandedTypes(null);
    setAppliedFilters({ ...search.filters });

    // Update last used timestamp
    updateLastUsed(search.id);
  };

  const toggleTypeExpanded = (type: string) => {
    const newExpanded = new Set(expandedTypes);
    if (newExpanded.has(type)) {
      newExpanded.delete(type);
    } else {
      newExpanded.add(type);
    }
    setExpandedTypes(newExpanded);
  };

  const handleResultClick = (result: SearchResult) => {
    const route = getResultRoute(result);
    navigate(route);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageHeader
          title={t('common:search')}
          description={
            searchResults && !incomplete
              ? t('errors:search.found', { count: searchResults.totalResults })
              : t('errors:search.placeholder')
          }
        />

        {/* Saved Searches Dropdown */}
        {savedSearches.length > 0 && (
          <SavedSearchesDropdown
            savedSearches={savedSearches}
            onLoad={handleLoadSavedSearch}
            onDelete={deleteSearch}
          />
        )}
      </div>

      {storageUnavailable && !isSaveDialogOpen && (
        <p role="status" className="text-sm text-text-secondary">
          {t('common:searchStorageError')}
        </p>
      )}
      {/* Search Bar */}
      <Card className="p-4">
        <form onSubmit={handleQuerySubmit} className="flex flex-wrap gap-2">
          <div className="min-w-0 flex-[1_1_12rem] relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-text-tertiary" />
            <Input
              type="text"
              ref={queryInput}
              maxLength={200}
              aria-label={t('common:search')}
              aria-invalid={invalidQuery}
              aria-describedby={invalidQuery ? 'query-error' : undefined}
              placeholder={t('errors:search.placeholder')}
              value={query}
              onChange={e => handleQueryChange(e.target.value)}
              className="pl-10 pr-10"
              autoFocus
            />
            <RegexToggle
              enabled={!!filters.regex}
              onChange={val => setFilters(prev => ({ ...prev, regex: val || undefined }))}
              className="absolute right-2 top-1/2 -translate-y-1/2"
            />
          </div>
          <Button type="submit" disabled={query.trim().length < 2}>
            {t('common:search')}
          </Button>
        </form>
        {invalidQuery && (
          <p id="query-error" role="alert" className="mt-1 text-sm text-error">
            {t('navigation:search.typeMinChars')}
          </p>
        )}
      </Card>

      {/* Advanced Filters */}
      <AdvancedFilterPanel
        filters={filters}
        onFiltersChange={handleFiltersChange}
        onApply={handleApplyFilters}
        onSaveSearch={handleSaveSearch}
        isLoading={isLoading}
      />

      {/* Results */}
      <div className="space-y-4">
        {/* Loading State */}
        {isLoading && (
          <div className="space-y-4">
            {Array.from({ length: 5 }).map((_, i) => (
              <LoadingSkeleton key={i} height={80} />
            ))}
          </div>
        )}

        {(error || incomplete) && (
          <SearchFailure
            incompleteTypes={searchResults?.incompleteTypes}
            retrying={isLoading || simpleSearch.isFetching}
            onRetry={() => {
              if (hasAppliedFilters && appliedFilters) runAdvancedSearch(appliedFilters);
              else void simpleSearch.refetch();
            }}
          />
        )}

        {/* Empty State */}
        {!isLoading &&
          !error &&
          !incomplete &&
          searchResults &&
          searchResults.totalResults === 0 && (
            <EmptyState
              icon={Search}
              title={t('errors:search.noResults')}
              description={t('errors:search.noResultsDescription', { query })}
            />
          )}

        {/* Results by Type */}
        {!isLoading &&
          !error &&
          searchResults &&
          searchResults.totalResults > 0 &&
          Object.entries(searchResults.resultsByType).map(([type, results]) => {
            if (results.length === 0) return null;

            const isExpanded = expandedTypes?.has(type);
            const resultType = results[0].resultType;
            const displayName = getResultTypeDisplayName(resultType, key => t(`errors:${key}`));
            const count = searchResults.countsPerType[type] || results.length;

            return (
              <Card key={type} padding="none" className="record-card @container overflow-hidden">
                {/* Type Header */}
                <button
                  aria-expanded={!!isExpanded}
                  onClick={() => toggleTypeExpanded(type)}
                  className="w-full px-3 sm:px-6 py-4 flex items-center gap-2 justify-between bg-surface-elevated hover:bg-surface-elevated/80 transition-colors"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="size-10 shrink-0 @max-[13rem]:hidden rounded-full bg-primary/10 flex items-center justify-center">
                      <Icon name={getResultTypeIcon(resultType)} className="text-primary" />
                    </div>
                    <div className="min-w-0 text-left">
                      <h3 className="font-semibold text-text-primary">{displayName}</h3>
                      <p className="text-sm text-text-secondary">
                        {t('errors:search.found', { count })}
                      </p>
                    </div>
                  </div>
                  {isExpanded ? (
                    <ChevronUp className="h-5 w-5 shrink-0 text-text-tertiary" />
                  ) : (
                    <ChevronDown className="h-5 w-5 shrink-0 text-text-tertiary" />
                  )}
                </button>

                {/* Results List */}
                {isExpanded && (
                  <div className="divide-y divide-border">
                    {results.map(result => (
                      <ResultCard
                        key={`${result.resultType}-${result.id}`}
                        result={result}
                        query={searchResults.query}
                        isRegex={!!(hasAppliedFilters ? appliedFilters?.regex : filters.regex)}
                        onClick={() => handleResultClick(result)}
                        localizeSubtitle={result => getResultSubtitle(result, t)}
                      />
                    ))}
                  </div>
                )}
              </Card>
            );
          })}
      </div>

      {/* Save Search Dialog */}
      <SaveSearchDialog
        isOpen={isSaveDialogOpen}
        onClose={() => setIsSaveDialogOpen(false)}
        onSave={handleSaveSearchConfirm}
      />
    </div>
  );
}

/**
 * Individual result card component
 */
interface ResultCardProps {
  result: SearchResult;
  query: string;
  isRegex: boolean;
  onClick: () => void;
  localizeSubtitle: (result: SearchResult) => string | undefined;
}

function ResultCard({ result, query, isRegex, onClick, localizeSubtitle }: ResultCardProps) {
  const { date: formatDate } = useDateFormatter();

  const subtitle = localizeSubtitle(result);

  return (
    <button
      onClick={onClick}
      className="w-full min-w-0 px-3 py-4 flex items-center gap-2 sm:px-6 sm:gap-4 hover:bg-surface-elevated transition-colors text-left group"
    >
      {/* Icon */}
      <div
        className="shrink-0 size-9 sm:size-12 @max-[13rem]:hidden rounded-lg flex items-center justify-center"
        style={{
          backgroundColor: result.color
            ? `${result.color}20`
            : 'color-mix(in srgb, var(--color-info) 10%, transparent)',
          color: result.color || 'var(--color-info)',
        }}
      >
        <Icon name={result.icon || getResultTypeIcon(result.resultType)} size={24} />
      </div>

      {/* Content */}
      <div className="flex-1 min-w-0">
        <div className="flex flex-col items-stretch gap-1 mb-1 sm:flex-row sm:items-start sm:justify-between sm:gap-2">
          <h4 className="min-w-0 font-semibold text-text-primary [overflow-wrap:anywhere] group-hover:text-primary transition-colors">
            {highlightMatch(result.title, query, isRegex)}
          </h4>
          {result.amount !== undefined && result.amount !== null && (
            <span className="font-semibold text-text-primary flex-shrink-0">
              <SearchResultAmount result={result} />
            </span>
          )}
        </div>

        {subtitle && (
          <div className="text-sm text-text-secondary [overflow-wrap:anywhere] mb-1">
            {highlightMatch(subtitle, query, isRegex)}
          </div>
        )}

        {result.snippet && (
          <div className="text-sm text-text-tertiary [overflow-wrap:anywhere] line-clamp-2 mb-2">
            {highlightMatch(result.snippet, query, isRegex)}
          </div>
        )}

        <div className="flex items-center gap-2 flex-wrap">
          {result.date && (
            <span className="text-xs text-text-tertiary">{formatDate(result.date)}</span>
          )}
          {result.tags && result.tags.length > 0 && (
            <div className="flex min-w-0 max-w-full gap-1 flex-wrap">
              {result.tags.slice(0, 3).map(tag => (
                <Badge
                  key={tag}
                  variant="default"
                  className="max-w-full whitespace-normal text-xs [overflow-wrap:anywhere]"
                >
                  {tag}
                </Badge>
              ))}
              {result.tags.length > 3 && (
                <Badge variant="default" className="text-xs">
                  +{result.tags.length - 3}
                </Badge>
              )}
            </div>
          )}
        </div>
      </div>

      {/* External link icon */}
      <ExternalLink className="hidden sm:block h-4 w-4 text-text-tertiary opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
    </button>
  );
}
