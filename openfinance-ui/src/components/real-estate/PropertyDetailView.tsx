import { QueryError } from '@/components/ui/QueryError';
import { useArchiveAction } from '@/components/ownership/use-archive-action';
import { ArchiveDialog } from '@/components/ownership/ArchiveDialog';
import { UndoPurchaseButton } from '@/components/ownership/OwnershipRemovalDialog';
import { useState } from 'react';
import {
  DetailFooter,
  DetailAction,
  detailFrameClass,
  detailHeaderClass,
  detailTitleClass,
} from '@/components/ui/DetailPanel';
import { PropertyDeleteDialog } from '@/components/real-estate/PropertyDeleteDialog';
import { DetailTabs } from '@/components/ui/DetailTabs';
import { LinkedText } from '@/components/ui/LinkedText';
import { useToday } from '@/hooks/useReportingCalendar';
import { ExactDecimal, decimalValue, decimalField } from '@/utils/exact-decimal';
import { Link } from 'react-router';
import { useViewState } from '@/hooks/useViewState';
import { useAnimatedClose } from '@/hooks/useAnimatedClose';
import { AssetValuationHistory } from '@/components/assets/AssetValuationHistory';
import { OwnershipActions } from '@/components/assets/OwnershipActions';
import type { RealEstateProperty } from '@/types/realEstate';
import { formatDecimal } from '@/utils/format';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { AssetFinancingSection } from '@/components/assets/AssetFinancingSection';
/**
 * PropertyDetailView Component
 * Task 9.1.11: Create PropertyDetailView component
 *
 * Detailed view of a property with tabs for Overview, Equity, and ROI analysis
 */
import { useTranslation } from 'react-i18next';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { Card } from '@/components/ui/Card';
import { LoadingSkeleton } from '@/components/LoadingComponents';
import {
  Home,
  Building2,
  Mountain,
  Building,
  Factory,
  MapPin,
  TrendingUp,
  DollarSign,
  Calendar,
  MapPinIcon,
} from 'lucide-react';
import { useProperty, usePropertyEquity, usePropertyROI } from '@/hooks/useRealEstate';
import { PrivateAmount } from '@/components/ui/PrivateAmount';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { CurrencyAmount } from '@/components/ui/CurrencyAmount';
import {
  PropertyType,
  getPropertyTypeName,
  getPropertyTypeBadgeColor,
  formatAppreciation,
  calculatePropertyAge,
} from '@/types/realEstate';
import { AttachmentList, AttachmentUpload } from '@/components/attachments';
import { PropertyGallery } from './PropertyGallery';
import { PropertyMovementsSection } from './PropertyMovementsSection';
import { AttachmentEntityType } from '@/types/attachment';
import { cn } from '@/lib/utils';

interface PropertyDetailViewProps {
  propertyId: number;
  onEdit?: (property: RealEstateProperty) => void;
  onCompletePurchase?: (property: RealEstateProperty) => void;
  onClose: () => void;
}

// Icon mapping for property types
function getPropertyTypeIcon(type: string): React.ReactNode {
  const icons: Record<string, React.ReactNode> = {
    [PropertyType.RESIDENTIAL]: <Home className="h-6 w-6" />,
    [PropertyType.COMMERCIAL]: <Building2 className="h-6 w-6" />,
    [PropertyType.LAND]: <Mountain className="h-6 w-6" />,
    [PropertyType.MIXED_USE]: <Building className="h-6 w-6" />,
    [PropertyType.INDUSTRIAL]: <Factory className="h-6 w-6" />,
    [PropertyType.OTHER]: <MapPin className="h-6 w-6" />,
  };
  return icons[type] || <MapPin className="h-6 w-6" />;
}

type TabType =
  | 'overview'
  | 'valuations'
  | 'costs'
  | 'financing'
  | 'equity'
  | 'roi'
  | 'gallery'
  | 'attachments';

