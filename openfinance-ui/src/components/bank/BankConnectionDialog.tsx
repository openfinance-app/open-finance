import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { Check, Loader2 } from 'lucide-react';
import { BankDiscovery, type DiscoveryState } from '@/components/bank/BankDiscovery';
import { services, type BankService } from '@/utils/bank-discovery';
import {
  bankSyncStatus,
  canLinkBankAccount,
  hasBankCurrency,
  hasCurrencyProblem,
} from '@/utils/bank-status';
import { BankLogo } from '@/components/bank/BankLogo';
import { AccountDetailsLink } from '@/components/bank/BankLinks';
import { BankCurrencyWarnings, BankMapping } from '@/components/bank/BankMapping';
import { BankSetupForm } from '@/components/bank/BankSetupForm';
import { BankVerification } from '@/components/bank/BankVerification';
import { AppLogo } from '@/components/ui/AppLogo';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/Dialog';
import {
  bankReviewAction,
  bankReviewPath,
  postedBankReviewPath,
  providerNames,
} from '@/constants/bank';
import { useLocale } from '@/context/LocaleContext';
import { useBankAction } from '@/hooks/useBankConnections';
import { bankService } from '@/services/bankService';
import type { Account } from '@/types/account';
import type { BankConnection, BankOverview, BankProvider } from '@/types/bank';

export type BankFlow =
  | { step: 'choose' }
  | { step: 'setup'; provider: BankProvider; service?: BankService; id?: number }
  | { step: 'link' | 'result'; id: number; accountKey?: string | null };

