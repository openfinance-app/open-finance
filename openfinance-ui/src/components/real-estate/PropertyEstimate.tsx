import { ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import type { PropertyMarketEstimate } from '@/types/realEstate';
import { decimalField, ExactDecimal } from '@/utils/exact-decimal';
import { formatExactNumber, formatPercentage } from '@/utils/format';

export function PropertyEstimate({ estimate }: { estimate?: PropertyMarketEstimate | null }) {
  const { t } = useTranslation('realEstate');
  const { date } = useDateFormatter();
  if (!estimate) return <p className="text-sm text-text-secondary">{t('market.unavailable')}</p>;
  const quarter = (day: string): string =>
    t('market.quarter', {
      year: day.slice(0, 4),
      quarter: Number(day.slice(5, 7)) / 3,
    });
  const improvements = decimalField(estimate, 'improvements', '0');
  const index = decimalField(estimate, 'index');
  const baseIndex = decimalField(estimate, 'baseIndex');
  const change = new ExactDecimal(index).dividedBy(baseIndex).minus(1).times(100);
  return (
    <details className="group text-sm open:border-b open:border-border">
      <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 font-medium text-text-primary hover:text-primary focus-visible:outline-2 focus-visible:outline-primary">
        <span className="text-balance">
          Notaires–INSEE · {t(`market.regions.${estimate.series}`)} · {quarter(estimate.quarter)}
        </span>
        <ChevronDown
          className="size-4 shrink-0 text-text-secondary group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <div className="space-y-3 pb-3 text-text-secondary">
        <p className="max-w-prose">{t('market.explanation')}</p>
        <dl className="grid gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-baseline [&>dd]:min-w-0 [&>dd]:font-mono [&>dd]:tabular-nums [&>dd]:text-text-primary [&>dd]:[overflow-wrap:anywhere] sm:[&>dd]:text-right">
          <dt>{t('market.reference', { date: date(estimate.referenceDate) })}</dt>
          <dd>
            <ConvertedAmount
              amount={decimalField(estimate, 'referenceValue')}
              currency={estimate.currency}
              conversionDate={estimate.referenceDate}
            />
          </dd>
          <dt>
            {t('market.change', {
              from: quarter(estimate.baseQuarter),
              to: quarter(estimate.quarter),
            })}
          </dt>
          <dd className="flex flex-wrap gap-x-2 sm:justify-end">
            <span>
              {formatExactNumber(index)} ÷ {formatExactNumber(baseIndex)}
            </span>
            <span>({formatPercentage(change.toNumber())})</span>
          </dd>
          {!new ExactDecimal(improvements).isZero() && (
            <>
              <dt>{t('market.improvements')}</dt>
              <dd>
                <ConvertedAmount amount={improvements} currency={estimate.currency} />
              </dd>
            </>
          )}
        </dl>
        <p>
          {t('market.updated', { date: date(estimate.published) })}{' '}
          <a
            className="underline underline-offset-2 hover:text-primary"
            href={`https://www.insee.fr/fr/statistiques/serie/${estimate.series}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t('market.source')}
          </a>
        </p>
      </div>
    </details>
  );
}
