import { activateRecord } from '@/utils/activate-record';
import { RecordTitleButton } from '@/components/RecordTitleButton';
import { decimalValue, ExactDecimal } from '@/utils/exact-decimal';
import type { RecordAction } from '@/components/ui/RecordActionsMenu';
import { AssetTradeActions } from '@/components/assets/AssetTradeActions';
import { SelectionCheckbox } from '@/components/bulk/BulkSelection';
import { useTranslation } from 'react-i18next';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { formatDecimal } from '@/utils/format';
/**
 * PhysicalAssetCard Component
 * Task 9.2.6: Create PhysicalAssetCard component
 *
 * Displays physical asset details with depreciation, condition, and warranty status
 */
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { CurrencyAmount } from '@/components/ui/CurrencyAmount';
import { AssetCoverImage } from './AssetCoverImage';
import { useSecondaryConversion } from '@/hooks/useSecondaryConversion';
import { getConditionBadgeVariant, getAssetTypeBadgeVariant } from '@/hooks/useAssets';
import { percentage } from '@/utils/money';
import { Package, Shield, TrendingDown, Calendar, Info } from 'lucide-react';
import type { Asset } from '@/types/asset';

interface PhysicalAssetCardProps {
  asset: Asset;
  actions?: RecordAction[];
  onClick?: () => void;
  onCompletePurchase?: (asset: Asset) => void;
}

