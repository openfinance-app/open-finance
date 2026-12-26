import { CalendarDays } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { RecordTitleButton } from '@/components/RecordTitleButton';
import { SelectionCheckbox } from '@/components/bulk/BulkSelection';
import { Badge } from '@/components/ui/Badge';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { CurrencyAmount } from '@/components/ui/CurrencyAmount';
import { LinkedText } from '@/components/ui/LinkedText';
import { Progress } from '@/components/ui/Progress';
import { RecordActionsMenu, type RecordAction } from '@/components/ui/RecordActionsMenu';
import {
  calculateMonthsRemaining,
  getLiabilityTypeBadgeVariant,
  getLiabilityTypeName,
} from '@/hooks/useLiabilities';
import { cn } from '@/lib/utils';
import type { Liability } from '@/types/liability';
import { activateRecord } from '@/utils/activate-record';
import { decimalValue, ExactDecimal } from '@/utils/exact-decimal';
import { formatDecimal } from '@/utils/format';

interface LiabilityCardProps {
  liability: Liability;
  today: string;
  formatDate: (date: string) => string;
  highlighted: boolean;
  onViewDetails?: (liability: Liability) => void;
  actions: (RecordAction | undefined)[];
}

function Term({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col justify-end', className)}>
      <dt>{label}</dt>
      <dd className="mt-0.5 font-mono text-sm text-text-primary">{children}</dd>
    </div>
  );
}

function Repayment({
  liability,
  today,
  formatDate,
}: Pick<LiabilityCardProps, 'liability' | 'today' | 'formatDate'>) {
  const { t } = useTranslation('liabilities');
  const { endDate, currentBalance } = liability;
  const months = calculateMonthsRemaining(endDate, today);
  const principal = liability.fundedAmount ?? liability.principal;
  const progress =
    principal === 0
      ? 0
      : Math.max(0, Math.min(100, ((principal - currentBalance) / principal) * 100));
  const paidOff = `${formatDecimal(progress, 1)}%`;

  // Revolving cards can draw again, so a payoff percentage would be misleading.
  if (liability.type === 'CREDIT_CARD' && !endDate) return null;

  return (
    <div className="mt-3 grid items-center gap-x-6 gap-y-2 text-xs text-text-secondary @min-[38rem]:grid-cols-[minmax(0,1fr)_19rem]">
      {liability.type !== 'CREDIT_CARD' && (
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0">{t('list.paidOff')}</span>
          <span className="w-[6ch] shrink-0 text-right font-mono font-medium text-text-primary">
            {paidOff}
          </span>
          <Progress
            aria-label={t('list.paidOff')}
            aria-valuetext={paidOff}
            value={progress}
            indicatorColor="bg-success"
            className="ml-1 min-w-0 flex-1"
          />
        </div>
      )}
      {endDate && (
        <div className="flex items-start gap-2 @min-[38rem]:col-start-2 @min-[38rem]:justify-end">
          <CalendarDays aria-hidden="true" className="size-4 shrink-0" />
          <div className="flex flex-wrap gap-x-1.5 gap-y-0.5 tabular-nums">
            <time dateTime={endDate}>
              {t(months > 0 ? 'list.ends' : 'list.ended', { date: formatDate(endDate) })}
            </time>
            {months > 0 && <span>({t('list.monthsRemaining', { count: months })})</span>}
          </div>
        </div>
      )}
    </div>
  );
}

