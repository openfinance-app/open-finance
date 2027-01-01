import { listQueries } from '@/utils/query-group';
import { QueryError } from '@/components/ui/QueryError';
import { ActiveFilterRow, FilterChip } from '@/components/ui/FilterChip';
import { getTransactionFilterCounts, selectedRecordId } from '@/utils/filter-utils';
import { categoryFilters, categoryFiltersFromLink } from '@/utils/transaction-categories';
import { categoryPath } from '@/utils/category-path';
import { FilterToggle } from '@/components/ui/FilterToggle';
import { FormDialog } from '@/components/ui/FormDialog';
import { TransactionScope } from '@/components/transactions/TransactionScope';
import { useViewState } from '@/hooks/useViewState';
import { BulkSelection } from '@/components/bulk/BulkSelection';
import { apiErrorMessage } from '@/utils/api-error';
/**
 * TransactionsPage Component
 * Task 3.2.13: Create TransactionsPage component
 * Task 4.4.6: Document title management
 *
 * Main page for viewing and managing transactions with filters and pagination
 */
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { Plus, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { DialogContent, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { Pagination } from '@/components/ui/Pagination';
import { PageHeader } from '@/components/layout/PageHeader';
import { PendingBankReviews } from '@/components/bank/BankLinks';
import { EmptyState } from '@/components/layout/EmptyState';
import { LoadingSkeleton } from '@/components/LoadingComponents';
import { TransactionSummaryHeader } from '@/components/transactions/TransactionSummaryHeader';
import { TransactionList } from '@/components/transactions/TransactionList';
import { TransactionForm } from '@/components/transactions/TransactionForm';
import { TransactionFilters } from '@/components/transactions/TransactionFilters';
import { TransactionDetailModal } from '@/components/transactions/TransactionDetailModal';
import { TransactionBulkToolbar } from '@/components/transactions/TransactionBulkToolbar';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import {
  getTransferSource,
  useTransactions,
  useTransactionSummary,
  useTransaction,
  useCreateTransaction,
  useCreateTransfer,
  useUpdateTransaction,
  useUpdateTransfer,
  useDeleteTransaction,
  useCategories,
} from '@/hooks/useTransactions';
import { useAccounts } from '@/hooks/useAccounts';
import { usePendingTransactionEdits } from '@/hooks/useTransactionEdits';
import type {
  Transaction,
  TransactionRequest,
  TransferConversionRequest,
  TransactionFilters as Filters,
} from '@/types/transaction';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_TYPES = ['INCOME', 'EXPENSE', 'TRANSFER'] as const;

type TransactionAction = { mode: 'edit' | 'clone'; transaction: Transaction };
type FormState =
  | { mode: 'create' }
  | TransactionAction
  | { mode: 'loading' | 'failed'; action: TransactionAction };

const DEEP_LINK_FILTER_KEYS = [
  'recordId',
  'accountId',
  'assetId',
  'realEstateId',
  'liabilityId',
  'category',
  'categoryId',
  'categoryIds',
  'noCategory',
  'noPayee',
  'payee',
  'payeeExact',
  'includeSubcategories',
  'type',
  'excludeTransfers',
  'bankSynced',
  'bankReviewPending',
  'aiReviewPending',
  'hasSplits',
  'dateFrom',
  'dateTo',
];

export default function TransactionsPage() {
  const { t } = useTranslation('transactions');
  const { date: formatDate } = useDateFormatter();
  const [saveError, setSaveError] = useState<string | null>(null);
  useDocumentTitle(t('title'));
  const location = useLocation();
  const createRequested = (location.state as { openForm?: boolean } | null)?.openForm;
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const recordId = selectedRecordId(searchParams);
  const requestedHighlightId = Number(searchParams.get('highlight'));
  const highlightId =
    Number.isSafeInteger(requestedHighlightId) && requestedHighlightId > 0
      ? requestedHighlightId
      : null;
  const noPayeeParam = searchParams.get('noPayee') === '1';
  const payeeParam = searchParams.get('payee') || undefined;
  const typeParam = searchParams.get('type');
  const typeFilter =
    typeParam && (VALID_TYPES as readonly string[]).includes(typeParam)
      ? (typeParam as Filters['type'])
      : undefined;
  const dateFromParam = searchParams.get('dateFrom');
  const dateToParam = searchParams.get('dateTo');
  const dateFromFilter =
    dateFromParam && ISO_DATE_RE.test(dateFromParam) ? dateFromParam : undefined;
  const dateToFilter = dateToParam && ISO_DATE_RE.test(dateToParam) ? dateToParam : undefined;

  const scopeId = (key: string) => {
    const value = Number(searchParams.get(key));
    return Number.isSafeInteger(value) && value > 0 ? value : undefined;
  };
  const importSessionId = scopeId('importSessionId');
  const hasLinkedFilters =
    !!importSessionId || DEEP_LINK_FILTER_KEYS.some(key => searchParams.has(key));
  const hasFormFilters =
    !!importSessionId ||
    DEEP_LINK_FILTER_KEYS.some(
      key => !['assetId', 'realEstateId', 'liabilityId'].includes(key) && searchParams.has(key)
    );

  const [filters, setFilters] = useViewState<Filters>(
    'filters',
    {
      page: 0,
      size: 20,
      ...categoryFiltersFromLink(searchParams),
      noPayee: noPayeeParam || undefined,
      payee: payeeParam,
      payeeExact: searchParams.get('payeeExact') === 'true' || undefined,
      recordId,
      accountId: scopeId('accountId'),
      importSessionId,
      assetId: scopeId('assetId'),
      realEstateId: scopeId('realEstateId'),
      liabilityId: scopeId('liabilityId'),
      type: typeFilter,
      excludeTransfers: searchParams.get('excludeTransfers') === 'true' || undefined,
      bankSynced: searchParams.get('bankSynced') === 'true' || undefined,
      bankReviewPending: searchParams.get('bankReviewPending') === 'true' || undefined,
      aiReviewPending: searchParams.get('aiReviewPending') === 'true' || undefined,
      hasSplits: searchParams.get('hasSplits') === 'true' || undefined,
      dateFrom: dateFromFilter,
      dateTo: dateToFilter,
    },
    hasLinkedFilters
  );
  const [showFilters, setShowFilters] = useViewState(
    'showFilters',
    hasFormFilters &&
      searchParams.get('bankReviewPending') !== 'true' &&
      searchParams.get('aiReviewPending') !== 'true',
    hasLinkedFilters
  );
  const [form, setForm] = useState<FormState | null>(null);
  const editingTransaction = form?.mode === 'edit' ? form.transaction : undefined;
  const cloneFrom = form?.mode === 'clone' ? form.transaction : undefined;
  const isFormOpen = form?.mode === 'create' || !!editingTransaction || !!cloneFrom;
  const [deletingTransaction, setDeletingTransaction] = useState<Transaction | null>(null);
  const initialDetailId = recordId ?? highlightId;
  const [detail, setDetail] = useViewState<{ id: number; fromSplitLink?: boolean } | null>(
    'detail',
    initialDetailId == null ? null : { id: initialDetailId },
    hasLinkedFilters || Boolean(highlightId)
  );
  const detailId = detail?.id ?? null;
  const linkedTransactionTrigger = useRef<HTMLElement | null>(null);
  const listQuery = useTransactions(filters);
  const pendingEdits = usePendingTransactionEdits();
  const { data: transactionsPage, isLoading, error } = listQuery;
  const summaryQuery = useTransactionSummary(filters);
  const reads = listQueries(listQuery, summaryQuery);
  const { data: accounts = [] } = useAccounts('all');
  const { data: categories = [] } = useCategories();
  const createTransaction = useCreateTransaction();
  const createTransfer = useCreateTransfer();
  const updateTransaction = useUpdateTransaction();
  const updateTransfer = useUpdateTransfer();
  const deleteTransaction = useDeleteTransaction();

  // A bulk deletion can remove the last page entirely. Return to the nearest valid page.
  if (
    transactionsPage &&
    (filters.page ?? 0) > 0 &&
    transactionsPage.number === filters.page &&
    transactionsPage.totalPages <= filters.page
  ) {
    setFilters(current => ({ ...current, page: Math.max(0, transactionsPage.totalPages - 1) }));
  }

  const transactions = transactionsPage?.content || [];
  const selectionScope = JSON.stringify(filters);
  const scopedAccount = filters.accountId
    ? accounts.find(account => account.id === filters.accountId)
    : undefined;
  const listedHighlight = transactions.find(transaction => transaction.id === detailId);
  const {
    data: fetchedHighlight,
    error: highlightError,
    refetch: retryDetail,
  } = useTransaction(listedHighlight ? null : detailId);

  const detailTransaction = listedHighlight ?? fetchedHighlight;

  const viewLinkedTransaction = (id: number) => {
    // Keep the original list button when switching between details within the dialog.
    if (!detailTransaction) {
      linkedTransactionTrigger.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    if (id === detailId && highlightError) {
      void retryDetail();
      return;
    }
    setDetail({ id, fromSplitLink: true });
  };

  const closeDetail = () => {
    setDetail(null);
    if (detail?.fromSplitLink) linkedTransactionTrigger.current?.focus({ preventScroll: true });
    linkedTransactionTrigger.current = null;
  };

  // Consume the navigation request once so later additions always start with a clean form.
  useEffect(() => {
    if (createRequested) navigate(location.pathname, { replace: true, state: null });
  }, [createRequested, location.pathname, navigate]);

  // Keep the import link reloadable. Other drill-downs are consumed into the view state.
  useEffect(() => {
    const keys = [...DEEP_LINK_FILTER_KEYS, 'highlight'];
    if (!importSessionId && keys.some(key => searchParams.has(key))) {
      const next = new URLSearchParams(searchParams);
      keys.forEach(key => next.delete(key));
      setSearchParams(next, { replace: true });
    }
  }, [importSessionId, searchParams, setSearchParams]);

  const handleCreate = () => {
    setSaveError(null);
    setForm({ mode: 'create' });
  };

  if (createRequested && form?.mode !== 'create') handleCreate();

  const openTransaction = async (action: TransactionAction) => {
    setSaveError(null);
    const { transaction } = action;
    if (
      !transaction.transferId ||
      (transaction.splitParentId == null && transaction.type !== 'INCOME')
    ) {
      setForm(action);
      return;
    }

    // Both actions need the outgoing entry or the full split payment. Ignore stale lookups
    // if the user has since opened another form.
    const pending = { mode: 'loading', action } as const;
    setForm(pending);
    try {
      const source = await getTransferSource(transaction.transferId);
      setForm(current => (current === pending ? { ...action, transaction: source } : current));
    } catch {
      setForm(current => (current === pending ? { mode: 'failed', action } : current));
    }
  };

  const [deleteError, setDeleteError] = useState<string | null>(null);
  const handleDelete = (transaction: Transaction) => {
    setDeleteError(null);
    setDeletingTransaction(transaction);
  };

  const handleFormSubmit = async (data: TransactionRequest | TransferConversionRequest) => {
    setSaveError(null);
    try {
      if ('otherAccountId' in data) {
        if (!editingTransaction) return;
        await updateTransaction.mutateAsync({ id: editingTransaction.id, data });
      } else if (editingTransaction) {
        // Check if this is a transfer transaction
        if (editingTransaction.transferId) {
          // Update transfer atomically using the new endpoint
          await updateTransfer.mutateAsync({
            transferId: editingTransaction.transferId,
            data: {
              fromAccountId: data.accountId,
              investment: data.investment,
              receivedAmount: data.receivedAmount,
              receivedQuantity: data.receivedQuantity,
              execution: data.execution,
              receiptDate: data.receiptDate,
              correction: data.correction,
              toAccountId: data.toAccountId!,
              amount: data.amount,
              currency: data.currency,
              originalAmount: data.originalAmount,
              originalCurrency: data.originalCurrency,
              conversionRate: data.conversionRate,
              date: data.date,
              description: data.description,
              notes: data.notes,
              payee: data.payee ?? null,
              tags: data.tags,
              paymentMethod: data.paymentMethod || null,
            },
          });
        } else {
          // Update regular transaction
          await updateTransaction.mutateAsync({ id: editingTransaction.id, data });
        }
      } else {
        // Create new transaction (or transfer)
        if (data.type === 'TRANSFER') {
          await createTransfer.mutateAsync(data);
        } else {
          await createTransaction.mutateAsync(data);
        }
      }
      setForm(null);
    } catch (error) {
      setSaveError(apiErrorMessage(error, t('form.saveError')));
    }
  };

  const describeDeletion = (transaction: Transaction | null): string => {
    if (
      transaction?.splitParentId != null ||
      transaction?.splits?.some(part => part.toAccountId != null)
    )
      return t('splitDetail.deletePayment', { date: formatDate(transaction.date) });
    if (transaction?.transferId || transaction?.type === 'TRANSFER')
      return t('dialogs.delete.transfer');
    if (
      transaction?.type === 'EXPENSE' &&
      (transaction.realEstateId || transaction.assetId) &&
      !transaction.movementType &&
      transaction.investmentQuantity == null
    )
      return t('dialogs.delete.linked');
    return t('dialogs.delete.description');
  };

  const handleConfirmDelete = async () => {
    if (!deletingTransaction || deleteTransaction.isPending) return;
    setDeleteError(null);

    try {
      await deleteTransaction.mutateAsync(
        deletingTransaction.splitParentId ?? deletingTransaction.id
      );
      setDeletingTransaction(null);
    } catch (error) {
      setDeleteError(apiErrorMessage(error, t('common:errors.deleteFailed')));
    }
  };

  const handleFormCancel = () => {
    setForm(null);
  };

  const handleFiltersChange = (newFilters: Filters) => {
    setFilters({ ...newFilters, page: 0, size: filters.size || 20 });
    if (importSessionId && !newFilters.importSessionId) {
      const next = new URLSearchParams(searchParams);
      next.delete('importSessionId');
      DEEP_LINK_FILTER_KEYS.forEach(key => next.delete(key));
      setSearchParams(next, { replace: true });
    }
  };

  const handlePageChange = (page: number) => {
    setFilters({ ...filters, page });
  };

  const handlePageSizeChange = (size: number) => {
    setFilters({ ...filters, page: 0, size });
  };

  return (
    <BulkSelection
      resource="transactions"
      items={transactions.map(item => ({
        id: item.id,
        label: item.description || item.payee || `${item.date} · ${item.accountName}`,
        transferId: item.transferId,
        splitParentId: item.splitParentId,
      }))}
      scopeKey={selectionScope}
      className="@min-[60rem]/workspace:p-8"
    >
      {/* Header */}
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <>
            <FilterToggle
              label={t('filters')}
              expanded={showFilters}
              active={getTransactionFilterCounts(filters).activeCount > 0}
              panelId="transaction-filters"
              onToggle={() => setShowFilters(!showFilters)}
            />
            <Button variant="primary" onClick={handleCreate}>
              <Plus className="h-4 w-4 mr-2" />
              {t('addTransaction')}
            </Button>
          </>
        }
      />

      {form?.mode === 'failed' && (
        <QueryError message={t('loadError')} onRetry={() => void openTransaction(form.action)} />
      )}
      {highlightError && <QueryError message={t('loadError')} onRetry={retryDetail} />}

      <PendingBankReviews />
      {pendingEdits.isError && (
        <QueryError message={t('aiReview.loadError')} onRetry={() => void pendingEdits.refetch()} />
      )}
      {!!pendingEdits.data?.size && !filters.aiReviewPending && (
        <div className="mb-5 flex flex-wrap items-center gap-3 rounded-[var(--radius-card)] border border-primary/30 bg-primary/5 px-4 py-3">
          <Sparkles aria-hidden className="size-5 text-primary-strong" />
          <div className="min-w-0 flex-[1_1_15rem]">
            <p className="font-medium text-text-primary">
              {t('aiReview.pending', { count: pendingEdits.data.size })}
            </p>
            <p className="text-sm text-text-secondary">{t('aiReview.hint')}</p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => handleFiltersChange({ aiReviewPending: true })}
          >
            {t('aiReview.review')}
          </Button>
        </div>
      )}
      {/* Filters */}
      {showFilters ? (
        <div id="transaction-filters" className="mb-6">
          <TransactionFilters filters={filters} onFiltersChange={handleFiltersChange} />
        </div>
      ) : (
        <ActiveFilterRow className="mb-4">
          {scopedAccount && (
            <FilterChip
              label={scopedAccount.name}
              onRemove={() => handleFiltersChange({ ...filters, accountId: undefined })}
            />
          )}
          {(filters.categoryIds?.length || filters.categoryId) && (
            <FilterChip
              label={
                filters.categoryIds?.length
                  ? t('categories:list.categoriesSelected', { count: filters.categoryIds.length })
                  : categoryPath(categories, filters.categoryId, 'display', ' / ') ||
                    t('form.category')
              }
              onRemove={() =>
                handleFiltersChange({
                  ...filters,
                  ...categoryFilters(filters.noCategory ? [null] : []),
                })
              }
            />
          )}
          <TransactionScope filters={filters} onChange={handleFiltersChange} />
        </ActiveFilterRow>
      )}

      {!(error && summaryQuery.error) && <TransactionSummaryHeader query={summaryQuery} />}

      <TransactionBulkToolbar
        key={selectionScope}
        rows={transactions}
        pendingEdits={pendingEdits.isError ? undefined : pendingEdits.data}
        showEdits={filters.aiReviewPending}
      />

      {error && (
        <QueryError message={t('loadError')} onRetry={reads.retry} retrying={reads.retrying} />
      )}
      {/* Loading State */}
      {isLoading && (
        <div className="space-y-2">
          {[...Array(10)].map((_, i) => (
            <LoadingSkeleton key={i} className="h-20" />
          ))}
        </div>
      )}

      {/* Empty State */}
      {!error && !isLoading && transactions.length === 0 && filters.aiReviewPending && (
        <EmptyState
          title={t('aiReview.empty')}
          description={t('aiReview.noMatch')}
          action={{ label: t('bankReview.showAll'), onClick: () => handleFiltersChange({}) }}
        />
      )}
      {!error &&
        !isLoading &&
        transactions.length === 0 &&
        !filters.aiReviewPending &&
        filters.bankReviewPending && (
          <EmptyState
            title={t('bankReview.empty')}
            description={t('bankReview.complete')}
            action={{ label: t('bankReview.showAll'), onClick: () => handleFiltersChange({}) }}
          />
        )}
      {!error &&
        !isLoading &&
        transactions.length === 0 &&
        !filters.bankReviewPending &&
        !filters.aiReviewPending && (
          <EmptyState
            title={t('empty.noResults')}
            description={
              filters.keyword
                ? t('empty.noKeywordMatch')
                : Object.entries(filters).some(
                      ([k, v]) =>
                        !['page', 'size', 'sort'].includes(k) &&
                        v !== undefined &&
                        v !== null &&
                        v !== ''
                    )
                  ? t('empty.noMatch')
                  : t('empty.noTransactions')
            }
            action={
              !Object.entries(filters).some(
                ([k, v]) =>
                  !['page', 'size', 'sort'].includes(k) && v !== undefined && v !== null && v !== ''
              )
                ? {
                    label: t('empty.addCta'),
                    onClick: handleCreate,
                  }
                : undefined
            }
          />
        )}

      {/* Transactions List */}
      {!error && !isLoading && transactions.length > 0 && (
        <>
          <TransactionList
            transactions={transactions}
            categories={categories}
            pendingEdits={pendingEdits.data}
            showEdits={filters.aiReviewPending}
            onEdit={transaction => void openTransaction({ mode: 'edit', transaction })}
            onClone={transaction => void openTransaction({ mode: 'clone', transaction })}
            onDelete={handleDelete}
            highlightedId={highlightId}
            sortDirection={filters.sort?.endsWith(',asc') ? 'asc' : 'desc'}
            onViewDetail={tx => setDetail({ id: tx.id })}
            onViewLinkedTransaction={viewLinkedTransaction}
            onFilterByCategory={filterCategoryId => {
              setFilters(prev => ({
                ...prev,
                ...categoryFilters([filterCategoryId]),
                page: 0,
              }));
              setShowFilters(true);
            }}
            onFilterByAccount={filterAccountId => {
              setFilters(prev => ({ ...prev, accountId: filterAccountId, page: 0 }));
              setShowFilters(true);
            }}
          />

          {/* Pagination Controls */}
          {transactionsPage && (
            <Pagination
              currentPage={transactionsPage.number}
              totalPages={transactionsPage.totalPages}
              pageSize={transactionsPage.size}
              totalElements={transactionsPage.totalElements}
              onPageChange={handlePageChange}
              onPageSizeChange={handlePageSizeChange}
            />
          )}
        </>
      )}

      {/* Create/Edit Dialog */}
      <FormDialog open={isFormOpen} onOpenChange={open => !open && handleFormCancel()}>
        <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingTransaction ? t('dialogs.editTitle') : t('dialogs.createTitle')}
            </DialogTitle>
          </DialogHeader>
          <TransactionForm
            serverError={saveError}
            transaction={editingTransaction}
            cloneFrom={cloneFrom}
            accounts={accounts}
            categories={categories}
            onSubmit={handleFormSubmit}
            onConvert={handleFormSubmit}
            onCancel={handleFormCancel}
            isLoading={
              createTransaction.isPending ||
              createTransfer.isPending ||
              updateTransaction.isPending ||
              updateTransfer.isPending
            }
          />
        </DialogContent>
      </FormDialog>

      {/* Delete Confirmation Dialog */}
      <ConfirmationDialog
        open={!!deletingTransaction}
        onOpenChange={open => !open && setDeletingTransaction(null)}
        onConfirm={handleConfirmDelete}
        reversible
        title={t('dialogs.delete.title')}
        description={describeDeletion(deletingTransaction)}
        confirmText={t('dialogs.delete.confirmText')}
        cancelText={t('form.cancel')}
        variant="danger"
        loading={deleteTransaction.isPending}
      >
        {deleteError && (
          <p role="alert" className="text-sm text-error">
            {deleteError}
          </p>
        )}
      </ConfirmationDialog>

      {/* Transaction Detail Modal */}
      {detailTransaction && (
        <TransactionDetailModal
          key={detailTransaction.id}
          transaction={detailTransaction}
          categories={categories}
          pendingEdit={pendingEdits.data?.get(detailTransaction.id)}
          fromSplitLink={detail?.fromSplitLink}
          onViewLinkedTransaction={viewLinkedTransaction}
          onClose={closeDetail}
          onDelete={handleDelete}
          onEdit={tx => {
            setDetail(null);
            void openTransaction({ mode: 'edit', transaction: tx });
          }}
        />
      )}
    </BulkSelection>
  );
}
