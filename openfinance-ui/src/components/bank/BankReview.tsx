import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBeforeUnload, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { BankSyncIcon } from '@/components/icons/financial-icons';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { BankOpeningReview } from '@/components/bank/BankOpeningReview';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { LoadingSkeleton } from '@/components/LoadingComponents';
import { PageHeader } from '@/components/layout/PageHeader';
import { ImportProgress } from '@/components/import/ImportProgress';
import { ImportReview } from '@/components/import/ImportReview';
import { Button } from '@/components/ui/Button';
import { postedBankReviewPath } from '@/constants/bank';
import { ROUTES } from '@/constants/routes';
import { useAccounts } from '@/hooks/useAccounts';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { bankKey } from '@/hooks/useBankConnections';
import {
  useCancelImport,
  useConfirmImport,
  useImportProgress,
  useImportSession,
  useImportTransactions,
  useUpdateTransactions,
} from '@/hooks/useImport';
import { useImportCompletion } from '@/hooks/useImportCompletion';
import type { ImportTransactionDTO } from '@/types/import';
import { readBankOpening } from '@/utils/bank-opening';
import { formatBankBatchName } from '@/utils/import-files';
import { getImportReviewCounts } from '@/utils/import-review';
import { readImportReviewOptions } from '@/utils/import-review-options';

