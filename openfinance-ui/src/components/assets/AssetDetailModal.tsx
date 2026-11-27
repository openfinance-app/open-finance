import { LinkedText } from '@/components/ui/LinkedText';
import { toLocalISODate } from '@/utils/date';
import { useReportingCalendar } from '@/hooks/useReportingCalendar';
import { decimalValue, decimalField, ExactDecimal } from '@/utils/exact-decimal';
import { useAnimatedClose } from '@/hooks/useAnimatedClose';
import { useViewScroll } from '@/hooks/useViewScroll';
import { useViewState } from '@/hooks/useViewState';
import { OwnershipActions } from '@/components/assets/OwnershipActions';
import { apiErrorMessage } from '@/utils/api-error';
import { AssetReturn } from '@/components/assets/AssetReturn';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { formatExactNumber } from '@/utils/format';
import { AssetFinancingSection } from '@/components/assets/AssetFinancingSection';
/**
 * AssetDetailModal Component
 * Task 5.4.4: Create AssetDetailModal component
 *
 * Modal displaying detailed asset information with historical price chart
 */
import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  X,
  TrendingUp,
  TrendingDown,
  Edit,
  Trash2,
  Calendar,
  DollarSign,
  Hash,
} from 'lucide-react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import type { Asset } from '@/types/asset';
import { useHistoricalPrices } from '@/hooks/useMarketData';
import { getGainLossColor } from '@/utils/portfolio';
import { canRefreshAssetPrice } from '@/utils/asset-symbol';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { useSecondaryConversion } from '@/hooks/useSecondaryConversion';
import { LastUpdatedIndicator } from './LastUpdatedIndicator';
import { Button } from '@/components/ui/Button';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import {
  Tooltip as UITooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/Tooltip';
import { LoadingSkeleton } from '@/components/LoadingComponents';
import { cn } from '@/lib/utils';
import { AttachmentList, AttachmentUpload } from '@/components/attachments';
import { AttachmentEntityType } from '@/types/attachment';
import { AssetGallery } from './AssetGallery';
import { AssetCostsSection } from './AssetCostsSection';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { CurrencyAmount } from '@/components/ui/CurrencyAmount';
import { getAssetTypeName } from '@/hooks/useAssets';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';

interface AssetDetailModalProps {
  asset: Asset;
  onClose: () => void;
  onEdit?: (asset: Asset) => void;
  onCompletePurchase?: (asset: Asset) => void;
  onDelete?: (assetId: number) => void | Promise<void>;
}

export function AssetDetailModal({
  asset,
  onClose: onClosed,
  onEdit,
  onDelete,
  onCompletePurchase,
}: AssetDetailModalProps) {
  const { date: today } = useReportingCalendar();
  const { onClose, closing, onAnimationEnd } = useAnimatedClose(onClosed);
  const { format: formatCurrency } = useFormatCurrency();
  const {
    convert: convertChart,
    secondaryCurrency: secCurrencyChart,
    secondaryExchangeRate: secExRateChart,
  } = useSecondaryConversion(
    asset.isConverted && asset.baseCurrency ? asset.baseCurrency : asset.currency
  );
  const { t: tc } = useTranslation('common');
  const { date: formatDate } = useDateFormatter();
  const { t } = useTranslation('assets');
  const [timeRange, setTimeRange] = useViewState<'1M' | '3M' | '6M' | '1Y'>(
    `asset:${asset.id}:period`,
    '3M'
  );
  const detailScrollRef = useViewScroll(`asset:${asset.id}:scroll`);
  const [activeTab, setActiveTab] = useViewState<
    'overview' | 'costs' | 'financing' | 'gallery' | 'attachments'
  >(`asset:${asset.id}:tab`, 'overview');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Calculate date range based on selection
  const getDateRange = () => {
    const endDate = new Date(today);
    const startDate = new Date(today);

    switch (timeRange) {
      case '1M':
        startDate.setMonth(startDate.getMonth() - 1);
        break;
      case '3M':
        startDate.setMonth(startDate.getMonth() - 3);
        break;
      case '6M':
        startDate.setMonth(startDate.getMonth() - 6);
        break;
      case '1Y':
        startDate.setFullYear(startDate.getFullYear() - 1);
        break;
    }

    return {
      startDate: toLocalISODate(startDate),
      endDate: toLocalISODate(endDate),
    };
  };

  const { startDate, endDate } = getDateRange();
  const isConverted = asset.isConverted && !!asset.baseCurrency && !!asset.exchangeRate;
  const chartCurrency = isConverted && asset.baseCurrency ? asset.baseCurrency : asset.currency;
  const unitPrice = (field: 'currentPrice' | 'purchasePrice'): string => {
    const amount = new ExactDecimal(decimalValue(asset, field) ?? asset[field]);
    return (isConverted ? amount.times(decimalValue(asset, 'exchangeRate')!) : amount).toFixed();
  };
  const symbol = asset.symbol?.trim();
  const historySymbol =
    asset.type === 'CRYPTO' && symbol && !symbol.includes('-')
      ? `${symbol.toUpperCase()}-USD`
      : symbol;
  const {
    data: historicalData,
    isLoading: isLoadingHistory,
    isError: isHistoryError,
  } = useHistoricalPrices(historySymbol || null, startDate, endDate, chartCurrency);

  // Close modal on Escape key
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !showDeleteConfirm) onClose();
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [onClose, showDeleteConfirm]);

  const handleEdit = () => {
    onEdit?.(asset);
    onClose();
  };

  const handleDelete = () => {
    setDeleteError(null);
    setShowDeleteConfirm(true);
  };

  const handleConfirmDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await onDelete?.(asset.id);
      setShowDeleteConfirm(false);
      onClose();
    } catch (error) {
      setDeleteError(apiErrorMessage(error, t('deleteError')));
    } finally {
      setDeleting(false);
    }
  };

  // The API converts the quote currency using the exchange rate for each historical date.
  // Never apply the holding's current FX rate to this series or relabel unknown currencies.
  const historyCurrencyMismatch = historicalData?.some(item => item.currency !== chartCurrency);
  const historyUnavailable = isHistoryError || historyCurrencyMismatch;
  const chartData =
    historicalData?.map(item => ({
      date: formatDate(item.date),
      price: item.close,
    })) || [];

  const hasHistoricalData = !historyUnavailable && chartData.length > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Backdrop */}
      <div
        data-state={closing ? 'closed' : 'open'}
        className="detail-overlay absolute inset-0 bg-background/80 backdrop-blur-sm"
        onClick={onClose}
      />

      {/* Modal */}
      <div
        ref={detailScrollRef}
        data-state={closing ? 'closed' : 'open'}
        onAnimationEnd={onAnimationEnd}
        role="dialog"
        aria-modal="true"
        aria-label={asset.name}
        className="detail-panel relative bg-surface border border-border-strong rounded-[var(--radius-card)] shadow-plate-lift max-w-4xl w-full max-h-[90vh] overflow-y-auto m-4"
      >
        {/* Header */}
        <div className="sticky top-0 z-10 bg-surface px-6 py-4 flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold text-foreground">{asset.name}</h2>
            {asset.acquisitionType && asset.acquisitionType !== 'PURCHASE' && (
              <p className="text-sm text-text-secondary">
                {t(`form.acquisitionTypes.${asset.acquisitionType}`)}
              </p>
            )}
            {asset.symbol && <p className="text-sm text-muted-foreground">{asset.symbol}</p>}
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-background transition-colors"
            aria-label={tc('aria.closeModal')}
          >
            <X className="h-5 w-5 text-muted-foreground" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6">
          <div className="w-full">
            <nav
              aria-label={t('detail.navigation')}
              className="mb-4 flex gap-1 overflow-x-auto border-b border-border"
            >
              {(['overview', 'costs', 'financing', 'gallery', 'attachments'] as const)
                .filter(tab => tab !== 'financing' || asset.isPhysical)
                .map(tab => (
                  <button
                    key={tab}
                    type="button"
                    aria-pressed={activeTab === tab}
                    onClick={() => setActiveTab(tab)}
                    className={cn(
                      'whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium',
                      activeTab === tab
                        ? 'border-primary text-primary'
                        : 'border-transparent text-text-secondary hover:text-text-primary'
                    )}
                  >
                    {t(`detail.tabs.${tab === 'costs' && !asset.isPhysical ? 'operations' : tab}`)}
                  </button>
                ))}
            </nav>

            {/* Tab Content */}
            <div className="py-4 space-y-6">
              {activeTab === 'overview' && asset.type !== 'REAL_ESTATE' && (
                <OwnershipActions
                  showTradeActions={false}
                  target={{
                    id: asset.id,
                    name: asset.name,
                    currency: asset.currency,
                    quantity: decimalField(asset, 'quantity'),
                    currentValue: decimalField(asset, 'totalValue'),
                    purchaseDate: asset.purchaseDate,
                    financial: !asset.isPhysical,
                    accountId: asset.accountId,
                  }}
                  acquisitionType={asset.acquisitionType}
                  closed={asset.ownershipStatus === 'CLOSED'}
                  soldDate={asset.soldDate}
                  saleProceeds={asset.saleProceeds}
                  realizedGain={asset.realizedGain}
                  onComplete={onCompletePurchase ? () => onCompletePurchase(asset) : undefined}
                />
              )}
              {activeTab === 'overview' && asset.ownershipStatus !== 'CLOSED' && (
                <>
                  {asset.acquisitionType === 'PLANNED' && (
                    <p className="text-sm text-text-secondary">{t('plannedNotice')}</p>
                  )}
                  {asset.acquisitionType === 'GIFT' && asset.receivedValue == null && (
                    <p className="text-sm text-text-secondary">{t('performanceUnavailable')}</p>
                  )}
                  {/* Key Metrics */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {asset.acquisitionType !== 'PLANNED' && (
                      <div className="bg-background border border-border rounded-lg p-4">
                        <div className="flex items-center gap-2 mb-2">
                          <DollarSign className="h-4 w-4 text-muted-foreground" />
                          <span className="text-sm text-muted-foreground">
                            {t('detail.metrics.currentValue')}
                          </span>
                        </div>
                        <p className="text-2xl font-bold text-foreground">
                          {/* REQ-2.2: Display current value with base-currency conversion when available */}
                          <ConvertedAmount
                            amount={decimalValue(asset, 'totalValue') ?? asset.totalValue}
                            currency={asset.currency}
                            convertedAmount={
                              decimalValue(asset, 'valueInBaseCurrency') ??
                              asset.valueInBaseCurrency
                            }
                            baseCurrency={asset.baseCurrency}
                            exchangeRate={decimalValue(asset, 'exchangeRate') ?? asset.exchangeRate}
                            isConverted={asset.isConverted}
                            secondaryAmount={
                              decimalValue(asset, 'valueInSecondaryCurrency') ??
                              asset.valueInSecondaryCurrency
                            }
                            secondaryCurrency={asset.secondaryCurrency}
                          />
                        </p>
                        <p className="text-xs text-muted-foreground mt-1">
                          {formatExactNumber(decimalValue(asset, 'quantity') ?? asset.quantity)} ×{' '}
                          <ConvertedAmount
                            amount={unitPrice('currentPrice')}
                            currency={chartCurrency}
                            isConverted={false}
                            secondaryAmount={convertChart(unitPrice('currentPrice'))}
                            secondaryCurrency={secCurrencyChart}
                            secondaryExchangeRate={secExRateChart}
                            inline
                          />
                        </p>
                      </div>
                    )}
                    <div className="bg-background border border-border rounded-lg p-4">
                      <div className="flex items-center gap-2 mb-2">
                        <DollarSign className="h-4 w-4 text-muted-foreground" />
                        <span className="text-sm text-muted-foreground">
                          {t(
                            asset.acquisitionType === 'PLANNED'
                              ? 'form.targetPrice'
                              : 'detail.metrics.costBasis'
                          )}
                        </span>
                      </div>
                      <p className="text-2xl font-bold text-foreground">
                        {/* Cost basis converted to base currency using same rate as totalValue */}
                        <ConvertedAmount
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
                      </p>
                      <p className="text-xs text-muted-foreground mt-1">
                        {formatExactNumber(decimalValue(asset, 'quantity') ?? asset.quantity)} ×{' '}
                        <ConvertedAmount
                          amount={unitPrice('purchasePrice')}
                          currency={chartCurrency}
                          isConverted={false}
                          secondaryAmount={convertChart(unitPrice('purchasePrice'))}
                          secondaryCurrency={secCurrencyChart}
                          secondaryExchangeRate={secExRateChart}
                          inline
                        />
                      </p>
                    </div>

                    {asset.acquisitionType !== 'PLANNED' && (
                      <div className="bg-background border border-border rounded-lg p-4">
                        <div className="flex items-center gap-2 mb-2">
                          {(asset.unrealizedGain ?? 0) >= 0 ? (
                            <TrendingUp className="h-4 w-4 text-green-600" />
                          ) : (
                            <TrendingDown className="h-4 w-4 text-red-600" />
                          )}
                          <span className="text-sm text-muted-foreground">
                            {t('detail.metrics.gainLoss')}
                          </span>
                        </div>
                        <p
                          className={`text-2xl font-bold ${getGainLossColor(asset.unrealizedGain)}`}
                        >
                          {/* Gain/Loss converted to base currency using same rate */}
                          <AssetReturn asset={asset} mode="amount" />
                        </p>
                        <p className={`text-xs mt-1 ${getGainLossColor(asset.unrealizedGain)}`}>
                          <AssetReturn asset={asset} mode="percentage" />
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Historical Price Chart */}
                  {asset.symbol && (
                    <div className="bg-background border border-border rounded-lg p-6">
                      <div className="flex items-center justify-between mb-4">
                        <h3 className="flex items-center gap-2 text-lg font-semibold text-foreground">
                          {t('detail.sections.priceHistory')}
                          <HelpTooltip
                            text={t('detail.historyHint', { currency: chartCurrency })}
                          />
                        </h3>
                        <div className="flex gap-2">
                          {(['1M', '3M', '6M', '1Y'] as const).map(range => (
                            <button
                              key={range}
                              onClick={() => setTimeRange(range)}
                              className={`px-3 py-1 rounded text-sm transition-colors ${
                                timeRange === range
                                  ? 'bg-primary text-background font-medium'
                                  : 'bg-surface text-muted-foreground hover:text-foreground hover:bg-surface-elevated'
                              }`}
                            >
                              {range}
                            </button>
                          ))}
                        </div>
                      </div>

                      {isLoadingHistory && <LoadingSkeleton className="h-64" />}

                      {!isLoadingHistory && historyUnavailable && (
                        <p role="alert" className="text-sm text-error py-8">
                          {t('detail.historyError', { currency: chartCurrency })}
                        </p>
                      )}

                      {!isLoadingHistory && hasHistoricalData && (
                        <ResponsiveContainer width="100%" height={300} minWidth={0}>
                          <LineChart data={chartData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#333" />
                            <XAxis
                              dataKey="date"
                              stroke="#888"
                              tick={{ fill: '#888', fontSize: 12 }}
                            />
                            <YAxis
                              stroke="#888"
                              tick={{ fill: '#888', fontSize: 12 }}
                              tickFormatter={value =>
                                formatCurrency(value, chartCurrency, { compact: true })
                              }
                            />
                            <Tooltip
                              contentStyle={{
                                backgroundColor: '#1a1a1a',
                                border: '1px solid #333',
                                borderRadius: '8px',
                                color: '#fff',
                              }}
                              formatter={(value: number | undefined) => [
                                value != null ? formatCurrency(value, chartCurrency) : 'N/A',
                                t('detail.closingPrice'),
                              ]}
                            />
                            <Line
                              type="monotone"
                              dataKey="price"
                              stroke="#c5a254"
                              strokeWidth={2}
                              dot={false}
                              activeDot={{ r: 6 }}
                            />
                          </LineChart>
                        </ResponsiveContainer>
                      )}

                      {!isLoadingHistory && !historyUnavailable && !hasHistoricalData && (
                        <div className="flex items-center justify-center h-64 text-muted-foreground">
                          <p className="text-sm">
                            {asset.symbol
                              ? t('detail.noHistoricalData')
                              : t('detail.addSymbolForHistory')}
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Asset Details */}
                  <div className="bg-background border border-border rounded-lg p-6">
                    <h3 className="text-lg font-semibold text-foreground mb-4">
                      {t('detail.sections.assetDetails')}
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="flex items-start gap-3">
                        <Hash className="h-5 w-5 text-muted-foreground mt-0.5" />
                        <div>
                          <p className="text-sm text-muted-foreground">{t('detail.fields.type')}</p>
                          <p className="text-sm font-medium text-foreground">
                            {getAssetTypeName(asset.type)}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-start gap-3">
                        <Calendar className="h-5 w-5 text-muted-foreground mt-0.5" />
                        <div>
                          <p className="text-sm text-muted-foreground">
                            {t(
                              asset.acquisitionType === 'PLANNED'
                                ? 'form.targetDate'
                                : asset.acquisitionType === 'GIFT'
                                  ? 'form.receivedDate'
                                  : 'detail.fields.purchaseDate'
                            )}
                          </p>
                          <p className="text-sm font-medium text-foreground">
                            {formatDate(asset.purchaseDate)}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {asset.acquisitionType !== 'PLANNED' &&
                              t('detail.fields.daysHeld', { count: asset.holdingDays })}
                          </p>
                        </div>
                      </div>

                      {asset.acquisitionType === 'GIFT' && (
                        <div>
                          <p className="text-sm text-text-secondary">{t('form.receivedValue')}</p>
                          <p className="text-sm font-medium">
                            {asset.receivedValue == null ? (
                              t('notApplicable')
                            ) : (
                              <CurrencyAmount
                                amount={decimalValue(asset, 'receivedValue') ?? asset.receivedValue}
                                currency={asset.currency}
                                conversionDate={asset.purchaseDate}
                              />
                            )}
                          </p>
                        </div>
                      )}
                      {asset.accountName && (
                        <div className="flex items-start gap-3">
                          <DollarSign className="h-5 w-5 text-muted-foreground mt-0.5" />
                          <div>
                            <p className="text-sm text-muted-foreground">
                              {t('detail.fields.account')}
                            </p>
                            <p className="text-sm font-medium text-foreground">
                              {asset.accountName}
                            </p>
                          </div>
                        </div>
                      )}

                      <div className="flex items-start gap-3">
                        <Calendar className="h-5 w-5 text-muted-foreground mt-0.5" />
                        <div>
                          <p className="text-sm text-muted-foreground">
                            {t('detail.fields.lastUpdated')}
                          </p>
                          <LastUpdatedIndicator
                            lastUpdated={asset.lastUpdated}
                            showWarning={canRefreshAssetPrice(asset)}
                            size="sm"
                          />
                        </div>
                      </div>
                    </div>

                    {asset.notes && (
                      <div className="mt-4 pt-4 border-t border-border">
                        <p className="text-sm text-muted-foreground mb-2">
                          {t('detail.fields.notes')}
                        </p>
                        <p className="text-sm text-foreground">
                          <LinkedText text={asset.notes} />
                        </p>
                      </div>
                    )}
                  </div>
                </>
              )}

              {activeTab === 'costs' && <AssetCostsSection asset={asset} />}
              {activeTab === 'financing' && <AssetFinancingSection assetId={asset.id} />}
              {/* Gallery Tab (display only — upload/delete in Attachments tab) */}
              {activeTab === 'gallery' && <AssetGallery assetId={asset.id} />}

              {/* Attachments Tab */}
              {activeTab === 'attachments' && (
                <div className="space-y-4">
                  <AttachmentList entityType={AttachmentEntityType.ASSET} entityId={asset.id} />
                  <AttachmentUpload entityType={AttachmentEntityType.ASSET} entityId={asset.id} />
                </div>
              )}
            </div>

            {/* Actions */}
            <div className="flex flex-wrap justify-end gap-3 mt-6">
              <Button variant="secondary" onClick={onClose}>
                {t('detail.actions.close')}
              </Button>
              {onDelete && asset.type !== 'REAL_ESTATE' && (
                <Button variant="danger" onClick={handleDelete}>
                  <Trash2 className="h-4 w-4 mr-2" />
                  {t('detail.actions.delete')}
                </Button>
              )}
              {onEdit &&
                asset.ownershipStatus !== 'CLOSED' &&
                (asset.type === 'REAL_ESTATE' ? (
                  <TooltipProvider>
                    <UITooltip>
                      <TooltipTrigger asChild>
                        <span className="inline-flex">
                          <Button variant="primary" disabled>
                            <Edit className="h-4 w-4 mr-2" />
                            {t('detail.actions.edit')}
                          </Button>
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>{t('table.realEstateEditHint')}</TooltipContent>
                    </UITooltip>
                  </TooltipProvider>
                ) : (
                  <Button variant="primary" onClick={handleEdit}>
                    <Edit className="h-4 w-4 mr-2" />
                    {t('detail.actions.edit')}
                  </Button>
                ))}
            </div>

            <ConfirmationDialog
              open={showDeleteConfirm}
              onOpenChange={open => !deleting && setShowDeleteConfirm(open)}
              onConfirm={handleConfirmDelete}
              title={t('detail.deleteConfirm.title')}
              description={t('detail.deleteConfirm.message', { name: asset.name })}
              confirmText={t('detail.deleteConfirm.confirm')}
              variant="danger"
              loading={deleting}
            >
              {deleteError && (
                <p role="alert" className="text-sm text-error">
                  {deleteError}
                </p>
              )}
            </ConfirmationDialog>
          </div>
        </div>
      </div>
    </div>
  );
}
