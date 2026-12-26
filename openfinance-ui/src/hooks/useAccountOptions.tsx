import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { SearchOption } from '@/components/ui/SearchableSelect';
import type { AccountPickerProps } from '@/components/ui/AccountPicker';
import { AccountIcon } from '@/components/ui/AccountIcon';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { decimalValue } from '@/utils/exact-decimal';

/** Use the same search for restricted lists supplied by transfers, payments and imports. */
export function useAccountOptions({
  accounts,
  noneLabel,
  showBalances,
  showType,
}: Pick<AccountPickerProps, 'accounts' | 'noneLabel' | 'showBalances' | 'showType'>) {
  const { t } = useTranslation('accounts');
  return useMemo(() => {
    const options: SearchOption[] = accounts.map(account => {
      const group = t(
        `form.types.${account.type || 'OTHER'}`,
        account.type || t('common:otherGroup')
      );
      const institution = account.institution;
      const label = (
        <span className="flex min-w-0 items-center gap-2">
          <AccountIcon logo={institution?.logo} />
          <span className="min-w-0 truncate">{account.name}</span>
          {institution?.name && (
            <span className="min-w-0 truncate text-xs text-text-secondary">
              ({institution.name})
            </span>
          )}
          {showType && (
            <span className="min-w-0 truncate text-xs text-text-secondary">{group}</span>
          )}
          <span className="shrink-0 text-xs text-text-secondary">{account.currency}</span>
        </span>
      );
      return {
        value: String(account.id),
        label: account.name,
        selectedLabel: label,
        group,
        keywords: [
          account.description,
          account.accountNumber,
          account.currency,
          institution?.name,
          institution?.bic,
        ],
        content: (
          <span className="flex w-full min-w-0 flex-wrap items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-2">
              <AccountIcon logo={institution?.logo} />
              <span className="min-w-0">
                <span>{account.name}</span>
                {institution?.name && (
                  <span className="block text-xs text-text-secondary">{institution.name}</span>
                )}
              </span>
            </span>
            <span className="ml-auto flex flex-wrap items-center justify-end gap-1 text-xs text-text-secondary">
              {showBalances && account.balance !== undefined && (
                <ConvertedAmount
                  interactive={false}
                  amount={decimalValue(account, 'balance') ?? account.balance}
                  currency={account.currency}
                  convertedAmount={
                    decimalValue(account, 'balanceInBaseCurrency') ?? account.balanceInBaseCurrency
                  }
                  baseCurrency={account.baseCurrency}
                  exchangeRate={decimalValue(account, 'exchangeRate') ?? account.exchangeRate}
                  isConverted={account.isConverted}
                  inline
                />
              )}
              {account.currency}
            </span>
          </span>
        ),
      };
    });
    options.sort(
      (a, b) => (a.group ?? '').localeCompare(b.group ?? '') || a.label.localeCompare(b.label)
    );
    if (noneLabel != null) options.unshift({ value: '', label: noneLabel });
    return options;
  }, [accounts, noneLabel, showBalances, showType, t]);
}
