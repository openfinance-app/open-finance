import { QueryError } from '@/components/ui/QueryError';
import { categoryPath } from '@/utils/category-path';
import { useAccountOptions } from '@/hooks/useAccountOptions';
import { SearchableSelect, type SearchOption } from '@/components/ui/SearchableSelect';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { useToday } from '@/hooks/useReportingCalendar';
/**
 * AdvancedFilterPanel Component
 * Task 12.4.6: Create AdvancedFilterPanel component
 * Task 12.4.8: Add saved searches UI
 *
 * Expandable filter panel for advanced search with multiple filter types
 */
import { useState } from 'react';
import { ChevronDown, ChevronUp, X, Filter, Save } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { DateInput } from '@/components/ui/DateInput';
import { AmountFilterControls } from '@/components/ui/AmountFilterControls';
import { FilterChoice } from '@/components/ui/FilterChoice';
import { countActiveFilters } from '@/utils/filter-utils';
import { Card } from '@/components/ui/Card';
import { useAccounts } from '@/hooks/useAccounts';
import { useCategories } from '@/hooks/useCategories';
import { useTransactionTags } from '@/hooks/useTransactionTags';
import type { AdvancedSearchRequest, SearchResultType } from '@/types/search';
import type { TransactionType } from '@/types/transaction';
import { getDaysAgo, getStartOfMonth, getStartOfYear } from '@/utils/date';

interface AdvancedFilterPanelProps {
  filters: AdvancedSearchRequest;
  onFiltersChange: (filters: AdvancedSearchRequest) => void;
  onApply: (override?: AdvancedSearchRequest) => void;
  onSaveSearch?: () => void;
  isLoading?: boolean;
}

const entityTypeValues: SearchResultType[] = [
  'TRANSACTION',
  'ACCOUNT',
  'ASSET',
  'REAL_ESTATE',
  'LIABILITY',
  'BUDGET',
  'CATEGORY',
  'RECURRING_TRANSACTION',
];

const transactionTypeValues: TransactionType[] = ['INCOME', 'EXPENSE', 'TRANSFER'];

type DatePresetKey = 'today' | 'last7days' | 'last30days' | 'thisMonth' | 'thisYear';

const datePresetKeys: {
  key: DatePresetKey;
  getValue: (today: string) => { from: string; to: string };
}[] = [
  { key: 'today', getValue: (today: string) => ({ from: today, to: today }) },
  { key: 'last7days', getValue: (today: string) => ({ from: getDaysAgo(7, today), to: today }) },
  { key: 'last30days', getValue: (today: string) => ({ from: getDaysAgo(30, today), to: today }) },
  { key: 'thisMonth', getValue: (today: string) => ({ from: getStartOfMonth(today), to: today }) },
  { key: 'thisYear', getValue: (today: string) => ({ from: getStartOfYear(today), to: today }) },
];

