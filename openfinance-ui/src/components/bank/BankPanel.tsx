import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { AlertCircle, Link2, Pause, Play, RefreshCw, Unplug } from 'lucide-react';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { BankAccountBalance } from '@/components/bank/BankAccountBalance';
import type { BankFlow } from '@/components/bank/BankConnectionDialog';
import { BankLogo } from '@/components/bank/BankLogo';
import { BankCurrencyWarnings } from '@/components/bank/BankMapping';
import { BankSyncOption } from '@/components/bank/BankSyncOption';
import { Button } from '@/components/ui/Button';
import { bankReviewPath, bankStatusColor, providerNames } from '@/constants/bank';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { useBankAction } from '@/hooks/useBankConnections';
import { bankService } from '@/services/bankService';
import type { Account } from '@/types/account';
import type { BankConnection, BankOverview } from '@/types/bank';
import { bankSyncStatus, canLinkBankAccount } from '@/utils/bank-status';

export function BankPanel({
  bank,
  highlightedId,
  ledger,
  overview,
  onFlow,
}: {
  bank: BankConnection;
  highlightedId?: number;
  ledger: Account[];
  overview: BankOverview;
  onFlow: (flow: BankFlow) => void;
}) {
  const { t } = useTranslation('bank');
  const [remove, setRemove] = useState<{ key?: string } | null>(null);
  const [syncing, setSyncing] = useState<{ key?: string } | null>(null);
  const action = useBankAction();
  const opening = useBankAction<number>();
  const navigate = useNavigate();
  const busy = action.isPending || opening.isPending;
  const { id, provider, problem, name, daily, paused, challenge, polling, authorizing } = bank;
  const connectionStatus = bankSyncStatus(bank);
  const locked = connectionStatus === 'locked';
  const renewing = connectionStatus === 'authorizing' || connectionStatus === 'reconnect';
  const available = bank.accounts.filter(canLinkBankAccount);
  const mapped = bank.accounts.filter(row => row.accountId);
  const title = name ?? providerNames[provider];
  const { dateTime } = useDateFormatter();
  const notice = action.error?.message ?? opening.error?.message ?? problem;
  const status =
    connectionStatus === 'ready' && !mapped.length
      ? bank.accounts.length && !available.length
        ? 'attention'
        : 'select'
      : connectionStatus;
  const canSync = !locked && !paused && !polling && !challenge && !renewing;
  const syncingAll = !!syncing && !syncing.key;
  const autoAdd = bank.autoAdd ?? false;
  const posting = overview.reviews.some(
    review => review.importing && mapped.some(account => account.accountId === review.accountId)
  );
  const waiting = overview.reviews.some(
    review => !review.importing && mapped.some(account => account.accountId === review.accountId)
  );

  function sync(key?: string) {
    setSyncing({ key });
    action.mutate(
      { execute: () => bankService.sync(id, key) },
      { onSettled: () => setSyncing(null) }
    );
  }

  function schedule(options: { daily?: boolean; paused?: boolean; autoAdd?: boolean }) {
    action.run(() =>
      bankService.schedule(
        id,
        options.daily ?? daily,
        options.paused ?? paused,
        options.autoAdd ?? autoAdd
      )
    );
  }

  return (
    <section
      aria-label={title}
      className="min-w-0 p-4 sm:px-6 sm:py-5 rounded-[var(--radius-card)] bg-surface border border-border space-y-4"
    >
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex items-start gap-3 flex-[1_1_18rem] min-w-0">
          <BankLogo
            name={title}
            provider={provider === 'SIMPLEFIN' || !name ? provider : undefined}
            className="size-11 p-1.5"
          />
          <div className="min-w-0">
            <div className="flex flex-wrap gap-x-3 items-center">
              <h2 className="text-lg font-semibold break-words min-w-0">{title}</h2>
              <span
                className="text-sm text-text-secondary inline-flex items-center gap-1.5"
                role="status"
              >
                <span
                  aria-hidden="true"
                  className={`size-2 rounded-full bg-current ${bankStatusColor[status]}`}
                />
                {busy ? t(syncing ? 'syncing' : 'working') : t('status.' + status)}
              </span>
            </div>
            {bank.lastSync && (
              <p className="text-sm text-text-secondary text-pretty">
                {t('lastFullSync', { time: dateTime(bank.lastSync) })}
                {!problem && <> · {t('found', { count: bank.lastCount })}</>}
              </p>
            )}
            {bank.validUntil && !renewing && (
              <p className="text-sm text-text-secondary">
                {t('validUntil', { time: dateTime(bank.validUntil) })}
              </p>
            )}
          </div>
        </div>
        <div className="grid w-full grid-cols-2 items-center gap-1 sm:flex sm:w-auto sm:flex-wrap max-sm:[&>button]:px-1.5">
          {!locked && (
            <>
              {canSync && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy || posting}
                  aria-busy={syncingAll}
                  onClick={() => sync()}
                >
                  <RefreshCw
                    className={syncingAll ? 'size-4 mr-2 animate-spin' : 'size-4 mr-2'}
                    aria-hidden="true"
                  />
                  {t('sync')}
                </Button>
              )}
              {(renewing || (!polling && !challenge)) && (
                <Button
                  size="sm"
                  variant={renewing ? 'primary' : 'ghost'}
                  disabled={busy}
                  onClick={() => onFlow({ step: 'setup', provider, id })}
                >
                  {t('reconnect')}
                </Button>
              )}
              {!paused && (challenge || polling) && (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    onFlow({
                      step: mapped.length ? 'result' : 'link',
                      id,
                      accountKey: bank.syncingAccountKey,
                    })
                  }
                >
                  {t(challenge ? 'verification.title' : 'checkVerification')}
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => schedule({ paused: !paused })}
              >
                {paused ? (
                  <Play className="size-4 mr-2" aria-hidden="true" />
                ) : (
                  <Pause className="size-4 mr-2" aria-hidden="true" />
                )}
                {t(paused ? 'resume' : 'pause')}
              </Button>
            </>
          )}
          <Button
            className="max-sm:odd:col-span-full"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => setRemove({})}
          >
            <Unplug aria-hidden="true" className="size-4 mr-2" />
            {t('disconnect')}
          </Button>
        </div>
        {!locked && (mapped.length > 0 || daily || autoAdd) && (
          <div className="flex w-full flex-wrap items-center gap-x-8 gap-y-1">
            <BankSyncOption
              tooltip
              label={t('daily')}
              hint={daily ? t('dailyHint') : t('dailyOff')}
              checked={daily}
              disabled={busy || (!mapped.length && !daily)}
              onChange={value => schedule({ daily: value })}
            />
            <BankSyncOption
              tooltip
              label={t('autoAdd')}
              hint={t(autoAdd ? (waiting ? 'finishReviewHint' : 'autoAddHint') : 'manualHint')}
              checked={autoAdd}
              disabled={busy || (!mapped.length && !autoAdd)}
              onChange={value => schedule({ autoAdd: value })}
            />
          </div>
        )}
      </header>
      {notice && (
        <div role="alert" className="flex gap-2 text-sm text-warning">
          <AlertCircle aria-hidden="true" className="size-4 mt-0.5 shrink-0" />
          <p>{t('problem.' + notice, { defaultValue: t('problem.PROVIDER') })}</p>
        </div>
      )}
      {authorizing && <p className="text-sm text-text-secondary">{t('setup.continueConsent')}</p>}
      {canSync && <BankCurrencyWarnings accounts={bank.accounts} />}
      {mapped.length > 0 && (
        <div className="divide-y divide-border border-t border-border">
          {mapped.map(remote => (
            <BankAccountBalance
              key={remote.key}
              account={remote}
              highlighted={highlightedId === remote.accountId}
              busy={busy || polling || !!challenge || posting}
              target={ledger.find(account => account.id === remote.accountId)}
              bankName={title}
              reviews={overview.reviews.filter(review => review.accountId === remote.accountId)}
              posted={overview.unconfirmedByAccount?.[String(remote.accountId)] ?? 0}
              sync={canSync && !remote.unavailable ? () => sync(remote.key) : undefined}
              syncing={
                syncing?.key === remote.key || (polling && bank.syncingAccountKey === remote.key)
              }
              reviewOpening={() =>
                opening.run(
                  () => bankService.reviewOpening(id, remote.key),
                  reviewId => navigate(bankReviewPath(reviewId))
                )
              }
              locked={locked}
              unlink={() => setRemove({ key: remote.key })}
            />
          ))}
        </div>
      )}
      {canSync && available.length > 0 && (
        <Button
          variant={mapped.length ? 'secondary' : 'primary'}
          size={mapped.length ? 'sm' : 'md'}
          disabled={busy || posting}
          onClick={() => onFlow({ step: 'link', id })}
        >
          <Link2 className="size-4 mr-2 shrink-0" aria-hidden="true" />
          {t('mapping.title', { count: available.length })}
        </Button>
      )}
      {canSync && !bank.accounts.length && !problem && (
        <p className="text-text-secondary text-sm">{t('mapping.empty')}</p>
      )}
      <ConfirmationDialog
        open={!!remove}
        onOpenChange={open => {
          if (!open) setRemove(null);
        }}
        variant="danger"
        loading={busy}
        title={t(remove?.key ? 'balance.unlink' : 'disconnect')}
        description={t(remove?.key ? 'balance.unlinkHint' : 'disconnectHint')}
        confirmText={t(remove?.key ? 'balance.unlink' : 'disconnect')}
        onConfirm={() =>
          action.run(
            () => bankService.remove(id, remove?.key),
            () => setRemove(null)
          )
        }
      />
    </section>
  );
}
