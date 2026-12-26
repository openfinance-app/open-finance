import { useHoldingDrilldown } from '@/components/dashboard/useHoldingDrilldown';
import type { HoldingContributor } from '@/types/dashboard';
import { InstitutionIcon } from '@/components/icons/financial-icons';
import { useTranslation } from 'react-i18next';
import { useAccounts } from '@/hooks/useAccounts';
import { useAssets } from '@/hooks/useAssets';
import { useLiabilities } from '@/hooks/useLiabilities';
import { useSecondaryConversion } from '@/hooks/useSecondaryConversion';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { DEFAULT_CURRENCY, type MonetaryValue } from '@/utils/currency';
import { percentage } from '@/utils/money';
import { decimalValue, ExactDecimal, exactSum } from '@/utils/exact-decimal';
import { formatDecimal } from '@/utils/format';

interface InstitutionGroup {
  id: number | null;
  name: string;
  logo?: string;
  contributors: HoldingContributor[];
}

export default function InstitutionBreakdown({
  baseCurrency = DEFAULT_CURRENCY,
}: {
  baseCurrency?: string;
}) {
  const { t } = useTranslation('dashboard');
  const { open, dialog } = useHoldingDrilldown();
  const accounts = useAccounts();
  const assets = useAssets();
  const liabilities = useLiabilities();
  const { convert, convertExact, secondaryCurrency, secondaryExchangeRate } =
    useSecondaryConversion(baseCurrency);
  const groups = new Map<number | null, InstitutionGroup>();
  let unavailable = false;
  const group = (institution?: { id: number; name: string; logo?: string }): InstitutionGroup => {
    const id = institution?.id ?? null;
    if (!groups.has(id))
      groups.set(id, {
        id,
        name: institution?.name ?? t('institutionBreakdown.noInstitution'),
        logo: institution?.logo,
        contributors: [],
      });
    return groups.get(id)!;
  };
  const converted = (
    amount: MonetaryValue,
    currency: string,
    baseAmount?: MonetaryValue,
    isConverted?: boolean
  ): MonetaryValue | undefined => {
    if (currency === baseCurrency || new ExactDecimal(amount).isZero()) return amount;
    if (baseAmount != null && isConverted) return baseAmount;
    unavailable = true;
    return undefined;
  };
  for (const account of accounts.data ?? []) {
    if (account.isActive === false) continue;
    const row = group(account.institution);
    const value = converted(
      decimalValue(account, 'ownBalance') ?? 0,
      account.currency,
      account.exchangeRate != null
        ? new ExactDecimal(decimalValue(account, 'ownBalance') ?? 0)
            .times(decimalValue(account, 'exchangeRate')!)
            .toFixed()
        : undefined,
      account.isConverted
    );
    row.contributors.push({
      kind: 'ACCOUNT',
      id: account.id,
      name: account.name,
      value,
      institutionLogo: account.institution?.logo,
    });
  }
  for (const asset of assets.data ?? []) {
    if (asset.isActive === false || asset.acquisitionType === 'PLANNED') continue;
    const account = accounts.data?.find(a => a.id === asset.accountId);
    const value = converted(
      decimalValue(asset, 'totalValue') ?? 0,
      asset.currency,
      decimalValue(asset, 'valueInBaseCurrency'),
      asset.isConverted
    );
    const row = group(account?.institution);
    row.contributors.push({
      kind: 'ASSET',
      id: asset.id,
      name: asset.name,
      value,
      assetType: asset.type,
      symbol: asset.symbol,
    });
  }
  for (const liability of liabilities.data ?? []) {
    // Explicit account source identifies the same credit-card debt; never guess from its name.
    if (liability.representedByAccountId != null) continue;
    const row = group(liability.institution);
    const value = converted(
      decimalValue(liability, 'currentBalance') ?? 0,
      liability.currency,
      decimalValue(liability, 'balanceInBaseCurrency'),
      liability.isConverted
    );
    const debt = value == null ? undefined : new ExactDecimal(value).negated().toFixed();
    row.contributors.push({
      kind: 'LIABILITY',
      id: liability.id,
      name: liability.name,
      institutionLogo: liability.institution?.logo,
      value: debt,
    });
  }
  const rows = [...groups.values()]
    .map(row => {
      const amounts = row.contributors.flatMap(item => (item.value == null ? [] : [item.value]));
      return { ...row, totalBalance: amounts.length ? exactSum(amounts) : undefined };
    })
    .sort(
      (a, b) =>
        Number(b.totalBalance != null) - Number(a.totalBalance != null) ||
        new ExactDecimal(b.totalBalance ?? 0).comparedTo(a.totalBalance ?? 0) ||
        a.name.localeCompare(b.name)
    );
  const balances = rows.flatMap(row => (row.totalBalance == null ? [] : [row.totalBalance]));
  const grandTotal = exactSum(balances);
  const loading = accounts.isLoading || assets.isLoading || liabilities.isLoading;
  const error = accounts.error || assets.error || liabilities.error;
  const amount = (value: MonetaryValue) => (
    <ConvertedAmount
      amount={value}
      currency={baseCurrency}
      isConverted={false}
      secondaryAmount={convertExact ? convertExact(value) : convert(value)}
      secondaryCurrency={secondaryCurrency}
      secondaryExchangeRate={secondaryExchangeRate}
      inline
    />
  );

  if (loading) {
    return (
      <div
        className="bg-surface rounded-lg p-6 border border-border animate-pulse"
        role="status"
        aria-label={t('institutionBreakdown.loading')}
      >
        <div className="h-6 bg-surface-elevated rounded w-52 mb-4" />
        <div className="h-12 bg-surface-elevated rounded mb-4" />
        <div className="space-y-3">
          {[1, 2, 3].map(i => (
            <div key={i} className="h-10 bg-surface-elevated rounded" />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-surface rounded-lg p-6 border border-red-500/50">
        <div className="flex items-center gap-2 mb-4">
          <InstitutionIcon className="size-5 text-error" aria-hidden="true" />
          <h3 className="plate-label ">{t('institutionBreakdown.title')}</h3>
        </div>
        <p role="alert" className="text-sm text-error">
          {t('institutionBreakdown.loadError')}
        </p>
      </div>
    );
  }

  return (
    <div className="bg-surface rounded-lg p-6 border border-border hover:border-border/70 transition-colors h-full flex flex-col">
      <div className="flex items-center gap-2 mb-4">
        <InstitutionIcon className="size-5 text-primary" aria-hidden="true" />
        <h3 className="plate-label ">{t('institutionBreakdown.title')}</h3>
      </div>
      {unavailable && (
        <p role="alert" className="text-sm text-warning mb-3">
          {t('institutionBreakdown.missingRates')}
        </p>
      )}
      {rows.length === 0 ? (
        !unavailable && <p className="text-sm text-text-secondary">{t('accountsCard.empty')}</p>
      ) : (
        <>
          {balances.length > 0 && (
            <div className="mb-6">
              <div className="text-xs text-text-secondary mb-1">
                {t('institutionBreakdown.total')}
              </div>
              <div className="text-3xl font-bold text-primary font-mono">{amount(grandTotal)}</div>
            </div>
          )}
          <div className="space-y-4 flex-1 overflow-y-auto scrollbar-thin pr-2 min-h-0">
            {rows.map(row => {
              const count = row.contributors.length;
              // Percentages are only meaningful against a positive total —
              // with a zero/negative net total they would all read 0.0%.
              const showPercent = row.totalBalance != null && new ExactDecimal(grandTotal).gt(0);
              const percent = showPercent ? percentage(row.totalBalance, grandTotal) : 0;
              return (
                <button
                  key={row.id ?? 'none'}
                  type="button"
                  onClick={() => open(row.name, row.contributors, baseCurrency)}
                  className="w-full text-left py-1 rounded-lg px-2 transition-colors hover:bg-surface-elevated focus-visible:outline-primary"
                >
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-2">
                    <div className="flex min-w-0 max-w-full items-center gap-2">
                      {row.logo ? (
                        <img
                          src={row.logo}
                          alt=""
                          className="h-6 w-6 rounded object-contain bg-surface shrink-0"
                        />
                      ) : (
                        <span className="h-6 w-6 rounded-full bg-primary/20 flex items-center justify-center shrink-0">
                          <InstitutionIcon className="size-3.5 text-primary" aria-hidden="true" />
                        </span>
                      )}
                      <span
                        className="min-w-0 [overflow-wrap:anywhere] text-sm font-semibold text-text-primary"
                        title={row.name}
                      >
                        {row.name}
                      </span>
                      <span className="shrink-0 text-xs text-text-secondary">
                        ({count} {t('currencyBreakdown.item', { count })})
                      </span>
                    </div>
                    <span className="ml-auto min-w-0 max-w-full text-right text-sm font-mono text-text-primary">
                      {row.totalBalance == null ? '—' : amount(row.totalBalance)}
                    </span>
                  </div>
                  {showPercent && (
                    <>
                      <div className="w-full bg-surface-elevated rounded-full h-2 overflow-hidden">
                        <div
                          className="bg-primary h-full rounded-full progress-fill"
                          style={{
                            transform: `scaleX(${Math.max(0, Math.min(100, percent)) / 100})`,
                          }}
                        />
                      </div>
                      <div className="mt-1 text-xs text-text-secondary">
                        {t('institutionBreakdown.percentOfTotal', {
                          percent: formatDecimal(percent, 1),
                        })}
                      </div>
                    </>
                  )}
                </button>
              );
            })}
          </div>
        </>
      )}
      {dialog}
    </div>
  );
}
