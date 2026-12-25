import { useMemo, useState } from 'react';
import { isAxiosError } from 'axios';
import { useTranslation } from 'react-i18next';
import { useBeforeUnload, useNavigate, useParams } from 'react-router';
import { ArrowLeft, Check } from 'lucide-react';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { LoadingSkeleton } from '@/components/LoadingComponents';
import { ImportReview } from '@/components/import/ImportReview';
import { PageHeader } from '@/components/layout/PageHeader';
import { TransactionAssignmentDialog } from '@/components/transactions/TransactionAssignmentDialog';
import { Button } from '@/components/ui/Button';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { Pagination } from '@/components/ui/Pagination';
import { ROUTES } from '@/constants/routes';
import { useCategories } from '@/hooks/useCategories';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useTransactionReview } from '@/hooks/useTransactionReview';
import type { ImportTransactionDTO } from '@/types/import';
import type {
  ReviewedAssignment,
  ReviewReason,
  TransactionReviewPage as ReviewPage,
} from '@/types/transaction-review';
import type { CategoryPathNode } from '@/utils/category-path';
import { reviewedAssignment, reviewRows, sameAssignments } from '@/utils/transaction-review';

interface Snapshot extends ReturnType<typeof reviewRows> {
  page: ReviewPage;
  categories: CategoryPathNode[];
}

type Dialog =
  | { kind: 'confirm'; updates: ReviewedAssignment[] }
  | { kind: 'edit'; indices: number[] }
  | { kind: 'page'; page: number; size: number }
  | { kind: 'leave' | 'reload' };

export default function TransactionReviewPage() {
  const { t } = useTranslation('transactions');
  const { reason } = useParams();
  if (reason !== 'uncategorized' && reason !== 'missing-payee')
    return <p role="alert">{t('review.unavailable')}</p>;
  return <Review key={reason} reason={reason} />;
}

