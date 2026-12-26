import { useTranslation } from 'react-i18next';
import { SearchableSelect, type SearchableSelectProps } from '@/components/ui/SearchableSelect';
import type { Account } from '@/types/account';
import { useAccountOptions } from '@/hooks/useAccountOptions';

export interface AccountPickerProps extends Omit<
  SearchableSelectProps,
  'options' | 'selectedValues'
> {
  accounts: readonly Account[];
  noneLabel?: string;
  showBalances?: boolean;
  showType?: boolean;
}

export function AccountPicker({
  accounts,
  noneLabel,
  showBalances,
  showType,
  ...props
}: AccountPickerProps) {
  const { t } = useTranslation('accounts');
  const options = useAccountOptions({ accounts, noneLabel, showBalances, showType });
  return (
    <SearchableSelect
      placeholder={t('card.searchAccounts')}
      searchPlaceholder={t('card.searchAccounts')}
      noMatchText={t('card.noAccountsMatch')}
      emptyText={t('noEligible')}
      {...props}
      options={options}
    />
  );
}
