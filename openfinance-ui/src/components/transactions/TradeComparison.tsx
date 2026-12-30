import { useTranslation } from 'react-i18next';
import { PrivateAmount } from '@/components/ui/PrivateAmount';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import type { TradeQuote } from '@/types/transaction';
import { decimalField, ExactDecimal } from '@/utils/exact-decimal';
import { formatExactNumber } from '@/utils/format';

import { displayRate } from '@/utils/transfer-trade';

/** Keep the actual recorded fill visible alongside a potentially different estimate. */
export function TradeComparison({
  quote,
  unit,
  estimate,
  entered,
  disabled,
}: {
  quote: TradeQuote;
  unit: string;
  estimate?: { value: string; unit: string; apply: () => void };
  entered?: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation('transactions');
  const { date } = useDateFormatter();
  if (!quote.historicalRate) return null;
  const recorded = entered || decimalField(quote, 'recordedRate');
  const historical = decimalField(quote, 'historicalRate');
  const percent = new ExactDecimal(recorded).minus(historical).abs().div(historical).times(100);
  if (!estimate && (entered ? percent.lt(10) : !quote.discrepancy)) return null;
  return (
    <div
      className="space-y-1 border-l-2 border-warning pl-3 text-sm text-text-secondary"
      role="note"
    >
      <PrivateAmount className="break-words">
        {t(entered ? 'trade.enteredComparison' : 'trade.comparison', {
          percent: formatExactNumber(percent.toDecimalPlaces(1).toFixed()),
          recorded: displayRate(recorded, unit),
          historical: displayRate(historical, unit),
          date: date(quote.date),
        })}
      </PrivateAmount>
      {estimate && (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span>{t('trade.estimateHint')}</span>
          <button
            type="button"
            className="text-link text-left"
            onClick={estimate.apply}
            disabled={disabled}
          >
            {t('trade.applyEstimate')}{' '}
            <PrivateAmount inline>
              {formatExactNumber(estimate.value)} {estimate.unit}
            </PrivateAmount>
          </button>
        </div>
      )}
    </div>
  );
}
