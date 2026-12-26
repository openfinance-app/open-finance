import { SortableColumn } from '@/components/ui/SortButton';
import { decimalValue, ExactDecimal } from '@/utils/exact-decimal';
import { AssetReturn } from '@/components/assets/AssetReturn';
/**
 * AssetPerformanceTable Component
 * Task 5.4.3: Create AssetPerformanceTable component
 *
 * Sortable table displaying asset performance with gain/loss details
 */
import { useState, useMemo } from 'react';
import { TrendingUp, TrendingDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Asset } from '@/types/asset';
import { getGainLossColor, getAssetTypeLabel } from '@/utils/portfolio';
import { LastUpdatedIndicator } from '@/components/assets/LastUpdatedIndicator';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { Link, useNavigate } from 'react-router';

interface AssetPerformanceTableProps {
  assets: Asset[];
}

type SortField = 'name' | 'type' | 'totalValue' | 'totalCost' | 'unrealizedGain' | 'gainPercentage';
type SortDirection = 'asc' | 'desc';

interface SortConfig {
  field: SortField;
  direction: SortDirection;
}

export function AssetPerformanceTable({ assets }: AssetPerformanceTableProps) {
  const navigate = useNavigate();
  const { t } = useTranslation('assets');
  const [sortConfig, setSortConfig] = useState<SortConfig>({
    field: 'totalValue',
    direction: 'desc',
  });

  // Sort assets based on current sort config
  const sortedAssets = useMemo(() => {
    const sorted = [...assets];

    sorted.sort((a, b) => {
      const { field, direction } = sortConfig;
      let aValue: string | number;
      let bValue: string | number;

      switch (field) {
        case 'name':
          aValue = a.name.toLowerCase();
          bValue = b.name.toLowerCase();
          break;
        case 'type':
          aValue = a.type;
          bValue = b.type;
          break;
        case 'totalValue':
        case 'totalCost':
        case 'unrealizedGain':
        case 'gainPercentage':
          return (
            new ExactDecimal(decimalValue(a, field) ?? -Infinity).comparedTo(
              decimalValue(b, field) ?? -Infinity
            ) * (direction === 'asc' ? 1 : -1)
          );
        default:
          return 0;
      }

      if (aValue < bValue) return direction === 'asc' ? -1 : 1;
      if (aValue > bValue) return direction === 'asc' ? 1 : -1;
      return 0;
    });

    return sorted;
  }, [assets, sortConfig]);

  const handleSort = (field: SortField) => {
    setSortConfig(prev => ({
      field,
      direction: prev.field === field && prev.direction === 'asc' ? 'desc' : 'asc',
    }));
  };

  const sortColumn = (field: SortField, label: string, align: 'left' | 'right' = 'left') => (
    <SortableColumn
      label={label}
      align={align}
      direction={sortConfig.field === field ? sortConfig.direction : undefined}
      onSort={() => handleSort(field)}
    />
  );

  const handleRowClick = (assetId: number) => {
    navigate(`/assets/${assetId}`);
  };

  // Empty state
  if (!assets || assets.length === 0) {
    return (
      <div className="flex items-center justify-center h-32 text-muted-foreground">
        <p className="text-sm">No assets to display</p>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      {/* Desktop Table */}
      <table className="finance-table hidden md:table w-full">
        <thead className="border-b border-border">
          <tr>
            {sortColumn('name', t('table.name'))}
            {sortColumn('type', t('table.type'))}
            {sortColumn('totalCost', t('table.costBasis'), 'right')}
            {sortColumn('totalValue', t('table.currentValue'), 'right')}
            {sortColumn('unrealizedGain', t('table.gainLoss'), 'right')}
            {sortColumn('gainPercentage', t('table.return'), 'right')}
          </tr>
        </thead>
        <tbody>
          {sortedAssets.map(asset => (
            <tr
              key={asset.id}
              onClick={() => handleRowClick(asset.id)}
              className="border-b border-border hover:bg-surface/50 cursor-pointer transition-colors"
            >
              <td className="py-3 px-4">
                <div>
                  <Link
                    className="text-link text-sm font-medium"
                    to={`/assets/${asset.id}`}
                    onClick={event => event.stopPropagation()}
                  >
                    {asset.name}
                  </Link>
                  {asset.symbol ? (
                    <p className="text-xs text-muted-foreground">{asset.symbol}</p>
                  ) : (
                    <LastUpdatedIndicator
                      lastUpdated={asset.lastUpdated}
                      showWarning={false}
                      size="sm"
                    />
                  )}
                </div>
              </td>
              <td className="py-3 px-4">
                <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-surface border border-border text-foreground">
                  {getAssetTypeLabel(asset.type)}
                </span>
              </td>
              <td className="py-3 px-4 numeric-cell">
                <p className="text-sm text-foreground">
                  <ConvertedAmount
                    amount={decimalValue(asset, 'totalCost') ?? asset.totalCost}
                    currency={asset.currency}
                    convertedAmount={
                      asset.isConverted && decimalValue(asset, 'exchangeRate') != null
                        ? new ExactDecimal(decimalValue(asset, 'totalCost') ?? asset.totalCost)
                            .times(decimalValue(asset, 'exchangeRate')!)
                            .toFixed()
                        : undefined
                    }
                    baseCurrency={asset.baseCurrency}
                    exchangeRate={decimalValue(asset, 'exchangeRate') ?? asset.exchangeRate}
                    isConverted={asset.isConverted}
                    inline
                  />
                </p>
                <p className="text-xs text-muted-foreground">
                  {asset.quantity} ×{' '}
                  <ConvertedAmount
                    amount={decimalValue(asset, 'purchasePrice') ?? asset.purchasePrice}
                    currency={asset.currency}
                    convertedAmount={
                      asset.isConverted && decimalValue(asset, 'exchangeRate') != null
                        ? new ExactDecimal(
                            decimalValue(asset, 'purchasePrice') ?? asset.purchasePrice
                          )
                            .times(decimalValue(asset, 'exchangeRate')!)
                            .toFixed()
                        : undefined
                    }
                    baseCurrency={asset.baseCurrency}
                    exchangeRate={decimalValue(asset, 'exchangeRate') ?? asset.exchangeRate}
                    isConverted={asset.isConverted}
                    inline
                  />
                </p>
              </td>
              <td className="py-3 px-4 numeric-cell">
                <p className="text-sm font-medium text-foreground">
                  {/* REQ-2.2: Display current value with base-currency conversion when available */}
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
                </p>
                <p className="text-xs text-muted-foreground">
                  {asset.quantity} ×{' '}
                  <ConvertedAmount
                    amount={decimalValue(asset, 'currentPrice') ?? asset.currentPrice}
                    currency={asset.currency}
                    convertedAmount={
                      asset.isConverted && decimalValue(asset, 'exchangeRate') != null
                        ? new ExactDecimal(
                            decimalValue(asset, 'currentPrice') ?? asset.currentPrice
                          )
                            .times(decimalValue(asset, 'exchangeRate')!)
                            .toFixed()
                        : undefined
                    }
                    baseCurrency={asset.baseCurrency}
                    exchangeRate={decimalValue(asset, 'exchangeRate') ?? asset.exchangeRate}
                    isConverted={asset.isConverted}
                    inline
                  />
                </p>
              </td>
              <td className="py-3 px-4 numeric-cell">
                <div className="flex items-center justify-end gap-1">
                  {(asset.unrealizedGain ?? 0) > 0 ? (
                    <TrendingUp className="h-4 w-4 text-success" />
                  ) : (asset.unrealizedGain ?? 0) < 0 ? (
                    <TrendingDown className="h-4 w-4 text-error" />
                  ) : null}
                  <p className={`text-sm font-medium ${getGainLossColor(asset.unrealizedGain)}`}>
                    <AssetReturn asset={asset} mode="amount" />
                  </p>
                </div>
              </td>
              <td className="py-3 px-4 numeric-cell">
                <p className={`text-sm font-medium ${getGainLossColor(asset.unrealizedGain)}`}>
                  <AssetReturn asset={asset} mode="percentage" />
                </p>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Mobile Card View */}
      <div className="md:hidden space-y-3">
        {sortedAssets.map(asset => (
          <div
            key={asset.id}
            onClick={() => handleRowClick(asset.id)}
            className="bg-surface border border-border rounded-[var(--radius-card)] shadow-plate p-4 cursor-pointer hover:bg-surface/50 transition-colors"
          >
            <div className="flex items-start justify-between mb-3">
              <div>
                <Link
                  className="text-link text-sm font-medium"
                  to={`/assets/${asset.id}`}
                  onClick={event => event.stopPropagation()}
                >
                  {asset.name}
                </Link>
                <p className="text-xs text-muted-foreground">
                  {asset.symbol || getAssetTypeLabel(asset.type)}
                </p>
              </div>
              <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-background border border-border text-foreground">
                {getAssetTypeLabel(asset.type)}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <p className="text-xs text-muted-foreground mb-1">{t('table.currentValue')}</p>
                <p className="font-medium text-foreground">
                  {/* REQ-2.2: Display current value with base-currency conversion when available */}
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
                </p>
              </div>
              <div className="text-right">
                <p className="text-xs text-muted-foreground mb-1">{t('table.gainLoss')}</p>
                <div className="flex items-center justify-end gap-1">
                  {(asset.unrealizedGain ?? 0) > 0 ? (
                    <TrendingUp className="h-3 w-3 text-success" />
                  ) : (asset.unrealizedGain ?? 0) < 0 ? (
                    <TrendingDown className="h-3 w-3 text-error" />
                  ) : null}
                  <p className={`font-medium ${getGainLossColor(asset.unrealizedGain)}`}>
                    <AssetReturn asset={asset} mode="percentage" />
                  </p>
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
