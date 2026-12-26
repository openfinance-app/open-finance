import { PrivateAmount } from '@/components/ui/PrivateAmount';
import { useArchiveAction } from '@/components/ownership/use-archive-action';
import { ArchiveDialog } from '@/components/ownership/ArchiveDialog';
import { activateRecord } from '@/utils/activate-record';
import { RecordTitleButton } from '@/components/RecordTitleButton';
import { RecordActionsMenu } from '@/components/ui/RecordActionsMenu';
import { decimalValue } from '@/utils/exact-decimal';
import { SelectionCheckbox } from '@/components/bulk/BulkSelection';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { formatDecimal } from '@/utils/format';
/**
 * PropertyCard Component
 * Task 9.1.10: Create PropertyCard component
 *
 * Displays property information in a card format with action buttons
 */
import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '@/components/ui/Card';
import { PropertyDeleteDialog } from '@/components/real-estate/PropertyDeleteDialog';
import { Edit2, Trash2, Home, Building2, Mountain, Building, Factory, MapPin } from 'lucide-react';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { CurrencyAmount } from '@/components/ui/CurrencyAmount';
import { useSecondaryConversion } from '@/hooks/useSecondaryConversion';
import { PropertyCoverImage } from './PropertyCoverImage';
import { PropertyType, getPropertyTypeName, getPropertyTypeBadgeColor } from '@/types/realEstate';
import { cn } from '@/lib/utils';
import type { RealEstateProperty } from '@/types/realEstate';

interface PropertyCardProps {
  property: RealEstateProperty;
  onEdit: (property: RealEstateProperty) => void;
  onView: (propertyId: number) => void;
  isHighlighted?: boolean;
}

// Icon mapping for property types
function getPropertyTypeIcon(type: string): React.ReactNode {
  const icons: Record<string, React.ReactNode> = {
    [PropertyType.RESIDENTIAL]: <Home className="h-5 w-5" />,
    [PropertyType.COMMERCIAL]: <Building2 className="h-5 w-5" />,
    [PropertyType.LAND]: <Mountain className="h-5 w-5" />,
    [PropertyType.MIXED_USE]: <Building className="h-5 w-5" />,
    [PropertyType.INDUSTRIAL]: <Factory className="h-5 w-5" />,
    [PropertyType.OTHER]: <MapPin className="h-5 w-5" />,
  };
  return icons[type] || <MapPin className="h-5 w-5" />;
}

