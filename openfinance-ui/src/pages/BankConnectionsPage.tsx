import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ArrowLeft, Plus } from 'lucide-react';
import { BankSyncIcon } from '@/components/icons/financial-icons';
import { LoadingSkeleton } from '@/components/LoadingComponents';
import { BankConnectionDialog, type BankFlow } from '@/components/bank/BankConnectionDialog';
import { AccountDetailsLink } from '@/components/bank/BankLinks';
import { BankLogoDirectory } from '@/components/bank/BankLogo';
import { BankProviderTabs } from '@/components/bank/BankProviderTabs';
import { BankReviewRows } from '@/components/bank/BankReviewRows';
import { consentKey } from '@/constants/bank';
import { BankReview } from '@/components/bank/BankReview';
import { PostedBankReview } from '@/components/bank/PostedBankReview';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/Button';
import { ROUTES } from '@/constants/routes';
import { useAccounts } from '@/hooks/useAccounts';
import { useBankAction, useBankConnections } from '@/hooks/useBankConnections';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { bankService } from '@/services/bankService';
import type { BankProvider } from '@/types/bank';

// Never forward a provider's free-form description or an unrecognized error value.
function consentReply(params: URLSearchParams) {
  const error = params.get('error');
  if (error !== null) {
    const known = ['server_error', 'temporarily_unavailable', 'access_denied'];
    return { error: known.includes(error) ? error : 'other' };
  }
  const code = params.get('code');
  return code ? { code } : null;
}

