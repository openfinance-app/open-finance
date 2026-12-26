import { useLogout } from '@/hooks/useAuth';
import { listQueries } from '@/utils/query-group';
import { QueryError } from '@/components/ui/QueryError';
import { ActiveFilterRow } from '@/components/ui/FilterChip';
import { AccountScope } from '@/components/accounts/AccountScope';
import { getAccountFilterCounts, selectedRecordId } from '@/utils/filter-utils';
import { FilterToggle } from '@/components/ui/FilterToggle';
import { apiErrorMessage } from '@/utils/api-error';
import { decimalValue } from '@/utils/exact-decimal';
import { FormDialog } from '@/components/ui/FormDialog';
import { useViewState } from '@/hooks/useViewState';
import { BulkSelection, BulkToolbar } from '@/components/bulk/BulkSelection';
/**
 * AccountsPage Component
 * Task 2.2.9: Create AccountsPage component with list, cards, and add button
 * Task 4.4.6: Document title management
 * BUG-019-001: Account deletion prevention and filtering
 *
 * Main page for managing user accounts with filters and pagination
 */
import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router';
import { Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { DialogContent, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { Pagination } from '@/components/ui/Pagination';
import { PageHeader } from '@/components/layout/PageHeader';
import { BankConnectionsButton } from '@/components/bank/BankLinks';
import { useBankConnections } from '@/hooks/useBankConnections';
import { EmptyState } from '@/components/layout/EmptyState';
import { LoadingSkeleton } from '@/components/LoadingComponents';
import { DEFAULT_PAGE_SIZE, FETCH_ALL_PAGE_SIZE } from '@/constants/pagination';
import { AccountPurgeOption } from '@/components/accounts/AccountPurgeOption';
import { AccountCard } from '@/components/accounts/AccountCard';
import { AccountForm } from '@/components/accounts/AccountForm';
import { AccountFilters } from '@/components/accounts/AccountFilters';
import { AccountDetailModal } from '@/components/accounts/AccountDetailModal';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { useCurrencyDisplay } from '@/context/CurrencyDisplayContext';
import type { CurrencyBalance } from '@/types/portfolio-totals';
import {
  useAccountTotals,
  useAccountsSearch,
  useCreateAccount,
  useUpdateAccount,
  useCloseAccount,
  useReopenAccount,
  useDeleteAccount,
  usePermanentDeleteAccount,
} from '@/hooks/useAccounts';
import type { Account, AccountRequest, AccountFilters as Filters } from '@/types/account';

/** Check if any meaningful filter (beyond pagination/sort) is active */
function hasActiveFilters(filters: Filters): boolean {
  if (filters.recordId) return true;
  return !!(
    filters.keyword ||
    filters.type ||
    filters.currency ||
    filters.institution ||
    filters.isActive !== undefined ||
    filters.balanceMin !== undefined ||
    filters.balanceMax !== undefined ||
    filters.balanceExact !== undefined ||
    filters.capital ||
    filters.lowBalance
  );
}

function currencyAmount(currency: string, totals: CurrencyBalance, baseCurrency: string) {
  const convertedAmount = decimalValue(totals, 'baseCurrencyTotal');
  return {
    amount: decimalValue(totals, 'nativeTotal') ?? totals.nativeTotal,
    currency,
    baseCurrency,
    convertedAmount,
    isConverted: currency !== baseCurrency && convertedAmount != null,
  };
}

export default function AccountsPage() {
  const logout = useLogout();
  const { t } = useTranslation('accounts');
  const addAccountButton = React.useRef<HTMLButtonElement>(null);
  const dialogOpener = React.useRef<number | HTMLElement | null>(null);
  const { displayMode } = useCurrencyDisplay();
  const { data: bankOverview, demo, linked } = useBankConnections();
  useDocumentTitle(t('title'));
  const [searchParams, setSearchParams] = useSearchParams();
  const recordId = selectedRecordId(searchParams);
  const lowBalanceParam = searchParams.get('lowBalance') === '1';
  const capitalParam = searchParams.get('capital');
  const capital =
    capitalParam === 'available' || capitalParam === 'locked' ? capitalParam : undefined;
  const highlightId = searchParams.get('highlight')
    ? parseInt(searchParams.get('highlight')!)
    : null;
  const institutionParam = searchParams.get('institution');
  const validInstitution = institutionParam?.trim() || undefined;
  const hasFilterLink = Boolean(lowBalanceParam || validInstitution || capital || recordId);

  const [filters, setFilters] = useViewState<Filters>(
    'filters',
    {
      page: 0,
      size: DEFAULT_PAGE_SIZE,
      sort: 'name,asc',
      recordId,
      lowBalance: lowBalanceParam || undefined,
      capital,
      institution: validInstitution,
    },
    hasFilterLink
  );
  const [showFilters, setShowFilters] = useViewState('showFilters', hasFilterLink, hasFilterLink);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<Account | null>(null);
  const [detailAccountId, setDetailAccountId] = useViewState<number | null>(
    'detailAccountId',
    recordId ?? highlightId,
    hasFilterLink
  );

  // Auto-open modal when highlight param is present
  useEffect(() => {
    if (highlightId) {
      setDetailAccountId(highlightId);
    }
  }, [highlightId, setDetailAccountId]);

  // Consume deep-link param after mount so a refresh doesn't re-impose the filter
  useEffect(() => {
    if (searchParams.has('institution') || searchParams.has('recordId')) {
      const next = new URLSearchParams(searchParams);
      next.delete('institution');
      next.delete('recordId');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  // Close filter panel on Escape key
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && showFilters) setShowFilters(false);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [showFilters, setShowFilters]);

  // Dialog state for close/reopen/delete actions
  const [actionAccount, setActionAccount] = useState<Account | null>(null);
  const [actionType, setActionType] = useState<
    'close' | 'reopen' | 'delete' | 'permanent-delete' | null
  >(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const isFiltered = hasActiveFilters(filters);
  const listQuery = useAccountsSearch(filters);
  const { data: accountsPage, isLoading, error } = listQuery;
  const totalsQuery = useAccountTotals();
  const matchingQuery = useAccountTotals(filters, isFiltered);
  // Only the editor needs names outside the current page to check for duplicates.
  const names = useAccountsSearch(
    { page: 0, size: FETCH_ALL_PAGE_SIZE, sort: 'name,asc' },
    true,
    isFormOpen
  );
  const createAccount = useCreateAccount();
  const updateAccount = useUpdateAccount();
  const closeAccount = useCloseAccount();
  const reopenAccount = useReopenAccount();
  const deleteAccount = useDeleteAccount();
  const permanentDeleteAccount = usePermanentDeleteAccount();

  // A bulk deletion can remove the last page entirely. Return to the nearest valid page.
  if (
    accountsPage &&
    (filters.page ?? 0) > 0 &&
    accountsPage.number === filters.page &&
    accountsPage.totalPages <= filters.page
  ) {
    setFilters(current => ({ ...current, page: Math.max(0, accountsPage.totalPages - 1) }));
  }

  const summary = totalsQuery.data;
  const matching = isFiltered ? matchingQuery.data : summary;
  const reads = listQueries(listQuery, totalsQuery, isFiltered && matchingQuery);
  const accounts = accountsPage?.content ?? [];
  const totalBalance = decimalValue(summary, 'totalBalance');
  const filteredBalance = decimalValue(matching, 'totalBalance');
  const currencies = Object.entries(summary?.byCurrency ?? {});
  const showCurrencies =
    currencies.length > 1 || currencies[0]?.[0] !== summary?.currency || totalBalance == null;

  const handleFiltersChange = (newFilters: Filters) => {
    setFilters({ ...newFilters, page: 0, size: filters.size || DEFAULT_PAGE_SIZE });
    const next = new URLSearchParams(searchParams);
    if (lowBalanceParam && !newFilters.lowBalance) next.delete('lowBalance');
    if (capital && !newFilters.capital) next.delete('capital');
    if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true });
  };

  const handlePageChange = (page: number) => {
    setFilters({ ...filters, page });
  };

  const handlePageSizeChange = (size: number) => {
    setFilters({ ...filters, page: 0, size });
  };

  const handleCreate = () => {
    dialogOpener.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setEditingAccount(null);
    setSaveError(null);
    setIsFormOpen(true);
  };

  const handleEdit = (account: Account) => {
    dialogOpener.current = account.id;
    setEditingAccount(account);
    setSaveError(null);
    setIsFormOpen(true);
  };

  const confirmAccountAction = (account: Account, action: NonNullable<typeof actionType>) => {
    dialogOpener.current = account.id;
    setActionAccount(account);
    setActionType(action);
    setActionError(null);
  };

  const handleFormSubmit = async (data: AccountRequest) => {
    setSaveError(null);
    try {
      if (editingAccount) {
        await updateAccount.mutateAsync({ id: editingAccount.id, data });
      } else {
        await createAccount.mutateAsync(data);
      }
      setIsFormOpen(false);
      setEditingAccount(null);
    } catch (error) {
      setSaveError(apiErrorMessage(error, t('common:errors.saveFailed')));
    }
  };

  const handleFormCancel = () => {
    setIsFormOpen(false);
    setEditingAccount(null);
  };

  // Handle confirm for the action dialog
  const handleConfirmAction = async () => {
    if (!actionAccount || !actionType) return;

    try {
      setActionError(null);

      switch (actionType) {
        case 'close':
          await closeAccount.mutateAsync(actionAccount.id);
          break;
        case 'reopen':
          await reopenAccount.mutateAsync(actionAccount.id);
          break;
        case 'delete':
          await deleteAccount.mutateAsync(actionAccount.id);
          break;
        case 'permanent-delete':
          await permanentDeleteAccount.mutateAsync(actionAccount.id);
          break;
      }

      setActionAccount(null);
      setActionType(null);
    } catch (error) {
      setActionError(apiErrorMessage(error, t(`actionFailed.${actionType}`)));
    }
  };

  // Close action dialog
  const handleCloseActionDialog = () => {
    setActionAccount(null);
    setActionType(null);
    setActionError(null);
  };

  // Check if error is a decryption failure (wrong master password)
  const isDecryptionError =
    error &&
    (error as any).response?.status === 400 &&
    (error as any).response?.data?.message?.includes('Decryption failed');

  if (isDecryptionError) {
    return (
      <div className="@min-[60rem]/workspace:p-8">
        <PageHeader title={t('title')} />
        <div role="alert" className="mt-6 p-6 bg-error/10 border border-error/20 rounded-lg">
          <h3 className="text-lg font-semibold text-error mb-2">{t('decryptError.title')}</h3>
          <p className="text-text-secondary mb-4">{t('decryptError.description')}</p>
          <div className="flex gap-3">
            <Button variant="destructive" onClick={logout}>
              {t('decryptError.logoutButton')}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // Determine dialog content based on action type
  const getDialogContent = () => {
    if (!actionAccount || !actionType) return null;

    const isLoading =
      closeAccount.isPending ||
      reopenAccount.isPending ||
      deleteAccount.isPending ||
      permanentDeleteAccount.isPending;

    switch (actionType) {
      case 'close':
        return {
          title: t('dialogs.close.title'),
          description: t('dialogs.close.description', { name: actionAccount.name }),
          confirmText: t('dialogs.close.confirmText'),
          variant: 'warning' as const,
          loading: isLoading,
        };
      case 'reopen':
        return {
          title: t('dialogs.reopen.title'),
          description: t('dialogs.reopen.description', { name: actionAccount.name }),
          confirmText: t('dialogs.reopen.confirmText'),
          variant: 'info' as const,
          loading: isLoading,
        };
      case 'delete':
      case 'permanent-delete': {
        const scope = actionType === 'delete' ? 'dialogs.delete' : 'dialogs.permanentDelete';
        return {
          title: t(`${scope}.title`),
          description: t(`${scope}.description`, { name: actionAccount.name }),
          confirmText: t(`${scope}.confirmText`),
          variant: 'danger' as const,
          loading: isLoading,
        };
      }
      default:
        return null;
    }
  };

  const dialogContent = getDialogContent();
  const restoreDialogFocus = (event: Event) => {
    event.preventDefault();
    // A save or filter can remount a card while its dialog is open.
    const origin = dialogOpener.current;
    const opener =
      typeof origin === 'number'
        ? document.querySelector<HTMLButtonElement>(`[data-record-actions="account-${origin}"]`)
        : origin;
    (opener?.isConnected ? opener : addAccountButton.current)?.focus();
    dialogOpener.current = null;
  };

  return (
    <BulkSelection
      resource="accounts"
      items={accounts.map(item => ({ id: item.id, label: item.name }))}
      scopeKey={JSON.stringify(filters)}
      className="@min-[60rem]/workspace:p-8"
    >
      {/* Header */}
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <>
            {!demo && <BankConnectionsButton overview={bankOverview} />}
            {/* Filter Toggle Button */}
            <FilterToggle
              label={t('common:filters')}
              expanded={showFilters}
              active={getAccountFilterCounts(filters).activeCount > 0}
              panelId="account-filters"
              onToggle={() => setShowFilters(!showFilters)}
            />
            <Button ref={addAccountButton} variant="primary" onClick={handleCreate}>
              <Plus className="h-4 w-4 mr-2" />
              {t('addAccount')}
            </Button>
          </>
        }
      />

      {/* Filters Panel */}
      {showFilters ? (
        <div id="account-filters" className="mb-6">
          <AccountFilters filters={filters} onFiltersChange={handleFiltersChange} />
        </div>
      ) : (
        <ActiveFilterRow className="mb-6">
          <AccountScope filters={filters} onChange={handleFiltersChange} />
        </ActiveFilterRow>
      )}

      {/* Total Balance Summary */}
      {!error && reads.totalsFailed && (
        <QueryError
          message={t('common:totalsUnavailable')}
          onRetry={reads.retry}
          retrying={reads.retrying}
        />
      )}
      {reads.totalsReady && summary && matching && summary.count > 0 && (
        <div className="record-card @container mb-6 p-4 sm:p-6 rounded-[var(--radius-card)] bg-surface border border-border shadow-plate">
          <h3 className="plate-label mb-4">{t('totalBalance')}</h3>
          <div className="flex flex-wrap gap-x-10 gap-y-3">
            <div
              className={
                showCurrencies ? 'min-w-0 sm:border-r sm:border-border sm:pr-10' : 'min-w-0'
              }
            >
              <div className="plate-label mb-1">
                {t('allAccountsTotal', { currency: summary.currency })}
              </div>
              {totalBalance == null ? (
                <p className="text-sm text-text-secondary">{t('totalUnavailable')}</p>
              ) : (
                <ConvertedAmount
                  amount={totalBalance}
                  currency={summary.currency}
                  className="text-2xl @max-[13rem]:text-xl font-mono font-semibold text-text-primary"
                />
              )}
              {isFiltered && (
                <div className="mt-0.5 text-sm text-text-tertiary">
                  {t('filtered')}{' '}
                  {filteredBalance == null ? (
                    t('totalUnavailable')
                  ) : (
                    <ConvertedAmount amount={filteredBalance} currency={matching.currency} inline />
                  )}{' '}
                  <span>
                    {t('filteredCount', { filtered: matching.count, total: summary.count })}
                  </span>
                </div>
              )}
            </div>
            {showCurrencies &&
              currencies.map(([currency, totals]) => {
                const amount = currencyAmount(currency, totals, summary.currency);
                const subtotal = matching.byCurrency[currency];
                return (
                  <div className="min-w-0" key={currency}>
                    <div className="plate-label mb-1">
                      {amount.isConverted && displayMode === 'base'
                        ? `${currency} → ${summary.currency}`
                        : currency}
                    </div>
                    <ConvertedAmount
                      className="text-2xl @max-[13rem]:text-xl font-mono font-semibold text-text-primary"
                      {...amount}
                    />
                    {isFiltered && subtotal && (
                      <div className="mt-0.5 text-sm text-text-tertiary">
                        {t('filtered')}{' '}
                        <ConvertedAmount
                          {...currencyAmount(currency, subtotal, matching.currency)}
                          inline
                        />
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {error && (
        <QueryError message={t('loadError')} onRetry={reads.retry} retrying={reads.retrying} />
      )}
      {/* Loading State */}
      {isLoading && (
        <div className="grid grid-cols-1 @2xl/workspace:grid-cols-2 gap-4">
          {[...Array(6)].map((_, i) => (
            <LoadingSkeleton key={i} className="h-48" />
          ))}
        </div>
      )}

      {/* Empty State */}
      {!error && !isLoading && accounts && accounts.length === 0 && (
        <EmptyState
          title={t('empty.noResults')}
          description={isFiltered ? t('empty.noMatch') : t('empty.noAccounts')}
          action={{
            label: t('addAccount'),
            onClick: handleCreate,
          }}
        />
      )}

      <BulkToolbar />

      {/* Accounts Grid */}
      {!error && !isLoading && accounts && accounts.length > 0 && (
        <>
          <div className="grid grid-cols-1 @2xl/workspace:grid-cols-2 gap-4 mb-6">
            {accounts.map((account, index) => (
              <AccountCard
                key={account.id}
                className="stagger-item @2xl/workspace:row-span-2 @2xl/workspace:grid-rows-subgrid @2xl/workspace:gap-y-0"
                style={{ '--stagger-index': index } as React.CSSProperties}
                account={account}
                bankStatus={linked.get(account.id)?.status}
                onEdit={handleEdit}
                onDelete={a => confirmAccountAction(a, 'delete')}
                onClose={a => confirmAccountAction(a, 'close')}
                onReopen={a => confirmAccountAction(a, 'reopen')}
                onViewDetail={a => setDetailAccountId(a.id)}
              />
            ))}
          </div>

          {/* Pagination */}
          {accountsPage && accountsPage.totalPages > 1 && (
            <Pagination
              currentPage={accountsPage.number}
              totalPages={accountsPage.totalPages}
              pageSize={accountsPage.size}
              totalElements={accountsPage.totalElements}
              onPageChange={handlePageChange}
              onPageSizeChange={handlePageSizeChange}
            />
          )}
        </>
      )}

      {/* Create/Edit Dialog */}
      <FormDialog open={isFormOpen} onOpenChange={setIsFormOpen}>
        <DialogContent
          onCloseAutoFocus={restoreDialogFocus}
          className="sm:max-w-[560px] max-h-[90vh] overflow-y-auto"
        >
          <DialogHeader>
            <DialogTitle>
              {editingAccount ? t('dialogs.editTitle') : t('dialogs.createTitle')}
            </DialogTitle>
          </DialogHeader>
          {names.error && (
            <QueryError
              message={t('loadError')}
              onRetry={names.refetch}
              retrying={names.isFetching}
            />
          )}
          <AccountForm
            serverError={saveError}
            account={editingAccount || undefined}
            onSubmit={handleFormSubmit}
            onCancel={handleFormCancel}
            isLoading={createAccount.isPending || updateAccount.isPending}
            existingAccountNames={(names.data?.content ?? [])
              .filter(a => a.id !== editingAccount?.id)
              .map(a => a.name)}
          />
        </DialogContent>
      </FormDialog>

      {/* Action Confirmation Dialog (Close/Reopen/Delete) */}
      {dialogContent && (
        <ConfirmationDialog
          onCloseAutoFocus={restoreDialogFocus}
          open={!!actionAccount && !!actionType}
          onOpenChange={open => {
            if (!open) {
              handleCloseActionDialog();
            }
          }}
          onConfirm={actionError ? handleCloseActionDialog : handleConfirmAction}
          title={actionError ? t('dialogs.actionFailed') : dialogContent.title}
          description={actionError || dialogContent.description}
          reversible={!actionError && actionType === 'delete'}
          hideConfirm={Boolean(actionError)}
          confirmText={dialogContent.confirmText}
          variant={actionError ? 'warning' : dialogContent.variant}
          loading={dialogContent.loading}
        >
          {!actionError && (actionType === 'delete' || actionType === 'permanent-delete') && (
            <AccountPurgeOption
              checked={actionType === 'permanent-delete'}
              disabled={dialogContent.loading}
              onChange={permanent => setActionType(permanent ? 'permanent-delete' : 'delete')}
            />
          )}
        </ConfirmationDialog>
      )}

      {/* Account Detail Modal */}
      {detailAccountId !== null && (
        <AccountDetailModal
          accountId={detailAccountId}
          onDelete={account => confirmAccountAction(account, 'delete')}
          bankStatus={linked.get(detailAccountId)?.status}
          onClose={() => {
            setDetailAccountId(null);
            if (highlightId) {
              const newParams = new URLSearchParams(searchParams);
              newParams.delete('highlight');
              setSearchParams(newParams, { replace: true });
            }
          }}
        />
      )}
    </BulkSelection>
  );
}
