import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { ArrowUpRight, ListChecks } from 'lucide-react';
import { BankSyncIcon } from '@/components/icons/financial-icons';
import { Button } from '@/components/ui/Button';
import { ROUTES } from '@/constants/routes';
import { useBankConnections } from '@/hooks/useBankConnections';
import type { BankOverview } from '@/types/bank';
import { bankReviewPath, postedBankReviewPath } from '@/constants/bank';

export function AccountDetailsLink({
  accountId,
  name,
}: {
  accountId: number | null;
  name: string;
}) {
  if (!accountId) return name;
  return (
    <Link
      to={ROUTES.ACCOUNTS + '?highlight=' + accountId}
      className="inline-flex max-w-full items-baseline gap-1 rounded-sm text-primary hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-primary"
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
      <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0 self-center" />
    </Link>
  );
}

export function BankConnectionsButton({ overview }: { overview?: BankOverview }) {
  const { t } = useTranslation('bank');
  const navigate = useNavigate();
  const waiting = overview?.reviews.filter(item => !item.importing) ?? [];
  const count =
    waiting.reduce((sum, item) => sum + item.count, 0) +
    Object.values(overview?.unconfirmedByAccount ?? {}).reduce((sum, value) => sum + value, 0);
  const openings = waiting.filter(item => !item.count).length;
  return (
    <Button variant="secondary" onClick={() => navigate(ROUTES.BANK_CONNECTIONS)}>
      <BankSyncIcon className="mr-2 size-4" aria-hidden="true" />
      {t('title')}
      {(count > 0 || openings > 0) && (
        <span
          className="ml-2 text-primary font-mono"
          aria-label={count ? t('pending', { count }) : t('opening.pending', { count: openings })}
        >
          {count || openings}
        </span>
      )}
    </Button>
  );
}

export function PendingBankReviews() {
  const { t } = useTranslation('bank');
  const navigate = useNavigate();
  const { data, demo } = useBankConnections();
  if (demo || !data) return null;
  const waiting = data.reviews.filter(item => !item.importing);
  const count = waiting.reduce((sum, item) => sum + item.count, 0);
  const processing = !waiting.length;
  const actionable = processing ? data.reviews : waiting;
  const posted = Object.values(data.unconfirmedByAccount ?? {}).reduce(
    (sum, value) => sum + value,
    0
  );
  if (!data.reviews.length && !posted) return null;
  return (
    <div className="mb-5 divide-y divide-border rounded-[var(--radius-card)] border border-primary/30 bg-primary/5 px-4">
      {data.reviews.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 py-3">
          <ListChecks className="size-5 text-primary" aria-hidden="true" />
          <div className="min-w-0 flex-[1_1_15rem]">
            <p className="font-medium text-text-primary">
              {processing
                ? t('posting')
                : count
                  ? t('pending', { count })
                  : t('opening.pending', { count: waiting.length })}
            </p>
            {!processing && <p className="text-sm text-text-secondary">{t('pendingHint')}</p>}
          </div>
          <Button
            size="sm"
            onClick={() =>
              navigate(
                actionable.length === 1 ? bankReviewPath(actionable[0].id) : ROUTES.BANK_CONNECTIONS
              )
            }
          >
            {t(processing ? 'review.progress' : count ? 'review.open' : 'opening.review')}
          </Button>
        </div>
      )}
      {posted > 0 && (
        <div className="flex flex-wrap items-center gap-3 py-3">
          <BankSyncIcon className="size-5 text-primary" aria-hidden="true" />
          <p className="min-w-0 flex-[1_1_15rem] text-sm">{t('posted', { count: posted })}</p>
          <Button variant="secondary" size="sm" onClick={() => navigate(postedBankReviewPath())}>
            {t('reviewPosted', { count: posted })}
          </Button>
        </div>
      )}
    </div>
  );
}
