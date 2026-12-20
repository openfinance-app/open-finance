import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Link2Off, RefreshCw } from 'lucide-react';
import { BankLogo } from '@/components/bank/BankLogo';
import { AccountDetailsLink } from '@/components/bank/BankLinks';
import { BankReviewRows } from '@/components/bank/BankReviewRows';
import { Button } from '@/components/ui/Button';
import { CurrencyAmount } from '@/components/ui/CurrencyAmount';
import { ROW_HIGHLIGHT_SCROLL_DELAY_MS } from '@/constants/timing';
import { useAuthContext } from '@/context/AuthContext';
import { useCurrencyDisplay } from '@/context/CurrencyDisplayContext';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { cn } from '@/lib/utils';
import { decimalValue, equalDecimals } from '@/utils/exact-decimal';
import { hasBankCurrency } from '@/utils/bank-status';
import type { Account } from '@/types/account';
import type { BankAccount, BankReview } from '@/types/bank';

export function BankAccountBalance({
  account,
  highlighted,
  target,
  sync,
  syncing,
  locked,
  unlink,
  reviewOpening,
  busy,
  reviews,
  posted,
  bankName,
}: {
  account: BankAccount;
  highlighted: boolean;
  target?: Account;
  sync?: () => void;
  syncing: boolean;
  locked: boolean;
  unlink: () => void;
  reviewOpening: () => void;
  busy: boolean;
  reviews: BankReview[];
  posted: number;
  bankName: string;
}) {
  const { t } = useTranslation('bank');
  const { date, dateTime } = useDateFormatter();
  const { baseCurrency } = useAuthContext();
  const { displayMode } = useCurrencyDisplay();
  const paired =
    displayMode === 'both' &&
    target?.isConverted !== false &&
    account.currency !== (target?.baseCurrency ?? baseCurrency);
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!highlighted) return;
    row.current?.focus({ preventScroll: true });
    // Let the page finish restoring the scroll position for this history entry.
    const timer = window.setTimeout(
      () => row.current?.scrollIntoView({ block: 'nearest' }),
      ROW_HIGHLIGHT_SCROLL_DELAY_MS
    );
    return () => window.clearTimeout(timer);
  }, [highlighted]);
  const name = target?.name ?? account.name;
  const source = name !== account.name ? account.name : target?.institution?.name;
  const difference = account.difference;
  const differs = difference != null && !equalDecimals(difference, 0);
  const time = account.balanceAt && dateTime(account.balanceAt);
  const dates = [
    account.since && t('balance.since', { date: date(account.since) }),
    account.earliest && t('balance.earliest', { date: date(account.earliest) }),
    time && t('balance.asOf', { time }),
  ].filter(Boolean);
  return (
    <div
      ref={row}
      role="group"
      aria-label={name}
      tabIndex={highlighted ? -1 : undefined}
      className={cn(
        'space-y-3 py-5',
        highlighted
          ? '-mx-3 scroll-my-20 rounded-lg bg-primary/5 px-3 ring-1 ring-inset ring-primary/40 focus:outline-none'
          : 'last:pb-0'
      )}
    >
      <div className="grid items-center gap-x-3 gap-y-3 grid-cols-[minmax(0,1fr)_auto] xl:grid-cols-[minmax(0,1.3fr)_minmax(0,2.7fr)_auto]">
        <div className="flex items-center gap-3 min-w-0">
          <BankLogo name={target?.institution?.name ?? bankName} logo={target?.institution?.logo} />
          <div className="min-w-0">
            <h3 className="font-medium">
              <AccountDetailsLink accountId={account.accountId} name={name} />
            </h3>
            <p className="text-sm text-text-secondary break-words">
              {source && source !== bankName && source !== name && <>{source} · </>}
              {hasBankCurrency(account) ? account.currency : t('mapping.currencyUnknown')}
              {account.currencyConfirmedManually && <> · {t('mapping.confirmedManually')}</>}
            </p>
          </div>
        </div>
        {account.unavailable ? (
          <p className="text-sm text-warning col-span-full xl:col-span-1">
            {t(locked ? 'balance.unavailable' : 'problem.MISSING_ACCOUNT')}
          </p>
        ) : (
          <dl className="col-span-full grid gap-x-4 gap-y-2 sm:grid-cols-3 sm:grid-rows-[auto_auto] sm:gap-y-1 xl:col-span-1 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,1fr)]">
            {(
              [
                ['bank', account.balance],
                ['ledger', account.ledgerBalance],
                ['difference', difference],
              ] as const
            ).map(([field, value]) => (
              <div
                key={field}
                className={cn(
                  'min-w-0 gap-1 sm:row-span-2 sm:grid sm:grid-rows-subgrid xl:text-right',
                  paired
                    ? 'grid'
                    : 'flex flex-wrap justify-between max-sm:items-baseline sm:justify-normal'
                )}
              >
                <dt className="flex items-center gap-1 xl:justify-end">
                  <span className="plate-label">{t('balance.' + field)}</span>
                  {field === 'difference' && <HelpTooltip text={t('balance.explain')} />}
                </dt>
                <dd
                  className={cn(
                    'min-w-0',
                    field === 'difference' && differs ? 'text-warning' : 'text-text-primary'
                  )}
                >
                  {value != null ? (
                    <span className="inline-flex max-w-full items-center gap-1 sm:align-top">
                      {field === 'difference' && !differs && (
                        <Check className="size-4 text-success shrink-0" aria-hidden="true" />
                      )}
                      <CurrencyAmount
                        amount={value}
                        currency={account.currency}
                        baseCurrency={target?.baseCurrency}
                        exchangeRate={decimalValue(target, 'exchangeRate')}
                        isConverted={target?.isConverted}
                        inline
                        className="min-w-0 max-w-full font-mono font-semibold break-words xl:[&>span]:justify-end"
                      />
                    </span>
                  ) : (
                    <span className="text-sm text-text-secondary">{t('balance.unavailable')}</span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        )}
        <div className="row-start-1 col-start-2 xl:col-start-3 xl:ml-2 flex items-center">
          {(sync || syncing) && (
            <Button
              size="icon"
              variant="ghost"
              onClick={sync}
              disabled={busy || !sync}
              aria-busy={syncing}
              aria-label={t('balance.syncNamed', { name })}
              title={t('balance.sync')}
            >
              <RefreshCw
                className={
                  syncing ? 'size-4 animate-spin text-primary' : 'size-4 text-text-secondary'
                }
                aria-hidden="true"
              />
            </Button>
          )}
          {!locked && (
            <Button
              size="icon"
              variant="ghost"
              onClick={unlink}
              disabled={busy}
              aria-label={t('balance.unlinkNamed', { name })}
              title={t('balance.unlink')}
            >
              <Link2Off className="size-4 text-text-secondary" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>
      {(dates.length > 0 ||
        (differs && account.canReviewOpening && !reviews.length) ||
        account.sync ||
        syncing) && (
        <div className="text-xs text-text-secondary space-y-1">
          {syncing ? (
            <p role="status">{t('syncing')}</p>
          ) : account.sync?.problem ? (
            <p role="alert" className="text-warning">
              {t('problem.' + account.sync.problem, { defaultValue: t('problem.PROVIDER') })}
            </p>
          ) : (
            account.sync && (
              <p role="status">
                {t('lastSync', { time: dateTime(account.sync.time) })} ·{' '}
                {t('found', { count: account.sync.count })}
              </p>
            )
          )}
          {dates.length > 0 && (
            <p className="flex flex-wrap gap-y-1 gap-x-2">
              {dates.map((item, index) => (
                <span key={index} className="text-pretty">
                  {index > 0 && (
                    <span aria-hidden="true" className="mr-2 hidden sm:inline">
                      ·
                    </span>
                  )}
                  {item}
                </span>
              ))}
            </p>
          )}
          {differs && account.canReviewOpening && !reviews.length && <p>{t('opening.previous')}</p>}
        </div>
      )}
      {account.canReviewOpening && (
        <Button size="sm" variant="secondary" disabled={busy} onClick={reviewOpening}>
          {t('opening.review')}
        </Button>
      )}
      {account.accountId && (
        <BankReviewRows reviews={reviews} posted={posted} accountId={account.accountId} />
      )}
    </div>
  );
}
