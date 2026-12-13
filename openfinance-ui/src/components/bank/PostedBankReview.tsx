import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBeforeUnload, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check } from 'lucide-react';
import { BankSyncIcon } from '@/components/icons/financial-icons';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { LoadingSkeleton } from '@/components/LoadingComponents';
import { ImportReview } from '@/components/import/ImportReview';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/Button';
import { Pagination } from '@/components/ui/Pagination';
import { ROUTES } from '@/constants/routes';
import { useAccounts } from '@/hooks/useAccounts';
import { useBankAction } from '@/hooks/useBankConnections';
import { useCategories } from '@/hooks/useCategories';
import { invalidateImportData } from '@/hooks/useImportCompletion';
import { useTransactions } from '@/hooks/useTransactions';
import { bankService } from '@/services/bankService';
import type { ImportTransactionDTO } from '@/types/import';
import { getImportReviewCounts } from '@/utils/import-review';
import { postedReviewRows, postedReviewUpdates } from '@/utils/posted-bank-review';

interface Snapshot {
  page: NonNullable<ReturnType<typeof useTransactions>['data']>;
  original: ImportTransactionDTO[];
}

type Dialog =
  | { kind: 'confirm'; indices: number[]; selected: boolean }
  | { kind: 'leave' | 'reload' };

