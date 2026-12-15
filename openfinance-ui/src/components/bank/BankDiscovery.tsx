import { useId, useMemo, useState, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ChevronRight, Loader2, Search } from 'lucide-react';
import { BankLogo } from '@/components/bank/BankLogo';
import { BankProviderChoices } from '@/components/bank/BankProviderChoices';
import { Button } from '@/components/ui/Button';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { Input } from '@/components/ui/Input';
import { useLocale } from '@/context/LocaleContext';
import { useComboboxNavigation } from '@/hooks/useComboboxNavigation';
import { useInstitutions } from '@/hooks/useInstitutions';
import { useLiveBankSearch } from '@/hooks/useLiveBankSearch';
import { useUserSettings } from '@/hooks/useUserSettings';
import {
  additionalListings,
  bankDirectory,
  findBanks,
  indexBanks,
  missingDirectories,
  suggestedBanks,
  type BankMatch,
  type BankService,
  type DiscoveredBank,
} from '@/utils/bank-discovery';
import { countryFlagClass } from '@/utils/countryUtils';

export interface DiscoveryState {
  query: string;
  selection?: BankMatch | 'manual';
  additional?: DiscoveredBank[];
}

const pageSize = 30;

function useDirectory() {
  // Let the shared download finish across dialog remounts. The bundled file
  // contains no user data and the request carries no search terms or credentials.
  return useQuery({
    queryKey: ['bank-directory'],
    queryFn: async () => {
      const file = await fetch('/bank-directory.json', {
        credentials: 'omit',
        mode: 'same-origin',
        redirect: 'error',
        cache: 'no-cache',
      });
      if (!file.ok) throw new Error('DIRECTORY');
      return bankDirectory.parse(await file.json());
    },
    staleTime: Infinity,
    retry: false,
  });
}

