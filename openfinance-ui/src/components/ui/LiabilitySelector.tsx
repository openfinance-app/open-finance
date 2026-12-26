import { CreditCard } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import {
  SearchableSelect,
  type SearchableSelectProps,
  type SearchOption,
} from '@/components/ui/SearchableSelect';
import { QueryError } from '@/components/ui/QueryError';
import { useLiabilities } from '@/hooks/useLiabilities';
import type { Liability } from '@/types/liability';
import { decimalValue } from '@/utils/exact-decimal';

interface LiabilityPickerProps extends Omit<SearchableSelectProps, 'options' | 'selectedValues'> {
  liabilities: readonly Liability[];
  noneLabel?: string;
}

export function LiabilityPicker({ liabilities, noneLabel, ...props }: LiabilityPickerProps) {
  const { t } = useTranslation('liabilities');
  const options: SearchOption[] = liabilities.map(liability => {
    const label = (
      <span className="flex min-w-0 items-center gap-2">
        <CreditCard className="size-4 shrink-0 text-text-secondary" aria-hidden />
        <span className="truncate">{liability.name}</span>
        <span className="shrink-0 text-xs text-text-secondary">({liability.currency})</span>
      </span>
    );
    return {
      value: String(liability.id),
      label: liability.name,
      selectedLabel: label,
      group: t(`types.${liability.type}`, liability.type),
      keywords: [liability.type, liability.notes, liability.currency, liability.institution?.name],
      content: (
        <span className="flex min-w-0 w-full flex-wrap items-center justify-between gap-2">
          {label}
          {liability.currentBalance != null && (
            <span className="ml-auto text-xs text-text-secondary">
              <ConvertedAmount
                amount={decimalValue(liability, 'currentBalance') ?? liability.currentBalance}
                currency={liability.currency}
                convertedAmount={
                  decimalValue(liability, 'balanceInBaseCurrency') ??
                  liability.balanceInBaseCurrency
                }
                baseCurrency={liability.baseCurrency}
                exchangeRate={decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate}
                isConverted={liability.isConverted}
                inline
                compact
              />
            </span>
          )}
        </span>
      ),
    };
  });
  options.sort(
    (a, b) => (a.group ?? '').localeCompare(b.group ?? '') || a.label.localeCompare(b.label)
  );
  if (noneLabel != null) options.unshift({ value: '', label: noneLabel });
  return (
    <SearchableSelect
      placeholder={t('selectLiability')}
      searchPlaceholder={t('form.searchLiability')}
      noMatchText={t('noMatch')}
      emptyText={t('noEligible')}
      {...props}
      options={options}
    />
  );
}

interface LiabilitySelectorProps extends Omit<
  LiabilityPickerProps,
  'liabilities' | 'value' | 'onValueChange'
> {
  value?: number;
  onValueChange: (value: number | undefined) => void;
  liabilityFilter?: (liability: Liability) => boolean;
  allowNone?: boolean;
}

export function LiabilitySelector({
  value,
  onValueChange,
  liabilityFilter,
  allowNone = true,
  noneLabel,
  ...props
}: LiabilitySelectorProps) {
  const { t } = useTranslation('liabilities');
  const { data: liabilities, isLoading, isError, refetch, isFetching } = useLiabilities();
  if (isLoading)
    return (
      <p role="status" className="text-sm text-text-secondary">
        {t('loadingLiabilities')}
      </p>
    );
  if (isError || !liabilities)
    return <QueryError message={t('loadError')} onRetry={refetch} retrying={isFetching} />;
  return (
    <LiabilityPicker
      {...props}
      liabilities={liabilityFilter ? liabilities.filter(liabilityFilter) : liabilities}
      emptyText={liabilities.length ? t('noEligible') : t('empty.noLiabilities')}
      value={value == null ? '' : String(value)}
      onValueChange={id => onValueChange(id ? Number(id) : undefined)}
      noneLabel={allowNone ? (noneLabel ?? t('common:none')) : undefined}
    />
  );
}