export function AdvancedFilterPanel({
  filters,
  onFiltersChange,
  onApply,
  onSaveSearch,
  isLoading = false,
}: AdvancedFilterPanelProps) {
  const today = useToday();
  const { t } = useTranslation(['navigation', 'common', 'dashboard', 'errors', 'transactions']);
  const [isExpanded, setIsExpanded] = useState(false);

  // Fetch data for filter options
  const accounts = useAccounts();
  const categories = useCategories();
  const tags = useTransactionTags();
  const accountOptions = useAccountOptions({ accounts: accounts.data ?? [] });
  const categoryOptions = (categories.data ?? []).map(category => ({
    value: String(category.id),
    label: categoryPath(categories.data ?? [], category.id, 'display', ' / '),
    keywords: [category.canonicalName],
  }));

  // Helper to update a single filter field
  const updateFilter = <K extends keyof AdvancedSearchRequest>(
    key: K,
    value: AdvancedSearchRequest[K]
  ) => {
    onFiltersChange({
      ...filters,
      [key]: value,
    });
  };

  function toggleArrayValue<K extends 'entityTypes' | 'accountIds' | 'categoryIds' | 'tags'>(
    key: K,
    value: NonNullable<AdvancedSearchRequest[K]>[number]
  ) {
    const current: readonly (string | number)[] = filters[key] ?? [];
    const next = current.includes(value)
      ? current.filter(item => item !== value)
      : [...current, value];
    onFiltersChange({ ...filters, [key]: next.length ? next : undefined });
  }

  // Clear all filters (BUG-010: also triggers a new search with cleared filters)
  const clearFilters = () => {
    const cleared: AdvancedSearchRequest = {
      query: filters.query, // Keep the search query
    };
    onFiltersChange(cleared);
    onApply(cleared);
  };

  // Apply date preset
  const applyDatePreset = (getValue: (today: string) => { from: string; to: string }) => {
    const { from, to } = getValue(today);
    onFiltersChange({
      ...filters,
      dateFrom: from,
      dateTo: to,
    });
  };

  const activeFilterCount = countActiveFilters([
    filters.regex,
    filters.entityTypes?.length || undefined,
    filters.accountIds?.length || undefined,
    filters.categoryIds?.length || undefined,
    filters.tags?.length || undefined,
    filters.minAmount,
    filters.maxAmount,
    filters.exactAmount,
    filters.amountCurrencyMode === 'NATIVE',
    filters.dateFrom,
    filters.dateTo,
    filters.isReconciled !== undefined,
    filters.transactionType,
  ]);

  return (
    <Card className="mb-6">
      <div className="flex items-center gap-1 px-2 py-1 md:px-4 md:py-2">
        <h3 className="min-w-0 flex-1">
          <Button
            type="button"
            variant="ghost"
            aria-expanded={isExpanded}
            aria-controls={isExpanded ? 'advanced-search-filters' : undefined}
            aria-describedby="advanced-search-help"
            onClick={() => setIsExpanded(!isExpanded)}
            className="w-full justify-start gap-2 px-2 text-left font-semibold"
          >
            <Filter className="size-5 text-primary" aria-hidden="true" />
            <span className="flex-1">{t('navigation:search.advancedFilters')}</span>
            {activeFilterCount > 0 && (
              <span className="rounded-md bg-primary/10 px-2 py-1 text-xs font-medium tabular-nums text-primary">
                <span aria-hidden="true">{activeFilterCount}</span>
                <span className="sr-only">
                  {t('navigation:search.filtersActive', { count: activeFilterCount })}
                </span>
              </span>
            )}
            {isExpanded ? (
              <ChevronUp className="size-5 text-text-secondary" aria-hidden="true" />
            ) : (
              <ChevronDown className="size-5 text-text-secondary" aria-hidden="true" />
            )}
          </Button>
        </h3>
        <HelpTooltip
          descriptionId="advanced-search-help"
          text={t('navigation:search.filtersSubtitle')}
        />
      </div>

      {/* Filters - Shown when expanded */}
      {isExpanded && (
        <div
          id="advanced-search-filters"
          className="px-6 pb-6 space-y-6 border-t border-border pt-6"
        >
          {/* Entity Types */}
          <div>
            <label className="block text-sm font-medium text-text-primary mb-3">
              {t('navigation:search.filters.searchIn')}
            </label>
            <div className="flex flex-wrap gap-2">
              {entityTypeValues.map(value => (
                <FilterChoice
                  key={value}
                  selected={!!filters.entityTypes?.includes(value)}
                  onClick={() => toggleArrayValue('entityTypes', value)}
                >
                  {t(`errors:search.types.${value}`, value)}
                </FilterChoice>
              ))}
            </div>
          </div>

          <AmountFilterControls
            min={filters.minAmount}
            max={filters.maxAmount}
            exact={filters.exactAmount}
            amountCurrencyMode={filters.amountCurrencyMode}
            minLabel={t('navigation:search.filters.minimum')}
            maxLabel={t('navigation:search.filters.maximum')}
            onChange={value =>
              onFiltersChange({
                ...filters,
                minAmount: value.min,
                maxAmount: value.max,
                exactAmount: value.exact,
                amountCurrencyMode: value.amountCurrencyMode,
              })
            }
          />

          {/* Date Range */}
          <div>
            <label className="block text-sm font-medium text-text-primary mb-3">
              {t('navigation:search.filters.dateRange')}
            </label>

            {/* Date presets */}
            <div className="flex flex-wrap gap-2 mb-4">
              {datePresetKeys.map(preset => (
                <FilterChoice
                  key={preset.key}
                  selected={
                    filters.dateFrom === preset.getValue(today).from &&
                    filters.dateTo === preset.getValue(today).to
                  }
                  onClick={() => applyDatePreset(preset.getValue)}
                >
                  {t(`navigation:search.filters.datePresets.${preset.key}`)}
                </FilterChoice>
              ))}
            </div>

            {/* Custom date range */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="dateFrom" className="block text-xs text-text-secondary mb-1.5">
                  {t('navigation:search.filters.from')}
                </label>
                <DateInput
                  id="dateFrom"
                  value={filters.dateFrom || ''}
                  onChange={val => updateFilter('dateFrom', val || undefined)}
                />
              </div>
              <div>
                <label htmlFor="dateTo" className="block text-xs text-text-secondary mb-1.5">
                  {t('navigation:search.filters.to')}
                </label>
                <DateInput
                  id="dateTo"
                  value={filters.dateTo || ''}
                  onChange={val => updateFilter('dateTo', val || undefined)}
                />
              </div>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <SearchFilterPicker
              label={t('navigation:search.filters.accounts')}
              query={accounts}
              options={accountOptions}
              selected={filters.accountIds?.map(String)}
              onToggle={id => toggleArrayValue('accountIds', Number(id))}
            />
            <SearchFilterPicker
              label={t('navigation:search.filters.categories')}
              query={categories}
              options={categoryOptions}
              selected={filters.categoryIds?.map(String)}
              onToggle={id => toggleArrayValue('categoryIds', Number(id))}
            />
            <SearchFilterPicker
              label={t('navigation:search.filters.tags')}
              query={tags}
              options={(tags.data ?? []).map(({ tag }) => ({ value: tag, label: tag }))}
              selected={filters.tags}
              onToggle={tag => toggleArrayValue('tags', tag)}
            />
          </div>

          {/* Transaction-specific filters */}
          <div className="space-y-4">
            <label className="block text-sm font-medium text-text-primary">
              {t('navigation:search.filters.transactionFilters')}
            </label>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Transaction Type */}
              <div>
                <label
                  htmlFor="transactionType"
                  className="block text-xs text-text-secondary mb-1.5"
                >
                  {t('navigation:search.filters.type')}
                </label>
                <select
                  id="transactionType"
                  value={filters.transactionType || ''}
                  onChange={e =>
                    updateFilter(
                      'transactionType',
                      (e.target.value || undefined) as TransactionType | undefined
                    )
                  }
                  className="w-full h-10 px-3 pr-8 rounded-lg bg-background border border-border text-text-primary text-sm placeholder:text-text-muted hover:border-border/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 transition-colors duration-150"
                >
                  <option value="">{t('navigation:search.filters.allTypes')}</option>
                  {transactionTypeValues.map(value => (
                    <option key={value} value={value}>
                      {t(`transactions:form.types.${value}`, value)}
                    </option>
                  ))}
                </select>
              </div>

              {/* Reconciled Status */}
              <div>
                <label htmlFor="isReconciled" className="block text-xs text-text-secondary mb-1.5">
                  {t('navigation:search.filters.reconciledStatus')}
                </label>
                <select
                  id="isReconciled"
                  value={
                    filters.isReconciled === undefined
                      ? ''
                      : filters.isReconciled
                        ? 'true'
                        : 'false'
                  }
                  onChange={e => {
                    const value = e.target.value;
                    updateFilter('isReconciled', value === '' ? undefined : value === 'true');
                  }}
                  className="w-full h-10 px-3 rounded-lg bg-background border border-border text-text-primary text-sm placeholder:text-text-muted hover:border-border/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 transition-colors duration-150"
                >
                  <option value="">{t('navigation:search.filters.all')}</option>
                  <option value="true">{t('navigation:search.filters.reconciled')}</option>
                  <option value="false">{t('navigation:search.filters.notReconciled')}</option>
                </select>
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-border">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={clearFilters}
                disabled={activeFilterCount === 0}
                className="w-fit gap-1.5"
              >
                <X className="h-3.5 w-3.5" />
                {t('common:buttons.clearFilters', 'Clear All Filters')}
              </Button>
              {onSaveSearch && activeFilterCount > 0 && (
                <HelpTooltip text={t('common:buttons.saveSearchHint')}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={onSaveSearch}
                    disabled={isLoading}
                    className="gap-1.5"
                  >
                    <Save className="size-4" aria-hidden="true" />
                    {t('common:buttons.saveSearch')}
                  </Button>
                </HelpTooltip>
              )}
            </div>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => onApply()}
              disabled={isLoading}
            >
              {isLoading
                ? t('common:status.searching', 'Searching...')
                : t('common:buttons.applyFilters', 'Apply Filters')}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

interface SearchFilterPickerProps {
  label: string;
  options: SearchOption[];
  selected?: string[];
  onToggle: (value: string) => void;
  query: { isLoading: boolean; isError: boolean; isFetching: boolean; refetch: () => void };
}

function SearchFilterPicker({
  label,
  options,
  selected = [],
  onToggle,
  query,
}: SearchFilterPickerProps) {
  const { t } = useTranslation(['common', 'navigation']);
  return (
    <div className="min-w-0 space-y-2">
      <label className="block text-sm font-medium text-text-primary">
        <span className="mb-1.5 block">{label}</span>
        <SearchableSelect
          aria-label={label}
          options={options}
          selectedValues={selected}
          placeholder={
            selected.length
              ? t('common:bulk.selected', { count: selected.length })
              : t('navigation:search.filters.all')
          }
          onValueChange={onToggle}
          disabled={query.isLoading || query.isError}
        />
      </label>
      {query.isError && (
        <QueryError
          message={t('common:loadError')}
          onRetry={query.refetch}
          retrying={query.isFetching}
        />
      )}
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {selected.map(value => {
            const name = options.find(option => option.value === value)?.label ?? value;
            return (
              <button
                key={value}
                type="button"
                className="inline-flex max-w-full items-center gap-1 rounded-md border border-primary/40 bg-primary/10 px-2 py-1 text-left text-sm text-text-primary hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-primary"
                aria-label={t('common:formLayout.removeFilter', { name })}
                onClick={() => onToggle(value)}
              >
                <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
                <X className="size-4 shrink-0" aria-hidden />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