export function BankDiscovery({
  state,
  inputRef,
  onSelect,
  onConnect,
}: {
  state: DiscoveryState;
  inputRef: Ref<HTMLInputElement>;
  onSelect: (state: DiscoveryState) => void;
  onConnect: (service: BankService) => void;
}) {
  const { t } = useTranslation('bank');
  const id = useId();
  const { locale } = useLocale();
  const { data: settings, isLoading: loadingSettings } = useUserSettings();
  const { data: institutions } = useInstitutions();
  const directory = useDirectory();
  // Going back from the credential form should not repeat a live search.
  const [query, setQuery] = useState(state.selection ? '' : state.query);
  const [limit, setLimit] = useState(pageSize);
  const [collapsed, setCollapsed] = useState(false);
  const [checkOthers, setCheckOthers] = useState(false);
  const regions = useMemo(() => new Intl.DisplayNames([locale], { type: 'region' }), [locale]);
  const index = useMemo(
    () => (directory.data ? indexBanks(directory.data, institutions ?? []) : []),
    [directory.data, institutions]
  );
  const suggesting = !query.trim();
  const local = useMemo(() => {
    if (!suggesting) return findBanks(index, query, settings?.country);
    return loadingSettings ? [] : suggestedBanks(index, settings?.country);
  }, [index, query, settings?.country, suggesting, loadingSettings]);
  const selectedBank = state.selection === 'manual' ? undefined : state.selection?.bank;
  const gaps = missingDirectories(selectedBank);
  const miss =
    !suggesting && !directory.isPending && !local.length && state.selection !== 'manual'
      ? query
      : '';
  const live = useLiveBankSearch(
    checkOthers && selectedBank ? selectedBank.name : miss,
    checkOthers ? selectedBank?.country : settings?.country,
    checkOthers ? gaps : undefined
  );
  const matches = local.length ? local : live.matches;
  const visible = matches.slice(0, limit);
  const open = !collapsed && visible.length > 0;
  const offline = directory.isError && !matches.length;
  const missing = !!directory.data && !suggesting && !matches.length && !live.pending;
  const choose = (selection: BankMatch | 'manual') => onSelect({ query, selection });
  const navigation = useComboboxNavigation({
    open,
    onOpenChange: next => setCollapsed(!next),
    options: visible.map(match => match.id),
    searchQuery: query,
    onSelect: key => {
      const current = visible.find(match => match.id === key);
      if (current) choose(current);
    },
  });

  const lookupStatus = (
    <>
      {live.pending && (
        <p role="status" className="flex items-center gap-2 text-sm text-text-secondary">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          {t('discovery.checking')}
        </p>
      )}
      {!live.pending && live.failed.length > 0 && (
        <div className="flex items-center gap-2 justify-between text-sm text-text-secondary">
          <p role="status">{t('discovery.unavailable', { providers: live.failed.join(', ') })}</p>
          {!offline && (
            <Button type="button" variant="ghost" size="sm" onClick={live.retry}>
              {t('retry')}
            </Button>
          )}
        </div>
      )}
      {!live.pending && live.limited && (
        <p className="text-sm text-text-secondary">{t('discovery.limited')}</p>
      )}
    </>
  );

  if (state.selection) {
    // Keep requests in flight after a bank is selected. A slower provider
    // can still be added to this bank without blocking the faster choices.
    const selected = state.selection;
    const current =
      selected === 'manual'
        ? undefined
        : (matches.find(match => match.id === selected.id) ?? selected);
    const additional =
      state.additional ??
      (checkOthers && selectedBank ? additionalListings(selectedBank, live.matches) : []);
    return (
      <div className="min-w-0 space-y-3">
        {lookupStatus}
        <BankProviderChoices
          bank={current?.bank}
          additional={additional}
          onCheck={
            gaps.length > 0 && !checkOthers && !state.additional
              ? () => setCheckOthers(true)
              : undefined
          }
          noAdditional={checkOthers && !live.pending && !live.failed.length && !additional.length}
          onBack={() => {
            setCheckOthers(false);
            setQuery(state.query);
            onSelect({ query: state.query });
          }}
          choose={service => {
            onSelect({
              query: state.query,
              selection: current ?? 'manual',
              additional: additional.length ? additional : undefined,
            });
            onConnect(service);
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-3 min-w-0">
      <div>
        <div className="flex items-center gap-1.5 mb-1.5">
          <label htmlFor={id} className="text-sm font-medium">
            {t('setup.search')}
          </label>
          <HelpTooltip text={t('discovery.searchHelp')} />
        </div>
        <Input
          id={id}
          ref={inputRef}
          {...navigation.inputProps}
          icon={<Search aria-hidden="true" className="size-4" />}
          value={query}
          placeholder={t('discovery.placeholder')}
          type="search"
          autoComplete="off"
          spellCheck={false}
          maxLength={120}
          className="h-11"
          onChange={event => {
            navigation.listProps.ref.current?.scrollTo?.({ top: 0 });
            setQuery(event.target.value);
            setLimit(pageSize);
            setCollapsed(false);
          }}
          onKeyDown={event => {
            if (
              open &&
              !suggesting &&
              matches.length === 1 &&
              event.key === 'Enter' &&
              !event.nativeEvent.isComposing &&
              !event.altKey &&
              !event.ctrlKey &&
              !event.metaKey
            ) {
              event.preventDefault();
              choose(matches[0]);
              return;
            }
            navigation.inputProps.onKeyDown?.(event);
          }}
        />
      </div>
      {lookupStatus}
      {offline || missing ? (
        (offline || !live.failed.length) && (
          <p role="status" className="text-sm text-text-secondary">
            {t(offline ? 'discovery.offline' : 'discovery.missing')}
          </p>
        )
      ) : open ? (
        <>
          <span
            className={suggesting ? 'block text-sm text-text-secondary' : 'sr-only'}
            role="status"
          >
            {suggesting ? t('discovery.banks') : t('discovery.matches', { count: matches.length })}
          </span>
          <div
            {...navigation.listProps}
            aria-label={t('discovery.banks')}
            className="max-h-[min(21rem,45dvh)] overflow-y-auto overscroll-contain border-y border-border divide-y divide-border"
          >
            {visible.map(({ id: optionId, bank, matchedAlias }, i) => (
              <button
                key={optionId}
                type="button"
                {...navigation.getOptionProps(optionId)}
                aria-setsize={matches.length}
                aria-posinset={i + 1}
                className="group w-full flex gap-3 items-center py-2.5 px-2 text-sm text-left hover:bg-surface-elevated data-highlighted:bg-surface-elevated data-highlighted:text-primary"
                onClick={() => choose(visible[i])}
              >
                <BankLogo name={bank.name} logo={bank.logo} className="size-8" />
                <span className="min-w-0 flex-1 break-words">
                  <span className="block font-medium">{bank.name}</span>{' '}
                  <span className="block text-xs text-text-secondary">
                    {bank.country && (
                      <span
                        className={countryFlagClass(bank.country) + ' mr-1.5'}
                        aria-hidden="true"
                      />
                    )}
                    {[
                      bank.country && regions.of(bank.country),
                      bank.region && t('discovery.region.' + bank.region),
                      !suggesting && bank.domain,
                      matchedAlias,
                      bank.bic,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <ChevronRight
                  className="size-4 shrink-0 text-text-secondary group-hover:text-primary"
                  aria-hidden="true"
                />
              </button>
            ))}
          </div>
        </>
      ) : live.pending ? null : (
        <p className="text-sm text-text-secondary" role="status">
          {t(
            directory.isPending || (suggesting && loadingSettings)
              ? 'discovery.loading'
              : 'discovery.typeName'
          )}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {offline && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              live.retry();
              void directory.refetch();
            }}
          >
            {t('retry')}
          </Button>
        )}
        {open && matches.length > limit && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setLimit(limit + pageSize)}
          >
            {t('discovery.more', { shown: limit, count: matches.length })}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="ml-auto gap-2 max-sm:w-full"
          onClick={() => choose('manual')}
        >
          {t('discovery.manual')}
          <ArrowRight className="size-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
