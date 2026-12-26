import { FilterPanel } from '@/components/ui/FilterPanel';
import { useFilterDraft } from '@/hooks/useFilterDraft';
import { listQueries } from '@/utils/query-group';
import { QueryError } from '@/components/ui/QueryError';
import { CreationOption } from '@/components/assets/CreationOption';
import { countActiveFilters } from '@/utils/filter-utils';
import { FilterToggle } from '@/components/ui/FilterToggle';
import { decimalValue, ExactDecimal } from '@/utils/exact-decimal';
import { useProperty } from '@/hooks/useRealEstate';
import { useViewState } from '@/hooks/useViewState';
import { useAsset } from '@/hooks/useAssets';
import { BulkSelection, BulkToolbar } from '@/components/bulk/BulkSelection';
/**
 * RealEstatePage Component
 * Task 9.1.8: Create RealEstatePage component
 *
 * Main page for managing real estate properties and physical assets with filters and pagination
 */
import { useState, useEffect } from 'react';
import { isAxiosError } from 'axios';
import { useTranslation } from 'react-i18next';
import {
  Plus,
  Building2,
  Calculator,
  ChevronLeft,
  Search,
  AlertTriangle,
  Home,
} from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router';
import { ROUTES } from '@/constants/routes';
import { DEFAULT_PAGE_SIZE } from '@/constants/pagination';
import { Button } from '@/components/ui/Button';
import { FormDialog, FormDismissButton } from '@/components/ui/FormDialog';
import { DialogContent, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { Pagination } from '@/components/ui/Pagination';
import { PageHeader } from '@/components/layout/PageHeader';
import { EmptyState } from '@/components/layout/EmptyState';
import { LoadingSkeleton } from '@/components/LoadingComponents';
import { Card } from '@/components/ui/Card';
import { PropertyCard } from '@/components/real-estate/PropertyCard';
import { RealEstateForm } from '@/components/real-estate/RealEstateForm';
import { BuyPropertyWizard } from '@/components/real-estate/BuyPropertyWizard';
import { ConvertPropertyWizard } from '@/components/real-estate/ConvertPropertyWizard';
import { PropertyDetailView } from '@/components/real-estate/PropertyDetailView';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import {
  usePropertyTotals,
  usePropertiesSearch,
  useCreateProperty,
  useUpdateProperty,
} from '@/hooks/useRealEstate';
import { usePropertyConversionEnabled } from '@/hooks/usePropertyConversion';
import { useAccounts } from '@/hooks/useAccounts';
import { CurrencySelector } from '@/components/ui/CurrencySelector';
import { AmountFilterControls } from '@/components/ui/AmountFilterControls';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { RegexToggle } from '@/components/ui/RegexToggle';
import { useAuthContext } from '@/context/AuthContext';
import { useSecondaryConversion } from '@/hooks/useSecondaryConversion';
import type {
  RealEstateProperty,
  PropertySearchFilters,
  RealEstatePropertyRequest,
} from '@/types/realEstate';
import { PropertyType as PropertyTypeEnum } from '@/types/realEstate';

function countPropertyFilters(searchFilters: PropertySearchFilters) {
  return countActiveFilters([
    searchFilters.keyword,
    searchFilters.keywordRegex,
    searchFilters.propertyType,
    searchFilters.currency,
    searchFilters.isActive !== true,
    searchFilters.hasMortgage !== undefined,
    searchFilters.purchaseDateFrom,
    searchFilters.purchaseDateTo,
    searchFilters.valueMin,
    searchFilters.valueMax,
    searchFilters.valueExact,
    searchFilters.amountCurrencyMode === 'NATIVE',
    searchFilters.priceMin,
    searchFilters.priceMax,
    searchFilters.rentalIncomeMin,
  ]);
}

export default function RealEstatePage() {
  const { t } = useTranslation('realEstate');
  const conversionEnabled = usePropertyConversionEnabled();
  useDocumentTitle(t('title'));
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const highlightId = searchParams.get('highlight')
    ? parseInt(searchParams.get('highlight')!)
    : null;
  const assetId = Number(searchParams.get('asset')) || null;
  const assetQuery = useAsset(assetId);
  const linkedAsset = assetQuery.data;
  const { baseCurrency } = useAuthContext();
  const {
    convert: convertNumber,
    convertExact: convert = convertNumber,
    secondaryCurrency: secCurrency,
    secondaryExchangeRate,
  } = useSecondaryConversion(baseCurrency);

  const [isFormOpen, setIsFormOpen] = useState(searchParams.get('create') === '1');
  const [creationMode, setCreationMode] = useState<'PURCHASE' | 'GIFT' | 'PLANNED' | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [purchasePlan, setPurchasePlan] = useState<RealEstateProperty>();
  const [isBuyWizardOpen, setIsBuyWizardOpen] = useState(false);
  const [conversionAssetId, setConversionAssetId] = useState<number>();
  const [isConversionOpen, setIsConversionOpen] = useState(false);
  const [editingProperty, setEditingProperty] = useState<RealEstateProperty | null>(null);
  const [viewingPropertyId, setViewingPropertyId] = useViewState<number | null>(
    'viewingPropertyId',
    null
  );
  const purchasing = searchParams.get('purchase') === '1';
  const purchaseQuery = useProperty(
    purchasing ? (highlightId ?? linkedAsset?.realEstateId ?? 0) : 0
  );
  const purchaseProperty = purchaseQuery.data;
  const [showFilters, setShowFilters] = useViewState('showFilters', false);

  // Search filters state
  const [searchFilters, setSearchFilters] = useViewState<PropertySearchFilters>('searchFilters', {
    page: 0,
    size: DEFAULT_PAGE_SIZE,
    sort: 'name,asc',
    isActive: true,
  });

  const { filters: draft, apply, textField } = useFilterDraft(searchFilters, setSearchFilters);
  const hasActiveFilters = countPropertyFilters(searchFilters) > 0;
  const activeCount =
    countPropertyFilters(draft) + (draft.sort && draft.sort !== 'name,asc' ? 1 : 0);

  // Build filters for API call
  const apiFilters: PropertySearchFilters = {
    ...searchFilters,
  };

  const listQuery = usePropertiesSearch(apiFilters);
  const { data: propertiesPage, isLoading, error } = listQuery;
  const totalsQuery = usePropertyTotals({ isActive: true });
  const matchingQuery = usePropertyTotals(apiFilters, hasActiveFilters);
  const accountQuery = useAccounts('active', isBuyWizardOpen);

  // A bulk deletion can remove the last page entirely. Return to the nearest valid page.
  if (
    propertiesPage &&
    (searchFilters.page ?? 0) > 0 &&
    propertiesPage.number === searchFilters.page &&
    propertiesPage.totalPages <= searchFilters.page
  ) {
    setSearchFilters(current => ({ ...current, page: Math.max(0, propertiesPage.totalPages - 1) }));
  }

  const summary = totalsQuery.data;
  const filteredSummary = hasActiveFilters ? matchingQuery.data : summary;
  const reads = listQueries(listQuery, totalsQuery, hasActiveFilters && matchingQuery);
  const properties = propertiesPage?.content ?? [];

  useEffect(() => {
    if (!conversionEnabled || !searchParams.has('convert')) return;
    const id = Number(searchParams.get('convert'));
    setConversionAssetId(Number.isSafeInteger(id) && id > 0 ? id : undefined);
    setIsConversionOpen(true);
    setViewingPropertyId(null);
    const next = new URLSearchParams(searchParams);
    next.delete('convert');
    setSearchParams(next, { replace: true });
  }, [conversionEnabled, searchParams, setSearchParams, setViewingPropertyId]);

  useEffect(() => {
    const propertyId =
      highlightId ||
      linkedAsset?.realEstateId ||
      propertiesPage?.content.find(item => assetId != null && item.assetId === assetId)?.id;
    if (propertyId && Number.isSafeInteger(propertyId) && propertyId > 0) {
      if (searchParams.get('purchase') === '1') {
        if (!purchaseProperty || purchaseProperty.id !== propertyId) return;
        if (purchaseProperty.acquisitionType === 'PLANNED') {
          setPurchasePlan(purchaseProperty);
          setIsBuyWizardOpen(true);
          setViewingPropertyId(null);
        } else setViewingPropertyId(propertyId);
      } else setViewingPropertyId(propertyId);
      const next = new URLSearchParams(searchParams);
      next.delete('highlight');
      next.delete('asset');
      next.delete('purchase');
      setSearchParams(next, { replace: true });
    }
  }, [
    highlightId,
    assetId,
    propertiesPage,
    linkedAsset,
    purchaseProperty,
    searchParams,
    setSearchParams,
    setViewingPropertyId,
  ]);
  useEffect(() => {
    if (searchParams.get('create') !== '1') return;
    setIsFormOpen(true);
    const next = new URLSearchParams(searchParams);
    next.delete('create');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const handleFiltersChange = (
    key: keyof PropertySearchFilters,
    value: string | number | boolean | undefined
  ) => {
    apply({ ...draft, [key]: value === '' ? undefined : value, page: 0 });
  };

  const clearFilters = () => {
    apply({
      page: 0,
      size: searchFilters.size || DEFAULT_PAGE_SIZE,
      sort: 'name,asc',
      isActive: true,
    });
  };

  const handlePageChange = (page: number) => {
    setSearchFilters(prev => ({ ...prev, page }));
  };

  const handlePageSizeChange = (size: number) => {
    setSearchFilters(prev => ({ ...prev, page: 0, size }));
  };

  const handleCreate = () => {
    setEditingProperty(null);
    setCreationMode(null);
    setSaveError(null);
    setIsFormOpen(true);
  };

  const handleEdit = (property: RealEstateProperty) => {
    setSaveError(null);
    setEditingProperty(property);
    setViewingPropertyId(null);
    setIsFormOpen(true);
  };

  const handleView = (propertyId: number) => {
    setViewingPropertyId(propertyId);
  };

  const createMutation = useCreateProperty();
  const updateMutation = useUpdateProperty();

  const handleFormSubmit = async (data: RealEstatePropertyRequest) => {
    setSaveError(null);
    try {
      if (editingProperty) {
        await updateMutation.mutateAsync({ id: editingProperty.id, data });
      } else {
        const created = await createMutation.mutateAsync(data);
        setViewingPropertyId(created.id);
      }
      handleFormClose();
    } catch (error) {
      setSaveError(
        isAxiosError<{ message?: string }>(error) && error.response?.data?.message
          ? error.response.data.message
          : t('saveError')
      );
    }
  };

  const handleFormClose = () => {
    setIsFormOpen(false);
    setEditingProperty(null);
  };

  const sortOptions = [
    { value: 'name,asc', label: t('sort.nameAsc') },
    { value: 'name,desc', label: t('sort.nameDesc') },
    { value: 'currentValue,desc', label: t('sort.valueDesc') },
    { value: 'currentValue,asc', label: t('sort.valueAsc') },
    { value: 'purchaseDate,desc', label: t('sort.newest') },
    { value: 'purchaseDate,asc', label: t('sort.oldest') },
  ];

  return (
    <BulkSelection
      resource="real-estate"
      items={properties.map(item => ({ id: item.id, label: item.name }))}
      scopeKey={JSON.stringify(apiFilters)}
      className="@min-[60rem]/workspace:p-8"
    >
      {/* Header */}
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <>
            <FilterToggle
              label={t('filters.label')}
              expanded={showFilters}
              active={activeCount > 0}
              panelId="real-estate-filters"
              onToggle={() => setShowFilters(!showFilters)}
            />
            <Button variant="outline" onClick={() => navigate(ROUTES.REAL_ESTATE_TOOLS)}>
              <Calculator className="h-4 w-4 mr-2" />
              {t('tools')}
            </Button>
            {conversionEnabled && (
              <Button
                variant="outline"
                onClick={() => {
                  setConversionAssetId(undefined);
                  setIsConversionOpen(true);
                }}
              >
                {t('conversion.action')}
              </Button>
            )}
            <Button variant="primary" onClick={handleCreate}>
              <Plus className="h-4 w-4 mr-2" />
              {t('addProperty')}
            </Button>
          </>
        }
      />

      {/* Advanced Filters Panel */}
      {showFilters && (
        <div id="real-estate-filters" className="mb-6">
          <FilterPanel activeCount={activeCount} onClear={clearFilters}>
            <div className="grid grid-cols-1 @lg/workspace:grid-cols-2 @4xl/workspace:grid-cols-4 gap-4">
              {/* Keyword Search */}
              <div>
                <label
                  htmlFor="keyword"
                  className="block text-sm font-medium text-text-primary mb-1.5"
                >
                  {t('filters.search')}
                </label>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-text-tertiary" />
                  <input
                    id="keyword"
                    type="text"
                    placeholder={t('filters.searchPlaceholder')}
                    {...textField('keyword')}
                    className="w-full h-10 pl-10 pr-10 rounded-lg bg-background border border-border text-text-primary focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent"
                  />
                  <RegexToggle
                    enabled={!!draft.keywordRegex}
                    onChange={val => handleFiltersChange('keywordRegex', val || undefined)}
                    className="absolute right-2 top-1/2 -translate-y-1/2"
                  />
                </div>
              </div>

              {/* Currency Filter */}
              <div>
                <label
                  htmlFor="currency"
                  className="block text-sm font-medium text-text-primary mb-1.5"
                >
                  {t('filters.currency')}
                </label>
                <CurrencySelector
                  id="currency"
                  value={draft.currency}
                  onValueChange={val => handleFiltersChange('currency', val)}
                  allowNone
                  className="w-full h-10"
                />
              </div>

              {/* Property Type Filter */}
              <div>
                <label
                  htmlFor="propertyType"
                  className="block text-sm font-medium text-text-primary mb-1.5"
                >
                  {t('filters.propertyType')}
                </label>
                <select
                  id="propertyType"
                  value={draft.propertyType || ''}
                  onChange={e => handleFiltersChange('propertyType', e.target.value || undefined)}
                  className="w-full h-10 px-3 pr-8 rounded-lg bg-background border border-border text-text-primary text-sm placeholder:text-text-muted hover:border-border/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 transition-colors duration-150"
                >
                  <option value="">{t('filters.allTypes')}</option>
                  <option value={PropertyTypeEnum.RESIDENTIAL}>{t('filters.residential')}</option>
                  <option value={PropertyTypeEnum.COMMERCIAL}>{t('filters.commercial')}</option>
                  <option value={PropertyTypeEnum.LAND}>{t('filters.land')}</option>
                  <option value={PropertyTypeEnum.MIXED_USE}>{t('filters.mixedUse')}</option>
                  <option value={PropertyTypeEnum.INDUSTRIAL}>{t('filters.industrial')}</option>
                  <option value={PropertyTypeEnum.OTHER}>{t('filters.other')}</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="propertyStatus"
                  className="block text-sm font-medium text-text-primary mb-1.5"
                >
                  {t('filters.status')}
                </label>
                <select
                  id="propertyStatus"
                  value={
                    draft.isActive === undefined ? 'all' : draft.isActive ? 'active' : 'inactive'
                  }
                  onChange={e =>
                    handleFiltersChange(
                      'isActive',
                      e.target.value === 'all' ? undefined : e.target.value === 'active'
                    )
                  }
                  className="w-full h-10 px-3 pr-8 rounded-lg bg-background border border-border text-text-primary text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <option value="active">{t('filters.active')}</option>
                  <option value="inactive">{t('filters.inactive')}</option>
                  <option value="all">{t('filters.allStatuses')}</option>
                </select>
              </div>

              <AmountFilterControls
                min={draft.valueMin}
                max={draft.valueMax}
                exact={draft.valueExact}
                amountCurrencyMode={draft.amountCurrencyMode}
                minLabel={t('filters.minValue')}
                maxLabel={t('filters.maxValue')}
                testIdSuffix="value"
                onChange={value =>
                  apply({
                    ...draft,
                    valueMin: value.min,
                    valueMax: value.max,
                    valueExact: value.exact,
                    amountCurrencyMode: value.amountCurrencyMode,
                    page: 0,
                  })
                }
              />

              {/* Sort */}
              <div>
                <label
                  htmlFor="sort"
                  className="block text-sm font-medium text-text-primary mb-1.5"
                >
                  {t('filters.sortBy')}
                </label>
                <select
                  id="sort"
                  value={draft.sort || 'name,asc'}
                  onChange={e => handleFiltersChange('sort', e.target.value)}
                  className="w-full h-10 px-3 pr-8 rounded-lg bg-background border border-border text-text-primary text-sm placeholder:text-text-muted hover:border-border/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 transition-colors duration-150"
                >
                  {sortOptions.map(option => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </FilterPanel>
        </div>
      )}

      {/* Summary Cards */}
      {!error && reads.totalsFailed && (
        <QueryError
          message={t('common:totalsUnavailable')}
          onRetry={reads.retry}
          retrying={reads.retrying}
        />
      )}
      {assetId && (assetQuery.error || (linkedAsset && !linkedAsset.realEstateId)) && (
        <QueryError
          message={t('propertyDetail.loadError')}
          onRetry={assetQuery.refetch}
          retrying={assetQuery.isFetching}
        />
      )}
      {purchasing && purchaseQuery.error && (
        <QueryError
          message={t('propertyDetail.loadError')}
          onRetry={purchaseQuery.refetch}
          retrying={purchaseQuery.isFetching}
        />
      )}
      {reads.totalsReady && summary && filteredSummary && summary.count > 0 && (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-4 mb-6 [overflow-wrap:anywhere]">
          {/* Total Portfolio Value */}
          <Card className="p-4">
            <p className="text-sm text-text-secondary mb-1">{t('summary.totalPortfolioValue')}</p>
            <ConvertedAmount
              amount={decimalValue(summary, 'totalValue') ?? summary.totalValue}
              currency={summary.currency}
              className="text-2xl font-bold text-text-primary"
            />
            {hasActiveFilters && (
              <p className="text-xs text-text-tertiary mt-1">
                {t('filtered')}{' '}
                <ConvertedAmount
                  amount={decimalValue(filteredSummary, 'totalValue') ?? filteredSummary.totalValue}
                  currency={filteredSummary.currency}
                  isConverted={false}
                  secondaryAmount={convert(
                    decimalValue(filteredSummary, 'totalValue') ?? filteredSummary.totalValue
                  )}
                  secondaryCurrency={secCurrency}
                  secondaryExchangeRate={secondaryExchangeRate}
                  inline
                />
              </p>
            )}
          </Card>

          {/* Total Equity */}
          <Card className="p-4">
            <p className="text-sm text-text-secondary mb-1">{t('summary.totalEquity')}</p>
            <ConvertedAmount
              amount={decimalValue(summary, 'totalEquity') ?? summary.totalEquity}
              currency={summary.currency}
              className={
                new ExactDecimal(decimalValue(summary, 'totalEquity') ?? summary.totalEquity).lt(0)
                  ? 'text-2xl font-bold text-error'
                  : 'text-2xl font-bold text-success'
              }
            />
            {hasActiveFilters && (
              <p className="text-xs text-text-tertiary mt-1">
                {t('filtered')}{' '}
                <ConvertedAmount
                  amount={
                    decimalValue(filteredSummary, 'totalEquity') ?? filteredSummary.totalEquity
                  }
                  currency={filteredSummary.currency}
                  isConverted={false}
                  secondaryAmount={convert(
                    decimalValue(filteredSummary, 'totalEquity') ?? filteredSummary.totalEquity
                  )}
                  secondaryCurrency={secCurrency}
                  secondaryExchangeRate={secondaryExchangeRate}
                  inline
                />
              </p>
            )}
          </Card>

          {/* Total Mortgage Debt */}
          <Card className="p-4">
            <p className="text-sm text-text-secondary mb-1">{t('summary.totalMortgageDebt')}</p>
            <ConvertedAmount
              amount={decimalValue(summary, 'totalMortgageDebt') ?? summary.totalMortgageDebt}
              currency={summary.currency}
              className="text-2xl font-bold text-error"
            />
            {hasActiveFilters && (
              <p className="text-xs text-text-tertiary mt-1">
                {t('filtered')}{' '}
                <ConvertedAmount
                  amount={
                    decimalValue(filteredSummary, 'totalMortgageDebt') ??
                    filteredSummary.totalMortgageDebt
                  }
                  currency={filteredSummary.currency}
                  isConverted={false}
                  secondaryAmount={convert(
                    decimalValue(filteredSummary, 'totalMortgageDebt') ??
                      filteredSummary.totalMortgageDebt
                  )}
                  secondaryCurrency={secCurrency}
                  secondaryExchangeRate={secondaryExchangeRate}
                  inline
                />
              </p>
            )}
          </Card>

          {/* Total Rental Income */}
          <Card className="p-4">
            <p className="text-sm text-text-secondary mb-1">{t('summary.monthlyRentalIncome')}</p>
            <div className="flex flex-wrap items-baseline gap-1">
              <ConvertedAmount
                amount={decimalValue(summary, 'totalRentalIncome') ?? summary.totalRentalIncome}
                currency={summary.currency}
                className="text-2xl font-bold text-primary"
              />
              <span className="text-sm text-text-secondary">{t('purchaseSection.perMonth')}</span>
            </div>
            {hasActiveFilters && (
              <p className="text-xs text-text-tertiary mt-1">
                {t('filtered')}{' '}
                <ConvertedAmount
                  amount={
                    decimalValue(filteredSummary, 'totalRentalIncome') ??
                    filteredSummary.totalRentalIncome
                  }
                  currency={filteredSummary.currency}
                  isConverted={false}
                  secondaryAmount={convert(
                    decimalValue(filteredSummary, 'totalRentalIncome') ??
                      filteredSummary.totalRentalIncome
                  )}
                  secondaryCurrency={secCurrency}
                  secondaryExchangeRate={secondaryExchangeRate}
                  inline
                />
              </p>
            )}
          </Card>
        </div>
      )}

      {/* Currency conversion warning */}
      {reads.totalsReady && summary && summary.excludedCount > 0 && (
        <div className="flex items-start gap-2 mb-6 p-3 rounded-lg bg-warning/10 border border-warning/20 text-warning text-sm">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          <span>
            {t('conversionWarning.property', { count: summary.excludedCount })}{' '}
            {t('conversionWarning.message', {
              baseCurrency,
              verb:
                summary.excludedCount === 1
                  ? t('conversionWarning.verbSingular')
                  : t('conversionWarning.verbPlural'),
            })}
          </span>
        </div>
      )}

      {error && (
        <QueryError message={t('loadError')} onRetry={reads.retry} retrying={reads.retrying} />
      )}
      {/* Loading State */}
      {isLoading && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-6">
          {[...Array(6)].map((_, i) => (
            <LoadingSkeleton key={i} className="h-64" />
          ))}
        </div>
      )}

      {/* Empty State */}
      {!error && !isLoading && properties && properties.length === 0 && (
        <EmptyState
          icon={Building2}
          title={t('empty.noResults')}
          description={hasActiveFilters ? t('empty.noMatch') : t('empty.noProperties')}
          action={{
            label: t('addFirstProperty'),
            onClick: handleCreate,
          }}
        />
      )}

      <BulkToolbar />

      {/* Properties Grid */}
      {!error && !isLoading && properties && properties.length > 0 && (
        <>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-6 mb-6">
            {properties.map(property => (
              <PropertyCard
                key={property.id}
                property={property}
                onEdit={handleEdit}
                onView={handleView}
                isHighlighted={highlightId === property.id}
              />
            ))}
          </div>

          {/* Pagination */}
          {propertiesPage && propertiesPage.totalPages > 1 && (
            <Pagination
              currentPage={propertiesPage.number}
              totalPages={propertiesPage.totalPages}
              pageSize={propertiesPage.size}
              totalElements={propertiesPage.totalElements}
              onPageChange={handlePageChange}
              onPageSizeChange={handlePageSizeChange}
            />
          )}
        </>
      )}

      {/* Property Detail Modal */}
      {viewingPropertyId && (
        <PropertyDetailView
          key={viewingPropertyId}
          propertyId={viewingPropertyId}
          onEdit={handleEdit}
          onCompletePurchase={plan => {
            setPurchasePlan(plan);
            setViewingPropertyId(null);
            setIsBuyWizardOpen(true);
          }}
          onClose={() => setViewingPropertyId(null)}
        />
      )}

      {/* Create/Edit Dialog */}
      {conversionEnabled && isConversionOpen && (
        <ConvertPropertyWizard
          initialAssetId={conversionAssetId}
          onClose={() => setIsConversionOpen(false)}
          onConverted={id => {
            setIsConversionOpen(false);
            setViewingPropertyId(id);
          }}
        />
      )}
      <FormDialog
        open={isFormOpen}
        onOpenChange={open => {
          if (!open) handleFormClose();
        }}
      >
        <DialogContent className="sm:max-w-[700px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingProperty ? t('dialogs.editTitle') : t('dialogs.createTitle')}
            </DialogTitle>
          </DialogHeader>
          {!editingProperty && !creationMode ? (
            <div className="space-y-2">
              <p className="text-sm text-text-secondary">{t('createChoice.intro')}</p>
              {(
                [
                  { key: 'owned', icon: Building2, select: () => setCreationMode('PURCHASE') },
                  {
                    key: 'buy',
                    icon: Home,
                    select: () => {
                      setIsFormOpen(false);
                      setIsBuyWizardOpen(true);
                    },
                  },
                  { key: 'gift', icon: Home, select: () => setCreationMode('GIFT') },
                  { key: 'planned', icon: Calculator, select: () => setCreationMode('PLANNED') },
                ] as const
              ).map(({ key, icon: Icon, select }) => (
                <CreationOption
                  key={key}
                  icon={Icon}
                  label={t(`createChoice.${key}`)}
                  description={t(`createChoice.${key}Hint`)}
                  onSelect={select}
                />
              ))}
            </div>
          ) : (
            <>
              {!editingProperty && (
                <FormDismissButton
                  variant="secondary"
                  size="sm"
                  className="self-start"
                  disabled={createMutation.isPending || updateMutation.isPending}
                  onDismiss={() => {
                    setCreationMode(null);
                    setSaveError(null);
                  }}
                >
                  <ChevronLeft className="mr-2 h-4 w-4" aria-hidden="true" />
                  {t('createChoice.back')}
                </FormDismissButton>
              )}
              <RealEstateForm
                serverError={saveError}
                initialAcquisitionType={creationMode ?? undefined}
                property={editingProperty || undefined}
                onSubmit={handleFormSubmit}
                onCancel={handleFormClose}
                isLoading={createMutation.isPending || updateMutation.isPending}
              />
            </>
          )}
        </DialogContent>
      </FormDialog>

      {/* Buy Property Wizard (Task 9) */}
      <FormDialog
        open={isBuyWizardOpen}
        onOpenChange={open => {
          setIsBuyWizardOpen(open);
          if (!open) setPurchasePlan(undefined);
        }}
      >
        <DialogContent className="sm:max-w-[700px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t('wizard.buyProperty')}</DialogTitle>
          </DialogHeader>
          {accountQuery.error && (
            <QueryError
              message={t('accounts:loadError')}
              onRetry={accountQuery.refetch}
              retrying={accountQuery.isFetching}
            />
          )}
          <BuyPropertyWizard
            accounts={accountQuery.data ?? []}
            plan={purchasePlan}
            onClose={() => {
              setIsBuyWizardOpen(false);
              setPurchasePlan(undefined);
            }}
            onPurchased={setViewingPropertyId}
          />
        </DialogContent>
      </FormDialog>
    </BulkSelection>
  );
}
