import { FilterPanel } from '@/components/ui/FilterPanel';
import { countActiveFilters } from '@/utils/filter-utils';
import { useFilterDraft } from '@/hooks/useFilterDraft';
import { listQueries } from '@/utils/query-group';
import { useRecordAction } from '@/hooks/useRecordAction';
import { QueryError } from '@/components/ui/QueryError';
import { FilterToggle } from '@/components/ui/FilterToggle';
import { FormDialog } from '@/components/ui/FormDialog';
import { apiErrorMessage } from '@/utils/api-error';
import { useViewState } from '@/hooks/useViewState';
import { BulkSelection, BulkToolbar } from '@/components/bulk/BulkSelection';
/**
 * RecurringTransactionsPage Component
 * Task 12.2.8: Create RecurringTransactionsPage component
 *
 * Main page for viewing and managing recurring transactions
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Calendar, Search } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { DialogContent, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { Pagination } from '@/components/ui/Pagination';
import { PageHeader } from '@/components/layout/PageHeader';
import { EmptyState } from '@/components/layout/EmptyState';
import { LoadingSkeleton } from '@/components/LoadingComponents';
import { RecurringTransactionCard } from '@/components/transactions/RecurringTransactionCard';
import { RecurringTransactionDetailModal } from '@/components/transactions/RecurringTransactionDetailModal';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { AccountSelector } from '@/components/ui/AccountSelector';
import {
  useRecurringTransactionsPaged,
  useRecurringTransactionCounts,
  useCreateRecurringTransaction,
  useUpdateRecurringTransaction,
  useDeleteRecurringTransaction,
  usePauseRecurringTransaction,
  useResumeRecurringTransaction,
  useProcessRecurringTransactions,
} from '@/hooks/useRecurringTransactions';
import { useAccounts } from '@/hooks/useAccounts';
import { useCategories } from '@/hooks/useTransactions';
import type {
  RecurringTransaction,
  RecurringTransactionRequest,
  RecurringTransactionFilters,
} from '@/types/recurringTransaction';
import { Badge } from '@/components/ui/Badge';
import { RecurringTransactionForm } from '@/components/transactions/RecurringTransactionForm';
import { Input } from '@/components/ui/Input';
import { RegexToggle } from '@/components/ui/RegexToggle';

export default function RecurringTransactionsPage() {
  const { t } = useTranslation('recurring');
  useDocumentTitle(t('title'));

  const [filters, setFilters] = useViewState<RecurringTransactionFilters>('filters', {
    page: 0,
    size: 20,
    sort: 'nextOccurrence,asc',
  });
  const [showFilters, setShowFilters] = useViewState('showFilters', false);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<RecurringTransaction | null>(null);
  const [deletingTransaction, setDeletingTransaction] = useState<RecurringTransaction | null>(null);
  const [detailTransaction, setDetailTransaction] = useState<RecurringTransaction | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const listQuery = useRecurringTransactionsPaged(filters);
  const { data: recurringTransactionsPage, isLoading, error } = listQuery;
  /** True when any meaningful filter (beyond pagination/sort) is active */
  const isFiltered = !!(
    filters.search ||
    filters.type ||
    filters.frequency ||
    filters.isActive !== undefined ||
    filters.accountId
  );

  const globalCounts = useRecurringTransactionCounts();
  const filteredCounts = useRecurringTransactionCounts(filters, isFiltered);
  const counts = globalCounts.error ? undefined : globalCounts.data;
  const filtered = isFiltered ? filteredCounts.data : undefined;
  const reads = listQueries(listQuery, globalCounts, isFiltered && filteredCounts);
  const { data: accounts = [] } = useAccounts();
  const { data: categories = [] } = useCategories();
  const createMutation = useCreateRecurringTransaction();
  const updateMutation = useUpdateRecurringTransaction();
  const deleteMutation = useDeleteRecurringTransaction();
  const pauseMutation = usePauseRecurringTransaction();
  const resumeMutation = useResumeRecurringTransaction();
  const processMutation = useProcessRecurringTransactions();

  // A bulk deletion can remove the last page entirely. Return to the nearest valid page.
  if (
    recurringTransactionsPage &&
    (filters.page ?? 0) > 0 &&
    recurringTransactionsPage.number === filters.page &&
    recurringTransactionsPage.totalPages <= filters.page
  ) {
    setFilters(current => ({
      ...current,
      page: Math.max(0, recurringTransactionsPage.totalPages - 1),
    }));
  }

  const recurringTransactions = recurringTransactionsPage?.content || [];

  const handleCreate = () => {
    setEditingTransaction(null);
    setFormError(null);
    setIsFormOpen(true);
  };

  const handleEdit = (recurringTransaction: RecurringTransaction) => {
    setDetailTransaction(null);
    setEditingTransaction(recurringTransaction);
    setFormError(null);
    setIsFormOpen(true);
  };

  const handleViewDetail = (recurringTransaction: RecurringTransaction) => {
    setDetailTransaction(recurringTransaction);
  };

  const handleDelete = (recurringTransaction: RecurringTransaction) => {
    setDeletingTransaction(recurringTransaction);
  };

  const handleFormSubmit = async (data: RecurringTransactionRequest) => {
    setFormError(null); // Clear previous errors
    try {
      if (editingTransaction) {
        await updateMutation.mutateAsync({ id: editingTransaction.id, data });
      } else {
        await createMutation.mutateAsync(data);
      }
      setIsFormOpen(false);
      setEditingTransaction(null);
    } catch (error: any) {
      // Extract user-friendly error message
      const errorMessage = apiErrorMessage(error, t('saveError'));

      setFormError(errorMessage);
    }
  };

  const deletion = useRecordAction(deleteMutation, t('common:errors.deleteFailed'));
  const handleConfirmDelete = () => {
    if (deletingTransaction)
      void deletion.run(deletingTransaction.id, () => setDeletingTransaction(null));
  };

  const handleFormCancel = () => {
    setIsFormOpen(false);
    setEditingTransaction(null);
    setFormError(null);
  };

  const pause = useRecordAction(pauseMutation, t('pauseError'));
  const resume = useRecordAction(resumeMutation, t('resumeError'));

  const { filters: draft, apply, textField } = useFilterDraft(filters, setFilters);
  const activeCount = countActiveFilters([
    draft.search,
    draft.searchRegex,
    draft.accountId,
    draft.type,
    draft.frequency,
    draft.isActive !== undefined,
  ]);
  const handleFilterChange = (
    key: keyof RecurringTransactionFilters,
    value: string | boolean | number | undefined
  ) => apply({ ...draft, page: 0, [key]: value === 'all' ? undefined : value });

  const handlePageChange = (page: number) => {
    setFilters({ ...filters, page });
  };

  const handlePageSizeChange = (size: number) => {
    setFilters({ ...filters, page: 0, size });
  };

  const clearFilters = () => {
    apply({ page: 0, size: filters.size || 20, sort: filters.sort || 'nextOccurrence,asc' });
  };

  return (
    <BulkSelection
      resource="recurring-transactions"
      items={recurringTransactions.map(item => ({
        id: item.id,
        label: item.description || item.payee || String(item.id),
      }))}
      scopeKey={JSON.stringify(filters)}
      className="container mx-auto xl:px-4 xl:py-8"
    >
      {/* Page Header */}
      <PageHeader title={t('title')} description={t('description')} />

      <div className="my-4 flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          disabled={!counts?.due || processMutation.isPending}
          onClick={() => processMutation.mutate()}
        >
          {t(processMutation.isPending ? 'processing' : 'processDue')}
        </Button>
        {processMutation.data && (
          <span role="status">
            {t('processResult', {
              count: processMutation.data.processedCount,
              failed: processMutation.data.failedCount,
            })}
          </span>
        )}
        {processMutation.isError && <span role="alert">{t('processError')}</span>}
      </div>

      {/* Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        {reads.totalsFailed ? (
          !error && (
            <QueryError
              message={t('countsUnavailable')}
              onRetry={reads.retry}
              retrying={reads.retrying}
            />
          )
        ) : counts && (!isFiltered || filtered) ? (
          <div className="flex flex-wrap items-center gap-2">
            {(['active', 'paused', 'ended', 'due'] as const).map(key => {
              if (key === 'due' && !(filtered ?? counts).due) return null;
              const variant = {
                active: 'success',
                paused: 'info',
                ended: 'default',
                due: 'error',
              } as const;
              return (
                <Badge key={key} variant={variant[key]}>
                  {filtered
                    ? t(`badges.${key}Filtered`, { filtered: filtered[key], total: counts[key] })
                    : t(`badges.${key}`, { count: counts[key] })}
                </Badge>
              );
            })}
          </div>
        ) : (
          <span role="status" className="text-sm text-text-secondary">
            {t('common:loading')}
          </span>
        )}

        {/* Actions */}
        <div className="flex max-w-full flex-wrap items-center gap-2">
          <FilterToggle
            label={t('filters.label')}
            expanded={showFilters}
            active={activeCount > 0}
            panelId="recurring-filters"
            onToggle={() => setShowFilters(!showFilters)}
            size="sm"
          />
          <Button onClick={handleCreate}>
            <Plus className="h-4 w-4 mr-2" />
            {t('addRecurring')}
          </Button>
        </div>
      </div>

      {/* Filters Panel */}
      {showFilters && (
        <div id="recurring-filters" className="mb-6">
          <FilterPanel activeCount={activeCount} onClear={clearFilters}>
            {/* Search */}
            <div className="mb-4">
              <label
                htmlFor="search"
                className="block text-sm font-medium text-text-primary mb-1.5"
              >
                {t('filters.search')}
              </label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-text-tertiary" />
                <Input
                  id="search"
                  type="text"
                  placeholder={t('filters.searchPlaceholder')}
                  {...textField('search')}
                  className="pl-10 pr-10"
                />
                <RegexToggle
                  enabled={!!draft.searchRegex}
                  onChange={val => handleFilterChange('searchRegex', val || undefined)}
                  className="absolute right-2 top-1/2 -translate-y-1/2"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
              {/* Account Filter - using AccountSelector */}
              <div>
                <label
                  htmlFor="recurring-filter-account"
                  className="block text-sm font-medium text-text-primary mb-1.5"
                >
                  {t('filters.account')}
                </label>
                <AccountSelector
                  id="recurring-filter-account"
                  value={draft.accountId}
                  onValueChange={val => handleFilterChange('accountId', val)}
                  placeholder={t('filters.allAccounts')}
                  noneLabel={t('filters.allAccounts')}
                  allowNone={true}
                />
              </div>

              {/* Type Filter */}
              <div>
                <label
                  htmlFor="recurring-filter-type"
                  className="block text-sm font-medium text-text-primary mb-1.5"
                >
                  {t('filters.type')}
                </label>
                <select
                  id="recurring-filter-type"
                  className="w-full h-10 px-3 pr-8 rounded-lg bg-background border border-border text-text-primary text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  value={draft.type || 'all'}
                  onChange={e => handleFilterChange('type', e.target.value)}
                >
                  <option value="all">{t('filters.allTypes')}</option>
                  <option value="INCOME">{t('filters.income')}</option>
                  <option value="EXPENSE">{t('filters.expense')}</option>
                  <option value="TRANSFER">{t('filters.transfer')}</option>
                </select>
              </div>

              {/* Frequency Filter */}
              <div>
                <label
                  htmlFor="recurring-filter-frequency"
                  className="block text-sm font-medium text-text-primary mb-1.5"
                >
                  {t('filters.frequency')}
                </label>
                <select
                  id="recurring-filter-frequency"
                  className="w-full h-10 px-3 pr-8 rounded-lg bg-background border border-border text-text-primary text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  value={draft.frequency || 'all'}
                  onChange={e => handleFilterChange('frequency', e.target.value)}
                >
                  <option value="all">{t('filters.allFrequencies')}</option>
                  <option value="DAILY">{t('filters.daily')}</option>
                  <option value="WEEKLY">{t('filters.weekly')}</option>
                  <option value="BIWEEKLY">{t('filters.biweekly')}</option>
                  <option value="MONTHLY">{t('filters.monthly')}</option>
                  <option value="QUARTERLY">{t('filters.quarterly')}</option>
                  <option value="YEARLY">{t('filters.yearly')}</option>
                </select>
              </div>

              {/* Status Filter */}
              <div>
                <label
                  htmlFor="recurring-filter-status"
                  className="block text-sm font-medium text-text-primary mb-1.5"
                >
                  {t('filters.status')}
                </label>
                <select
                  id="recurring-filter-status"
                  className="w-full h-10 px-3 pr-8 rounded-lg bg-background border border-border text-text-primary text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  value={
                    draft.isActive === undefined ? 'all' : draft.isActive ? 'active' : 'paused'
                  }
                  onChange={e =>
                    handleFilterChange(
                      'isActive',
                      e.target.value === 'all' ? undefined : e.target.value === 'active'
                    )
                  }
                >
                  <option value="all">{t('filters.allStatus')}</option>
                  <option value="active">{t('filters.activeOnly')}</option>
                  <option value="paused">{t('filters.pausedOnly')}</option>
                </select>
              </div>
            </div>
          </FilterPanel>
        </div>
      )}

      <BulkToolbar />

      {/* Loading State */}
      {isLoading && (
        <div className="space-y-4">
          {[...Array(3)].map((_, i) => (
            <LoadingSkeleton key={i} className="h-32" />
          ))}
        </div>
      )}

      {/* Recurring Transactions List */}
      {error ? (
        <QueryError message={t('loadError')} onRetry={reads.retry} retrying={reads.retrying} />
      ) : !isLoading && recurringTransactions.length === 0 ? (
        isFiltered ? (
          <EmptyState
            icon={Calendar}
            title={t('empty.noResults')}
            description={t('empty.noResultsDescription')}
            action={{
              label: t('filters.clearFilters'),
              onClick: clearFilters,
            }}
          />
        ) : (
          <EmptyState
            icon={Calendar}
            title={t('empty.noRecurring')}
            description={t('empty.description')}
            action={{
              label: t('empty.addFirstCta'),
              onClick: handleCreate,
            }}
          />
        )
      ) : (
        <>
          <div className="space-y-4">
            {recurringTransactions.map(recurringTransaction => (
              <RecurringTransactionCard
                key={recurringTransaction.id}
                recurringTransaction={recurringTransaction}
                categories={categories}
                onEdit={handleEdit}
                onDelete={handleDelete}
                onPause={id => void pause.run(id)}
                onResume={id => void resume.run(id)}
                pending={
                  pause.pendingId === recurringTransaction.id ||
                  resume.pendingId === recurringTransaction.id
                }
                error={
                  recurringTransaction.isActive
                    ? pause.errorFor(recurringTransaction.id)
                    : resume.errorFor(recurringTransaction.id)
                }
                onViewDetail={handleViewDetail}
                isPausing={pauseMutation.isPending}
                isResuming={resumeMutation.isPending}
              />
            ))}
          </div>

          {/* Pagination Controls */}
          {recurringTransactionsPage && recurringTransactionsPage.totalPages > 1 && (
            <Pagination
              currentPage={recurringTransactionsPage.number}
              totalPages={recurringTransactionsPage.totalPages}
              pageSize={recurringTransactionsPage.size}
              totalElements={recurringTransactionsPage.totalElements}
              onPageChange={handlePageChange}
              onPageSizeChange={handlePageSizeChange}
            />
          )}
        </>
      )}

      {/* Form Dialog */}
      <FormDialog open={isFormOpen} onOpenChange={setIsFormOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingTransaction ? t('dialogs.editTitle') : t('dialogs.createTitle')}
            </DialogTitle>
          </DialogHeader>
          <RecurringTransactionForm
            recurringTransaction={editingTransaction}
            accounts={accounts}
            categories={categories}
            onSubmit={handleFormSubmit}
            onCancel={handleFormCancel}
            isSubmitting={createMutation.isPending || updateMutation.isPending}
            error={formError}
          />
        </DialogContent>
      </FormDialog>

      {/* Delete Confirmation Dialog */}
      <ConfirmationDialog
        open={!!deletingTransaction}
        onOpenChange={open => {
          if (!open) {
            deletion.clearError();
            setDeletingTransaction(null);
          }
        }}
        error={deletion.errorFor(deletingTransaction?.id)}
        title={t('dialogs.delete.title')}
        reversible
        description={t('dialogs.delete.description', {
          description: deletingTransaction?.description,
        })}
        confirmText={t('dialogs.delete.confirmText')}
        onConfirm={handleConfirmDelete}
        variant="danger"
        loading={deleteMutation.isPending}
      />

      {/* Recurring Transaction Detail Modal */}
      {detailTransaction && (
        <RecurringTransactionDetailModal
          recurringTransaction={detailTransaction}
          categories={categories}
          onClose={() => setDetailTransaction(null)}
          onEdit={handleEdit}
          onDelete={handleDelete}
        />
      )}
    </BulkSelection>
  );
}
