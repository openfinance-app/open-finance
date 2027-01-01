import { useFilterDraft } from '@/hooks/useFilterDraft';
import { useToday } from '@/hooks/useReportingCalendar';
import { FilterChoice } from '@/components/ui/FilterChoice';
import { FilterPanel } from '@/components/ui/FilterPanel';
import { TransactionScope } from '@/components/transactions/TransactionScope';
import { getTransactionFilterCounts } from '@/utils/filter-utils';
import { categoryFilters } from '@/utils/transaction-categories';
import { useState } from 'react';
/**
 * TransactionFilters Component
 * Task 3.2.16: Create TransactionFilters component
 * Task 12.3.6: Add tag filtering to TransactionsPage
 *
 * Filter controls for transactions (date range, account, category, type, tags, payee)
 */
import { Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui';
import { DateInput } from '@/components/ui/DateInput';
import { AmountFilterControls } from '@/components/ui/AmountFilterControls';
import { RegexToggle } from '@/components/ui/RegexToggle';
import { PayeeSelector } from '@/components/ui/PayeeSelector';
import { CategorySelect } from '@/components/ui/CategorySelect';
import { AccountSelector } from '@/components/ui/AccountSelector';
import { useTransactionTags } from '@/hooks/useTransactionTags';
import type { TransactionFilters as Filters, TransactionType } from '@/types/transaction';
import { getStartOfMonth, getStartOfYear } from '@/utils/date';
import { periodToDateRange } from '@/utils/navigation';

interface TransactionFiltersProps {
  filters: Filters;
  onFiltersChange: (filters: Filters) => void;
}

export function TransactionFilters({
  filters: applied,
  onFiltersChange: onApply,
}: TransactionFiltersProps) {
  const { filters, apply: onFiltersChange, textField } = useFilterDraft(applied, onApply);
  const today = useToday();
  const { t } = useTranslation('transactions');
  const [showAllTags, setShowAllTags] = useState(false);

  const transactionTypes: { value: TransactionType; label: string }[] = [
    { value: 'INCOME', label: t('form.types.INCOME') },
    { value: 'EXPENSE', label: t('form.types.EXPENSE') },
    { value: 'TRANSFER', label: t('form.types.TRANSFER') },
  ];

  const datePresets = [
    { label: t('filterKeys.today'), getValue: () => ({ from: today, to: today }) },
    {
      label: t('filterKeys.last7Days'),
      getValue: () => periodToDateRange(7, today),
    },
    {
      label: t('filterKeys.last30Days'),
      getValue: () => periodToDateRange(30, today),
    },
    {
      label: t('filterKeys.thisMonth'),
      getValue: () => ({ from: getStartOfMonth(today), to: today }),
    },
    {
      label: t('filterKeys.thisYear'),
      getValue: () => ({ from: getStartOfYear(today), to: today }),
    },
  ];

  const sortOptions = [
    { value: 'date,desc', label: t('filterKeys.sort.dateNewest') },
    { value: 'date,asc', label: t('filterKeys.sort.dateOldest') },
    { value: 'amount,desc', label: t('filterKeys.sort.amountHigh') },
    { value: 'amount,asc', label: t('filterKeys.sort.amountLow') },
  ];

  // Fetch all tags with counts for the tag filter
  const { data: allTags = [] } = useTransactionTags();

  const handleChange = (key: keyof Filters, value: string | number | boolean | undefined) => {
    onFiltersChange({
      ...filters,
      [key]: value === '' ? undefined : value,
    });
  };

  const handleDatePreset = (getValue: () => { from: string; to: string }) => {
    const { from, to } = getValue();
    onFiltersChange({
      ...filters,
      dateFrom: from,
      dateTo: to,
    });
  };

  const clearFilters = () => {
    onFiltersChange({});
  };

  const checkbox = (key: 'bankSynced' | 'bankReviewPending' | 'aiReviewPending' | 'hasSplits') => (
    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-balance">
      <input
        type="checkbox"
        checked={!!filters[key]}
        onChange={event => handleChange(key, event.target.checked || undefined)}
      />
      {t(`filterKeys.${key}`)}
    </label>
  );

  const { activeCount, additionalCount } = getTransactionFilterCounts(filters);
  const namedCategories = filters.categoryIds ?? (filters.categoryId ? [filters.categoryId] : []);
  const selectedCategories = filters.noCategory ? [...namedCategories, null] : namedCategories;

  return (
    <FilterPanel
      onClear={clearFilters}
      activeFilters={<TransactionScope filters={filters} onChange={onFiltersChange} />}
      activeCount={activeCount}
      additionalCount={additionalCount}
      additionalDescription={t('common:formLayout.transactionFiltersHint')}
      additional={
        <>
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 text-sm text-text-primary @4xl/workspace:flex-nowrap @min-[64rem]/workspace:gap-x-6">
            <fieldset className="flex min-w-0 flex-wrap items-center gap-x-[inherit] @4xl/workspace:flex-nowrap">
              <legend className="sr-only">{t('list.badges.bankSynced')}</legend>
              {checkbox('bankSynced')}
              {checkbox('bankReviewPending')}
            </fieldset>
            {checkbox('aiReviewPending')}
            {checkbox('hasSplits')}
          </div>
          {/* Payee filter - using PayeeSelector */}
          <div>
            <label
              htmlFor="filter-payee"
              className="block text-sm font-medium text-text-primary mb-1.5"
            >
              {t('form.payee')}
            </label>
            <PayeeSelector
              id="filter-payee"
              value={filters.payee}
              onValueChange={val => handleChange('payee', val)}
              placeholder={t('filterKeys.allPayees')}
              noneLabel={t('filterKeys.allPayees')}
              allowNone={true}
              allowNewPayee={false}
            />
          </div>
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-text-primary">
              {t('common:formLayout.amount')}
            </h3>{' '}
            <AmountFilterControls
              min={filters.minAmount}
              max={filters.maxAmount}
              exact={filters.exactAmount}
              amountCurrencyMode={filters.amountCurrencyMode}
              minLabel={t('filterKeys.minAmount')}
              maxLabel={t('filterKeys.maxAmount')}
              testIdSuffix="amount"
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
          </div>
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-text-primary">
              {t('common:formLayout.dateRange')}
            </h3>{' '}
            {/* Custom date range */}
            <div className="grid grid-cols-1 @lg/workspace:grid-cols-2 gap-4">
              <div>
                <label htmlFor="dateFrom" className="block text-xs text-text-secondary mb-1">
                  {t('filterKeys.from')}
                </label>
                <DateInput
                  id="dateFrom"
                  value={filters.dateFrom || ''}
                  onChange={val => handleChange('dateFrom', val || undefined)}
                />
              </div>
              <div>
                <label htmlFor="dateTo" className="block text-xs text-text-secondary mb-1">
                  {t('filterKeys.to')}
                </label>
                <DateInput
                  id="dateTo"
                  value={filters.dateTo || ''}
                  onChange={val => handleChange('dateTo', val || undefined)}
                />
              </div>
            </div>
          </div>{' '}
          {/* Tag Filter */}
          {allTags.length > 0 && (
            <div>
              <label className="block text-sm font-medium text-text-primary mb-2">
                {t('filterKeys.filterByTag')}
              </label>
              <div className="flex flex-wrap gap-2">
                {allTags.slice(0, showAllTags ? undefined : 8).map(tagInfo => (
                  <FilterChoice
                    key={tagInfo.tag}
                    selected={filters.tag === tagInfo.tag}
                    onClick={() =>
                      handleChange('tag', filters.tag === tagInfo.tag ? undefined : tagInfo.tag)
                    }
                  >
                    {tagInfo.tag} ({tagInfo.count})
                  </FilterChoice>
                ))}
                {allTags.length > 8 && (
                  <button
                    type="button"
                    onClick={() => setShowAllTags(value => !value)}
                    className="text-link min-h-9 px-2 text-xs"
                  >
                    {t(showAllTags ? 'common:formLayout.fewerTags' : 'common:formLayout.moreTags')}
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-4 @lg/workspace:grid-cols-2 @4xl/workspace:grid-cols-4 @min-[68rem]/workspace:grid-cols-6">
          {' '}
          {/* Search keyword */}
          <div className="col-span-full @min-[68rem]/workspace:col-span-2">
            <label htmlFor="keyword" className="block text-sm font-medium text-text-primary mb-1.5">
              {t('filterKeys.search')}
            </label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-text-tertiary" />
              <Input
                id="keyword"
                type="text"
                placeholder={t('filterKeys.searchPlaceholder')}
                {...textField('keyword')}
                className="h-11 pl-10 pr-10 md:h-10"
              />
              <RegexToggle
                enabled={!!filters.keywordRegex}
                onChange={val => handleChange('keywordRegex', val || undefined)}
                className="absolute right-2 top-1/2 -translate-y-1/2"
              />
            </div>
          </div>{' '}
          {/* Account filter - using AccountSelector */}
          <div>
            <label
              htmlFor="filter-account"
              className="block text-sm font-medium text-text-primary mb-1.5"
            >
              {t('form.account')}
            </label>
            <AccountSelector
              id="filter-account"
              value={filters.accountId}
              onValueChange={val => handleChange('accountId', val)}
              placeholder={t('filterKeys.allAccounts')}
              noneLabel={t('filterKeys.allAccounts')}
              allowNone={true}
            />
          </div>
          {/* Type filter */}
          <div>
            <label htmlFor="type" className="block text-sm font-medium text-text-primary mb-1.5">
              {t('form.type')}
            </label>
            <select
              id="type"
              value={filters.type || ''}
              onChange={e => handleChange('type', e.target.value || undefined)}
              className="w-full h-11 md:h-10 px-3 pr-8 rounded-lg bg-background border border-border text-text-primary text-sm placeholder:text-text-muted hover:border-border/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 transition-colors duration-150"
            >
              <option value="">{t('filterKeys.allTypes')}</option>
              {transactionTypes.map(type => (
                <option key={type.value} value={type.value}>
                  {type.label}
                </option>
              ))}
            </select>
          </div>
          {/* Category filter - using CategorySelect */}
          <div>
            <label
              htmlFor="filter-category"
              className="block text-sm font-medium text-text-primary mb-1.5"
            >
              {t('form.category')}
            </label>
            <CategorySelect
              id="filter-category"
              multiple
              value={selectedCategories}
              onValueChange={values =>
                onFiltersChange({
                  ...filters,
                  ...categoryFilters(values, filters.includeSubcategories),
                })
              }
              placeholder={t('filterKeys.allCategories')}
              noneLabel={t('filterKeys.allCategories')}
            />
          </div>
          {/* Sort selector */}
          <div>
            <label htmlFor="sort" className="block text-sm font-medium text-text-primary mb-1.5">
              {t('filterKeys.sortBy')}
            </label>
            <select
              id="sort"
              data-testid="filter-sort"
              value={filters.sort || 'date,desc'}
              onChange={e => handleChange('sort', e.target.value || undefined)}
              className="w-full h-11 md:h-10 px-3 pr-8 rounded-lg bg-background border border-border text-text-primary text-sm placeholder:text-text-muted hover:border-border/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 transition-colors duration-150"
            >
              {sortOptions.map(option => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 @min-[68rem]/workspace:grid @min-[68rem]/workspace:grid-cols-6">
          <div className="flex flex-wrap gap-x-2 gap-y-1 @min-[68rem]/workspace:col-span-4">
            {datePresets.map(preset => (
              <FilterChoice
                key={preset.label}
                selected={
                  filters.dateFrom === preset.getValue().from &&
                  filters.dateTo === preset.getValue().to
                }
                onClick={() => handleDatePreset(preset.getValue)}
              >
                {preset.label}
              </FilterChoice>
            ))}
          </div>
          {namedCategories.length > 0 && (
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-text-secondary md:min-h-8 @min-[68rem]/workspace:col-span-2">
              <input
                type="checkbox"
                checked={!!filters.includeSubcategories}
                onChange={event =>
                  handleChange('includeSubcategories', event.target.checked || undefined)
                }
              />
              {t('filterKeys.includeSubcategories')}
            </label>
          )}
        </div>
      </div>
    </FilterPanel>
  );
}
