import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import {
  SearchableSelect,
  type SearchableSelectProps,
  type SearchOption,
} from '@/components/ui/SearchableSelect';
import { QueryError } from '@/components/ui/QueryError';
import { useCurrencies } from '@/hooks/useCurrency';
import { getCurrencyDisplayName } from '@/utils/currency';
import { cn } from '@/lib/utils';
import type { Currency } from '@/types/currency';

function CurrencyTriggerLabel({
  currency,
  code,
  placeholder,
  translatedName,
}: {
  currency?: Currency;
  code?: string;
  placeholder: string;
  translatedName?: string;
}) {
  if (code && currency) {
    // Only show symbol separately if it's distinct from the code
    const showSymbol = currency.symbol && currency.symbol !== currency.code;
    const displayName = translatedName || currency.name;
    return (
      <span className="flex items-center gap-2 overflow-hidden">
        {showSymbol && (
          <span className="font-semibold text-primary shrink-0">{currency.symbol}</span>
        )}
        <span className="font-mono font-semibold shrink-0">{code}</span>
        <span className="text-text-muted truncate">— {displayName}</span>
      </span>
    );
  }
  return <span className="text-text-muted">{placeholder}</span>;
}

type CurrencySelectorProps = Omit<
  SearchableSelectProps,
  'options' | 'selectedValues' | 'onValueChange'
> & {
  showInactive?: boolean;
  noneLabel?: string;
  compact?: boolean;
  loadingLabel?: string;
  loadErrorLabel?: string;
} & (
    | { allowNone: true; onValueChange: (value: string | undefined) => void }
    | { allowNone?: false; onValueChange: (value: string) => void }
  );

export function CurrencySelector({
  value,
  placeholder,
  showInactive = false,
  compact = false,
  noneLabel,
  className,
  loadingLabel,
  loadErrorLabel,
  ...props
}: CurrencySelectorProps) {
  const { t } = useTranslation('currencies');
  const { t: tc } = useTranslation('common');
  const query = useCurrencies();
  const { allowNone, onValueChange, ...trigger } = props;
  const options = useMemo(() => {
    const items: SearchOption[] = (query.data ?? [])
      .filter(currency => showInactive || currency.isActive)
      .map(currency => {
        const name = getCurrencyDisplayName(currency, t);
        const symbol = currency.symbol && currency.symbol !== currency.code && (
          <span aria-hidden className="shrink-0 font-semibold text-primary">
            {currency.symbol}
          </span>
        );
        const code = <span className="shrink-0 font-mono font-semibold">{currency.code}</span>;
        const content = (
          <span className="flex min-w-0 items-center gap-2">
            {symbol}
            {code}
            <span className="min-w-0 text-text-secondary">{name}</span>
          </span>
        );
        return {
          value: currency.code,
          label: currency.code,
          keywords: [name, currency.symbol, currency.name],
          selectedLabel: compact ? (
            <span className="flex items-center gap-1">
              {symbol}
              {code}
            </span>
          ) : (
            <CurrencyTriggerLabel
              currency={currency}
              code={currency.code}
              translatedName={name}
              placeholder=""
            />
          ),
          content,
        };
      });
    if (allowNone)
      items.unshift({ value: '', label: noneLabel ?? placeholder ?? t('allCurrencies') });
    return items;
  }, [query.data, showInactive, t, allowNone, noneLabel, compact, placeholder]);

  if (query.isLoading)
    return (
      <div role="status" className="flex min-h-10 items-center gap-2 text-sm text-text-secondary">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        {loadingLabel ?? tc('loading')}
      </div>
    );
  if (query.isError || !query.data)
    return (
      <QueryError
        message={loadErrorLabel ?? tc('loadError')}
        onRetry={query.refetch}
        retrying={query.isFetching}
      />
    );

  const selected = query.data.find(currency => currency.code === value);
  const label = placeholder ?? t('chooseCurrency');
  return (
    <SearchableSelect
      placeholder={label}
      showDefaultOnNoMatch={allowNone}
      placeholderContent={
        selected && (
          <CurrencyTriggerLabel
            currency={selected}
            code={value}
            translatedName={getCurrencyDisplayName(selected, t)}
            placeholder={label}
          />
        )
      }
      noMatchText={t('noMatch')}
      searchPlaceholder={tc('lastUpdated.searchCurrency')}
      className={cn(compact && 'w-auto gap-1', className)}
      {...trigger}
      value={value ?? ''}
      options={options}
      onValueChange={code => {
        if (allowNone) onValueChange(code || undefined);
        else onValueChange(code);
      }}
    />
  );
}

export function CurrencySelectorCompact(
  props: Extract<CurrencySelectorProps, { allowNone?: false }>
) {
  return <CurrencySelector {...props} showInactive compact />;
}
