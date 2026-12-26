import { SortableColumn } from '@/components/ui/SortButton';
import { activateRecord } from '@/utils/activate-record';
import { RecordTitleButton } from '@/components/RecordTitleButton';
import { decimalValue, ExactDecimal } from '@/utils/exact-decimal';
import { Link } from 'react-router';
import { AssetTradeActions } from '@/components/assets/AssetTradeActions';
import { useViewState } from '@/hooks/useViewState';
import { useArchiveAction } from '@/components/ownership/use-archive-action';
import { ArchiveDialog } from '@/components/ownership/ArchiveDialog';
import { PropertyAssetCard } from '@/components/assets/PropertyAssetCard';
import { getGainLossColor } from '@/utils/portfolio';
import { AssetReturn } from '@/components/assets/AssetReturn';
import { AssetLogo } from '@/components/assets/AssetLogo';
import { SelectionCheckbox } from '@/components/bulk/BulkSelection';
import { formatExactNumber } from '@/utils/format';
/**
 * AssetList Component
 * Task 5.2.9: Create AssetList component
 * Task 9.2.6: Integrated PhysicalAssetCard for physical asset types
 *
 * Responsive table/grid displaying assets with calculations and color-coded gains/losses
 * Supports sortable columns on desktop view.
 */
import { useState, useEffect } from 'react';
import { ROW_HIGHLIGHT_SCROLL_DELAY_MS } from '@/constants/timing';
import { useTranslation } from 'react-i18next';
import { Pencil, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { OwnershipRemovalDialog } from '@/components/ownership/OwnershipRemovalDialog';
import { PhysicalAssetCard } from './PhysicalAssetCard';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { cn } from '@/lib/utils';
import { getAssetTypeName, getAssetTypeBadgeVariant } from '@/hooks/useAssets';
import type { Asset } from '@/types/asset';

// Helper to check if asset is physical
const isPhysicalAsset = (type: string): boolean => {
  return ['VEHICLE', 'JEWELRY', 'COLLECTIBLE', 'ELECTRONICS', 'FURNITURE'].includes(type);
};

// Real estate assets are managed via the Real Estate module, so they are read-only here.
const isRealEstateAsset = (type: string): boolean => type === 'REAL_ESTATE';

type SortKey = 'name' | 'type' | 'totalValue' | 'totalCost' | 'gainPercentage';
type SortDirection = 'asc' | 'desc';

interface SortConfig {
  key: SortKey;
  direction: SortDirection;
}

interface AssetListProps {
  assets: Asset[];
  onEdit: (asset: Asset) => void;
  onDelete: (assetId: number) => void | Promise<void>;
  onView?: (asset: Asset) => void;
  highlightedId?: number | null;
  onCompletePurchase?: (asset: Asset) => void;
}

export function AssetList({
  assets,
  onEdit,
  onDelete,
  onView,
  highlightedId,
  onCompletePurchase,
}: AssetListProps) {
  const { t } = useTranslation('assets');
  const { t: tc } = useTranslation('common');
  const [deletingAsset, setDeletingAsset] = useState<Asset | null>(null);
  const archive = useArchiveAction('assets');
  const [sortConfig, setSortConfig] = useViewState<SortConfig | null>(`assetSort`, null);

  useEffect(() => {
    if (highlightedId && assets.length > 0) {
      const timer = setTimeout(() => {
        const element = document.getElementById(`asset-${highlightedId}`);
        if (element) {
          element.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, ROW_HIGHLIGHT_SCROLL_DELAY_MS);
      return () => clearTimeout(timer);
    }
  }, [highlightedId, assets]);

  const handleSort = (key: SortKey) => {
    setSortConfig(prev => {
      if (prev?.key === key) {
        return { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' };
      }
      return { key, direction: 'asc' };
    });
  };

  if (assets.length === 0) {
    return <div className="text-center py-12 text-text-secondary">{t('empty.noAssets')}</div>;
  }

  // Separate physical and financial assets
  const physicalAssets = assets.filter(asset => isPhysicalAsset(asset.type));
  const propertyAssets = assets.filter(asset => isRealEstateAsset(asset.type));
  let financialAssets = assets.filter(
    asset => !isPhysicalAsset(asset.type) && !isRealEstateAsset(asset.type)
  );

  // Apply sort to financial assets
  if (sortConfig) {
    financialAssets = [...financialAssets].sort((a, b) => {
      let aVal: string | number;
      let bVal: string | number;
      switch (sortConfig.key) {
        case 'name':
          aVal = a.name.toLowerCase();
          bVal = b.name.toLowerCase();
          break;
        case 'type':
          aVal = a.type.toLowerCase();
          bVal = b.type.toLowerCase();
          break;
        case 'totalValue':
        case 'totalCost':
        case 'gainPercentage':
          return (
            new ExactDecimal(decimalValue(a, sortConfig.key) ?? -Infinity).comparedTo(
              decimalValue(b, sortConfig.key) ?? -Infinity
            ) * (sortConfig.direction === 'asc' ? 1 : -1)
          );
        default:
          return 0;
      }
      if (aVal < bVal) return sortConfig.direction === 'asc' ? -1 : 1;
      if (aVal > bVal) return sortConfig.direction === 'asc' ? 1 : -1;
      return 0;
    });
  }

  const assetActions = (asset: Asset) => {
    const archiveAction = archive.action(asset);
    return [
      { label: tc('aria.editAsset'), icon: Pencil, onSelect: () => onEdit(asset) },
      ...(archiveAction ? [archiveAction] : []),
      {
        label: tc('aria.deleteAsset'),
        icon: Trash2,
        onSelect: () => setDeletingAsset(asset),
        destructive: true,
      },
    ];
  };

  const sortColumn = (key: SortKey, label: string, align: 'left' | 'right' = 'left') => (
    <SortableColumn
      label={label}
      align={align}
      direction={sortConfig?.key === key ? sortConfig.direction : undefined}
      onSort={() => handleSort(key)}
    />
  );

  return (
    <>
      {/* Physical Assets Grid (Task 9.2.6) */}
      {physicalAssets.length > 0 && (
        <div className="mb-8">
          <h3 className="plate-label  mb-4">{t('table.physicalAssets')}</h3>
          <div className="grid grid-cols-1 @xl/workspace:grid-cols-2 @4xl/workspace:grid-cols-3 gap-4">
            {physicalAssets.map(asset => (
              <div
                key={asset.id}
                id={`asset-${asset.id}`}
                className={cn(
                  'transition-all duration-300 rounded-lg',
                  highlightedId === asset.id &&
                    'ring-2 ring-primary ring-offset-2 bg-primary/5 shadow-lg scale-[1.02] z-30'
                )}
              >
                <PhysicalAssetCard
                  actions={assetActions(asset)}
                  onCompletePurchase={onCompletePurchase}
                  asset={asset}
                  onClick={() => onView?.(asset)}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {propertyAssets.length > 0 && (
        <section className="mb-8">
          <h3 className="plate-label mb-4">{t('table.properties')}</h3>
          <div className="grid grid-cols-1 @xl/workspace:grid-cols-2 @4xl/workspace:grid-cols-3 gap-4">
            {propertyAssets.map(asset => (
              <PropertyAssetCard
                onCompletePurchase={onCompletePurchase}
                key={asset.id}
                asset={asset}
                onView={item => onView?.(item)}
              />
            ))}
          </div>
        </section>
      )}

      {/* Financial Assets Section */}
      {financialAssets.length > 0 && (
        <>
          {(physicalAssets.length > 0 || propertyAssets.length > 0) && (
            <h3 className="plate-label  mb-4 mt-8">{t('table.financialAssets')}</h3>
          )}

          {/* Desktop Table View */}
          <div className="hidden @3xl/workspace:block overflow-x-auto">
            <table className="finance-table w-full [&_:is(th,td)]:px-1 @4xl/workspace:[&_:is(th,td)]:px-2 @5xl/workspace:[&_:is(th,td)]:px-3">
              <thead className="[&_button]:px-0 [&_button]:[overflow-wrap:normal]">
                <tr className="border-b border-border">
                  {sortColumn('name', t('table.name'))}
                  {sortColumn('type', t('table.type'))}
                  <th scope="col" className="text-left">
                    {t('table.symbol')}
                  </th>
                  <th scope="col" className="text-right">
                    {t('table.quantity')}
                  </th>
                  {sortColumn('totalValue', t('table.currentValue'), 'right')}
                  {sortColumn('totalCost', t('table.costBasis'), 'right')}
                  {sortColumn('gainPercentage', t('table.gainLoss'), 'right')}
                  <th scope="col" className="text-left">
                    {t('table.account')}
                  </th>
                  <th scope="col" aria-label={t('table.actions')} />
                </tr>
              </thead>
              <tbody>
                {financialAssets.map(asset => {
                  const color = getGainLossColor(asset.unrealizedGain);

                  return (
                    <tr
                      key={asset.id}
                      id={`asset-${asset.id}`}
                      className={cn(
                        'selection-item border-b border-border hover:bg-surface-elevated transition-all duration-300 cursor-pointer',
                        highlightedId === asset.id && 'bg-primary/10 border-primary shadow-sm'
                      )}
                      onClick={
                        onView ? event => activateRecord(event, () => onView(asset)) : undefined
                      }
                    >
                      <td className="py-3 text-sm font-medium text-text-primary">
                        <div className="flex items-center gap-3">
                          <span className="hidden @4xl/workspace:block">
                            <AssetLogo asset={asset} />
                          </span>
                          {onView ? (
                            <RecordTitleButton
                              onActivate={() => onView(asset)}
                              className="min-w-0 text-left rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            >
                              {asset.name}
                            </RecordTitleButton>
                          ) : (
                            asset.name
                          )}
                        </div>
                      </td>
                      <td className="py-3 [&>div]:[overflow-wrap:normal]">
                        <Badge variant={getAssetTypeBadgeVariant(asset.type)} size="sm">
                          {getAssetTypeName(asset.type)}
                        </Badge>
                        {(asset.ownershipStatus === 'ARCHIVED' ||
                          (asset.isActive === false && asset.ownershipStatus !== 'CLOSED')) && (
                          <Badge variant="default" size="sm">
                            {t(
                              asset.ownershipStatus === 'ARCHIVED'
                                ? 'statuses.ARCHIVED'
                                : 'inactive'
                            )}
                          </Badge>
                        )}
                        {asset.acquisitionType === 'PLANNED' && (
                          <Badge variant="default" size="sm">
                            {t('form.acquisitionTypes.PLANNED')}
                          </Badge>
                        )}
                      </td>
                      <td className="py-3 text-sm text-text-secondary font-mono">
                        {asset.symbol || '—'}
                      </td>
                      <td className="py-3 text-sm text-text-primary text-right font-mono">
                        {formatExactNumber(decimalValue(asset, 'quantity') ?? asset.quantity)}
                      </td>
                      <td className="py-3 text-sm text-text-primary text-right font-mono">
                        {/* REQ-2.2: Show converted base-currency value when available */}
                        <ConvertedAmount
                          amount={decimalValue(asset, 'totalValue') ?? asset.totalValue}
                          currency={asset.currency}
                          convertedAmount={
                            decimalValue(asset, 'valueInBaseCurrency') ?? asset.valueInBaseCurrency
                          }
                          baseCurrency={asset.baseCurrency}
                          exchangeRate={decimalValue(asset, 'exchangeRate') ?? asset.exchangeRate}
                          isConverted={asset.isConverted}
                          secondaryAmount={
                            decimalValue(asset, 'valueInSecondaryCurrency') ??
                            asset.valueInSecondaryCurrency
                          }
                          secondaryCurrency={asset.secondaryCurrency}
                          inline
                        />
                      </td>
                      <td className="py-3 text-sm text-text-secondary text-right font-mono">
                        {/* Show totalCost in base currency when conversion is available */}
                        <ConvertedAmount
                          inline
                          amount={decimalValue(asset, 'totalCost') ?? asset.totalCost}
                          currency={asset.currency}
                          convertedAmount={
                            asset.isConverted && decimalValue(asset, 'exchangeRate') != null
                              ? new ExactDecimal(
                                  decimalValue(asset, 'totalCost') ?? asset.totalCost
                                )
                                  .times(decimalValue(asset, 'exchangeRate')!)
                                  .toFixed()
                              : undefined
                          }
                          baseCurrency={asset.baseCurrency}
                          exchangeRate={decimalValue(asset, 'exchangeRate') ?? asset.exchangeRate}
                          isConverted={asset.isConverted}
                        />
                      </td>
                      <td className={`py-3 text-sm text-right font-mono font-medium ${color}`}>
                        <AssetReturn asset={asset} />
                      </td>
                      <td className="min-w-20 py-3 text-sm text-text-secondary">
                        {asset.accountId && asset.accountName ? (
                          <Link
                            to={`/accounts?highlight=${asset.accountId}`}
                            onClick={event => event.stopPropagation()}
                            className="text-link"
                          >
                            {asset.accountName}
                          </Link>
                        ) : (
                          asset.accountName || '—'
                        )}
                      </td>
                      <td className="py-3">
                        <div className="selection-actions flex items-center justify-end gap-2">
                          <SelectionCheckbox id={asset.id} />
                          <AssetTradeActions
                            asset={asset}
                            onCompletePurchase={onCompletePurchase}
                            actions={assetActions(asset)}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Card View */}
          <div className="@3xl/workspace:hidden space-y-4">
            {financialAssets.map(asset => {
              const color = getGainLossColor(asset.unrealizedGain);

              return (
                <div
                  key={asset.id}
                  id={`asset-${asset.id}`}
                  className={cn(
                    'selection-item record-card bg-surface border border-border rounded-[var(--radius-card)] shadow-plate p-4 space-y-3 cursor-pointer hover:bg-surface-elevated transition-all duration-300',
                    highlightedId === asset.id &&
                      'ring-2 ring-primary ring-offset-2 bg-primary/5 shadow-lg scale-[1.02] z-30'
                  )}
                  onClick={onView ? event => activateRecord(event, () => onView(asset)) : undefined}
                >
                  {/* Header */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 flex items-center gap-3">
                      <AssetLogo asset={asset} />
                      <div className="min-w-0">
                        <h3 className="font-display text-base uppercase tracking-[0.06em] text-text-primary truncate">
                          {onView ? (
                            <RecordTitleButton
                              onActivate={() => onView(asset)}
                              className="inline-block max-w-full truncate text-left uppercase rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            >
                              {asset.name}
                            </RecordTitleButton>
                          ) : (
                            asset.name
                          )}
                        </h3>
                        {asset.symbol && (
                          <p className="text-sm text-text-secondary font-mono">{asset.symbol}</p>
                        )}
                      </div>
                    </div>
                    <AssetTradeActions
                      asset={asset}
                      onCompletePurchase={onCompletePurchase}
                      actions={assetActions(asset)}
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={getAssetTypeBadgeVariant(asset.type)} size="sm">
                      {getAssetTypeName(asset.type)}
                    </Badge>
                    {(asset.ownershipStatus === 'ARCHIVED' ||
                      (asset.isActive === false && asset.ownershipStatus !== 'CLOSED')) && (
                      <Badge variant="default" size="sm">
                        {t(asset.ownershipStatus === 'ARCHIVED' ? 'statuses.ARCHIVED' : 'inactive')}
                      </Badge>
                    )}
                    {asset.acquisitionType === 'PLANNED' && (
                      <Badge variant="default" size="sm">
                        {t('form.acquisitionTypes.PLANNED')}
                      </Badge>
                    )}
                    <div className="ml-auto">
                      <SelectionCheckbox id={asset.id} />
                    </div>
                  </div>

                  {/* Values */}
                  <div className="space-y-2">
                    <div className="record-value text-sm">
                      <span className="text-text-secondary">{t('table.currentValue')}:</span>
                      <span className="text-text-primary font-mono font-medium">
                        {/* REQ-2.2: Show converted base-currency value when available */}
                        <ConvertedAmount
                          amount={decimalValue(asset, 'totalValue') ?? asset.totalValue}
                          currency={asset.currency}
                          convertedAmount={
                            decimalValue(asset, 'valueInBaseCurrency') ?? asset.valueInBaseCurrency
                          }
                          baseCurrency={asset.baseCurrency}
                          exchangeRate={decimalValue(asset, 'exchangeRate') ?? asset.exchangeRate}
                          isConverted={asset.isConverted}
                          secondaryAmount={
                            decimalValue(asset, 'valueInSecondaryCurrency') ??
                            asset.valueInSecondaryCurrency
                          }
                          secondaryCurrency={asset.secondaryCurrency}
                          inline
                        />
                      </span>
                    </div>
                    <div className="record-value text-sm">
                      <span className="text-text-secondary">{t('table.costBasis')}:</span>
                      <span className="text-text-secondary font-mono">
                        {/* Show totalCost in base currency when conversion is available */}
                        <ConvertedAmount
                          inline
                          amount={decimalValue(asset, 'totalCost') ?? asset.totalCost}
                          currency={asset.currency}
                          convertedAmount={
                            asset.isConverted && decimalValue(asset, 'exchangeRate') != null
                              ? new ExactDecimal(
                                  decimalValue(asset, 'totalCost') ?? asset.totalCost
                                )
                                  .times(decimalValue(asset, 'exchangeRate')!)
                                  .toFixed()
                              : undefined
                          }
                          baseCurrency={asset.baseCurrency}
                          exchangeRate={decimalValue(asset, 'exchangeRate') ?? asset.exchangeRate}
                          isConverted={asset.isConverted}
                        />
                      </span>
                    </div>
                    <div className="record-value text-sm">
                      <span className="text-text-secondary">{t('table.gainLoss')}:</span>
                      <span className={`font-mono font-medium ${color}`}>
                        <AssetReturn asset={asset} />
                      </span>
                    </div>
                    <div className="record-value text-sm">
                      <span className="text-text-secondary">{t('table.quantity')}:</span>
                      <span className="text-text-primary font-mono">
                        {formatExactNumber(decimalValue(asset, 'quantity') ?? asset.quantity)}
                      </span>
                    </div>
                    {asset.accountName && (
                      <div className="record-value text-sm">
                        <span className="text-text-secondary">{t('table.account')}:</span>
                        {asset.accountId ? (
                          <Link
                            to={`/accounts?highlight=${asset.accountId}`}
                            onClick={event => event.stopPropagation()}
                            className="text-link min-w-0 text-right"
                          >
                            {asset.accountName}
                          </Link>
                        ) : (
                          <span className="text-text-primary">{asset.accountName}</span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {archive.dialog && <ArchiveDialog {...archive.dialog} />}
      {deletingAsset && (
        <OwnershipRemovalDialog
          resource="assets"
          item={deletingAsset}
          onCancel={() => setDeletingAsset(null)}
          onComplete={() => setDeletingAsset(null)}
          onDelete={onDelete}
        />
      )}
    </>
  );
}