function Review({ reason }: { reason: ReviewReason }) {
  const { t } = useTranslation('transactions');
  const title = t(reason === 'uncategorized' ? 'review.categories' : 'review.payees');
  useDocumentTitle(title);
  const navigate = useNavigate();
  const categories = useCategories();
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(100);
  const [revision, setRevision] = useState(0);
  const { preview, confirm } = useTransactionReview(reason, page, size, revision);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [mappings, setMappings] = useState<Record<string, number>>({});
  const [names, setNames] = useState<string[]>([]);
  const [edits, setEdits] = useState(
    new Map<number, { updatedAt?: string; row: ImportTransactionDTO }>()
  );
  const [dialog, setDialog] = useState<Dialog>();
  const [notice, setNotice] = useState<{ count: number; changed?: boolean }>();
  const dirty = edits.size > 0;
  const busy = confirm.isPending;
  const failed = preview.isError || categories.isError;
  const conflict = isAxiosError(confirm.error) && confirm.error.response?.status === 409;

  useBeforeUnload(event => {
    if (dirty || busy || dialog?.kind === 'edit') event.preventDefault();
  });

  // Freeze identities and revisions while editing, even if a background query changes.
  if (
    !snapshot &&
    !failed &&
    preview.data &&
    !preview.isFetching &&
    categories.data &&
    !categories.isFetching
  ) {
    if (page > 0 && !preview.data.content.length) setPage(0);
    else {
      // Only carry an unchecked edit across a refresh if it still refers to the same booking.
      if (edits.size) {
        const remaining = new Map(edits);
        const versions = new Map(
          preview.data.content.map(({ transaction }) => [transaction.id, transaction.updatedAt])
        );
        for (const [id, edit] of edits) {
          if (!versions.has(id) || versions.get(id) !== edit.updatedAt) remaining.delete(id);
        }
        if (remaining.size !== edits.size) {
          setEdits(remaining);
          setNotice(current => current && { ...current, changed: true });
        }
      }
      setSnapshot({
        page: preview.data,
        categories: categories.data,
        ...reviewRows(preview.data.content, categories.data),
      });
    }
  }

  const rows = useMemo(
    () =>
      snapshot?.proposed.map((row, index) => {
        const { id } = snapshot.page.content[index].transaction;
        return edits.get(id)?.row ?? row;
      }) ?? [],
    [snapshot, edits]
  );
  const changes = useMemo(
    () =>
      snapshot?.page.content.map((entry, index) =>
        reviewedAssignment(
          reason,
          entry,
          snapshot.original[index],
          rows[index],
          snapshot.categories,
          mappings
        )
      ) ?? [],
    [snapshot, reason, rows, mappings]
  );

  function apply(next: ImportTransactionDTO[], paths: Record<string, number>): void {
    if (!snapshot) return;
    const updated = new Map(edits);
    next.forEach((row, index) => {
      if (row === rows[index]) return;
      const { id, updatedAt } = snapshot.page.content[index].transaction;
      if (sameAssignments(snapshot.proposed[index], row)) updated.delete(id);
      else updated.set(id, { updatedAt, row: { ...row, validationErrors: [] } });
    });
    setEdits(updated);
    setMappings(current => ({ ...current, ...paths }));
    setDialog(undefined);
    setNotice(undefined);
  }

  function reset(nextPage: number, nextSize = size): void {
    setSnapshot(undefined);
    setRevision(value => value + 1);
    setPage(nextPage);
    setSize(nextSize);
    setDialog(undefined);
    setNames([]);
    setMappings({});
    confirm.reset();
  }

  function changePage(nextPage: number, nextSize = size): void {
    if (page === nextPage && size === nextSize) return;
    if (dirty) setDialog({ kind: 'page', page: nextPage, size: nextSize });
    else reset(nextPage, nextSize);
  }

  function reload(): void {
    setNotice(undefined);
    setEdits(new Map());
    void categories.refetch();
    reset(page);
  }

  function leave(): void {
    navigate(ROUTES.TRANSACTIONS, { replace: true });
  }

  async function submit(updates: ReviewedAssignment[]): Promise<void> {
    if (busy || !updates.length) return;
    setNotice(undefined);
    try {
      await confirm.mutateAsync(updates);
      // A partial confirmation must not apply or discard edits on unchecked rows.
      const remaining = new Map(edits);
      updates.forEach(update => remaining.delete(update.id));
      setEdits(remaining);
      setNotice({ count: updates.length });
      reset(page);
    } catch {
      setDialog(undefined);
    }
  }

  function renderActions(indices: number[], selected: boolean) {
    const updates = indices.flatMap(index => changes[index] ?? []);
    const incomplete = selected && updates.length !== indices.length;
    const count = selected ? indices.length : updates.length;
    const label = count
      ? t(selected ? 'bank:postedReview.confirmSelected' : 'bank:postedReview.confirm', { count })
      : t('bank:postedReview.finish');
    return (
      <div className="mt-4 space-y-3 max-sm:sticky max-sm:-bottom-28 max-sm:z-20 max-sm:-mx-4 max-sm:border-t max-sm:border-border max-sm:bg-app-bg max-sm:py-3 max-sm:pl-4 max-sm:pr-20 md:pr-16 xl:pr-7">
        {confirm.isError && (
          <div
            className="flex flex-wrap items-center justify-between gap-2 text-sm text-error"
            role="alert"
          >
            {conflict ? t('bank:problem.REVIEW_CHANGED') : t('bank:review.saveError')}
            {conflict && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => (dirty ? setDialog({ kind: 'reload' }) : reload())}
              >
                {t('bank:postedReview.reload')}
              </Button>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-end gap-3">
          <p role="status" className="mr-auto text-sm text-text-secondary">
            {incomplete ? t('review.incompleteSelection') : t('review.scope')}
          </p>
          <Button
            aria-label={label}
            disabled={busy || incomplete || !updates.length}
            onClick={() => setDialog({ kind: 'confirm', updates })}
          >
            <Check aria-hidden="true" className="mr-2 size-4" />
            <span className="sm:hidden">
              {count ? t('bank:postedReview.shortConfirm', { count }) : label}
            </span>
            <span className="hidden sm:inline">{label}</span>
          </Button>
        </div>
      </div>
    );
  }

  const creating =
    dialog?.kind === 'confirm' &&
    dialog.updates.some(
      update => update.category?.path || update.splits?.some(line => line.category.path)
    );

  return (
    <div className="xl:p-8">
      <PageHeader
        title={title}
        description={t('review.description')}
        actions={
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => (dirty ? setDialog({ kind: 'leave' }) : leave())}
          >
            <ArrowLeft className="mr-2 size-4" aria-hidden="true" />
            {t('title')}
          </Button>
        }
      />
      {notice && (
        <div role="status" className="mb-3 space-y-1 text-sm">
          <p className="text-success">
            {t('bank:postedReview.confirmed', { count: notice.count })}
          </p>
          {notice.changed && <p className="text-warning">{t('review.changed')}</p>}
        </div>
      )}
      {!snapshot ? (
        failed ? (
          <div className="space-y-4">
            <p role="alert">{t('review.loadError')}</p>
            <Button onClick={reload}>{t('bank:retry')}</Button>
          </div>
        ) : (
          <div className="space-y-3">
            <p role="status">{t('import:review.loadingTitle')}</p>
            <LoadingSkeleton className="h-52" />
          </div>
        )
      ) : !rows.length ? (
        <p role="status">
          {t(reason === 'uncategorized' ? 'review.categoriesDone' : 'review.payeesDone')}
        </p>
      ) : (
        <div inert={busy} aria-busy={busy}>
          <ImportReview
            key={revision}
            postedReview={{
              showAccount: true,
              renderActions,
              assignments: {
                title,
                ready: changes.map(Boolean),
                edit: indices => setDialog({ kind: 'edit', indices }),
              },
            }}
            transactions={rows}
            onTransactionsChange={next => apply(next, {})}
            categoryMappings={mappings}
            onCategoryMappingsChange={setMappings}
            newCategoryNames={names}
            onNewCategoryNamesChange={setNames}
          />
          {(snapshot.page.totalPages > 1 || size < 100) && (
            <div className="md:pr-16 xl:pr-7 [&>div]:border-t-0">
              <Pagination
                currentPage={page}
                totalPages={snapshot.page.totalPages}
                pageSize={size}
                totalElements={snapshot.page.totalElements}
                onPageChange={next => changePage(next)}
                onPageSizeChange={next => changePage(0, next)}
              />
            </div>
          )}
        </div>
      )}
      {dialog?.kind === 'edit' && snapshot && (
        <TransactionAssignmentDialog
          reason={reason}
          original={snapshot.original}
          rows={rows}
          indices={dialog.indices}
          categories={snapshot.categories}
          onApply={apply}
          onClose={() => setDialog(undefined)}
        />
      )}
      <ConfirmationDialog
        open={!!dialog && dialog.kind !== 'edit'}
        onOpenChange={open => {
          if (!open && !busy) setDialog(undefined);
        }}
        onConfirm={() => {
          if (dialog?.kind === 'confirm') void submit(dialog.updates);
          if (dialog?.kind === 'leave') leave();
          if (dialog?.kind === 'reload') reload();
          if (dialog?.kind === 'page') {
            setEdits(new Map());
            reset(dialog.page, dialog.size);
          }
        }}
        loading={busy}
        variant={dialog?.kind === 'confirm' ? 'info' : 'warning'}
        title={
          dialog?.kind === 'confirm'
            ? t('bank:postedReview.confirmTitle', { count: dialog.updates.length })
            : t('bank:postedReview.discardTitle')
        }
        description={
          dialog?.kind === 'confirm' ? t('review.confirmHint') : t('bank:postedReview.discardHint')
        }
        confirmText={t(
          dialog?.kind === 'confirm' ? 'bank:postedReview.finish' : 'bank:postedReview.discard'
        )}
      >
        {dialog?.kind === 'confirm' && snapshot && (
          <ReviewSummary updates={dialog.updates} rows={rows} snapshot={snapshot} />
        )}
        {creating && (
          <p className="text-sm text-text-secondary">{t('bank:postedReview.newCategories')}</p>
        )}
      </ConfirmationDialog>
    </div>
  );
}

function ReviewSummary({
  updates,
  rows,
  snapshot,
}: {
  updates: ReviewedAssignment[];
  rows: ImportTransactionDTO[];
  snapshot: Snapshot;
}) {
  const { t } = useTranslation('transactions');
  const { date } = useDateFormatter();
  const byId = new Map(updates.map(update => [update.id, update]));
  return (
    <ul className="max-h-[34dvh] divide-y divide-border overflow-y-auto rounded-md border border-border px-3 text-sm [overflow-wrap:anywhere]">
      {snapshot.page.content.map(({ transaction }, index) => {
        const update = byId.get(transaction.id);
        if (!update) return null;
        const row = rows[index];
        return (
          <li key={update.id} className="space-y-1 py-2">
            <p className="text-text-secondary">
              {[
                date(transaction.date),
                row.accountName,
                row.description || row.memo || transaction.payee,
              ]
                .filter(Boolean)
                .join(' · ')}
              {row.amount != null && (
                <>
                  {' '}
                  · <ConvertedAmount amount={row.amount} currency={row.currency} inline />
                </>
              )}
            </p>
            {update.category && (
              <p>
                {t('import:review.table.category')} <strong>{row.category}</strong>
              </p>
            )}
            {update.splits &&
              transaction.splits?.map(
                (split, position) =>
                  update.splits?.some(line => line.id === split.id) && (
                    <p key={split.id}>
                      {t('splitForm.categoryLabel', { index: position + 1 })}{' '}
                      <strong>{row.splits[position].category}</strong>
                    </p>
                  )
              )}
            {update.payee && (
              <p>
                {t('import:review.table.payee')} <strong>{update.payee}</strong>
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
