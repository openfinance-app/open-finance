import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { BankLogo } from '@/components/bank/BankLogo';
import { BankPanel } from '@/components/bank/BankPanel';
import type { BankFlow } from '@/components/bank/BankConnectionDialog';
import { providerNames } from '@/constants/bank';
import { cn } from '@/lib/utils';
import type { Account } from '@/types/account';
import type { BankOverview, BankProvider } from '@/types/bank';

export function BankProviderTabs({
  overview,
  ledger,
  selected,
  highlightedId,
  onSelect,
  onFlow,
}: {
  overview: BankOverview;
  ledger: Account[];
  selected?: BankProvider;
  highlightedId?: number;
  onSelect: (provider: BankProvider) => void;
  onFlow: (flow: BankFlow) => void;
}) {
  const { t } = useTranslation('bank');
  const id = useId();
  const providers = Object.keys(providerNames) as BankProvider[];
  const active = selected ?? overview.connections[0]?.provider;

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label={t('providers')}
        className="flex items-stretch gap-1 sm:gap-4 border-b border-border-strong"
      >
        {providers.map((provider, index) => {
          const chosen = provider === active;
          const banks = overview.connections.filter(bank => bank.provider === provider);
          const accounts = banks.flatMap(bank => bank.accounts.map(account => account.accountId));
          const needsAttention =
            banks.some(
              bank =>
                bank.challenge ||
                bank.problem ||
                bank.accounts.some(account => account.sync?.problem)
            ) ||
            overview.reviews.some(review => accounts.includes(review.accountId)) ||
            accounts.some(account => account && overview.unconfirmedByAccount?.[account]);
          return (
            <button
              key={provider}
              type="button"
              role="tab"
              id={id + provider}
              aria-controls={id + provider + '-panel'}
              aria-selected={chosen}
              tabIndex={chosen ? 0 : -1}
              className={cn(
                'flex flex-col sm:flex-row flex-1 sm:flex-none items-center justify-start sm:justify-center gap-1.5 sm:gap-2.5 px-1 sm:px-4 py-3 -mb-px text-center text-xs sm:text-sm font-medium border-b-2 transition-colors focus-visible:outline-2 focus-visible:outline-primary',
                chosen
                  ? 'border-b-primary! text-text-primary'
                  : 'border-b-transparent! text-text-secondary hover:bg-surface hover:text-text-primary'
              )}
              onClick={() => onSelect(provider)}
              onKeyDown={event => {
                const next = {
                  ArrowRight: (index + 1) % providers.length,
                  ArrowLeft: (index + providers.length - 1) % providers.length,
                  Home: 0,
                  End: providers.length - 1,
                }[event.key];
                if (next === undefined) return;
                event.preventDefault();
                onSelect(providers[next]);
                document.getElementById(id + providers[next])?.focus();
              }}
            >
              <BankLogo
                provider={provider}
                name={providerNames[provider]}
                className="size-7 rounded-md"
              />
              <span>
                {providerNames[provider]}
                {needsAttention && (
                  <span className="ml-1.5 inline-block size-1.5 rounded-full bg-primary align-middle">
                    <span className="sr-only">{t('status.attention')}</span>
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
      {providers.map(provider => (
        <div
          key={provider}
          role="tabpanel"
          id={id + provider + '-panel'}
          aria-labelledby={id + provider}
          hidden={active !== provider}
          className="space-y-5"
        >
          {provider === active &&
            !overview.connections.some(bank => bank.provider === provider) && (
              <div className="flex items-center flex-wrap gap-4 bg-surface border border-border rounded-[var(--radius-card)] p-5">
                <BankLogo
                  provider={provider}
                  name={providerNames[provider]}
                  className="size-11 p-1.5"
                />
                <div className="min-w-0 flex-[1_1_15rem]">
                  <h2 className="font-semibold">{providerNames[provider]}</h2>
                  <p className="text-sm text-text-secondary">{t('provider.' + provider)}</p>
                </div>
                {overview.configured && (
                  <Button variant="secondary" onClick={() => onFlow({ step: 'setup', provider })}>
                    {t('connectProvider', { provider: providerNames[provider] })}
                  </Button>
                )}
              </div>
            )}
          {provider === active &&
            overview.connections
              .filter(bank => bank.provider === provider)
              .map(bank => (
                <BankPanel
                  key={bank.id}
                  bank={bank}
                  highlightedId={highlightedId}
                  ledger={ledger}
                  overview={overview}
                  onFlow={onFlow}
                />
              ))}
        </div>
      ))}
    </div>
  );
}