export default function BankConnectionsPage() {
  const { t } = useTranslation('bank');
  useDocumentTitle(t('title'));
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const review = Number(params.get('review'));
  const { data: ledger = [] } = useAccounts();
  const query = useBankConnections();
  const { data, linked } = query;
  const [flow, setFlow] = useState<BankFlow | null>();
  const responding = params.has('code') || params.has('error');
  const [provider, choose] = useState<BankProvider | undefined>(
    responding ? 'ENABLE_BANKING' : undefined
  );
  const addButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const rejected = params.has('interrupted');
  const { mutateAsync: completeConsent } = useBankAction();
  const handled = useRef(false);
  const [returning, setReturning] = useState(responding);

  useEffect(() => {
    if (!responding || handled.current) return;
    handled.current = true;
    const id = Number(sessionStorage.getItem(consentKey));
    const reply = consentReply(params);
    const state = params.get('state');
    sessionStorage.removeItem(consentKey);
    if (!reply || !state || !Number.isSafeInteger(id) || id < 1) {
      setParams({ interrupted: 'true' }, { replace: true });
      return;
    }
    setParams({}, { replace: true });
    // A redirect mounts the page with a one-use code. Await the promise directly so
    // resubscribing to the mutation cannot drop the transition to account linking.
    void completeConsent({ execute: () => bankService.advance(id, { ...reply, state }) })
      .then(
        () => {
          if (reply.code) setFlow({ step: 'link', id });
        },
        (failure: Error) => {
          // A verified, failed exchange is already explained on the connection card.
          if (failure.message !== 'CONSENT_FAILED')
            setParams({ interrupted: 'true' }, { replace: true });
        }
      )
      .finally(() => setReturning(false));
  }, [completeConsent, params, responding, setParams]);

  if (query.demo) return <p role="status">{t('demo')}</p>;
  if (params.get('review') === 'posted') {
    const accountId = params.has('accountId') ? Number(params.get('accountId')) : undefined;
    if (accountId !== undefined && (!Number.isSafeInteger(accountId) || accountId < 1))
      return <p role="alert">{t('review.unavailable')}</p>;
    return <PostedBankReview key={accountId ?? 'all'} accountId={accountId} />;
  }
  if (Number.isSafeInteger(review) && review > 0)
    return <BankReview key={review} id={review} postedCounts={data?.unconfirmedByAccount} />;

  const connected = data?.connections ?? [];
  const highlight = Number(params.get('highlight'));
  const highlightedBank = linked.get(highlight);
  const orphaned = new Set(
    [
      ...(data?.reviews ?? []).map(review => review.accountId),
      ...Object.keys(data?.unconfirmedByAccount ?? {}).map(Number),
    ].filter(id => !linked.has(id))
  );
  const empty = !connected.length && !orphaned.size;
  // Decide once after the first overview. Removing the last bank must not reopen setup.
  if (flow === undefined && data) {
    setFlow(
      empty && data.configured && !responding && !rejected && !returning && !params.has('highlight')
        ? { step: 'choose' }
        : null
    );
  }
  const dialog = data?.configured && !query.isError && !query.unavailable ? flow : null;
  function selectProvider(next: BankProvider) {
    choose(next);
    if (params.has('highlight')) {
      const updated = new URLSearchParams(params);
      updated.delete('highlight');
      setParams(updated, { replace: true });
    }
  }

  function showFlow(next: BankFlow | null) {
    if (!flow && next && document.activeElement instanceof HTMLElement) {
      opener.current = document.activeElement;
    }
    if (rejected) {
      setReturning(false);
      setParams({}, { replace: true });
    }
    if (next?.step === 'link' && flow?.step === 'setup') selectProvider(flow.provider);
    setFlow(next);
  }

  return (
    <div className="xl:p-8" inert={!!dialog} aria-hidden={dialog ? true : undefined}>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <>
            <Button
              variant="ghost"
              onClick={() => navigate(ROUTES.ACCOUNTS)}
              aria-label={t('accounts:title')}
            >
              <ArrowLeft aria-hidden="true" className="size-4 sm:mr-2" />
              <span className="hidden sm:inline">{t('accounts:title')}</span>
            </Button>
            {data && !query.isError && !query.unavailable && (
              <Link
                to={ROUTES.TRANSACTIONS + '?bankSynced=true'}
                className="text-link inline-flex items-center gap-2 min-h-11 px-2 text-sm font-medium max-sm:order-last max-sm:basis-full"
              >
                <BankSyncIcon className="size-4 shrink-0" aria-hidden="true" />
                {t('viewSynced')}
              </Link>
            )}
            {data?.configured && (!returning || rejected) && (
              <Button ref={addButton} onClick={() => showFlow({ step: 'choose' })}>
                <Plus className="size-4 mr-2" aria-hidden="true" />
                {t('add')}
              </Button>
            )}
          </>
        }
      />
      <div className="space-y-5">
        {!rejected && (responding || returning) && <p role="status">{t('working')}</p>}
        {rejected && (
          <p role="alert" className="text-error text-sm">
            {t('setup.cancelled')}
          </p>
        )}
        {query.isError || query.unavailable ? (
          <div role="alert" className="space-y-3">
            <p>{t('loadError')}</p>
            <Button variant="secondary" onClick={() => void query.retryOverview()}>
              {t('retry')}
            </Button>
          </div>
        ) : !data ? (
          <LoadingSkeleton className="h-52" />
        ) : (
          <BankLogoDirectory>
            {!data.configured && (
              <div role="status" className="max-w-3xl text-sm space-y-2">
                <p className="text-warning">{t('problem.CONFIGURATION')}</p>
                <p>{t(connected.length ? 'setup.restoreKey' : 'setup.configureKey')}</p>
                <a
                  className="inline-flex min-h-11 items-center text-link underline"
                  href="https://github.com/openfinance-app/open-finance/blob/main/docs/wiki/accounts.md#before-connecting"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t('setup.guide')}
                </a>
              </div>
            )}
            {data.configured && empty && (
              <div className="grid justify-items-center text-center gap-3 bg-surface border border-border rounded-[var(--radius-card)] px-6 py-12">
                <BankSyncIcon aria-hidden="true" className="size-8 text-text-secondary" />
                <h2 className="text-lg font-semibold">{t('noConnections')}</h2>
                <p className="text-sm text-text-secondary max-w-prose">{t('emptyHint')}</p>
              </div>
            )}
            {connected.length > 0 && (
              <BankProviderTabs
                overview={data}
                ledger={ledger}
                selected={highlightedBank?.provider ?? provider}
                highlightedId={highlightedBank ? highlight : undefined}
                onSelect={selectProvider}
                onFlow={showFlow}
              />
            )}
            {orphaned.size > 0 && (
              <section className="bg-surface border border-border rounded-[var(--radius-card)] px-5 py-4">
                <h2 className="font-semibold">{t('otherReviews')}</h2>
                <div className="divide-y divide-border">
                  {[...orphaned].map(accountId => (
                    <div className="space-y-2 py-3" key={accountId}>
                      <h3 className="text-sm font-medium">
                        <AccountDetailsLink
                          accountId={accountId}
                          name={ledger.find(row => row.id === accountId)?.name ?? t('viewAccount')}
                        />
                      </h3>
                      <BankReviewRows
                        accountId={accountId}
                        reviews={data.reviews.filter(row => row.accountId === accountId)}
                        posted={data.unconfirmedByAccount?.[accountId] ?? 0}
                      />
                    </div>
                  ))}
                </div>
              </section>
            )}
            {dialog && data.configured && (
              <BankConnectionDialog
                flow={dialog}
                onFlow={showFlow}
                restoreFocus={() => {
                  const target = opener.current;
                  if (target?.isConnected && target !== document.body) target.focus();
                  else addButton.current?.focus();
                }}
                ledger={ledger}
                overview={data}
                linked={new Set(linked.keys())}
              />
            )}
          </BankLogoDirectory>
        )}
      </div>
    </div>
  );
}
