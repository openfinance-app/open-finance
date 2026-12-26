import { Alert } from '@/components/ui/Alert';
import { listQueries } from '@/utils/query-group';
import { QueryError } from '@/components/ui/QueryError';
import { FilterChoice } from '@/components/ui/FilterChoice';
import { CreationOption } from '@/components/assets/CreationOption';
import { getAssetFilterCounts } from '@/utils/filter-utils';
import { FilterToggle } from '@/components/ui/FilterToggle';
import { decimalValue } from '@/utils/exact-decimal';
import { FormDialog } from '@/components/ui/FormDialog';
import { useViewState } from '@/hooks/useViewState';
import { OwnershipIntentChoice } from '@/components/assets/OwnershipIntentChoice';
import { AssetPurchaseFlow } from '@/components/assets/AssetPurchaseFlow';
import { BulkSelection, BulkToolbar } from '@/components/bulk/BulkSelection';
/**
 * AssetsPage Component
 * Task 5.2.7: Create AssetsPage component
 *
 * Main page for managing user investment assets with filters and pagination
 */
import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { isAxiosError } from 'axios';
import {
  Boxes,
  Building2,
  ChevronLeft,
  Plus,
  DollarSign,
  PieChart,
  TrendingUp,
  TrendingDown,
  RefreshCw,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { Pagination } from '@/components/ui/Pagination';
import { PageHeader } from '@/components/layout/PageHeader';
import { EmptyState } from '@/components/layout/EmptyState';
import { LoadingSkeleton } from '@/components/LoadingComponents';

import { AssetForm } from '@/components/assets/AssetForm';
import { AssetList } from '@/components/assets/AssetList';
import { AssetDetailModal } from '@/components/assets/AssetDetailModal';
import { AssetFilters } from '@/components/assets/AssetFilters';
import { BatchUpdateIndicator } from '@/components/assets/LastUpdatedIndicator';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { PrivateAmount } from '@/components/ui/PrivateAmount';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { useSecondaryConversion } from '@/hooks/useSecondaryConversion';
import { useAuthContext } from '@/context/AuthContext';
import {
  useAssetsSearch,
  useAssetTotals,
  useAsset,
  useCreateAsset,
  useUpdateAsset,
  useDeleteAsset,
} from '@/hooks/useAssets';
import { useUpdateAllAssetPrices } from '@/hooks/useMarketData';
import { formatPercentage, getGainLossColor } from '@/utils/portfolio';
import type { Asset, AssetRequest, AssetType, AssetFilters as Filters } from '@/types/asset';
import { DEFAULT_PAGE_SIZE } from '@/constants/pagination';

const ASSET_TYPE_VALUES = [
  'STOCK',
  'ETF',
  'CRYPTO',
  'BOND',
  'MUTUAL_FUND',
  'REAL_ESTATE',
  'COMMODITY',
  'VEHICLE',
  'JEWELRY',
  'COLLECTIBLE',
  'ELECTRONICS',
  'FURNITURE',
  'OTHER',
] as const;

export default function AssetsPage() {
  const { t } = useTranslation('assets');
  const navigate = useNavigate();
  useDocumentTitle(t('title'));
  const [searchParams, setSearchParams] = useSearchParams();
  const highlightId = searchParams.get('highlight')
    ? parseInt(searchParams.get('highlight')!)
    : null;

  // Deep-link support: seed currency/type/symbol filters from URL params (validated)
  const currencyParam = searchParams.get('currency');
  const typeParam = searchParams.get('type');
  const groupParam = searchParams.get('group');
  const symbolParam = searchParams.get('symbol');
  const validType =
    typeParam && (ASSET_TYPE_VALUES as readonly string[]).includes(typeParam)
      ? (typeParam as Filters['type'])
      : undefined;
  const validCurrency =
    currencyParam && /^[A-Za-z]{3,4}$/.test(currencyParam)
      ? currencyParam.toUpperCase()
      : undefined;
  const validSymbol =
    symbolParam && /^[A-Za-z0-9.-]{1,20}$/.test(symbolParam)
      ? symbolParam.toUpperCase()
      : undefined;

  const { baseCurrency } = useAuthContext();

  const [filters, setFilters] = useViewState<Filters>(
    'filters',
    {
      page: 0,
      size: DEFAULT_PAGE_SIZE,
      sort: 'name,asc',
      ownershipStatus: 'OWNED',
      currency: validCurrency,
      type: validType,
      group: groupParam === 'PHYSICAL' || groupParam === 'FINANCIAL' ? groupParam : undefined,
      symbol: validSymbol,
    },
    Boolean(validCurrency || validType || validSymbol || groupParam)
  );
  const [showFilters, setShowFilters] = useViewState(
    'showFilters',
    Boolean(validCurrency || validType || validSymbol)
  );
  const [buying, setBuying] = useState(false);
  const [purchasePlan, setPurchasePlan] = useState<Asset>();
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [creationIntent, setCreationIntent] = useState<'PURCHASE' | 'GIFT' | 'PLANNED' | null>(
    null
  );
  const [creationType, setCreationType] = useState<AssetType | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [editingAsset, setEditingAsset] = useState<Asset | null>(null);
  const [viewingAssetId, setViewingAssetId] = useViewState<number | null>(
    'detail',
    null,
    Boolean(highlightId)
  );
  const detail = useAsset(highlightId ?? viewingAssetId);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  // BUG-ASSETS-20: Escape key closes the filter panel
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && showFilters) {
        setShowFilters(false);
      }
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [showFilters, setShowFilters]);

  // Consume deep-link params after mount so a refresh doesn't re-impose filters
  useEffect(() => {
    if (
      searchParams.get('group') !== null ||
      searchParams.get('currency') !== null ||
      searchParams.get('type') !== null ||
      searchParams.get('symbol') !== null
    ) {
      const next = new URLSearchParams(searchParams);
      next.delete('group');
      next.delete('currency');
      next.delete('type');
      next.delete('symbol');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  /** Check if any meaningful filter (beyond pagination/sort) is active */
  const isFiltered = !!(
    (filters.ownershipStatus && filters.ownershipStatus !== 'OWNED') ||
    filters.keyword ||
    filters.accountId ||
    filters.type ||
    filters.currency ||
    filters.symbol ||
    filters.purchaseDateFrom ||
    filters.purchaseDateTo ||
    filters.valueMin !== undefined ||
    filters.valueMax !== undefined ||
    filters.valueExact !== undefined
  );

  const listQuery = useAssetsSearch(filters);
  const { data: assetsPage, isLoading, error } = listQuery;
  const totalsQuery = useAssetTotals({ group: filters.group });
  const matchingQuery = useAssetTotals(filters, isFiltered);
  const globalSummary = totalsQuery.data;
  const filteredSummary = isFiltered ? matchingQuery.data : globalSummary;
  const reads = listQueries(listQuery, totalsQuery, isFiltered && matchingQuery);
  const assets = assetsPage?.content ?? [];
  const selected =
    detail.data ?? assets.find(asset => asset.id === (highlightId ?? viewingAssetId));
  const viewingAsset = selected?.id === viewingAssetId ? selected : undefined;
  const prices = !totalsQuery.error ? globalSummary?.priceUpdates : undefined;
  const createAsset = useCreateAsset();
  const updateAsset = useUpdateAsset();
  const deleteAsset = useDeleteAsset();
  const updateAllPrices = useUpdateAllAssetPrices();

  // A bulk deletion can remove the last page entirely. Return to the nearest valid page.
  if (
    assetsPage &&
    (filters.page ?? 0) > 0 &&
    assetsPage.number === filters.page &&
    assetsPage.totalPages <= filters.page
  ) {
    setFilters(current => ({ ...current, page: Math.max(0, assetsPage.totalPages - 1) }));
  }

  const {
    convert: convertNumber,
    convertExact: convert = convertNumber,
    secondaryCurrency: secCurrency,
    secondaryExchangeRate,
  } = useSecondaryConversion(globalSummary?.currency ?? baseCurrency);

  const handleRefreshPrices = async () => {
    if (!prices?.count || isRefreshing) return;
    setIsRefreshing(true);
    setRefreshError(null);
    try {
      const result = await updateAllPrices.mutateAsync(prices.count);
      if (result.failed > 0)
        setRefreshError(t('pricesIncomplete', { updated: result.updated, count: prices.count }));
    } catch {
      setRefreshError(t('pricesFailed'));
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleFiltersChange = (newFilters: Filters) => {
    setFilters({ ...newFilters, page: 0, size: filters.size || DEFAULT_PAGE_SIZE });
  };

  const handlePageChange = (page: number) => {
    setFilters({ ...filters, page });
  };

  const handlePageSizeChange = (size: number) => {
    setFilters({ ...filters, page: 0, size });
  };

  const handleCreate = () => {
    setCreationIntent(null);
    setEditingAsset(null);
    setCreationType(
      filters.group === 'PHYSICAL' ? 'VEHICLE' : filters.group === 'FINANCIAL' ? 'STOCK' : null
    );
    setSaveError(null);
    setIsFormOpen(true);
  };

  const handleEdit = (asset: Asset) => {
    if (asset.type === 'REAL_ESTATE') {
      navigate(`/real-estate?asset=${asset.id}`);
      return;
    }
    setSaveError(null);
    setEditingAsset(asset);
    setIsFormOpen(true);
  };

  const handleView = (asset: Asset) => {
    if (asset.type === 'REAL_ESTATE') navigate(`/real-estate?asset=${asset.id}`);
    else setViewingAssetId(asset.id);
  };

  useEffect(() => {
    if (!highlightId || selected?.id !== highlightId) return;
    const asset = selected;
    if (asset.type === 'REAL_ESTATE') navigate(`/real-estate?asset=${asset.id}`, { replace: true });
    else {
      setViewingAssetId(asset.id);
      const next = new URLSearchParams(searchParams);
      next.delete('highlight');
      setSearchParams(next, { replace: true });
    }
  }, [highlightId, selected, navigate, searchParams, setSearchParams, setViewingAssetId]);

  const handleDelete = async (assetId: number) => {
    await deleteAsset.mutateAsync(assetId);
  };

  const handleFormSubmit = async (data: AssetRequest) => {
    setSaveError(null);
    try {
      if (editingAsset) {
        await updateAsset.mutateAsync({ id: editingAsset.id, data });
      } else {
        const created = await createAsset.mutateAsync(data);
        setViewingAssetId(created.id);
      }
      setIsFormOpen(false);
      setEditingAsset(null);
    } catch (error) {
      setSaveError(
        isAxiosError<{ message?: string }>(error) && error.response?.data?.message
          ? error.response.data.message
          : t('saveError')
      );
    }
  };

  const handleFormCancel = () => {
    setIsFormOpen(false);
    setEditingAsset(null);
  };

  return (
    <BulkSelection
      resource="assets"
      items={assets
        .filter(item => item.type !== 'REAL_ESTATE')
        .map(item => ({
          id: item.id,
          label: item.name,
          physical: ['VEHICLE', 'JEWELRY', 'COLLECTIBLE', 'ELECTRONICS', 'FURNITURE'].includes(
            item.type
          ),
        }))}
      scopeKey={JSON.stringify(filters)}
      className="@min-[60rem]/workspace:p-8"
    >
      {/* Header */}
      <div className="flex flex-col gap-4 mb-6">
        <PageHeader
          className="mb-0"
          title={t(filters.group === 'PHYSICAL' ? 'groups.PHYSICAL' : 'title')}
          description={t(filters.group === 'PHYSICAL' ? 'physicalDescription' : 'description')}
          actions={
            <>
              {filters.group !== 'PHYSICAL' && (
                <Button
                  variant="secondary"
                  onClick={handleRefreshPrices}
                  disabled={isRefreshing || !prices?.count}
                >
                  <RefreshCw className={`h-4 w-4 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} />
                  {isRefreshing ? t('refreshing') : t('refreshPrices')}
                </Button>
              )}
              <FilterToggle
                label={t('filters')}
                expanded={showFilters}
                active={getAssetFilterCounts(filters).activeCount > 0}
                panelId="asset-filters"
                onToggle={() => setShowFilters(!showFilters)}
              />
              <Button variant="primary" onClick={handleCreate}>
                <Plus className="h-4 w-4 mr-2" />
                {t('addAsset')}
              </Button>
            </>
          }
        />

        {/* Stale price indicator */}
        {filters.group !== 'PHYSICAL' && (
          <>
            <BatchUpdateIndicator updates={prices} size="md" />
            {refreshError && <Alert variant="error">{refreshError}</Alert>}
          </>
        )}
      </div>

      <div className="mb-6 flex flex-wrap gap-2" role="group" aria-label={t('groups.label')}>
        {(['ALL', 'PHYSICAL', 'FINANCIAL'] as const).map(group => (
          <FilterChoice
            key={group}
            selected={(filters.group ?? 'ALL') === group}
            onClick={() => {
              setFilters(prev => ({
                ...prev,
                group: group === 'ALL' ? undefined : group,
                type: undefined,
                page: 0,
              }));
            }}
          >
            {t(`groups.${group}`)}
          </FilterChoice>
        ))}
      </div>
      {/* Filters Panel */}
      {showFilters && (
        <div id="asset-filters" className="mb-6">
          <AssetFilters filters={filters} onFiltersChange={handleFiltersChange} />
        </div>
      )}

      {detail.error && (
        <QueryError
          message={t('loadError')}
          onRetry={detail.refetch}
          retrying={detail.isFetching}
        />
      )}
      {reads.totalsReady && globalSummary && globalSummary.missingCurrencies.length > 0 && (
        <p
          role="status"
          className="mb-4 rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm"
        >
          {t('summary.missingRates', {
            currencies: globalSummary.missingCurrencies.join(', '),
            currency: globalSummary.currency,
          })}
        </p>
      )}
      {/* Summary Cards — Portfolio-style */}
      {!error && reads.totalsFailed && (
        <QueryError
          message={t('common:totalsUnavailable')}
          onRetry={reads.retry}
          retrying={reads.retrying}
        />
      )}
      {reads.totalsReady && globalSummary && filteredSummary && globalSummary.count > 0 && (
        <div
          className={`grid grid-cols-1 @lg/workspace:grid-cols-2 ${filters.group === 'PHYSICAL' ? '@3xl/workspace:grid-cols-3' : '@min-[60rem]/workspace:grid-cols-4'} gap-4 mb-6`}
        >
          {/* Total Portfolio Value */}
          <div
            className="bg-surface border border-border rounded-[var(--radius-card)] shadow-plate p-6 stagger-item"
            style={{ '--stagger-index': 0 } as React.CSSProperties}
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm text-muted-foreground">
                {t(
                  filters.group === 'PHYSICAL'
                    ? 'summary.physicalValue'
                    : 'summary.totalPortfolioValue'
                )}
              </span>
              <span
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10"
                aria-hidden="true"
              >
                <DollarSign className="h-4 w-4 text-primary" />
              </span>
            </div>
            <ConvertedAmount
              amount={decimalValue(globalSummary, 'totalValue') ?? globalSummary.totalValue}
              currency={globalSummary.currency}
              isConverted={false}
              secondaryAmount={convert(
                decimalValue(globalSummary, 'totalValue') ?? globalSummary.totalValue
              )}
              secondaryCurrency={secCurrency}
              secondaryExchangeRate={secondaryExchangeRate}
              className="text-2xl font-bold text-foreground"
            />
            <p className="plate-label mt-1">
              {t('assetCount', { count: globalSummary.assetCount })}
            </p>
            {isFiltered && (
              <p className="text-xs font-mono text-text-tertiary mt-1">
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
          </div>

          {/* Total Cost Basis */}
          <div
            className="bg-surface border border-border rounded-[var(--radius-card)] shadow-plate p-6 stagger-item"
            style={{ '--stagger-index': 1 } as React.CSSProperties}
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm text-muted-foreground">{t('summary.totalCostBasis')}</span>
              <span
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-surface-elevated"
                aria-hidden="true"
              >
                <PieChart className="h-4 w-4 text-muted-foreground" />
              </span>
            </div>
            <ConvertedAmount
              amount={decimalValue(globalSummary, 'totalCost') ?? globalSummary.totalCost}
              currency={globalSummary.currency}
              isConverted={false}
              secondaryAmount={convert(
                decimalValue(globalSummary, 'totalCost') ?? globalSummary.totalCost
              )}
              secondaryCurrency={secCurrency}
              secondaryExchangeRate={secondaryExchangeRate}
              className="text-2xl font-bold text-foreground"
            />
            <p className="plate-label mt-1">{t('summary.initialInvestment')}</p>
            {isFiltered && (
              <p className="text-xs font-mono text-text-tertiary mt-1">
                {t('filtered')}{' '}
                <ConvertedAmount
                  amount={decimalValue(filteredSummary, 'totalCost') ?? filteredSummary.totalCost}
                  currency={filteredSummary.currency}
                  isConverted={false}
                  secondaryAmount={convert(
                    decimalValue(filteredSummary, 'totalCost') ?? filteredSummary.totalCost
                  )}
                  secondaryCurrency={secCurrency}
                  secondaryExchangeRate={secondaryExchangeRate}
                  inline
                />
              </p>
            )}
          </div>

          {/* Merged Unrealized Gain/Loss + Overall Return */}
          <div
            className="bg-surface border border-border rounded-[var(--radius-card)] shadow-plate p-6 stagger-item"
            style={{ '--stagger-index': 2 } as React.CSSProperties}
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm text-muted-foreground">
                {t(filters.group === 'PHYSICAL' ? 'summary.valueChange' : 'summary.overallReturn')}
              </span>
              <span
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-surface-elevated"
                aria-hidden="true"
              >
                {globalSummary.totalGain >= 0 ? (
                  <TrendingUp className="h-4 w-4 text-success" />
                ) : (
                  <TrendingDown className="h-4 w-4 text-error" />
                )}
              </span>
            </div>
            {globalSummary.hasPerformance ? (
              <ConvertedAmount
                amount={decimalValue(globalSummary, 'totalGain') ?? globalSummary.totalGain}
                currency={globalSummary.currency}
                isConverted={false}
                secondaryAmount={convert(
                  decimalValue(globalSummary, 'totalGain') ?? globalSummary.totalGain
                )}
                secondaryCurrency={secCurrency}
                secondaryExchangeRate={secondaryExchangeRate}
                className={`text-2xl font-bold ${getGainLossColor(globalSummary.totalGain)}`}
              />
            ) : (
              <p className="text-2xl text-text-muted">{t('notApplicable')}</p>
            )}
            <p className={`text-xs mt-1 ${getGainLossColor(globalSummary.gainPct ?? null)}`}>
              {globalSummary.gainPct == null
                ? t('notApplicable')
                : formatPercentage(globalSummary.gainPct)}
            </p>
            {isFiltered && (
              <p className="text-xs font-mono text-text-tertiary mt-1">
                {t('filtered')}{' '}
                {filteredSummary.gainPct == null
                  ? t('notApplicable')
                  : formatPercentage(filteredSummary.gainPct)}
              </p>
            )}
            {globalSummary.excludedFromPerformance > 0 && (
              <p className="text-xs text-text-secondary mt-2">
                {t('summary.performanceExcluded', { count: globalSummary.excludedFromPerformance })}
              </p>
            )}
          </div>

          {filters.group !== 'PHYSICAL' && (
            <>
              {/* Best Performer */}
              <div
                className="bg-surface border border-border rounded-[var(--radius-card)] shadow-plate p-6 stagger-item"
                style={{ '--stagger-index': 3 } as React.CSSProperties}
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm text-muted-foreground">
                    {t('summary.bestPerformer')}
                  </span>
                  <span
                    className="flex h-8 w-8 items-center justify-center rounded-lg bg-success/10"
                    aria-hidden="true"
                  >
                    <TrendingUp className="h-4 w-4 text-success" />
                  </span>
                </div>
                {filteredSummary.bestName && filteredSummary.bestGainPercentage != null ? (
                  <>
                    <p className="text-lg font-bold text-foreground truncate">
                      {filteredSummary.bestName}
                    </p>
                    <PrivateAmount inline className="text-sm text-success">
                      {formatPercentage(filteredSummary.bestGainPercentage * 100)}
                    </PrivateAmount>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">{t('summary.noGainsYet')}</p>
                )}
              </div>
            </>
          )}
        </div>
      )}

      <BulkToolbar />

      {error && (
        <QueryError message={t('loadError')} onRetry={reads.retry} retrying={reads.retrying} />
      )}
      {/* Loading State */}
      {isLoading && (
        <div className="space-y-4">
          {[...Array(5)].map((_, i) => (
            <LoadingSkeleton key={i} className="h-16" />
          ))}
        </div>
      )}

      {/* Empty State */}
      {!error && !isLoading && assets && assets.length === 0 && (
        <EmptyState
          title={t('empty.noResults')}
          description={
            isFiltered || !!globalSummary?.count ? t('empty.noMatch') : t('empty.noAssets')
          }
        />
      )}

      {/* Assets List */}
      {!error && !isLoading && assets && assets.length > 0 && (
        <>
          <AssetList
            assets={assets}
            onEdit={handleEdit}
            onDelete={handleDelete}
            onView={handleView}
            onCompletePurchase={asset => {
              if (asset.type === 'REAL_ESTATE')
                navigate(`/real-estate?asset=${asset.id}&purchase=1`);
              else {
                setPurchasePlan(asset);
                setBuying(true);
              }
            }}
            highlightedId={highlightId}
          />

          {/* Pagination */}
          {assetsPage && assetsPage.totalPages > 1 && (
            <Pagination
              currentPage={assetsPage.number}
              totalPages={assetsPage.totalPages}
              pageSize={assetsPage.size}
              totalElements={assetsPage.totalElements}
              onPageChange={handlePageChange}
              onPageSizeChange={handlePageSizeChange}
            />
          )}
        </>
      )}

      {/* Asset Detail Modal */}
      {viewingAsset && (
        <AssetDetailModal
          key={viewingAsset.id}
          asset={viewingAsset}
          onClose={() => setViewingAssetId(null)}
          onEdit={handleEdit}
          onDelete={handleDelete}
          onCompletePurchase={plan => {
            setViewingAssetId(null);
            setPurchasePlan(plan);
            setBuying(true);
          }}
        />
      )}

      <Dialog open={buying} onOpenChange={setBuying}>
        <DialogContent className="sm:max-w-[650px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {t(purchasePlan ? 'ownership.completePurchase' : 'ownership.buy')}
            </DialogTitle>
          </DialogHeader>
          <AssetPurchaseFlow
            plan={purchasePlan}
            onClose={() => setBuying(false)}
            onPurchased={id => {
              setBuying(false);
              navigate(`/assets?highlight=${id}`);
            }}
          />
        </DialogContent>
      </Dialog>
      {/* Create/Edit Dialog */}
      <FormDialog open={isFormOpen} onOpenChange={setIsFormOpen}>
        <DialogContent
          className="sm:max-w-[600px] max-h-[90vh] overflow-y-auto"
          onOpenAutoFocus={event => {
            if (!editingAsset || !(event.currentTarget instanceof HTMLElement)) return;
            // The help button before the type field opens a tooltip when it receives focus.
            const typeField =
              event.currentTarget.querySelector<HTMLSelectElement>('select[name="type"]');
            if (typeField) {
              event.preventDefault();
              typeField.focus({ preventScroll: true });
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {editingAsset ? t('dialogs.editTitle') : t('dialogs.createTitle')}
            </DialogTitle>
          </DialogHeader>
          {!editingAsset && !creationType ? (
            <div className="space-y-2">
              <p className="text-sm text-text-secondary">{t('createChoice.intro')}</p>
              {(
                [
                  { key: 'physical', icon: Boxes, select: () => setCreationType('VEHICLE') },
                  { key: 'investment', icon: TrendingUp, select: () => setCreationType('STOCK') },
                  {
                    key: 'property',
                    icon: Building2,
                    select: () => navigate('/real-estate?create=1'),
                  },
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
          ) : !editingAsset && creationType === 'VEHICLE' && !creationIntent ? (
            <OwnershipIntentChoice
              onSelect={intent => {
                if (intent === 'BUY') {
                  setIsFormOpen(false);
                  setPurchasePlan(undefined);
                  setBuying(true);
                } else setCreationIntent(intent);
              }}
              onBack={() => setCreationType(null)}
            />
          ) : (
            <>
              {!editingAsset && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="self-start"
                  onClick={() => {
                    setCreationType(null);
                    setCreationIntent(null);
                  }}
                >
                  <ChevronLeft className="mr-2 h-4 w-4" aria-hidden="true" />
                  {t('createChoice.back')}
                </Button>
              )}
              <AssetForm
                serverError={saveError}
                kind={
                  editingAsset ? undefined : creationType === 'VEHICLE' ? 'physical' : 'financial'
                }
                initialAcquisitionType={creationIntent ?? undefined}
                initialType={creationType ?? undefined}
                asset={editingAsset || undefined}
                onSubmit={handleFormSubmit}
                onCancel={handleFormCancel}
                isLoading={createAsset.isPending || updateAsset.isPending}
              />
            </>
          )}
        </DialogContent>
      </FormDialog>
    </BulkSelection>
  );
}
