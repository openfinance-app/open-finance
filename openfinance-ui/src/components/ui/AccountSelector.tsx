import { useTranslation } from 'react-i18next';
import { useAccounts } from '@/hooks/useAccounts';
import { AccountPicker, type AccountPickerProps } from '@/components/ui/AccountPicker';
import { QueryError } from '@/components/ui/QueryError';

interface AccountSelectorProps extends Omit<
  AccountPickerProps,
  'accounts' | 'value' | 'onValueChange'
> {
  value?: number;
  onValueChange: (value: number | undefined) => void;
  accountType?: 'all' | 'active' | 'closed';
  allowNone?: boolean;
  excludeAccountId?: number;
  currency?: string;
}

export function AccountSelector({
  value,
  onValueChange,
  accountType = 'active',
  allowNone = true,
  noneLabel,
  excludeAccountId,
  currency,
  ...props
}: AccountSelectorProps) {
  const { t } = useTranslation('accounts');
  const { data: accounts, isLoading, isError, refetch, isFetching } = useAccounts(accountType);
  if (isLoading)
    return (
      <p role="status" className="text-sm text-text-secondary">
        {t('card.loadingAccounts')}
      </p>
    );
  if (isError || !accounts) {
    return <QueryError message={t('card.failedToLoad')} onRetry={refetch} retrying={isFetching} />;
  }
  return (
    <AccountPicker
      showBalances
      {...props}
      accounts={accounts.filter(
        account => account.id !== excludeAccountId && (!currency || account.currency === currency)
      )}
      value={value == null ? '' : String(value)}
      onValueChange={id => onValueChange(id ? Number(id) : undefined)}
      noneLabel={allowNone ? (noneLabel ?? t('card.none')) : undefined}
    />
  );
}
