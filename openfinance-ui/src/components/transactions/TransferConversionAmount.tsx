import { useTranslation } from 'react-i18next';
import { NumberInput } from '@/components/ui/NumberInput';
import { Button } from '@/components/ui/Button';
import { useExchangeRate } from '@/hooks/useCurrency';
import { decimalValue, ExactDecimal } from '@/utils/exact-decimal';
import { getMonetaryScale } from '@/utils/currency';
import { isValidDecimalString } from '@/utils/money';

interface Props {
  incoming: boolean;
  amount: string;
  currency: string;
  date: string;
  otherCurrency: string;
  value?: string;
  onChange: (value: string) => void;
  error?: string;
}

/** The other statement is authoritative. A market quote is only a suggested amount. */
export function TransferConversionAmount({
  incoming,
  amount,
  currency,
  date,
  otherCurrency,
  value,
  onChange,
  error,
}: Props) {
  const { t } = useTranslation('transactions');
  const { data } = useExchangeRate(currency, otherCurrency, date, !!date);
  const rate = decimalValue(data, 'rate');
  const estimate =
    rate && isValidDecimalString(amount)
      ? new ExactDecimal(amount).times(rate).toDecimalPlaces(getMonetaryScale(otherCurrency))
      : undefined;
  return (
    <div>
      <label htmlFor="otherAmount" className="mb-1.5 block text-sm font-medium text-text-primary">
        {t(incoming ? 'form.sentAmount' : 'form.receivedAmount')} ({otherCurrency}){' '}
        <span aria-hidden="true">*</span>
      </label>
      <NumberInput
        id="otherAmount"
        value={value}
        onChange={onChange}
        error={error}
        aria-describedby="other-amount-hint"
        min="0"
        maxFractionDigits={18}
        placeholder="0.00"
        required
      />
      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3">
        <p id="other-amount-hint" className="text-xs text-text-secondary">
          {t('form.otherAmountHint')}
        </p>
        {estimate?.gt(0) && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onChange(estimate.toFixed())}
          >
            {t('form.useEstimate')}
          </Button>
        )}
      </div>
    </div>
  );
}