export function PhysicalAssetCard({
  asset,
  actions,
  onClick,
  onCompletePurchase,
}: PhysicalAssetCardProps) {
  const { t } = useTranslation('assets');
  const { date } = useDateFormatter();
  const {
    convert: convertNumber,
    convertExact: convert = convertNumber,
    secondaryCurrency: secCurrency,
    secondaryExchangeRate,
  } = useSecondaryConversion(asset.currency);
  const isWarrantyValid = asset.isWarrantyValid;

  // Actual market value change: purchase cost vs current market value
  const currentValue = new ExactDecimal(decimalValue(asset, 'totalValue') ?? 0);
  const basis = new ExactDecimal(
    decimalValue(asset, 'performanceBasis') ??
      (asset.acquisitionType === 'GIFT' ? 0 : decimalValue(asset, 'totalCost')) ??
      0
  );
  const valueLoss = basis.minus(currentValue);
  const lossPercent = basis.gt(0) ? percentage(valueLoss.toFixed(), basis.toFixed()) : 0;
  const retainedPercent = basis.gt(0)
    ? Math.min(percentage(currentValue.toFixed(), basis.toFixed()), 100)
    : 0;
  const isPlanned = asset.acquisitionType === 'PLANNED';
  const isClosed = asset.ownershipStatus === 'CLOSED';
  const hasValueChange = !isPlanned && !isClosed && basis.gt(0) && !currentValue.eq(basis);

  return (
    <Card
      onClick={onClick ? event => activateRecord(event, onClick) : undefined}
      className="selection-item record-card @container cursor-pointer hover:shadow-lg transition-shadow duration-200 p-5 space-y-4"
    >
      {/* Header: Type Badge and Condition */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2">
            <Package className="h-5 w-5 text-text-secondary" />
            <Badge variant={getAssetTypeBadgeVariant(asset.type)} size="sm">
              {t(`types.${asset.type}`)}
            </Badge>
          </div>
          <div className="selection-actions ml-auto flex flex-wrap items-center justify-end gap-2">
            {asset.condition && (
              <Badge variant={getConditionBadgeVariant(asset.condition)} size="md">
                {t(`form.conditions.${asset.condition}`)}
              </Badge>
            )}
            <SelectionCheckbox id={asset.id} />
            <AssetTradeActions
              actions={actions}
              asset={asset}
              onCompletePurchase={onCompletePurchase}
            />
          </div>
        </div>
        <h3 className="font-display text-base uppercase tracking-[0.06em] text-text-primary line-clamp-2">
          {onClick ? (
            <RecordTitleButton
              onActivate={onClick}
              className="text-left uppercase rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {asset.name}
            </RecordTitleButton>
          ) : (
            asset.name
          )}
        </h3>
      </div>

      {asset.ownershipStatus === 'ARCHIVED' && (
        <Badge variant="default" size="sm">
          {t('statuses.ARCHIVED')}
        </Badge>
      )}

      {isClosed && (
        <div className="flex items-center gap-2 text-sm text-text-secondary">
          <Badge variant="default" size="sm">
            {t('ownership.sold')}
          </Badge>
          {asset.soldDate && <span>{date(asset.soldDate)}</span>}
        </div>
      )}

      {isPlanned && (
        <div className="flex items-center gap-2 text-sm text-text-secondary">
          <Calendar className="h-4 w-4" />
          <span>
            {t('form.acquisitionTypes.PLANNED')}
            {asset.purchaseDate && <> · {date(asset.purchaseDate)}</>}
          </span>
        </div>
      )}

      {/* Brand, Model, Serial Number */}
      <div className="space-y-1.5">
        {asset.brand && (
          <div className="flex items-center gap-2 text-sm">
            <span className="text-text-secondary font-medium">{t('physicalCard.brand')}</span>
            <span className="text-text-primary">{asset.brand}</span>
          </div>
        )}
        {asset.model && (
          <div className="flex items-center gap-2 text-sm">
            <span className="text-text-secondary font-medium">{t('physicalCard.model')}</span>
            <span className="text-text-primary">{asset.model}</span>
          </div>
        )}
        {asset.serialNumber && (
          <div className="flex items-center gap-2 text-sm">
            <span className="text-text-secondary font-medium">{t('physicalCard.serial')}</span>
            <span className="text-text-primary font-mono text-xs">
              {asset.serialNumber.length > 20
                ? `${asset.serialNumber.substring(0, 20)}...`
                : asset.serialNumber}
            </span>
          </div>
        )}
      </div>

      {/* Value Change Bar */}
      {hasValueChange && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <div className="flex items-center gap-1.5">
              <TrendingDown className="h-4 w-4 text-text-secondary" />
              <span className="text-text-secondary font-medium">
                {t('physicalCard.valueChange')}
              </span>
            </div>
            <span
              className={`whitespace-nowrap text-xs font-medium ${valueLoss.gt(0) ? 'text-error' : 'text-success'}`}
            >
              {valueLoss.gt(0) ? '-' : '+'}
              {formatDecimal(Math.abs(lossPercent), 0)}% ({valueLoss.gt(0) ? '-' : '+'}
              <CurrencyAmount
                amount={valueLoss.abs().toFixed()}
                currency={asset.currency}
                inline
                baseCurrency={asset.baseCurrency}
                exchangeRate={decimalValue(asset, 'exchangeRate') ?? asset.exchangeRate}
                isConverted={asset.isConverted}
              />
              )
            </span>
          </div>

          {/* Progress Bar — green = retained value, gray = loss */}
          <div className="relative min-h-6 bg-red-100 dark:bg-red-950 rounded-full overflow-hidden border border-border">
            {/* Retained value portion */}
            <div
              className={`absolute inset-y-0 left-0 transition-all duration-300 ${
                valueLoss.gt(0)
                  ? 'bg-gradient-to-r from-green-500 to-green-600'
                  : 'bg-gradient-to-r from-blue-500 to-blue-600'
              }`}
              style={{ width: `${retainedPercent}%` }}
            />

            {/* Labels */}
            <div className="relative flex min-h-6 items-center justify-between gap-2 px-3 py-1 text-xs font-medium">
              <span className="min-w-0 flex-1 text-white drop-shadow-md">
                <CurrencyAmount
                  amount={currentValue.toFixed()}
                  currency={asset.currency}
                  inline
                  baseCurrency={asset.baseCurrency}
                  exchangeRate={decimalValue(asset, 'exchangeRate') ?? asset.exchangeRate}
                  isConverted={asset.isConverted}
                />
              </span>
              {valueLoss.gt(0) && retainedPercent < 85 && (
                <span className="min-w-0 flex-1 text-right text-error drop-shadow-sm">
                  <CurrencyAmount
                    amount={decimalValue(asset, 'totalCost') ?? asset.totalCost}
                    currency={asset.currency}
                    inline
                    baseCurrency={asset.baseCurrency}
                    exchangeRate={decimalValue(asset, 'exchangeRate') ?? asset.exchangeRate}
                    isConverted={asset.isConverted}
                  />
                </span>
              )}
            </div>
          </div>

          {/* Legend */}
          <div className="flex items-center gap-4 text-xs text-text-tertiary pt-1">
            <div className="flex items-center gap-1.5">
              <div
                className={`w-3 h-3 rounded-full ${valueLoss.gt(0) ? 'bg-green-500' : 'bg-blue-500'}`}
              />
              <span>{t('physicalCard.currentValue')}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="w-3 h-3 rounded-full bg-red-200 dark:bg-red-900" />
              <span>{t('physicalCard.loss')}</span>
            </div>
          </div>
        </div>
      )}

      {/* Value Summary */}
      <div
        className={`grid ${isPlanned || isClosed ? 'grid-cols-1' : 'grid-cols-2 @max-[14rem]:grid-cols-1'} gap-3 pt-2 border-t border-border`}
      >
        {!isPlanned && !isClosed && (
          <div>
            <div className="text-xs text-text-secondary mb-1">
              {t('physicalCard.currentValue')}
              {asset.valuationMode && <span> · {t(`valuation.modes.${asset.valuationMode}`)}</span>}
            </div>
            <div className="text-lg font-bold text-text-primary">
              {/* Reference REQ-10.1: Show asset value with base-currency conversion hint */}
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
                  decimalValue(asset, 'valueInSecondaryCurrency') ?? asset.valueInSecondaryCurrency
                }
                secondaryCurrency={asset.secondaryCurrency}
                inline
              />
            </div>
          </div>
        )}
        <div>
          <div className="text-xs text-text-secondary mb-1">
            {t(isPlanned ? 'physicalCard.plannedCost' : 'physicalCard.purchaseCost')}
          </div>
          <div className="text-lg font-semibold text-text-secondary">
            <CurrencyAmount
              amount={decimalValue(asset, 'totalCost') ?? asset.totalCost}
              currency={asset.currency}
              secondaryAmount={convert(decimalValue(asset, 'totalCost') ?? asset.totalCost)}
              secondaryCurrency={secCurrency}
              secondaryExchangeRate={secondaryExchangeRate}
              inline
              baseCurrency={asset.baseCurrency}
              exchangeRate={decimalValue(asset, 'exchangeRate') ?? asset.exchangeRate}
              isConverted={asset.isConverted}
            />
          </div>
        </div>
      </div>

      {/* Warranty Status Badge */}
      {asset.warrantyExpiration && (
        <div className="flex items-center gap-2 pt-2 border-t border-border">
          <Shield className={`h-4 w-4 ${isWarrantyValid ? 'text-success' : 'text-error'}`} />
          <div className="flex-1">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-text-primary">
                {t('physicalCard.warranty')}
              </span>
              <Badge variant={isWarrantyValid ? 'success' : 'error'} size="sm">
                {t(isWarrantyValid ? 'physicalCard.active' : 'physicalCard.expired')}
              </Badge>
            </div>
            <div className="flex items-center gap-1 mt-0.5">
              <Calendar className="h-3 w-3 text-text-tertiary" />
              <span className="text-xs text-text-tertiary">
                {t(isWarrantyValid ? 'physicalCard.expiresOn' : 'physicalCard.expiredOn')}{' '}
                {date(asset.warrantyExpiration)}
              </span>
            </div>
          </div>
        </div>
      )}

      {asset.valuationMode !== 'AUTOMATIC' && !!asset.usefulLifeYears && (
        <div className="flex items-center gap-2 text-sm text-text-tertiary">
          <Info className="h-4 w-4" />
          <span>
            {t('physicalCard.usefulLife', { count: asset.usefulLifeYears })}
            {!isPlanned && !isClosed && asset.holdingDays != null && asset.holdingDays >= 0 && (
              <span className="ml-1">
                {t('physicalCard.yearsOwned', { count: Math.floor(asset.holdingDays / 365) })}
              </span>
            )}
          </span>
        </div>
      )}

      {/* Cover Image (attachment-backed, falls back to photoPath / placeholder) */}
      <AssetCoverImage asset={asset} />
    </Card>
  );
}