export function PropertyCard({ property, onEdit, onView, isHighlighted }: PropertyCardProps) {
  const archive = useArchiveAction('real-estate');
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const {
    convert: convertNumber,
    convertExact: convert = convertNumber,
    secondaryCurrency: secCurrency,
    secondaryExchangeRate,
  } = useSecondaryConversion(property.currency);
  const { t: tc } = useTranslation('common');
  const { date: formatDate } = useDateFormatter();
  const { t } = useTranslation('realEstate');

  useEffect(() => {
    if (isHighlighted) {
      const element = document.getElementById(`property-${property.id}`);
      if (element) {
        element.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }, [isHighlighted, property.id]);

  const appreciationColor = (property.appreciation ?? 0) >= 0 ? 'text-success' : 'text-error';

  return (
    <>
      <Card
        id={`property-${property.id}`}
        className={cn(
          'selection-item min-w-0 p-4 sm:p-5 lg:p-6 [overflow-wrap:anywhere] hover:bg-surface-elevated transition-all duration-300 group cursor-pointer relative',
          isHighlighted &&
            'ring-2 ring-primary ring-offset-2 ring-offset-background bg-primary/5 shadow-lg scale-[1.02] z-30'
        )}
        onClick={event => activateRecord(event, () => onView(property.id))}
      >
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 mb-4">
          <div className="flex items-start gap-3 flex-1 min-w-[min(100%,7rem)]">
            {/* Icon */}
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary shrink-0">
              {getPropertyTypeIcon(property.propertyType)}
            </div>

            {/* Name and Type */}
            <div className="flex-1 min-w-0">
              <h3
                className="font-display text-base uppercase tracking-[0.06em] text-text-primary truncate"
                title={property.name}
              >
                <RecordTitleButton
                  onActivate={() => onView(property.id)}
                  className="block max-w-full truncate rounded-sm text-left uppercase focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
                >
                  {property.name}
                </RecordTitleButton>
              </h3>
              {property.acquisitionType && property.acquisitionType !== 'PURCHASE' && (
                <p className="text-xs text-text-secondary">
                  {t(`form.acquisitionTypes.${property.acquisitionType}`)}
                </p>
              )}
              <div
                className={cn(
                  'inline-block max-w-full truncate align-middle px-2 py-0.5 rounded-md text-xs font-medium border mt-1',
                  getPropertyTypeBadgeColor(property.propertyType)
                )}
              >
                {getPropertyTypeName(property.propertyType)}
              </div>
            </div>
          </div>

          {/* Actions */}
          <div
            className="selection-actions flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1 ml-auto"
            onClick={e => e.stopPropagation()}
          >
            <SelectionCheckbox id={property.id} />
            <RecordActionsMenu
              name={property.name}
              actions={[
                { label: tc('aria.editProperty'), icon: Edit2, onSelect: () => onEdit(property) },
                archive.action(property),
                {
                  label: tc('aria.deleteProperty'),
                  icon: Trash2,
                  onSelect: () => setShowDeleteDialog(true),
                  destructive: true,
                },
              ]}
            />
          </div>
        </div>

        {/* Cover image */}
        <PropertyCoverImage
          propertyId={property.id}
          placeholderIcon={getPropertyTypeIcon(property.propertyType)}
        />

        {/* Address */}
        <p className="text-sm text-text-secondary mb-3 line-clamp-2" title={property.address}>
          {property.address}
        </p>

        {/* Divider */}
        <div className="border-t border-border my-3" />

        {/* Property Details Grid */}
        <div className="space-y-2 text-sm [&>div]:flex [&>div]:flex-wrap [&>div]:items-baseline [&>div]:gap-x-2 [&>div>span]:min-w-0 [&>div>span]:max-w-full [&>div>span:last-child]:ml-auto [&>div>span:last-child]:text-right">
          {/* Purchase Date */}
          <div>
            <span className="text-text-secondary">
              {t(
                property.acquisitionType === 'PLANNED'
                  ? 'form.targetDate'
                  : property.acquisitionType === 'GIFT'
                    ? 'form.receivedDate'
                    : 'card.purchased'
              )}
            </span>
            <span className="text-text-primary font-medium">
              {formatDate(property.purchaseDate)}
            </span>
          </div>

          {/* Purchase Price */}
          <div>
            <span className="text-text-secondary">
              {t(
                property.acquisitionType === 'PLANNED'
                  ? 'form.targetPrice'
                  : property.acquisitionType === 'GIFT'
                    ? 'form.acquisitionCost'
                    : 'form.purchasePrice'
              )}
            </span>
            <span className="text-text-primary font-medium">
              <CurrencyAmount
                amount={decimalValue(property, 'purchasePrice') ?? property.purchasePrice}
                currency={property.currency}
                baseCurrency={property.baseCurrency}
                exchangeRate={decimalValue(property, 'exchangeRate') ?? property.exchangeRate}
                isConverted={property.isConverted}
              />
            </span>
          </div>

          {/* Current Value */}
          {property.acquisitionType !== 'PLANNED' && (
            <div>
              <span className="text-text-secondary">{t('form.currentValue')}</span>
              <span className="text-text-primary font-bold text-base">
                {/* REQ-10.3: Display property current value with base-currency conversion hint */}
                <ConvertedAmount
                  amount={decimalValue(property, 'currentValue') ?? property.currentValue}
                  currency={property.currency}
                  convertedAmount={
                    decimalValue(property, 'valueInBaseCurrency') ?? property.valueInBaseCurrency
                  }
                  baseCurrency={property.baseCurrency}
                  exchangeRate={decimalValue(property, 'exchangeRate') ?? property.exchangeRate}
                  isConverted={property.isConverted}
                  secondaryAmount={
                    decimalValue(property, 'valueInSecondaryCurrency') ??
                    property.valueInSecondaryCurrency
                  }
                  secondaryCurrency={property.secondaryCurrency}
                />
              </span>
            </div>
          )}
          {/* Appreciation */}
          {property.appreciation != null && property.appreciationPercentage != null && (
            <div>
              <span className="text-text-secondary">{t('card.appreciation')}</span>
              <span
                className={cn(
                  'font-medium flex flex-wrap items-baseline justify-end gap-x-1',
                  appreciationColor
                )}
              >
                <span className="flex min-w-0 max-w-full items-baseline">
                  <PrivateAmount inline>
                    {property.appreciationPercentage >= 0 ? '+' : ''}
                  </PrivateAmount>
                  <CurrencyAmount
                    amount={decimalValue(property, 'appreciation') ?? property.appreciation}
                    currency={property.currency}
                    baseCurrency={property.baseCurrency}
                    exchangeRate={decimalValue(property, 'exchangeRate') ?? property.exchangeRate}
                    isConverted={property.isConverted}
                    inline
                  />
                </span>
                <PrivateAmount inline>
                  ({property.appreciationPercentage >= 0 ? '+' : ''}
                  {formatDecimal(property.appreciationPercentage, 2)}%)
                </PrivateAmount>
              </span>
            </div>
          )}

          {/* Equity includes explicit financing as well as a primary mortgage. */}
          {property.acquisitionType !== 'PLANNED' &&
            (property.mortgageId || property.allocatedDebt > 0) &&
            property.equity != null && (
              <div>
                <span className="text-text-secondary">{t('card.equity')}</span>
                <span
                  className={`font-medium ${property.equity < 0 ? 'text-error' : 'text-success'}`}
                >
                  <CurrencyAmount
                    amount={decimalValue(property, 'equity') ?? property.equity}
                    currency={property.currency}
                    baseCurrency={property.baseCurrency}
                    exchangeRate={decimalValue(property, 'exchangeRate') ?? property.exchangeRate}
                    isConverted={property.isConverted}
                  />
                </span>
              </div>
            )}

          {/* Rental Income */}
          {property.rentalIncome && property.rentalIncome > 0 && (
            <div>
              <span className="text-text-secondary">{t('card.monthlyRent')}</span>
              <span className="text-primary font-medium">
                <CurrencyAmount
                  amount={decimalValue(property, 'rentalIncome') ?? property.rentalIncome}
                  currency={property.currency}
                  secondaryAmount={convert(
                    decimalValue(property, 'rentalIncome') ?? property.rentalIncome
                  )}
                  secondaryCurrency={secCurrency}
                  secondaryExchangeRate={secondaryExchangeRate}
                  inline
                  baseCurrency={property.baseCurrency}
                  exchangeRate={decimalValue(property, 'exchangeRate') ?? property.exchangeRate}
                  isConverted={property.isConverted}
                />
                {t('purchaseSection.perMonth')}
              </span>
            </div>
          )}
        </div>

        {/* Inactive Badge */}
        {!property.isActive && (
          <div className="mt-3 inline-flex items-center px-2 py-1 rounded-md bg-surface-elevated text-text-muted text-xs font-medium">
            {property.soldDate ? tc('ownership.sold') : t('card.inactive')}
          </div>
        )}
      </Card>

      {archive.dialog && <ArchiveDialog {...archive.dialog} />}
      {showDeleteDialog && (
        <PropertyDeleteDialog
          property={property}
          onCancel={() => setShowDeleteDialog(false)}
          onDeleted={() => setShowDeleteDialog(false)}
        />
      )}
    </>
  );
}
