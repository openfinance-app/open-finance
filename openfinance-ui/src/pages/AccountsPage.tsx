import { ActiveFilterRow } from '@/components/ui/FilterChip';
import { AccountScope } from '@/components/accounts/AccountScope';
import { getAccountFilterCounts, selectedRecordId } from '@/utils/filter-utils';
import { FilterToggle } from '@/components/ui/FilterToggle';
import { apiErrorMessage } from '@/utils/api-error';
import { decimalValue, exactSum } from '@/utils/exact-decimal';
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
import React, { useState, useMemo, useEffect } from 'react';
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
import { accountBalanceTotal } from '@/utils/account-summary';
import { useAuthContext } from '@/context/AuthContext';
import {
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

export default function AccountsPage() {
  const { t } = useTranslation('accounts');
  const addAccountButton = React.useRef<HTMLButtonElement>(null);
  const dialogOpener = React.useRef<number | HTMLElement | null>(null);
  const { displayMode } = useCurrencyDisplay();
  const { baseCurrency } = useAuthContext();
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

  const { data: accountsPage, isLoading: isSearchLoading, error } = useAccountsSearch(filters);
  // Fetch all accounts (unfiltered) for global totals in the summary card
  const { data: allAccountsPage } = useAccountsSearch(
    {
      page: 0,
      size: FETCH_ALL_PAGE_SIZE,
      sort: 'name,asc',
    },
    true
  );
  // Fetch all filtered accounts for correct totals
  const { data: allFilteredAccountsPage, isLoading: isFilteredLoading } = useAccountsSearch(
    {
      ...filters,
      page: 0,
      size: FETCH_ALL_PAGE_SIZE,
    },
    true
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

  const accounts = accountsPage?.content || [];
  const allAccounts = allAccountsPage?.content || [];
  const allFilteredAccounts = allFilteredAccountsPage?.content || [];

  const isLoading = isSearchLoading || isFilteredLoading;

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
      console.error(`Failed to ${actionType} account:`, error);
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

  // Calculate total balances grouped by currency — all accounts (global) and current filtered page
  // NOTE: These useMemo hooks MUST be declared before any early return to satisfy React's Rules of Hooks

  /**
   * Per-currency summary: native total + converted (base-currency) total.
   * Used so ConvertedAmount can show base vs native according to user display preference.
   */
  const allTotalsByCurrency = useMemo(
    () =>
      allAccounts.reduce(
        (acc, account) => {
          const currency = account.currency;
          if (!acc[currency]) {
            acc[currency] = {
              nativeTotal: '0',
              baseCurrencyTotal: '0',
              baseCurrency: account.baseCurrency,
              hasConversion: true,
            };
          }
          acc[currency].nativeTotal = exactSum([
            acc[currency].nativeTotal,
            decimalValue(account, 'balance') ?? 0,
          ]);
          if (account.isConverted && account.balanceInBaseCurrency != null) {
            acc[currency].baseCurrencyTotal = exactSum([
              acc[currency].baseCurrencyTotal,
              decimalValue(account, 'balanceInBaseCurrency') ?? 0,
            ]);
            if (account.baseCurrency) acc[currency].baseCurrency = account.baseCurrency;
          } else {
            acc[currency].hasConversion = false;
          }
          return acc;
        },
        {} as Record<
          string,
          {
            nativeTotal: string;
            baseCurrencyTotal: string;
            baseCurrency?: string;
            hasConversion: boolean;
          }
        >
      ),
    [allAccounts]
  );

  /**
   * Filtered-page per-currency native totals (shown as secondary when filters are active).
   * Now calculated from allFilteredAccounts instead of just the current page.
   */
  const filteredTotalsByCurrency = useMemo(
    () =>
      allFilteredAccounts.reduce(
        (acc, account) => {
          const currency = account.currency;
          if (!acc[currency]) {
            acc[currency] = {
              nativeTotal: '0',
              baseCurrencyTotal: '0',
              baseCurrency: account.baseCurrency,
              hasConversion: true,
            };
          }
          acc[currency].nativeTotal = exactSum([
            acc[currency].nativeTotal,
            decimalValue(account, 'balance') ?? 0,
          ]);
          if (account.isConverted && account.balanceInBaseCurrency != null) {
            acc[currency].baseCurrencyTotal = exactSum([
              acc[currency].baseCurrencyTotal,
              decimalValue(account, 'balanceInBaseCurrency') ?? 0,
            ]);
            if (account.baseCurrency) acc[currency].baseCurrency = account.baseCurrency;
          } else {
            acc[currency].hasConversion = false;
          }
          return acc;
        },
        {} as Record<
          string,
          {
            nativeTotal: string;
            baseCurrencyTotal: string;
            baseCurrency?: string;
            hasConversion: boolean;
          }
        >
      ),
    [allFilteredAccounts]
  );

  const isFiltered = hasActiveFilters(filters);
  const totalBalance =
    allAccountsPage?.totalElements === allAccounts.length
      ? accountBalanceTotal(allAccounts, baseCurrency)
      : null;
  const filteredBalance =
    allFilteredAccountsPage?.totalElements === allFilteredAccounts.length
      ? accountBalanceTotal(allFilteredAccounts, baseCurrency)
      : null;

  // Early return for error states — placed AFTER all hooks to satisfy React's Rules of Hooks
  if (error) {
    return (
      <div className="xl:p-8">
        <PageHeader title={t('title')} />
        {isDecryptionError ? (
          <div className="mt-6 p-6 bg-error/10 border border-error/20 rounded-lg">
            <h3 className="text-lg font-semibold text-error mb-2">{t('decryptError.title')}</h3>
            <p className="text-text-secondary mb-4">{t('decryptError.description')}</p>
            <div className="flex gap-3">
              <Button
                variant="destructive"
                onClick={() => {
                  sessionStorage.clear();
                  localStorage.clear();
                  window.location.href = '/login';
                }}
              >
                {t('decryptError.logoutButton')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-6 p-4 bg-error/10 border border-error/20 rounded-lg text-error">
            {t('loadError')}
          </div>
        )}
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
      className="xl:p-8"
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
      {!isLoading && allAccounts && allAccounts.length > 0 && (
        <div className="mb-6 p-6 rounded-[var(--radius-card)] bg-surface border border-border shadow-plate">
          <h3 className="plate-label mb-4">{t('totalBalance')}</h3>
          <div className="flex flex-wrap gap-x-10 gap-y-3">
            <div className="min-w-0 border-r border-border pr-10">
              <div className="plate-label mb-1">
                {t('allAccountsTotal', { currency: baseCurrency })}
              </div>
              {totalBalance == null ? (
                <p className="text-sm text-text-secondary">{t('totalUnavailable')}</p>
              ) : (
                <ConvertedAmount
                  amount={totalBalance}
                  currency={baseCurrency}
                  className="text-2xl font-mono font-semibold text-text-primary"
                />
              )}
              {isFiltered && (
                <div className="mt-0.5 text-sm text-text-tertiary">
                  {t('filtered')}{' '}
                  {filteredBalance == null ? (
                    t('totalUnavailable')
                  ) : (
                    <ConvertedAmount amount={filteredBalance} currency={baseCurrency} inline />
                  )}
                </div>
              )}
            </div>
            {Object.entries(allTotalsByCurrency).map(([currency, totals]) => (
              <div key={currency}>
                <div className="flex items-center gap-1.5 mb-1">
                  <span className="plate-label">
                    {totals.hasConversion && displayMode === 'base'
                      ? `${currency} → ${totals.baseCurrency}`
                      : currency}
                  </span>
                </div>
                <div>
                  {/* Global total is always the primary figure */}
                  <ConvertedAmount
                    className="text-2xl font-mono font-semibold text-text-primary"
                    amount={decimalValue(totals, 'nativeTotal') ?? totals.nativeTotal}
                    currency={currency}
                    convertedAmount={totals.hasConversion ? totals.baseCurrencyTotal : undefined}
                    baseCurrency={totals.baseCurrency}
                    isConverted={totals.hasConversion}
                  />
                  {/* Show filtered subtotal as secondary when a filter is active */}
                  {isFiltered && filteredTotalsByCurrency[currency] && (
                    <div className="text-sm font-mono text-text-tertiary mt-0.5">
                      {t('filtered')}&nbsp;
                      <ConvertedAmount
                        className="text-sm font-mono text-text-tertiary"
                        amount={
                          decimalValue(filteredTotalsByCurrency[currency], 'nativeTotal') ??
                          filteredTotalsByCurrency[currency].nativeTotal
                        }
                        currency={currency}
                        convertedAmount={
                          filteredTotalsByCurrency[currency].hasConversion
                            ? filteredTotalsByCurrency[currency].baseCurrencyTotal
                            : undefined
                        }
                        baseCurrency={filteredTotalsByCurrency[currency].baseCurrency}
                        isConverted={filteredTotalsByCurrency[currency].hasConversion}
                        inline
                      />
                      {allFilteredAccountsPage && allAccounts && (
                        <span className="ml-1">
                          {t('filteredCount', {
                            filtered: allFilteredAccountsPage.totalElements,
                            total: allAccounts.length,
                          })}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Loading State */}
      {isLoading && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {[...Array(6)].map((_, i) => (
            <LoadingSkeleton key={i} className="h-48" />
          ))}
        </div>
      )}

      {/* Empty State */}
      {!isLoading && accounts && accounts.length === 0 && (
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
      {!isLoading && accounts && accounts.length > 0 && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
            {accounts.map((account, index) => (
              <AccountCard
                key={account.id}
                className="stagger-item lg:row-span-2 lg:grid-rows-subgrid lg:gap-y-0"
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
          <AccountForm
            serverError={saveError}
            account={editingAccount || undefined}
            onSubmit={handleFormSubmit}
            onCancel={handleFormCancel}
            isLoading={createAccount.isPending || updateAccount.isPending}
            existingAccountNames={allAccounts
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
