import { decimalValue } from '@/utils/exact-decimal';
import { formatDecimal } from '@/utils/format';
import { useTranslation } from 'react-i18next';
import { TriangleAlert } from 'lucide-react';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { useSecondaryConversion } from '@/hooks/useSecondaryConversion';
import type { LiabilityTotals } from '@/types/portfolio-totals';

interface LiabilitySummaryCardsProps {
  totals: LiabilityTotals;
  filteredTotals?: LiabilityTotals;
}

export function LiabilitySummaryCards({
  totals: globalTotals,
  filteredTotals,
}: LiabilitySummaryCardsProps) {
  const baseCurrency = globalTotals.currency;
  const {
    convert: convertNumber,
    convertExact: convert = convertNumber,
    secondaryCurrency: secCurrency,
    secondaryExchangeRate,
  } = useSecondaryConversion(baseCurrency);
  const { t } = useTranslation('liabilities');

  function weightedAvgRate(totals: LiabilityTotals) {
    return totals.weightedAverageRate == null
      ? t('rateUnavailable')
      : `${formatDecimal(totals.weightedAverageRate, 2)}%`;
  }

  function amount(
    totals: LiabilityTotals,
    field: 'totalBalance' | 'totalPrincipal' | 'totalMinimumPayment'
  ) {
    const value = decimalValue(totals, field) ?? totals[field];
    return (
      <ConvertedAmount
        amount={value}
        currency={totals.currency}
        isConverted={false}
        secondaryAmount={convert(value)}
        secondaryCurrency={secCurrency}
        secondaryExchangeRate={secondaryExchangeRate}
        inline
      />
    );
  }

  /** Comma-separated list of currencies excluded from the global total */
  const excludedNote =
    globalTotals.excludedCurrencies.length > 0
      ? t('summary.noRate', { currencies: globalTotals.excludedCurrencies.join(', ') })
      : null;

  return (
    <div className="grid grid-cols-1 @lg/workspace:grid-cols-2 @min-[60rem]/workspace:grid-cols-4 gap-4">
      {/* Card 1: Total Liabilities */}
      <div className="record-card @container p-4 bg-surface border border-border rounded-lg hover:border-primary/30 transition-colors">
        <div className="text-sm text-text-secondary mb-1">{t('summary.totalLiabilities')}</div>
        <div className="text-2xl @max-[13rem]:text-xl font-bold text-text-primary">
          {amount(globalTotals, 'totalBalance')}
        </div>
        <div className="text-xs text-text-tertiary mt-1">
          {t('summary.liabilityCount', { count: globalTotals.count })}
        </div>
        {excludedNote && (
          <div className="mt-1 flex items-center gap-1 text-xs text-warning">
            <HelpTooltip
              text={t('dashboard:institutionBreakdown.missingRates')}
              icon={TriangleAlert}
              className="text-warning"
            />
            {excludedNote}
          </div>
        )}
        {filteredTotals && (
          <div className="text-xs text-text-tertiary mt-1">
            {t('summary.filtered')}: {amount(filteredTotals, 'totalBalance')}
          </div>
        )}
      </div>

      {/* Card 2: Total Principal */}
      <div className="record-card @container p-4 bg-surface border border-border rounded-lg hover:border-primary/30 transition-colors">
        <div className="text-sm text-text-secondary mb-1">{t('summary.originalPrincipal')}</div>
        <div className="text-2xl @max-[13rem]:text-xl font-bold text-text-primary">
          {amount(globalTotals, 'totalPrincipal')}
        </div>
        <div className="text-xs text-text-tertiary mt-1">
          {t('summary.liabilityCount', { count: globalTotals.count })}
        </div>
        {filteredTotals && (
          <div className="text-xs text-text-tertiary">
            {t('summary.filtered')}: {amount(filteredTotals, 'totalPrincipal')}
            <span className="ml-1">{t('summary.shownCount', { count: filteredTotals.count })}</span>
          </div>
        )}
      </div>

      {/* Card 3: Average Interest Rate */}
      <div className="record-card @container p-4 bg-surface border border-border rounded-lg hover:border-primary/30 transition-colors">
        <div className="text-sm text-text-secondary mb-1">{t('summary.avgInterestRate')}</div>
        <div className="text-2xl @max-[13rem]:text-xl font-bold text-text-primary">
          {weightedAvgRate(globalTotals)}
        </div>
        <div className="text-xs text-text-tertiary mt-1">
          {globalTotals.interestBearingCount > 0
            ? t('summary.withInterest', { count: globalTotals.interestBearingCount })
            : t('summary.noInterestSet')}
        </div>
        {filteredTotals && (
          <div className="text-xs text-text-tertiary">
            {t('summary.filtered')}: {weightedAvgRate(filteredTotals)}
          </div>
        )}
      </div>

      {/* Card 4: Monthly Payments */}
      <div className="record-card @container p-4 bg-surface border border-border rounded-lg hover:border-primary/30 transition-colors">
        <div className="text-sm text-text-secondary mb-1">{t('summary.monthlyPayments')}</div>
        <div className="text-2xl @max-[13rem]:text-xl font-bold text-text-primary">
          {globalTotals.missingPayments > 0
            ? t('summary.incompletePayments')
            : amount(globalTotals, 'totalMinimumPayment')}
        </div>
        <div className="text-xs text-text-tertiary mt-1">
          {globalTotals.missingPayments > 0
            ? t('summary.missingPayments', { count: globalTotals.missingPayments })
            : globalTotals.totalMinimumPayment > 0
              ? t('summary.minimumDue')
              : t('summary.noPaymentsSet')}
        </div>
        {filteredTotals && (
          <div className="text-xs text-text-tertiary">
            {t('summary.filteredLabel')}
            {filteredTotals.missingPayments > 0
              ? t('summary.incompletePayments')
              : amount(filteredTotals, 'totalMinimumPayment')}
          </div>
        )}
      </div>
    </div>
  );
}