export function LiabilityCard({
  liability,
  today,
  formatDate,
  highlighted,
  onViewDetails,
  actions,
}: LiabilityCardProps) {
  const { t } = useTranslation('liabilities');
  const { institution, fundingStatus, notes, interestRate, insurancePercentage, fundedAmount } =
    liability;
  const showFunding = liability.type !== 'CREDIT_CARD' && fundedAmount != null;
  const hasInsurance = insurancePercentage != null && insurancePercentage > 0;
  const principal = decimalValue(liability, 'principal') ?? liability.principal;
  const monthlyPayment =
    liability.currentBalance > 0
      ? (decimalValue(liability, 'effectiveMonthlyPayment') ??
        decimalValue(liability, 'minimumPayment') ??
        0)
      : 0;
  const currencyProps = {
    currency: liability.currency,
    baseCurrency: liability.baseCurrency,
    exchangeRate: decimalValue(liability, 'exchangeRate'),
    isConverted: liability.isConverted,
    inline: true,
  };
  const convert = (amount: string | number): string | undefined =>
    liability.isConverted && liability.exchangeRate
      ? new ExactDecimal(amount)
          .times(currencyProps.exchangeRate ?? liability.exchangeRate)
          .toFixed()
      : undefined;

  return (
    <div
      id={`liability-${liability.id}`}
      onClick={
        onViewDetails ? event => activateRecord(event, () => onViewDetails(liability)) : undefined
      }
      className={cn(
        'selection-item record-card @container relative rounded-[var(--radius-card)] border border-border bg-surface px-4 py-3 shadow-plate transition-colors duration-150 sm:px-5 sm:py-4',
        onViewDetails &&
          'cursor-pointer hover:border-border-strong focus-within:border-border-strong',
        highlighted && 'z-30 ring-2 ring-primary ring-offset-2 ring-offset-background'
      )}
    >
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-y-1 @min-[40rem]:grid-cols-[minmax(0,1fr)_max(16.5rem,38%)_auto] @min-[40rem]:gap-x-5">
        <div className="contents min-w-0 @min-[40rem]:flex @min-[40rem]:items-center @min-[40rem]:gap-3">
          {institution?.logo && (
            <img
              key={institution.logo}
              src={institution.logo}
              alt=""
              className="col-start-1 row-span-2 row-start-2 mr-2.5 size-10 shrink-0 rounded-lg border border-border bg-white object-contain p-0.5 @min-[40rem]:mr-0 @min-[40rem]:size-11"
              onError={event => {
                event.currentTarget.hidden = true;
              }}
            />
          )}
          <div className="contents min-w-0 @min-[40rem]:block">
            <div className="contents @min-[40rem]:flex @min-[40rem]:flex-wrap @min-[40rem]:items-center @min-[40rem]:gap-x-3 @min-[40rem]:gap-y-1">
              <h3 className="col-span-2 min-w-0 font-display text-base uppercase tracking-[0.06em] text-text-primary @max-[40rem]:pr-2">
                {onViewDetails ? (
                  <RecordTitleButton
                    onActivate={() => onViewDetails(liability)}
                    className="rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  >
                    {liability.name}
                  </RecordTitleButton>
                ) : (
                  liability.name
                )}
              </h3>
              <div className="col-start-2 col-end-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-secondary">
                <Badge variant={getLiabilityTypeBadgeVariant(liability.type)} size="sm">
                  {getLiabilityTypeName(liability.type)}
                </Badge>
                {fundingStatus && (
                  <span className={cn(fundingStatus === 'PAID' && 'text-success')}>
                    {t(`fundingStatus.${fundingStatus}`)}
                  </span>
                )}
                {liability.archivedOn && (
                  <Badge variant="default" size="sm">
                    {t('archived')}
                  </Badge>
                )}
              </div>
            </div>
            {(institution || notes) && (
              <div className="col-start-2 col-end-4 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm text-text-secondary @min-[40rem]:mt-1">
                {institution && (
                  <span className="min-w-0 text-base font-semibold leading-5 text-text-primary">
                    {institution.name}
                  </span>
                )}
                {notes && (
                  <p
                    className={cn(
                      'line-clamp-1 min-w-0 focus-within:line-clamp-none',
                      institution?.name &&
                        '@min-[20rem]:border-l @min-[20rem]:border-border-strong @min-[20rem]:pl-2'
                    )}
                  >
                    <LinkedText text={notes} />
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
        <dl className="col-span-full mt-2 grid grid-cols-2 gap-x-3 gap-y-2 text-xs text-text-secondary @max-[14rem]:grid-cols-1 @min-[40rem]:col-span-1 @min-[40rem]:mt-0 @min-[40rem]:gap-x-5 @min-[40rem]:text-right">
          <div>
            <dt>{t('list.currentBalance')}</dt>
            <dd className="mt-0.5 text-base font-semibold leading-6 text-text-primary @min-[20rem]:text-lg @min-[49rem]:text-xl">
              <ConvertedAmount
                {...currencyProps}
                amount={decimalValue(liability, 'currentBalance') ?? liability.currentBalance}
                convertedAmount={decimalValue(liability, 'balanceInBaseCurrency')}
                secondaryAmount={decimalValue(liability, 'balanceInSecondaryCurrency')}
                secondaryCurrency={liability.secondaryCurrency}
              />
            </dd>
          </div>
          {(liability.effectiveMonthlyPayment != null || liability.minimumPayment != null) && (
            <div>
              <dt>{t('list.monthlyPayment')}</dt>
              <dd className="mt-0.5 text-base font-medium leading-6 text-text-primary @min-[56rem]:text-lg">
                <ConvertedAmount
                  {...currencyProps}
                  amount={monthlyPayment}
                  convertedAmount={convert(monthlyPayment)}
                />
              </dd>
            </div>
          )}
        </dl>
        <div className="selection-actions col-start-3 row-start-1 flex items-center gap-1 self-start @min-[40rem]:self-center">
          <SelectionCheckbox id={liability.id} />
          <RecordActionsMenu name={liability.name} actions={actions} />
        </div>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-border pt-3 text-xs text-text-secondary @max-[14rem]:grid-cols-1 @min-[38rem]:grid-cols-[1.3fr_1fr_1fr_1fr] @min-[38rem]:gap-x-5">
        <Term label={t('list.originalPrincipal')}>
          <ConvertedAmount
            {...currencyProps}
            amount={principal}
            convertedAmount={convert(principal)}
          />
        </Term>
        {showFunding && (
          <>
            <Term label={t('funding.funded')}>
              <CurrencyAmount
                {...currencyProps}
                amount={decimalValue(liability, 'fundedAmount') ?? fundedAmount}
              />
            </Term>
            <Term label={t('funding.repaid')}>
              <CurrencyAmount
                {...currencyProps}
                amount={decimalValue(liability, 'principalPaid') ?? 0}
              />
            </Term>
          </>
        )}
        {(interestRate != null || hasInsurance) && (
          <Term
            className="@min-[38rem]:col-start-4"
            label={t(hasInsurance ? 'list.interestInsurance' : 'list.interestRate')}
          >
            {interestRate != null ? `${formatDecimal(interestRate, 2)}%` : '—'}
            {hasInsurance && (
              <span className="text-text-secondary">
                {' '}
                / {formatDecimal(insurancePercentage, 2)}%
              </span>
            )}
          </Term>
        )}
      </dl>
      <Repayment liability={liability} today={today} formatDate={formatDate} />
    </div>
  );
}
