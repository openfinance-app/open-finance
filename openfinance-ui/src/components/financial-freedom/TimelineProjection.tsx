import { decimalValue, ExactDecimal } from '@/utils/exact-decimal';
import { useTranslation } from 'react-i18next';
import type { YearlyProjection } from '../../types/calculator';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { cn } from '../../lib/utils';

interface TimelineProjectionProps {
  projections: YearlyProjection[];
  targetAmount: number | string;
  currency: string;
  yearsToFreedom?: number;
}

/**
 * TimelineProjection Component
 *
 * Displays a detailed year-by-year table showing:
 * - Year number
 * - Projected savings balance
 * - Total contributions made
 * - Investment returns earned
 * - Whether financial freedom is achieved
 */
export function TimelineProjection({
  projections,
  targetAmount,
  currency,
  yearsToFreedom,
}: TimelineProjectionProps) {
  const { t } = useTranslation();
  // Calculate progress percentage
  const calculateProgress = (savings: number | string) => {
    const target = new ExactDecimal(targetAmount);
    if (target.lte(0)) return 100;
    return ExactDecimal.max(
      0,
      ExactDecimal.min(new ExactDecimal(savings).dividedBy(target).times(100), 100)
    ).toNumber();
  };

  return (
    <div className="overflow-x-auto">
      <table className="finance-table w-full text-sm">
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className="text-left px-4">
              {t('timelineProjection.year')}
            </th>
            <th scope="col" className="numeric-cell px-4">
              {t('timelineProjection.savingsBalance')}
            </th>
            <th scope="col" className="numeric-cell px-4">
              {t('timelineProjection.contributions')}
            </th>
            <th scope="col" className="numeric-cell px-4">
              {t('timelineProjection.investmentReturns')}
            </th>
            <th scope="col" className="numeric-cell px-4">
              {t('timelineProjection.progress')}
            </th>
            <th scope="col" className="text-center px-4">
              {t('timelineProjection.status')}
            </th>
          </tr>
        </thead>
        <tbody>
          {projections.map(projection => {
            const progress = calculateProgress(
              decimalValue(projection, 'endingBalance') ?? projection.endingBalance
            );
            const isFreedomYear = yearsToFreedom != null && projection.year === yearsToFreedom;
            const isBeyondFreedom = yearsToFreedom != null && projection.year > yearsToFreedom;

            return (
              <tr
                key={projection.year}
                className={cn(
                  'border-b border-border/50 transition-colors',
                  isFreedomYear && 'bg-primary/5',
                  'hover:bg-surface'
                )}
              >
                <td className="py-3 px-4 font-medium text-text-primary">
                  {projection.year === 0 ? t('timelineProjection.now') : `+${projection.year}`}
                </td>
                <td className="py-3 px-4 numeric-cell text-text-primary font-medium">
                  <ConvertedAmount
                    amount={decimalValue(projection, 'endingBalance') ?? projection.endingBalance}
                    currency={currency}
                    inline
                  />
                </td>
                <td className="py-3 px-4 numeric-cell text-text-secondary">
                  <ConvertedAmount
                    amount={decimalValue(projection, 'contributions') ?? projection.contributions}
                    currency={currency}
                    inline
                  />
                </td>
                <td className="py-3 px-4 numeric-cell text-success">
                  +
                  <ConvertedAmount
                    amount={
                      decimalValue(projection, 'investmentReturns') ?? projection.investmentReturns
                    }
                    currency={currency}
                    inline
                  />
                </td>
                <td className="py-3 px-4">
                  <div className="flex items-center gap-2">
                    <div className="w-24 h-2 bg-surface rounded-full overflow-hidden">
                      <div
                        className={cn(
                          'h-full rounded-full transition-all duration-300',
                          progress >= 100 ? 'bg-success' : 'bg-primary'
                        )}
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                    <span className="text-xs text-text-secondary w-10 text-right">
                      {progress.toFixed(0)}%
                    </span>
                  </div>
                </td>
                <td className="py-3 px-4 text-center">
                  {isBeyondFreedom ? (
                    <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-success/10 text-success">
                      ✓ {t('timelineProjection.achieved')}
                    </span>
                  ) : isFreedomYear ? (
                    <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-primary/10 text-primary animate-pulse">
                      {t('timelineProjection.targetYear')}
                    </span>
                  ) : (
                    <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-surface text-text-secondary">
                      {t('timelineProjection.building')}
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