export function PostedBankReview({ accountId }: { accountId?: number }) {
  const { t } = useTranslation('bank');
  const navigate = useNavigate();
  const cache = useQueryClient();
  const { data: accounts = [] } = useAccounts();
  const categories = useCategories();
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(100);
  const query = useTransactions({
    bankReviewPending: true,
    accountId,
    page,
    size,
    sort: 'date,desc',
  });
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [revision, setRevision] = useState(0);
  const [edits, setEdits] = useState<ImportTransactionDTO[]>();
  const [mappings, setMappings] = useState<Record<string, number>>({});
  const [names, setNames] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [dialog, setDialog] = useState<Dialog>();
  const [notice, setNotice] = useState('');
  const save = useBankAction(false);
  const rows = edits ?? snapshot?.original ?? [];
  const pending = useMemo(
    () =>
      snapshot && edits
        ? postedReviewUpdates(snapshot.page.content, snapshot.original, edits, mappings, [])
        : [],
    [snapshot, edits, mappings]
  );
  const dirty = editing || pending.length > 0;
  const invalid = getImportReviewCounts(rows, false).invalid > 0;
  const account = accounts.find(row => row.id === accountId);
  const accountName = account?.name ?? rows[0]?.accountName;
  const busy = save.isPending;

  useBeforeUnload(event => {
    if (dirty || busy) event.preventDefault();
  });

  // Freeze both the IDs and their revisions. A background sync must not shift the row under an edit.
  const failed =
    query.isError ||
    categories.isError ||
    query.data?.content.some(
      entry =>
        !entry.bankReviewPending ||
        !entry.bankSynced ||
        !entry.updatedAt ||
        (accountId !== undefined && entry.accountId !== accountId)
    );
  if (
    !snapshot &&
    !failed &&
    query.data &&
    !query.isFetching &&
    categories.data &&
    !categories.isFetching
  ) {
    if (page > 0 && !query.data.content.length) setPage(0);
    else
      setSnapshot({
        page: query.data,
        original: postedReviewRows(query.data.content, categories.data),
      });
  }

  function reset(nextPage: number, nextSize = size) {
    // The shared editor uses row indices for selection. They belong to exactly one snapshot.
    setRevision(value => value + 1);
    setSnapshot(undefined);
    setPage(nextPage);
    setSize(nextSize);
    setEdits(undefined);
    setMappings({});
    setNames([]);
    setEditing(false);
    setDialog(undefined);
    save.reset();
  }

  function leave() {
    navigate(ROUTES.BANK_CONNECTIONS, { replace: true });
  }

  function reload() {
    setNotice('');
    void query.refetch();
    void categories.refetch();
    reset(page);
  }

  async function submit(indices: number[]) {
    if (!snapshot || busy || editing || invalid) return;
    const updates = indices.length
      ? postedReviewUpdates(snapshot.page.content, snapshot.original, rows, mappings, indices)
      : pending;
    if (!updates.length) return;
    setNotice('');
    try {
      await save.mutateAsync({ execute: () => bankService.reviewPosted(updates) });
      invalidateImportData(cache);
      void cache.invalidateQueries({ queryKey: ['payees'] });
      setNotice(
        indices.length
          ? t('postedReview.confirmed', { count: indices.length })
          : t('postedReview.saved')
      );
      reset(page);
    } catch {
      setDialog(undefined);
    }
  }

  function renderActions(indices: number[], selected: boolean) {
    const blocked = busy || editing || invalid;
    const confirmLabel = t(selected ? 'postedReview.confirmSelected' : 'postedReview.confirm', {
      count: indices.length,
    });
    return (
      <div className="mt-5 space-y-2 md:pr-16 xl:pr-7">
        {save.isError && (
          <div className="flex items-center justify-between gap-3 text-sm text-error" role="alert">
            {save.error.message === 'REVIEW_CHANGED' ? (
              <>
                {t('problem.REVIEW_CHANGED')}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => (dirty ? setDialog({ kind: 'reload' }) : reload())}
                >
                  {t('postedReview.reload')}
                </Button>
              </>
            ) : save.error.message === 'REVIEW_LINKED' ? (
              t('problem.REVIEW_LINKED')
            ) : (
              t('review.saveError')
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2 md:gap-3">
          {dirty && (
            <p className="mr-auto text-sm text-text-secondary max-md:basis-full" role="status">
              {editing
                ? t('postedReview.editing')
                : invalid
                  ? t('postedReview.invalid')
                  : t('postedReview.edited', { count: pending.length })}
              {!editing && !invalid && names.length > 0 && (
                <span className="block text-xs">{t('postedReview.newCategories')}</span>
              )}
            </p>
          )}
          <Button
            variant="secondary"
            className="max-md:grow max-md:px-2 max-md:text-sm"
            aria-label={t('postedReview.save')}
            isLoading={busy && !dialog}
            disabled={blocked || !pending.length}
            onClick={() => void submit([])}
          >
            <span className="md:hidden">{t('common:save')}</span>
            <span className="hidden md:inline">{t('postedReview.save')}</span>
          </Button>
          <Button
            className="bg-primary bg-linear-to-b max-md:grow max-md:px-2 max-md:text-sm"
            aria-label={confirmLabel}
            disabled={blocked || !indices.length}
            onClick={() => setDialog({ kind: 'confirm', indices, selected })}
          >
            <Check className="mr-2 size-4 max-md:hidden" aria-hidden="true" />
            <span className="md:hidden">
              {t('postedReview.shortConfirm', { count: indices.length })}
            </span>
            <span className="hidden md:inline">{confirmLabel}</span>
          </Button>
        </div>
      </div>
    );
  }

  const description = [accountId ? accountName : t('postedReview.allAccounts')];
  if (snapshot && snapshot.page.totalPages > 1) {
    description.push(
      t('pending', { count: snapshot.page.totalElements }),
      t('common:pagination.page', { current: page + 1, total: snapshot.page.totalPages })
    );
  }
  return (
    <div className="xl:p-8">
      <PageHeader
        title={t('postedReview.title')}
        description={description.filter(Boolean).join(' · ')}
        actions={
          <Button
            variant="ghost"
            onClick={() => (dirty ? setDialog({ kind: 'leave' }) : leave())}
            disabled={busy}
          >
            <ArrowLeft className="size-4 mr-2" aria-hidden="true" />
            {t('title')}
          </Button>
        }
      />
      {notice && (
        <p role="status" className="mb-3 text-sm text-success">
          {notice}
        </p>
      )}
      {!snapshot ? (
        failed ? (
          <div className="space-y-4">
            <p role="alert">{t('review.loadError')}</p>
            <Button onClick={reload}>{t('retry')}</Button>
          </div>
        ) : (
          <LoadingSkeleton className="h-52" />
        )
      ) : !rows.length ? (
        <div className="space-y-4">
          <p role="status">{t('postedReview.empty')}</p>
          <Button
            variant="secondary"
            onClick={() =>
              navigate(
                ROUTES.TRANSACTIONS +
                  '?bankSynced=true' +
                  (accountId ? '&accountId=' + accountId : '')
              )
            }
          >
            {t('viewSynced')}
          </Button>
        </div>
      ) : (
        <div inert={busy} aria-busy={busy}>
          <div className="flex items-start gap-3 mb-4 text-sm bg-primary/5 border border-primary/30 rounded-lg px-4 py-3">
            <BankSyncIcon className="size-4 shrink-0 text-primary mt-0.5" aria-hidden="true" />
            <p>{t('postedHint')}</p>
          </div>
          <ImportReview
            key={revision}
            bankSync
            postedReview={{ showAccount: !accountId, renderActions }}
            transactions={rows}
            onTransactionsChange={setEdits}
            onEditingChange={setEditing}
            categoryMappings={mappings}
            onCategoryMappingsChange={setMappings}
            newCategoryNames={names}
            onNewCategoryNamesChange={setNames}
          />
          {(snapshot.page.totalPages > 1 || size < 100) && (
            <div inert={dirty} className="inert:opacity-50 md:pr-16 xl:pr-7 [&>div]:border-t-0">
              <Pagination
                currentPage={page}
                totalPages={snapshot.page.totalPages}
                pageSize={size}
                totalElements={snapshot.page.totalElements}
                onPageChange={next => reset(next)}
                onPageSizeChange={next => reset(0, next)}
              />
            </div>
          )}
        </div>
      )}
      <ConfirmationDialog
        open={!!dialog}
        onOpenChange={open => {
          if (!open && !busy) setDialog(undefined);
        }}
        onConfirm={() => {
          if (dialog?.kind === 'confirm') void submit(dialog.indices);
          if (dialog?.kind === 'leave') leave();
          if (dialog?.kind === 'reload') reload();
        }}
        loading={busy}
        variant={dialog?.kind === 'confirm' ? 'info' : 'warning'}
        title={
          dialog?.kind === 'confirm'
            ? t('postedReview.confirmTitle', { count: dialog.indices.length })
            : t('postedReview.discardTitle')
        }
        description={
          dialog?.kind === 'confirm'
            ? t(dialog.selected ? 'postedReview.confirmSelectionHint' : 'postedReview.confirmHint')
            : t('postedReview.discardHint')
        }
        confirmText={t(dialog?.kind === 'confirm' ? 'postedReview.finish' : 'postedReview.discard')}
      />
    </div>
  );
}
