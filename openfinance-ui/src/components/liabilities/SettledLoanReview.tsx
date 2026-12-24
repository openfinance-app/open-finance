import { useTranslation } from 'react-i18next';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import type { LoanSettlement } from '@/hooks/useLiabilityConversion';
import { decimalField } from '@/utils/exact-decimal';

interface Props {
  settlement: LoanSettlement;
  currency: string;
  showPayments?: boolean;
}

export function SettledLoanReview({ settlement, currency, showPayments }: Props) {
  const { t } = useTranslation('liabilities');
  const { date } = useDateFormatter();
  const { repayments, paidOffDate, interestCredit } = settlement;
  const totals = [
    ['fundedPrincipal', 'breakdown.principalPaid'],
    ['interestPaid', 'conversion.settlement.netInterest'],
    ['totalPaid', 'breakdown.totalPaid'],
  ] as const;
  return (
    <div className="min-w-0 space-y-4 text-sm">
      <p className="font-medium">
        {t('conversion.settlement.paidOff', { count: repayments.length })} · {date(paidOffDate)}
      </p>
      {showPayments && (
        <div
          role="region"
          tabIndex={0}
          aria-label={t('conversion.payments.list')}
          className="max-h-[min(36dvh,24rem)] overflow-auto rounded-lg border border-border focus-visible:ring-2 focus-visible:ring-primary"
        >
          <table className="w-full text-right text-sm tabular-nums">
            <thead className="sr-only bg-surface-elevated text-text-secondary sm:not-sr-only sm:sticky sm:top-0 sm:z-10">
              <tr>
                {(['date', 'principal', 'interest', 'payment'] as const).map(key => (
                  <th key={key} scope="col" className="px-3 py-2 font-medium first:text-left">
                    {t(`amortization.col.${key}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {repayments.map(payment => (
                <tr key={payment.transactionId} className="grid grid-cols-2 py-1 sm:table-row">
                  <th
                    scope="row"
                    className="px-3 py-1 text-left font-medium sm:py-2 sm:font-normal"
                  >
                    {date(payment.date)}
                  </th>
                  {(['principal', 'interest', 'amount'] as const).map(key => (
                    <td
                      key={key}
                      className="px-3 py-1 font-mono last:col-start-2 last:row-start-1 last:font-semibold sm:py-2 sm:last:font-normal [&:nth-child(2)]:max-sm:text-left"
                    >
                      {key !== 'amount' && (
                        <span
                          aria-hidden="true"
                          className="block font-sans text-xs text-text-secondary sm:hidden"
                        >
                          {t(`amortization.col.${key}`)}
                        </span>
                      )}
                      <ConvertedAmount
                        amount={decimalField(payment, key)}
                        currency={currency}
                        conversionDate={payment.date}
                        inline
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <dl className="space-y-2">
        {totals.map(([key, label]) => (
          <div key={key} className="flex flex-wrap justify-between gap-2">
            <dt className="text-text-secondary">{t(label)}</dt>
            <dd>
              <ConvertedAmount
                className="font-mono tabular-nums"
                amount={decimalField(settlement, key)}
                currency={currency}
              />
            </dd>
          </div>
        ))}
      </dl>
      {interestCredit > 0 && (
        <div className="space-y-1 border-l-2 border-primary pl-3">
          <p className="flex flex-wrap justify-between gap-2">
            <span>
              {t('amortization.interestCredit')} · {date(paidOffDate)}
            </span>
            <ConvertedAmount
              className="font-mono tabular-nums"
              amount={decimalField(settlement, 'interestCredit')}
              currency={currency}
              conversionDate={paidOffDate}
            />
          </p>
          <p className="text-text-secondary">{t('conversion.settlement.creditHint')}</p>
        </div>
      )}
      <p className="text-text-secondary">{t('conversion.settlement.effect')}</p>
    </div>
  );
}
