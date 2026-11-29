import { useInstitutions } from '@/hooks/useInstitutions';
import { useToday } from '@/hooks/useReportingCalendar';
import { decimalValue, exactSum } from '@/utils/exact-decimal';
import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router';
import { PiggyBank, TrendingUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { IAccountInterest, IEstimatedInterestSummary } from '@/types/dashboard';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { useSecondaryConversion } from '@/hooks/useSecondaryConversion';
import { DEFAULT_CURRENCY } from '@/utils/currency';
import { SimpleSelect } from '@/components/ui/SimpleSelect';
import PeriodLabel from '@/components/dashboard/PeriodLabel';
import type { DateRange } from '@/utils/dashboard-period';

interface EstimatedInterestCardProps {
  summary: IEstimatedInterestSummary;
  period: string;
  periodLabel?: string;
  periodRange?: DateRange;
}

function isLiability(interest: IAccountInterest): boolean {
  return interest.sourceType ? interest.sourceType === 'LIABILITY' : interest.projectedInterest < 0;
}

function InterestLogo({ src }: { src?: string }) {
  const [failedSource, setFailedSource] = useState<string>();
  if (src && src !== failedSource) {
    return (
      <img
        src={src}
        alt=""
        width={32}
        height={32}
        className="size-8 shrink-0 rounded object-contain"
        onError={() => setFailedSource(src)}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="flex size-8 shrink-0 items-center justify-center rounded bg-blue-500/10 text-blue-500"
    >
      <PiggyBank className="size-4" />
    </span>
  );
}

/**
 * EstimatedInterestCard - Displays estimated interest earned across accounts
 * Dashboard Estimated Interest component
 */
export default function EstimatedInterestCard({
  summary,
  period,
  periodLabel: selectedPeriodLabel,
  periodRange,
}: EstimatedInterestCardProps) {
  const today = useToday();
  const [filterType, setFilterType] = useState<'ALL' | 'ACCOUNTS' | 'LIABILITIES'>('ALL');
  const {
    convert: convertNumber,
    convertExact: convert = convertNumber,
    secondaryCurrency: secCurrency,
    secondaryExchangeRate,
  } = useSecondaryConversion(summary.currency || DEFAULT_CURRENCY);
  const { t } = useTranslation('dashboard');
  const navigate = useNavigate();

  const { data: institutions } = useInstitutions(
    summary.accounts?.some(row => row.institutionId != null) ?? false
  );
  const logos = useMemo(
    () => new Map(institutions?.map(institution => [institution.id, institution.logo])),
    [institutions]
  );

  const openDetails = (interest: IAccountInterest) => {
    navigate(
      isLiability(interest)
        ? `/liabilities?recordId=${interest.accountId}`
        : `/accounts?recordId=${interest.accountId}`
    );
  };

  const periodLabel =
    selectedPeriodLabel ??
    t(`estimatedInterest.period.${period}`, {
      defaultValue: t('estimatedInterest.period.default'),
    });

  const filteredAccounts = useMemo(() => {
    if (!summary || !summary.accounts) return [];
    return summary.accounts.filter(acc => {
      if (filterType === 'ALL') return true;
      if (filterType === 'ACCOUNTS') return !isLiability(acc);
      if (filterType === 'LIABILITIES') return isLiability(acc);
      return true;
    });
  }, [summary, filterType]);

  const displayEarned =
    filterType === 'ALL'
      ? (decimalValue(summary, 'totalEarned') ?? summary.totalEarned)
      : exactSum(filteredAccounts.map(acc => decimalValue(acc, 'interestEarned') ?? 0));
  const displayProjected =
    filterType === 'ALL'
      ? (decimalValue(summary, 'totalProjected') ?? summary.totalProjected)
      : exactSum(filteredAccounts.map(acc => decimalValue(acc, 'projectedInterest') ?? 0));

  return (
    <div className="bg-surface rounded-lg p-6 border border-border h-full min-h-0 min-w-0 overflow-hidden flex flex-col">
      <div className="flex flex-wrap shrink-0 items-center justify-between gap-3 mb-4">
        <div className="min-w-0 flex-1 basis-40">
          <h3 className="plate-label">{t('estimatedInterest.title')}</h3>
          <p className="text-sm text-text-secondary">
            <PeriodLabel range={periodRange}>
              {t('estimatedInterest.subtitle', { period: periodLabel })}
            </PeriodLabel>
          </p>
        </div>
        <div className="flex min-w-0 max-w-full items-center gap-3">
          <div className="w-36 min-w-0">
            <SimpleSelect
              aria-label={t('estimatedInterest.filter.label')}
              value={filterType}
              onChange={e => setFilterType(e.target.value as 'ALL' | 'ACCOUNTS' | 'LIABILITIES')}
            >
              <option value="ALL">{t('estimatedInterest.filter.all', 'All')}</option>
              <option value="ACCOUNTS">{t('estimatedInterest.filter.accounts', 'Accounts')}</option>
              <option value="LIABILITIES">
                {t('estimatedInterest.filter.liabilities', 'Liabilities')}
              </option>
            </SimpleSelect>
          </div>
          <div className="flex items-center justify-center w-10 h-10 rounded-full bg-green-500/10 text-green-500 shrink-0">
            <PiggyBank className="w-5 h-5" />
          </div>
        </div>
      </div>

      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain pr-1 scrollbar-thin space-y-4">
        {/* Total Earned - Main metric */}
        <div className="text-center p-4 bg-surface-elevated rounded-lg border border-border">
          <p className="text-sm text-text-secondary mb-1">{t('estimatedInterest.totalEarned')}</p>
          <p className="text-3xl font-bold text-green-500">
            <ConvertedAmount
              amount={displayEarned}
              currency={summary.currency || DEFAULT_CURRENCY}
              isConverted={false}
              secondaryAmount={convert(displayEarned)}
              secondaryCurrency={secCurrency}
              secondaryExchangeRate={secondaryExchangeRate}
              className="max-w-full [overflow-wrap:anywhere]"
              inline
            />
          </p>
          <div className="mt-2 flex items-baseline justify-center text-xs text-text-secondary gap-1">
            <TrendingUp className="w-3 h-3 shrink-0 text-blue-400" />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {t('estimatedInterest.projectedCurrentYear', { year: Number(today.slice(0, 4)) })}:{' '}
              <span className="text-text-primary font-medium">
                <ConvertedAmount
                  amount={displayProjected}
                  currency={summary.currency || DEFAULT_CURRENCY}
                  isConverted={false}
                  secondaryAmount={convert(displayProjected)}
                  secondaryCurrency={secCurrency}
                  secondaryExchangeRate={secondaryExchangeRate}
                  className="max-w-full [overflow-wrap:anywhere]"
                  inline
                />
              </span>
            </span>
          </div>
        </div>

        {/* Account Breakdown */}
        <div className="space-y-3">
          {filteredAccounts.length === 0 ? (
            <div className="text-center text-text-muted py-4 text-sm">
              {t('estimatedInterest.noData')}
            </div>
          ) : (
            filteredAccounts.map(account => (
              <button
                type="button"
                key={`${account.accountId}-${isLiability(account) ? 'liability' : 'account'}`}
                onClick={() => openDetails(account)}
                className="w-full min-w-0 flex flex-wrap justify-between items-center gap-2 p-3 hover:bg-surface-elevated rounded-lg transition-colors border border-transparent hover:border-border text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                aria-label={t('estimatedInterest.viewDetails', { account: account.accountName })}
              >
                <div className="min-w-0 flex flex-1 basis-24 items-center gap-3 overflow-hidden">
                  <InterestLogo
                    src={
                      account.institutionId == null ? undefined : logos.get(account.institutionId)
                    }
                  />
                  <span
                    className="text-sm font-medium text-text-primary truncate"
                    title={account.accountName}
                  >
                    {account.accountName}
                  </span>
                </div>
                <div className="min-w-0 max-w-full ml-auto text-right [overflow-wrap:anywhere]">
                  <div className="text-sm font-bold text-green-500">
                    <ConvertedAmount
                      amount={decimalValue(account, 'interestEarned') ?? account.interestEarned}
                      currency={summary.currency || DEFAULT_CURRENCY}
                      isConverted={false}
                      secondaryAmount={convert(
                        decimalValue(account, 'interestEarned') ?? account.interestEarned
                      )}
                      secondaryCurrency={secCurrency}
                      secondaryExchangeRate={secondaryExchangeRate}
                      className="max-w-full"
                      inline
                    />
                  </div>
                  <div className="text-xs text-text-muted">
                    {t('estimatedInterest.projShort')}:{' '}
                    <ConvertedAmount
                      amount={
                        decimalValue(account, 'projectedInterest') ?? account.projectedInterest
                      }
                      currency={summary.currency || DEFAULT_CURRENCY}
                      isConverted={false}
                      secondaryAmount={convert(
                        decimalValue(account, 'projectedInterest') ?? account.projectedInterest
                      )}
                      secondaryCurrency={secCurrency}
                      secondaryExchangeRate={secondaryExchangeRate}
                      className="max-w-full"
                      inline
                    />
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