export function PropertyDetailView({
  propertyId,
  onClose: onClosed,
  onEdit,
  onCompletePurchase,
}: PropertyDetailViewProps) {
  const today = useToday();
  const { onClose, closing, onAnimationEnd } = useAnimatedClose(onClosed);
  const { t } = useTranslation('realEstate');
  const { t: tc } = useTranslation('common');
  const archive = useArchiveAction('real-estate', onClosed);
  const [removal, setRemoval] = useState<'delete' | 'undo' | null>(null);
  const { date: formatDate } = useDateFormatter();
  const [selectedTab, setActiveTab] = useViewState<TabType>(
    `property:${propertyId}:tab`,
    'overview'
  );

  const propertyQuery = useProperty(propertyId);
  const { data: property, isLoading: loadingProperty, error: propertyError } = propertyQuery;
  const equityQuery = usePropertyEquity(propertyId);
  const { data: equity, isLoading: loadingEquity } = equityQuery;
  const roiQuery = usePropertyROI(propertyId);
  const { data: roi, isLoading: loadingROI } = roiQuery;

  const isPlanned = property?.acquisitionType === 'PLANNED';
  const isGift = property?.acquisitionType === 'GIFT';
  const visible = (tab: TabType) =>
    !(isPlanned && tab === 'valuations') &&
    !((isPlanned || property?.ownershipStatus === 'CLOSED') && (tab === 'roi' || tab === 'equity'));
  const activeTab = visible(selectedTab) ? selectedTab : 'overview';

  return (
    <>
      <Dialog open={!closing} onOpenChange={open => !open && onClose()}>
        <DialogContent
          onAnimationEnd={onAnimationEnd}
          closeLabel={tc('aria.closeModal')}
          className={cn(detailFrameClass, 'max-w-4xl')}
        >
          {loadingProperty ? (
            <div className="space-y-4 p-4 sm:p-6">
              <DialogHeader>
                <DialogTitle className="sr-only">{t('propertyDetail.loading')}</DialogTitle>
              </DialogHeader>
              <LoadingSkeleton className="h-8 w-3/4" />
              <LoadingSkeleton className="h-64" />
            </div>
          ) : propertyError || !property ? (
            <>
              <DialogHeader className={detailHeaderClass}>
                <DialogTitle>{t('propertyDetail.title')}</DialogTitle>
              </DialogHeader>
              <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:px-6">
                <QueryError
                  message={t('propertyDetail.loadError')}
                  onRetry={() => void propertyQuery.refetch()}
                  retrying={propertyQuery.isFetching}
                />
              </div>
              <DetailFooter onClose={onClose} />
            </>
          ) : (
            <>
              {/* Header */}
              <DialogHeader className={cn('@container', detailHeaderClass)}>
                <div className="flex items-start gap-3">
                  <div className="hidden size-11 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary @3xs:flex">
                    {getPropertyTypeIcon(property.propertyType)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <DialogTitle title={property.name} className={cn('mb-1', detailTitleClass)}>
                      {property.name}
                    </DialogTitle>
                    <div className="flex items-center gap-2 flex-wrap">
                      <div
                        className={cn(
                          'inline-flex items-center px-2 py-1 rounded-md text-xs font-medium border',
                          getPropertyTypeBadgeColor(property.propertyType)
                        )}
                      >
                        {getPropertyTypeName(property.propertyType)}
                      </div>
                      {!property.isActive && (
                        <div className="inline-flex items-center px-2 py-1 rounded-md bg-surface-elevated text-text-muted text-xs font-medium border border-border">
                          {property.soldDate ? tc('ownership.sold') : t('card.inactive')}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </DialogHeader>

              <DetailTabs
                viewKey={`property:${propertyId}`}
                label={t('propertyDetail.sections')}
                activeTab={activeTab}
                onChange={setActiveTab}
                bodyClassName="space-y-6"
                tabs={(
                  [
                    'overview',
                    'valuations',
                    'costs',
                    'financing',
                    'equity',
                    'roi',
                    'gallery',
                    'attachments',
                  ] as const
                )
                  .filter(visible)
                  .map(key => ({
                    key,
                    label: t(`propertyDetail.tab.${key}`),
                    help: key === 'gallery' ? t('propertyDetail.gallery.hint') : undefined,
                  }))}
              >
                {activeTab === 'valuations' && <AssetValuationHistory asset={property} />}
                {activeTab === 'costs' && <PropertyMovementsSection property={property} />}
                {activeTab === 'financing' && property.assetId && (
                  <AssetFinancingSection assetId={property.assetId} />
                )}
                {/* Overview Tab */}
                {activeTab === 'overview' && property.assetId && (
                  <OwnershipActions
                    target={{
                      id: property.assetId,
                      name: property.name,
                      currency: property.currency,
                      quantity: '1',
                      currentValue: decimalField(property, 'currentValue'),
                      purchaseDate: property.purchaseDate,
                      property: true,
                    }}
                    acquisitionType={property.acquisitionType}
                    inactive={!property.isActive}
                    closed={property.ownershipStatus === 'CLOSED'}
                    soldDate={property.soldDate}
                    saleProceeds={property.saleProceeds}
                    realizedGain={property.realizedGain}
                    onComplete={onCompletePurchase ? () => onCompletePurchase(property) : undefined}
                  />
                )}
                {activeTab === 'overview' && property.ownershipStatus !== 'CLOSED' && (
                  <div className="space-y-6">
                    {isPlanned && (
                      <p className="text-sm text-text-secondary" role="status">
                        {t('plannedNotice')}
                      </p>
                    )}
                    {isGift && property.receivedValue == null && (
                      <p className="text-sm text-text-secondary" role="status">
                        {t('performanceUnavailable')}
                      </p>
                    )}
                    {/* Key Metrics Cards */}
                    {!isPlanned && (
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <Card className="p-4">
                          <div className="flex items-center gap-2 mb-1">
                            <DollarSign className="h-4 w-4 text-text-secondary" />
                            <p className="text-sm text-text-secondary">{t('form.currentValue')}</p>
                          </div>
                          <p className="text-2xl font-bold text-text-primary">
                            {/* REQ-2.4: Show converted base-currency value when available */}
                            <ConvertedAmount
                              amount={
                                decimalValue(property, 'currentValue') ?? property.currentValue
                              }
                              currency={property.currency}
                              convertedAmount={
                                decimalValue(property, 'valueInBaseCurrency') ??
                                property.valueInBaseCurrency
                              }
                              baseCurrency={property.baseCurrency}
                              exchangeRate={
                                decimalValue(property, 'exchangeRate') ?? property.exchangeRate
                              }
                              isConverted={property.isConverted}
                              secondaryAmount={
                                decimalValue(property, 'valueInSecondaryCurrency') ??
                                property.valueInSecondaryCurrency
                              }
                              secondaryCurrency={property.secondaryCurrency}
                            />
                          </p>
                        </Card>

                        <Card className="p-4">
                          <div className="flex items-center gap-2 mb-1">
                            <TrendingUp className="h-4 w-4 text-text-secondary" />
                            <p className="text-sm text-text-secondary">{t('card.appreciation')}</p>
                          </div>
                          {property.appreciation != null &&
                          property.appreciationPercentage != null ? (
                            <p
                              className={cn(
                                'text-2xl font-bold',
                                formatAppreciation(
                                  property.appreciation,
                                  property.appreciationPercentage,
                                  property.currency
                                ).color
                              )}
                            >
                              {property.appreciation >= 0 ? '+' : '-'}
                              <CurrencyAmount
                                amount={new ExactDecimal(
                                  decimalValue(property, 'appreciation') ?? property.appreciation
                                )
                                  .abs()
                                  .toFixed()}
                                currency={property.currency}
                                baseCurrency={property.baseCurrency}
                                exchangeRate={
                                  decimalValue(property, 'exchangeRate') ?? property.exchangeRate
                                }
                                isConverted={property.isConverted}
                                inline
                              />{' '}
                              ({property.appreciation >= 0 ? '+' : ''}
                              {formatDecimal(property.appreciationPercentage, 2)}%)
                            </p>
                          ) : (
                            <p className="text-2xl font-bold text-text-muted">
                              {t('propertyDetail.na')}
                            </p>
                          )}
                        </Card>

                        <Card className="p-4">
                          <div className="flex items-center gap-2 mb-1">
                            <Calendar className="h-4 w-4 text-text-secondary" />
                            <p className="text-sm text-text-secondary">
                              {t('propertyDetail.propertyAgeLabel')}
                            </p>
                          </div>
                          <p className="text-2xl font-bold text-text-primary">
                            {t('propertyDetail.propertyAge', {
                              years: calculatePropertyAge(property.purchaseDate, today),
                            })}
                          </p>
                        </Card>
                      </div>
                    )}
                    {/* Property Details */}
                    <Card className="p-6">
                      <h3 className="plate-label  mb-4">{t('propertyDetail.title')}</h3>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <p className="text-sm text-text-secondary mb-1">{t('form.address')}</p>
                          <p className="text-text-primary">{property.address}</p>
                        </div>

                        <div>
                          <p className="text-sm text-text-secondary mb-1">
                            {t(
                              isPlanned
                                ? 'form.targetDate'
                                : isGift
                                  ? 'form.receivedDate'
                                  : 'form.purchaseDate'
                            )}
                          </p>
                          <p className="text-text-primary">{formatDate(property.purchaseDate)}</p>
                        </div>

                        <div>
                          <p className="text-sm text-text-secondary mb-1">
                            {t(
                              isPlanned
                                ? 'form.targetPrice'
                                : isGift
                                  ? 'form.acquisitionCost'
                                  : 'form.purchasePrice'
                            )}
                          </p>
                          <p className="text-text-primary">
                            <CurrencyAmount
                              amount={
                                decimalValue(property, 'purchasePrice') ?? property.purchasePrice
                              }
                              currency={property.currency}
                              baseCurrency={property.baseCurrency}
                              exchangeRate={
                                decimalValue(property, 'exchangeRate') ?? property.exchangeRate
                              }
                              isConverted={property.isConverted}
                            />
                          </p>
                        </div>

                        {isGift && (
                          <div>
                            <p className="text-sm text-text-secondary mb-1">
                              {t('form.receivedValue')}
                            </p>
                            <p className="text-text-primary">
                              {property.receivedValue == null ? (
                                t('propertyDetail.na')
                              ) : (
                                <CurrencyAmount
                                  amount={
                                    decimalValue(property, 'receivedValue') ??
                                    property.receivedValue
                                  }
                                  currency={property.currency}
                                  conversionDate={property.purchaseDate}
                                />
                              )}
                            </p>
                          </div>
                        )}
                        <div>
                          <p className="text-sm text-text-secondary mb-1">{t('form.currency')}</p>
                          <p className="text-text-primary">{property.currency}</p>
                        </div>

                        {property.mortgageName && (
                          <div>
                            <p className="text-sm text-text-secondary mb-1">
                              {t('propertyDetail.linkedMortgage')}
                            </p>
                            <p className="text-text-primary">{property.mortgageName}</p>
                          </div>
                        )}

                        {property.rentalIncome && property.rentalIncome > 0 && (
                          <div>
                            <p className="text-sm text-text-secondary mb-1">
                              {t('propertyDetail.monthlyRentalIncome')}
                            </p>
                            <p className="text-primary font-medium">
                              <CurrencyAmount
                                amount={
                                  decimalValue(property, 'rentalIncome') ?? property.rentalIncome
                                }
                                currency={property.currency}
                                baseCurrency={property.baseCurrency}
                                exchangeRate={
                                  decimalValue(property, 'exchangeRate') ?? property.exchangeRate
                                }
                                isConverted={property.isConverted}
                                inline
                              />
                              /mo
                            </p>
                          </div>
                        )}
                      </div>
                    </Card>

                    {/* Location */}
                    {(property.latitude != null || property.longitude != null) && (
                      <Card className="p-6">
                        <h3 className="plate-label  mb-4 flex items-center gap-2">
                          <MapPinIcon className="h-5 w-5" />
                          {t('propertyDetail.location')}
                        </h3>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {property.latitude != null && (
                            <div>
                              <p className="text-sm text-text-secondary mb-1">
                                {t('propertyDetail.latitude')}
                              </p>
                              <p className="text-text-primary font-mono">
                                {property.latitude.toFixed(6)}
                              </p>
                            </div>
                          )}
                          {property.longitude != null && (
                            <div>
                              <p className="text-sm text-text-secondary mb-1">
                                {t('propertyDetail.longitude')}
                              </p>
                              <p className="text-text-primary font-mono">
                                {property.longitude.toFixed(6)}
                              </p>
                            </div>
                          )}
                        </div>
                        <p className="mt-3 text-xs text-text-tertiary">
                          {t('propertyDetail.futureMap')}
                        </p>
                      </Card>
                    )}

                    {/* Notes */}
                    {property.notes && (
                      <Card className="p-6">
                        <h3 className="plate-label  mb-3">{t('propertyDetail.notes')}</h3>
                        <p className="text-text-secondary whitespace-pre-wrap">
                          <LinkedText text={property.notes} />
                        </p>
                      </Card>
                    )}

                    {/* Costs + Loan movements (Task 8) */}
                  </div>
                )}

                {/* Equity Tab */}
                {!isPlanned && activeTab === 'equity' && (
                  <div className="space-y-6">
                    {loadingEquity ? (
                      <LoadingSkeleton className="h-64" />
                    ) : equity && !equityQuery.error ? (
                      <>
                        {/* Equity Summary Card */}
                        <Card
                          className={cn(
                            'p-6',
                            equity.equity < 0
                              ? 'bg-error/5 border-error/20'
                              : 'bg-gradient-to-br from-green-500/10 to-green-500/5 border-green-500/20'
                          )}
                        >
                          <h3 className="plate-label  mb-4">
                            {t('propertyDetail.propertyEquity')}
                          </h3>
                          <p
                            className={cn(
                              'text-4xl font-bold mb-2',
                              equity.equity < 0 ? 'text-error' : 'text-success'
                            )}
                          >
                            <CurrencyAmount
                              amount={decimalValue(equity, 'equity') ?? equity.equity}
                              currency={equity.currency}
                              baseCurrency={property.baseCurrency}
                              exchangeRate={
                                decimalValue(property, 'exchangeRate') ?? property.exchangeRate
                              }
                              isConverted={property.isConverted}
                            />
                          </p>
                          <p className="text-text-secondary">
                            {t('propertyDetail.percentOfValue', {
                              percentage:
                                equity.equityPercentage != null
                                  ? formatDecimal(equity.equityPercentage, 2)
                                  : '—',
                            })}
                          </p>
                        </Card>

                        {/* Equity Calculation */}
                        <Card className="p-6">
                          <h3 className="plate-label  mb-4">
                            {t('propertyDetail.equityCalculation')}
                          </h3>

                          <div className="space-y-4">
                            {/* Current Value */}
                            <div className="flex justify-between items-center text-lg">
                              <span className="text-text-secondary">{t('form.currentValue')}</span>
                              <span className="text-text-primary font-semibold">
                                <CurrencyAmount
                                  amount={
                                    decimalValue(equity, 'currentValue') ?? equity.currentValue
                                  }
                                  currency={equity.currency}
                                  baseCurrency={property.baseCurrency}
                                  exchangeRate={
                                    decimalValue(property, 'exchangeRate') ?? property.exchangeRate
                                  }
                                  isConverted={property.isConverted}
                                />
                              </span>
                            </div>

                            {/* Mortgage Balance */}
                            {(equity.hasMortgage || equity.mortgageBalance > 0) && (
                              <>
                                <div className="flex justify-between items-center text-lg">
                                  <span className="text-text-secondary">
                                    {t('propertyDetail.mortgageBalance')}
                                  </span>
                                  <span className="text-error font-semibold">
                                    -{' '}
                                    <CurrencyAmount
                                      amount={
                                        decimalValue(equity, 'mortgageBalance') ??
                                        equity.mortgageBalance
                                      }
                                      currency={equity.currency}
                                      baseCurrency={property.baseCurrency}
                                      exchangeRate={
                                        decimalValue(property, 'exchangeRate') ??
                                        property.exchangeRate
                                      }
                                      isConverted={property.isConverted}
                                      inline
                                    />
                                  </span>
                                </div>

                                <div className="border-t border-border pt-4">
                                  <div className="flex justify-between items-center text-xl">
                                    <span className="text-text-primary font-semibold">
                                      {t('propertyDetail.totalEquity')}
                                    </span>
                                    <span
                                      className={cn(
                                        'font-bold',
                                        equity.equity < 0 ? 'text-error' : 'text-success'
                                      )}
                                    >
                                      <CurrencyAmount
                                        amount={decimalValue(equity, 'equity') ?? equity.equity}
                                        currency={equity.currency}
                                        baseCurrency={property.baseCurrency}
                                        exchangeRate={
                                          decimalValue(property, 'exchangeRate') ??
                                          property.exchangeRate
                                        }
                                        isConverted={property.isConverted}
                                      />
                                    </span>
                                  </div>
                                </div>
                              </>
                            )}

                            {/* Visual Bar */}
                            <div className="mt-6">
                              <div className="flex justify-between text-sm text-text-secondary mb-2">
                                <span>{t('propertyDetail.equityVsDebt')}</span>
                                <span>
                                  {t('propertyDetail.equityPercent', {
                                    percentage:
                                      equity.equityPercentage != null
                                        ? formatDecimal(equity.equityPercentage, 1)
                                        : '—',
                                  })}
                                </span>
                              </div>
                              <div className="h-4 bg-surface rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-green-500 transition-all duration-300"
                                  style={{
                                    width: `${Math.min(100, Math.max(0, equity.equityPercentage ?? 0))}%`,
                                  }}
                                />
                              </div>
                              <div className="flex justify-between text-xs text-text-tertiary mt-1">
                                <span>0%</span>
                                <span>100%</span>
                              </div>
                            </div>
                          </div>

                          {!equity.hasMortgage && equity.mortgageBalance === 0 && (
                            <p className="mt-4 text-sm text-text-tertiary italic">
                              {t('propertyDetail.noMortgage')}
                            </p>
                          )}

                          {equity.mortgageId && (
                            <p className="mt-4 text-sm text-text-secondary">
                              <Link
                                to={`/liabilities?highlight=${equity.mortgageId}`}
                                className="text-link"
                              >
                                {t('propertyDetail.viewMortgage')}
                              </Link>
                            </p>
                          )}
                        </Card>
                      </>
                    ) : (
                      <QueryError
                        message={t('propertyDetail.loadEquityError')}
                        onRetry={() => void equityQuery.refetch()}
                        retrying={equityQuery.isFetching}
                      />
                    )}
                  </div>
                )}

                {/* ROI Analysis Tab */}
                {!isPlanned && property.ownershipStatus !== 'CLOSED' && activeTab === 'roi' && (
                  <div className="space-y-6">
                    {loadingROI ? (
                      <LoadingSkeleton className="h-64" />
                    ) : roi && !roiQuery.error ? (
                      <>
                        {/* Overall ROI Summary */}
                        <Card className="p-6 bg-gradient-to-br from-primary/10 to-primary/5 border-primary/20">
                          <h3 className="plate-label  mb-4">{t('propertyDetail.totalROI')}</h3>
                          <p className="text-4xl font-bold text-primary mb-2">
                            <PrivateAmount>
                              {roi.totalROI != null
                                ? `${formatDecimal(roi.totalROI, 2)}%`
                                : t('propertyDetail.na')}
                            </PrivateAmount>
                          </p>
                          <p className="text-text-secondary">
                            {roi.annualizedReturn == null
                              ? `${t('propertyDetail.annualizedReturnLabel')}: ${t('propertyDetail.na')}`
                              : t('propertyDetail.annualizedReturn', {
                                  value:
                                    roi.annualizedReturn != null
                                      ? formatDecimal(roi.annualizedReturn, 2)
                                      : t('propertyDetail.na'),
                                })}
                          </p>
                          <p className="text-sm text-text-secondary">
                            {t('propertyDetail.annualizedReturnConvention')}
                          </p>
                          {roi.yearsOwned != null && (
                            <p className="text-sm text-text-tertiary mt-2">
                              {t('propertyDetail.holdingPeriod', { years: roi.yearsOwned })}
                            </p>
                          )}
                        </Card>

                        {/* Appreciation Section */}
                        <Card className="p-6">
                          <h3 className="plate-label  mb-4">{t('card.appreciation')}</h3>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div>
                              <p className="text-sm text-text-secondary mb-1">
                                {t('propertyDetail.performanceBasis')}
                              </p>
                              <p className="text-text-primary font-medium">
                                {roi.performanceBasis == null ? (
                                  t('propertyDetail.na')
                                ) : (
                                  <CurrencyAmount
                                    amount={
                                      decimalValue(roi, 'performanceBasis') ?? roi.performanceBasis
                                    }
                                    currency={roi.currency}
                                    baseCurrency={property.baseCurrency}
                                    exchangeRate={
                                      decimalValue(property, 'exchangeRate') ??
                                      property.exchangeRate
                                    }
                                    isConverted={property.isConverted}
                                  />
                                )}
                              </p>
                            </div>

                            <div>
                              <p className="text-sm text-text-secondary mb-1">
                                {t('form.currentValue')}
                              </p>
                              <p className="text-text-primary font-medium">
                                <CurrencyAmount
                                  amount={decimalValue(roi, 'currentValue') ?? roi.currentValue}
                                  currency={roi.currency}
                                  baseCurrency={property.baseCurrency}
                                  exchangeRate={
                                    decimalValue(property, 'exchangeRate') ?? property.exchangeRate
                                  }
                                  isConverted={property.isConverted}
                                />
                              </p>
                            </div>

                            <div>
                              <p className="text-sm text-text-secondary mb-1">
                                {t('propertyDetail.totalAppreciation')}
                              </p>
                              <p
                                className={cn(
                                  'font-bold text-lg',
                                  roi.appreciation == null
                                    ? 'text-text-muted'
                                    : roi.appreciation >= 0
                                      ? 'text-success'
                                      : 'text-error'
                                )}
                              >
                                {roi.appreciation == null ? (
                                  t('propertyDetail.na')
                                ) : (
                                  <>
                                    {roi.appreciation >= 0 ? '+' : '-'}
                                    <CurrencyAmount
                                      amount={new ExactDecimal(
                                        decimalValue(roi, 'appreciation') ?? roi.appreciation
                                      )
                                        .abs()
                                        .toFixed()}
                                      currency={roi.currency}
                                      baseCurrency={property.baseCurrency}
                                      exchangeRate={
                                        decimalValue(property, 'exchangeRate') ??
                                        property.exchangeRate
                                      }
                                      isConverted={property.isConverted}
                                      inline
                                    />{' '}
                                    (
                                    {roi.appreciationPercentage != null
                                      ? `${formatDecimal(roi.appreciationPercentage, 2)}%`
                                      : t('propertyDetail.na')}
                                    )
                                  </>
                                )}
                              </p>
                            </div>

                            <div>
                              <p className="text-sm text-text-secondary mb-1">
                                {t('propertyDetail.annualizedReturnLabel')}
                              </p>
                              <p className="text-primary font-bold text-lg">
                                {roi.annualizedReturn != null
                                  ? `${formatDecimal(roi.annualizedReturn, 2)}%`
                                  : t('propertyDetail.na')}
                              </p>
                            </div>
                          </div>
                        </Card>

                        {/* Rental Income Section */}
                        {roi.isRentalProperty && roi.monthlyRentalIncome != null && (
                          <Card className="p-6">
                            <h3 className="plate-label  mb-4">
                              {t('propertyDetail.rentalIncome')}
                            </h3>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                              <div>
                                <p className="text-sm text-text-secondary mb-1">
                                  {t('propertyDetail.monthlyRentalIncome')}
                                </p>
                                <p className="text-primary font-bold text-lg">
                                  <CurrencyAmount
                                    amount={
                                      decimalValue(roi, 'monthlyRentalIncome') ??
                                      roi.monthlyRentalIncome
                                    }
                                    currency={roi.currency}
                                    baseCurrency={property.baseCurrency}
                                    exchangeRate={
                                      decimalValue(property, 'exchangeRate') ??
                                      property.exchangeRate
                                    }
                                    isConverted={property.isConverted}
                                    inline
                                  />
                                  /mo
                                </p>
                              </div>

                              {roi.totalRentalIncome != null && (
                                <div>
                                  <p className="text-sm text-text-secondary mb-1">
                                    {t('propertyDetail.totalRentalIncome')}
                                  </p>
                                  <p className="text-text-primary font-medium">
                                    <CurrencyAmount
                                      amount={
                                        decimalValue(roi, 'totalRentalIncome') ??
                                        roi.totalRentalIncome
                                      }
                                      currency={roi.currency}
                                      baseCurrency={property.baseCurrency}
                                      exchangeRate={
                                        decimalValue(property, 'exchangeRate') ??
                                        property.exchangeRate
                                      }
                                      isConverted={property.isConverted}
                                    />
                                  </p>
                                </div>
                              )}

                              {roi.rentalYield != null && (
                                <div className="md:col-span-2">
                                  <p className="text-sm text-text-secondary mb-1">
                                    {t('propertyDetail.rentalYield')}
                                  </p>
                                  <p className="text-success font-bold text-lg">
                                    {t('propertyDetail.rentalYieldValue', {
                                      percentage: formatDecimal(roi.rentalYield, 2),
                                    })}
                                  </p>
                                  <p className="text-xs text-text-tertiary mt-1">
                                    {t('propertyDetail.basedOnCurrentValue')}
                                  </p>
                                </div>
                              )}
                            </div>
                          </Card>
                        )}
                      </>
                    ) : (
                      <QueryError
                        message={t('propertyDetail.loadROIError')}
                        onRetry={() => void roiQuery.refetch()}
                        retrying={roiQuery.isFetching}
                      />
                    )}
                  </div>
                )}
                {/* Gallery Tab (display only — upload/delete in Attachments tab) */}
                {activeTab === 'gallery' && <PropertyGallery propertyId={propertyId} />}
                {/* Attachments Tab */}
                {activeTab === 'attachments' && (
                  <div className="space-y-4 py-4">
                    <AttachmentList
                      entityType={AttachmentEntityType.REAL_ESTATE}
                      entityId={propertyId}
                    />
                    <AttachmentUpload
                      entityType={AttachmentEntityType.REAL_ESTATE}
                      entityId={propertyId}
                    />
                  </div>
                )}
              </DetailTabs>
              <DetailFooter
                onClose={onClose}
                onEdit={onEdit ? () => onEdit(property) : undefined}
                onDelete={() => setRemoval('delete')}
                ownershipActions={
                  <>
                    <DetailAction action={archive.action(property)} />
                    <UndoPurchaseButton
                      resource="real-estate"
                      item={property}
                      onSelect={() => setRemoval('undo')}
                    />
                  </>
                }
              />
              {archive.dialog && <ArchiveDialog {...archive.dialog} />}
              {removal && (
                <PropertyDeleteDialog
                  property={property}
                  undoPurchase={removal === 'undo'}
                  onCancel={() => setRemoval(null)}
                  onDeleted={onClosed}
                />
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
