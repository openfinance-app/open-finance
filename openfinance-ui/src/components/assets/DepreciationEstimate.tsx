import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import type { Asset, AssetType, AssetValuation, AssetValuationHistory } from '@/types/asset';
import { decimalField, ExactDecimal } from '@/utils/exact-decimal';
import { holdsValue, referenceValuation } from '@/utils/physical-depreciation';

export function EstimateHint({
  type,
  reference,
  savedSchedule,
}: {
  type: AssetType;
  reference?: AssetValuation;
  savedSchedule?: boolean;
}) {
  const { t } = useTranslation('assets');
  const { date } = useDateFormatter();
  if (savedSchedule) return t('valuation.savedSchedule');
  if (holdsValue(type)) return t('valuation.holdHint');
  return reference
    ? t('valuation.automaticFromValuation', { date: date(reference.effectiveDate) })
    : t('valuation.automaticHint');
}

export function DepreciationEstimate({
  asset,
  history,
}: {
  asset: Asset;
  history: AssetValuationHistory;
}) {
  const { t } = useTranslation('assets');
  const { date } = useDateFormatter();
  const entry = history.entries[0];
  const reference = referenceValuation(asset.purchaseDate, {
    history,
    start: entry.effectiveDate,
    entry,
  });
  const basis = reference
    ? decimalField(reference, 'value')
    : decimalField(entry, 'depreciationBasis', decimalField(asset, 'depreciationBasis'));
  const adjusted = decimalField(asset, 'conditionAdjustedValue');
  const increase = decimalField(asset, 'automaticIncrease', '0');
  const amounts = [
    [
      reference
        ? t('valuation.valuationAt', { date: date(reference.effectiveDate) })
        : t('valuation.basisAt', { date: date(asset.purchaseDate) }),
      basis,
    ],
    [
      t('valuation.decrease'),
      basis && adjusted && new ExactDecimal(adjusted).minus(basis).toFixed(),
    ],
    [t('valuation.increases'), increase],
  ];
  return (
    <details className="group text-sm open:border-b open:border-border">
      <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 font-medium hover:text-primary focus-visible:outline-2 focus-visible:outline-primary">
        {t('valuation.calculation')}
        <ChevronDown
          className="size-4 shrink-0 text-text-secondary group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <div className="space-y-3 pb-3">
        <p className="max-w-prose text-text-secondary">
          {entry.depreciationRate != null
            ? t('valuation.savedSchedule')
            : holdsValue(asset.type)
              ? t('valuation.holdHint')
              : t('valuation.curve')}
        </p>
        <dl className="space-y-1">
          {amounts
            .filter(
              ([, amount], index) => amount && (index === 0 || !new ExactDecimal(amount).isZero())
            )
            .map(([label, amount]) => (
              <div
                key={label}
                className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1"
              >
                <dt className="text-text-secondary">{label}</dt>
                <dd className="font-mono tabular-nums">
                  <ConvertedAmount amount={amount} currency={asset.currency} />
                </dd>
              </div>
            ))}
        </dl>
        <p className="text-text-secondary">{t('valuation.modelLimit')}</p>
      </div>
    </details>
  );
}