function SyncResult({
  bank,
  accountKey,
  overview,
  ledger,
  close,
}: {
  bank: BankConnection;
  accountKey?: string | null;
  overview: BankOverview;
  ledger: Account[];
  close: () => void;
}) {
  const { t } = useTranslation('bank');
  const navigate = useNavigate();
  const linked = bank.accounts.filter(
    account => account.accountId && (!accountKey || account.key === accountKey)
  );
  const result = accountKey ? linked[0]?.sync : { count: bank.lastCount, problem: bank.problem };
  const problem = result ? result.problem : (bank.problem ?? 'MISSING_ACCOUNT');
  const processing = overview.reviews.some(
    review => review.importing && linked.some(account => account.accountId === review.accountId)
  );
  return (
    <div className="space-y-4">
      {problem && (
        <p role="alert" className="text-sm text-warning">
          {t('problem.' + problem, { defaultValue: t('problem.PROVIDER') })}
        </p>
      )}
      {!bank.accounts.length && !problem && (
        <p className="text-sm text-text-secondary">{t('mapping.empty')}</p>
      )}
      {linked.length > 0 && (
        <>
          {(!problem || processing) && (
            <p role="status" className="flex items-center gap-2 text-sm">
              {processing ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                !bank.paused &&
                !linked.some(hasCurrencyProblem) && (
                  <Check className="size-5 text-success" aria-hidden="true" />
                )
              )}
              {processing
                ? t('posting')
                : bank.paused
                  ? t('status.paused')
                  : t('found', { count: result?.count })}
            </p>
          )}
          <ul className="divide-y divide-border border-y border-border">
            {linked.map(account => {
              const target = ledger.find(row => row.id === account.accountId);
              const review = overview.reviews.find(item => item.accountId === account.accountId);
              const posted = overview.unconfirmedByAccount?.[String(account.accountId)] ?? 0;
              return (
                <li key={account.key} className="flex flex-wrap items-center gap-3 py-3">
                  <BankLogo
                    name={target?.institution?.name ?? bank.name ?? account.name}
                    logo={target?.institution?.logo}
                  />
                  <div className="min-w-0 flex-[1_1_10rem] break-words">
                    <p className="font-medium">
                      <AccountDetailsLink
                        accountId={account.accountId}
                        name={target?.name ?? account.name}
                      />
                    </p>
                    <p className="text-sm text-text-secondary">
                      {target && target.name !== account.name && account.name + ' · '}
                      {hasBankCurrency(account) ? account.currency : t('mapping.currencyUnknown')}
                      {account.currencyConfirmedManually && (
                        <> · {t('mapping.confirmedManually')}</>
                      )}
                    </p>
                    {!accountKey && hasCurrencyProblem(account) && (
                      <p role="alert" className="text-sm text-warning">
                        {t('problem.' + account.sync?.problem)}
                      </p>
                    )}
                  </div>
                  {review ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        close();
                        navigate(bankReviewPath(review.id));
                      }}
                    >
                      {review.count > 0 && !review.importing
                        ? t('reviewWaiting', { count: review.count })
                        : t(bankReviewAction(review))}
                    </Button>
                  ) : (
                    posted > 0 && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          close();
                          navigate(postedBankReviewPath(account.accountId));
                        }}
                      >
                        {t('reviewPosted', { count: posted })}
                      </Button>
                    )
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      <div className="flex justify-end">
        <Button onClick={close}>{t('done')}</Button>
      </div>
    </div>
  );
}

export function BankConnectionDialog({
  flow,
  onFlow,
  restoreFocus,
  overview,
  ledger,
  linked,
}: {
  flow: BankFlow;
  onFlow: (flow: BankFlow | null) => void;
  restoreFocus: () => void;
  overview: BankOverview;
  ledger: Account[];
  linked: Set<number>;
}) {
  const { t } = useTranslation('bank');
  const { locale } = useLocale();
  const action = useBankAction();
  const cache = useQueryClient();
  const [discovery, setDiscovery] = useState<DiscoveryState>({ query: '' });
  const choice = flow.step === 'setup' ? flow.service : undefined;
  const extra = choice && discovery.additional?.find(match => match.listed.includes(choice));
  const selected =
    extra ?? (discovery.selection === 'manual' ? undefined : discovery.selection?.bank);
  const service = flow.step === 'setup' && flow.service ? services[flow.service] : undefined;
  const [setupBusy, setSetupBusy] = useState(false);
  const busy = setupBusy || action.isPending;
  const bank =
    flow.step === 'choose' ? undefined : overview.connections.find(row => row.id === flow.id);
  const provider = flow.step === 'setup' ? flow.provider : bank?.provider;
  // An individual account refresh can still show a problem from the last full sync.
  const pollingProblem = bank?.polling && !bank.syncingAccountKey ? bank.problem : null;
  const available = bank?.accounts.filter(canLinkBankAccount) ?? [];
  const status = bank && bankSyncStatus(bank);
  const isMapping =
    flow.step === 'link' &&
    bank &&
    (status === 'ready' || status === 'attention') &&
    available.length > 0;
  const title =
    flow.step === 'choose'
      ? discovery.selection
        ? t('chooseProvider')
        : t('add')
      : flow.step === 'setup'
        ? bank
          ? t('reconnect')
          : (service?.name ?? providerNames[flow.provider])
        : bank?.challenge
          ? t('verification.title')
          : bank?.polling
            ? t(pollingProblem ? 'status.attention' : 'status.polling')
            : isMapping
              ? t('mapping.heading')
              : t('syncResult');
  const heading = useRef<HTMLHeadingElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    (search.current ?? heading.current)?.focus();
  }, [title, bank?.challenge?.kind]);

  function close() {
    if (!busy) onFlow(null);
  }

  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) close();
      }}
    >
      <DialogContent
        onOpenAutoFocus={event => {
          event.preventDefault();
          (search.current ?? heading.current)?.focus();
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          restoreFocus();
        }}
        onInteractOutside={event => event.preventDefault()}
        className={`w-[calc(100%-1.5rem)] p-4 sm:p-6 gap-5 ${isMapping ? 'max-w-3xl' : 'max-w-[34rem]'}`}
      >
        <div className="flex gap-3 pr-7 items-center min-w-0">
          {provider ? (
            <BankLogo
              provider={provider}
              name={service?.name ?? providerNames[provider]}
              className="size-10 p-1.5"
            />
          ) : selected ? (
            <BankLogo name={selected.name} logo={selected.logo} className="size-10" />
          ) : (
            <AppLogo size={36} showText={false} />
          )}
          <div className="min-w-0">
            <DialogTitle ref={heading} tabIndex={-1} className="outline-none! break-words">
              {title}
            </DialogTitle>
            {selected && (flow.step === 'choose' || flow.step === 'setup') && (
              <p className="text-sm text-text-secondary break-words">
                {[
                  selected.name,
                  selected.country &&
                    new Intl.DisplayNames([locale], { type: 'region' }).of(selected.country),
                  selected.region && t('discovery.region.' + selected.region),
                  selected.domain,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
            {provider && bank && (
              <p className="text-sm text-text-secondary break-words">
                {bank.name ?? providerNames[provider]}
                {bank.name && bank.name !== providerNames[provider] && (
                  <> · {providerNames[provider]}</>
                )}
              </p>
            )}
          </div>
        </div>
        {flow.step === 'link' && bank && (status === 'ready' || status === 'attention') && (
          <BankCurrencyWarnings accounts={bank.accounts} />
        )}
        {flow.step === 'choose' ? (
          <BankDiscovery
            state={discovery}
            onSelect={setDiscovery}
            inputRef={search}
            onConnect={key =>
              onFlow({ step: 'setup', provider: services[key].provider, service: key })
            }
          />
        ) : flow.step === 'setup' && (!flow.id || bank) ? (
          <BankSetupForm
            provider={flow.provider}
            service={flow.service}
            selected={selected}
            existing={bank}
            onBack={() => (bank ? close() : onFlow({ step: 'choose' }))}
            onBusyChange={setSetupBusy}
            onConnected={id => onFlow({ step: 'link', id })}
          />
        ) : !bank ? (
          <p role="alert" className="text-sm text-error">
            {t('loadError')}
          </p>
        ) : bank.challenge && !bank.paused ? (
          <BankVerification
            busy={busy}
            challenge={bank.challenge}
            submit={answers => action.run(() => bankService.advance(bank.id, { answers }))}
          />
        ) : bank.polling ? (
          <div className="space-y-5">
            {pollingProblem ? (
              <p role="alert" className="text-sm text-warning">
                {t('problem.' + pollingProblem, { defaultValue: t('problem.PROVIDER') })}
              </p>
            ) : (
              <p className="text-sm text-text-secondary" role="status">
                {t('verification.wait')}
              </p>
            )}
            <div className="flex flex-wrap justify-between gap-2">
              <Button variant="ghost" disabled={busy} onClick={close}>
                {t('done')}
              </Button>
              {pollingProblem ? (
                <Button
                  isLoading={busy}
                  onClick={() => action.run(() => bankService.advance(bank.id, {}))}
                >
                  {t('retry')}
                </Button>
              ) : (
                <Button isLoading>{t('checkVerification')}</Button>
              )}
            </div>
          </div>
        ) : isMapping ? (
          <BankMapping
            key={available.map(row => row.key + row.currency).join(',')}
            available={available}
            ledger={ledger}
            linked={linked}
            bankName={bank.name ?? providerNames[bank.provider]}
            autoAdd={bank.autoAdd ?? false}
            busy={busy}
            onSelect={(selections, autoAdd) =>
              action.run(
                () => bankService.select(bank.id, selections, autoAdd),
                () => {
                  if (
                    selections.some(
                      row => !row.accountId && !row.institutionId && !row.skipInstitution
                    )
                  ) {
                    void cache.invalidateQueries({ queryKey: ['institutions'] });
                  }
                  onFlow({ step: 'result', id: bank.id });
                }
              )
            }
            onCancel={close}
          />
        ) : (
          <SyncResult
            bank={bank}
            accountKey={'accountKey' in flow ? flow.accountKey : undefined}
            ledger={ledger}
            overview={overview}
            close={close}
          />
        )}
        {action.error && action.error.message !== pollingProblem && (
          <p role="alert" className="text-sm text-error">
            {t('problem.' + action.error.message, { defaultValue: t('problem.PROVIDER') })}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