export function BankReview({
  id,
  postedCounts,
}: {
  id: number;
  postedCounts?: Record<string, number>;
}) {
  const navigate = useNavigate();
  const cache = useQueryClient();
  const { t } = useTranslation('bank');
  const { date } = useDateFormatter();
  const { data: accounts = [] } = useAccounts();
  const { data: session, isLoading } = useImportSession(id);
  const isBank = session?.fileFormat === 'BANK';
  const review = useImportTransactions(id, session?.status, isBank);
  const { data: progress } = useImportProgress(
    id,
    review.isFetching || session?.status === 'IMPORTING'
  );
  const save = useUpdateTransactions();
  const confirm = useConfirmImport();
  const cancel = useCancelImport();
  const [dialog, setDialog] = useState<'discard' | 'approve' | null>(null);
  const [edits, setEdits] = useState<ImportTransactionDTO[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [mappings, setMappings] = useState<Record<string, number>>();
  const [names, setNames] = useState<string[]>([]);
  const [skip, setSkip] = useState<boolean>();
  const openingForm = useRef<HTMLFormElement>(null);
  const [amount, setAmount] = useState<string>();
  const [error, setError] = useState(false);
  const busy = save.isPending || confirm.isPending || cancel.isPending;
  const account = accounts.find(row => row.id === session?.accountId);
  const rows = edits ?? review.data ?? [];
  const saved = useMemo(() => readImportReviewOptions(session?.metadata), [session?.metadata]);
  const opening = useMemo(() => readBankOpening(session?.metadata), [session?.metadata]);
  const openingAmount = amount ?? opening?.saved ?? '';
  const balanceOnly = !!opening && session?.totalTransactions === 0;
  const posted = session?.accountId ? (postedCounts?.[session.accountId] ?? 0) : 0;
  const dirty = !!(editing || edits || mappings || skip !== undefined || amount !== undefined);
  const skipDuplicates = skip ?? saved.skipDuplicates;
  const categoryMappings = mappings ?? saved.categoryMappings;
  const counts = getImportReviewCounts(rows, skipDuplicates);
  const inReview = isBank && session.readyForReview;
  useImportCompletion(session);
  useBeforeUnload(event => {
    if (inReview && dirty) event.preventDefault();
  });

  function leave() {
    void cache.invalidateQueries({ queryKey: bankKey });
    navigate(ROUTES.BANK_CONNECTIONS, { replace: true });
  }

  function checkOpening() {
    return openingForm.current?.reportValidity() ?? true;
  }

  async function submit(action: 'save' | 'discard' | 'approve') {
    if (!session?.accountId || !inReview || busy || editing) return;
    if (action !== 'discard' && !checkOpening()) return;
    setError(false);
    try {
      if (action === 'discard') {
        await cancel.mutateAsync(id);
        leave();
        return;
      }
      await save.mutateAsync({
        sessionId: id,
        transactions: rows,
        reviewOptions: {
          categoryMappings,
          skipDuplicates,
          ...(opening && { bankOpeningBalance: openingAmount }),
        },
      });
      if (action === 'save') {
        // Reopening must start with revalidated rows. Otherwise category mapping can
        // turn the previous preview into local edits before the saved draft arrives.
        cache.removeQueries({ queryKey: ['import-transactions', id] });
        leave();
        return;
      }
      await confirm.mutateAsync({
        sessionId: id,
        accountId: session.accountId,
        categoryMappings,
        skipDuplicates,
      });
      void cache.invalidateQueries({ queryKey: bankKey });
    } catch {
      setError(true);
    } finally {
      setDialog(null);
    }
  }

  if (isLoading) return <LoadingSkeleton className="h-40" />;
  if (!session || !isBank || !session.accountId)
    return (
      <div className="space-y-4">
        <p role="alert">{t('review.unavailable')}</p>
        <Button onClick={leave}>{t('title')}</Button>
      </div>
    );

  const accountName = account?.name ?? formatBankBatchName(session.fileName, date);
  return (
    <div className="xl:p-8">
      <PageHeader
        title={t(balanceOnly ? 'opening.review' : 'review.title')}
        description={accountName}
        actions={
          <>
            <Button variant="ghost" onClick={leave} disabled={busy || (inReview && dirty)}>
              <ArrowLeft className="size-4 mr-2" aria-hidden="true" />
              {t('title')}
            </Button>
            {!balanceOnly && session.status === 'COMPLETED' && posted > 0 && (
              <Button onClick={() => navigate(postedBankReviewPath(session.accountId))}>
                {t('reviewPosted', { count: posted })}
              </Button>
            )}
          </>
        }
      />
      {balanceOnly && session.status === 'COMPLETED' ? (
        <p role="status" className="text-sm">
          {t('opening.completed')}
        </p>
      ) : !inReview ? (
        <ImportProgress
          session={session}
          liveProgress={progress}
          onClose={leave}
          onViewTransactions={() => navigate(ROUTES.TRANSACTIONS + '?importSessionId=' + id)}
        />
      ) : review.isError ? (
        <div className="space-y-4">
          <p role="alert">{t('review.loadError')}</p>
          <Button onClick={() => void review.refetch()}>{t('retry')}</Button>
        </div>
      ) : review.isLoading ? (
        <div role="status" className="space-y-3">
          <p>{t('import:review.loadingTitle')}</p>
          <LoadingSkeleton className="h-52" />
        </div>
      ) : (
        <>
          {opening && (
            <form ref={openingForm} onSubmit={event => event.preventDefault()} className="mb-4">
              <BankOpeningReview
                opening={opening}
                value={openingAmount}
                onChange={setAmount}
                busy={busy}
              />
            </form>
          )}
          {!balanceOnly && (
            <div className="flex items-start gap-3 mb-4 text-sm bg-primary/5 border border-primary/30 rounded-lg px-4 py-3">
              <BankSyncIcon className="size-4 shrink-0 text-primary mt-0.5" aria-hidden="true" />
              <p>{t('review.explain')}</p>
            </div>
          )}
          {session.errorMessage === 'BANK_RETRY' && (
            <p role="alert" className="text-error text-sm mb-3">
              {t('review.retryApproval')} {opening && t('opening.retry')}
            </p>
          )}
          {!balanceOnly && (
            <ImportReview
              bankSync
              transactions={rows}
              onTransactionsChange={setEdits}
              onEditingChange={setEditing}
              categoryMappings={categoryMappings}
              onCategoryMappingsChange={setMappings}
              newCategoryNames={names}
              onNewCategoryNamesChange={setNames}
            />
          )}
          <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
            {!balanceOnly && (
              <label className="flex items-center gap-2 min-h-11 cursor-pointer text-sm grow">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={skipDuplicates}
                  onChange={event => setSkip(event.target.checked)}
                />
                {t('import:summary.skipDuplicates')}
              </label>
            )}
            <Button variant="ghost" onClick={() => setDialog('discard')} disabled={busy || editing}>
              {t(balanceOnly ? 'opening.dismiss' : 'review.discard')}
            </Button>
            <Button
              variant="secondary"
              onClick={() => void submit('save')}
              disabled={busy || editing || (!rows.length && !balanceOnly)}
            >
              {t('review.save')}
            </Button>
            <Button
              className="bg-primary bg-linear-to-b"
              onClick={() => {
                if (checkOpening()) setDialog('approve');
              }}
              disabled={busy || editing || (!rows.length && !balanceOnly) || counts.invalid > 0}
            >
              {balanceOnly
                ? t('opening.apply')
                : counts.importable
                  ? t('review.approve', { count: counts.importable })
                  : t('review.finish')}
            </Button>
          </div>
          {(editing || counts.invalid > 0) && (
            <p className="text-sm text-warning mt-2">
              {t(editing ? 'review.editing' : 'review.invalid')}
            </p>
          )}
          {error && (
            <p className="text-sm text-error mt-2" role="alert">
              {t('review.saveError')}
            </p>
          )}
          <ConfirmationDialog
            open={dialog !== null}
            onOpenChange={open => {
              if (!open && !busy) setDialog(null);
            }}
            onConfirm={() => {
              if (dialog) void submit(dialog);
            }}
            loading={busy}
            variant={dialog === 'discard' ? 'danger' : 'info'}
            title={t(
              dialog === 'discard'
                ? balanceOnly
                  ? 'opening.dismissTitle'
                  : 'review.discardTitle'
                : 'review.confirmTitle'
            )}
            description={
              dialog === 'discard'
                ? t(balanceOnly ? 'opening.dismissHint' : 'review.discardHint')
                : balanceOnly
                  ? t('opening.confirmOnly', { account: accountName })
                  : t('review.confirmHint', {
                      count: counts.importable,
                      account: accountName,
                      skipped: session.totalTransactions - counts.importable,
                    })
            }
            confirmText={t(
              dialog === 'discard'
                ? balanceOnly
                  ? 'opening.dismiss'
                  : 'review.discard'
                : 'review.confirm'
            )}
          >
            {dialog === 'approve' && opening && (
              <div className="flex flex-wrap gap-2 justify-between text-sm">
                <span>{t('opening.dated', { date: date(opening.date) })}</span>
                <ConvertedAmount
                  amount={openingAmount}
                  currency={opening.currency}
                  inline
                  className="font-mono font-semibold"
                />
              </div>
            )}
          </ConfirmationDialog>
        </>
      )}
    </div>
  );
}
