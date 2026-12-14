import { Label } from '@/components/ui/Label';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { NumberInput } from '@/components/ui/NumberInput';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import type { BankOpening } from '@/utils/bank-opening';
import { equalDecimals } from '@/utils/exact-decimal';

export function BankOpeningReview({
  opening,
  value,
  onChange,
  busy,
}: {
  opening: BankOpening;
  value: string;
  onChange: (value: string) => void;
  busy: boolean;
}) {
  const { t } = useTranslation('bank');
  const { date, dateTime } = useDateFormatter();
  const { currency, reported, reportedAt, net, estimate, correction } = opening;
  const edited = !value || !equalDecimals(estimate, value);
  return (
    <section
      aria-labelledby="bank-opening-heading"
      className="space-y-3 rounded-[var(--radius-card)] border border-border bg-surface p-4 sm:p-5"
    >
      <h2 id="bank-opening-heading" className="font-medium">
        {t('opening.dated', { date: date(opening.date) })}
      </h2>
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <p className="plate-label mb-1">{t('balance.bank')}</p>
          <ConvertedAmount
            amount={reported}
            currency={currency}
            inline
            className="font-mono font-semibold"
          />
          <p className="text-xs text-text-secondary mt-1">
            {reportedAt ? dateTime(reportedAt) : t('opening.undated')}
          </p>
        </div>
        <div>
          <p className="plate-label mb-1">
            {t(correction ? 'opening.approvedNet' : 'opening.net')}
          </p>
          <ConvertedAmount
            amount={net}
            currency={currency}
            inline
            className="font-mono font-semibold"
          />
        </div>
        <div>
          <Label
            htmlFor="bank-opening"
            className="plate-label"
            help={t(correction ? 'opening.correction' : 'opening.explain')}
            descriptionId="bank-opening-estimate"
          >
            {t('opening.title')} ({currency})
          </Label>
          <NumberInput
            id="bank-opening"
            className="font-mono"
            aria-describedby="bank-opening-estimate bank-opening-hint"
            value={value}
            onChange={onChange}
            disabled={busy}
            maxFractionDigits={18}
            required
          />
          {edited && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => onChange(estimate)}
            >
              {t('opening.restore')}
            </Button>
          )}
        </div>
      </div>
      <p className="text-sm text-text-secondary" id="bank-opening-hint">
        {t('opening.check')}
      </p>
    </section>
  );
}
