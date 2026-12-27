import { activateRecord } from '@/utils/activate-record';
import { LinkedRecordTitle } from '@/components/RecordTitleButton';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { RecordActionsMenu } from '@/components/ui/RecordActionsMenu';
import { useToday } from '@/hooks/useReportingCalendar';
import { SelectionCheckbox } from '@/components/bulk/BulkSelection';
/**
 * TransactionList Component
 * Task 3.2.15: Create TransactionList component
 *
 * Displays transactions grouped by date with edit, clone and delete actions.
 * Shows payee logos/avatars and category info on each transaction card.
 * Shows visual connectors between linked transfer transactions.
 */
import React, { useEffect, useState } from 'react';
import { ROW_HIGHLIGHT_SCROLL_DELAY_MS } from '@/constants/timing';
import { useTranslation } from 'react-i18next';
import {
  Edit2,
  Copy,
  Trash2,
  ArrowUpRight,
  ArrowDownLeft,
  ArrowRightLeft,
  Calendar,
  Scissors,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Banknote,
  Landmark,
  Repeat,
  Globe,
  FileText,
  Wallet,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { AIEditBadge } from '@/components/transactions/AIEditBadge';
import { BankSyncBadge } from '@/components/transactions/BankSyncBadge';
import { AIEditReview } from '@/components/transactions/AIEditReview';
import { TransactionAmount } from '@/components/transactions/TransactionAmount';
import { LinkedOperationHint } from '@/components/transactions/LinkedOperationHint';
import { transactionCategoryLabel, type CategoryPathNode } from '@/utils/category-path';
import { groupByDate } from '@/utils/date';
import type { PendingTransactionEdit, Transaction } from '@/types/transaction';
import type { PaymentMethod } from '@/types/transaction';
import type { Payee } from '@/types/payee';
import type { Account } from '@/types/account';
import { useActivePayees } from '@/hooks/usePayees';
import { useAccounts } from '@/hooks/useAccounts';
import { useUserSettings } from '@/hooks/useUserSettings';
import { cn } from '@/lib/utils';
import { SplitDetail } from './SplitDetail';
import { SplitPaymentLink } from './SplitPaymentLink';

interface TransactionListProps {
  transactions: Transaction[];
  categories?: CategoryPathNode[];
  pendingEdits?: ReadonlyMap<number, PendingTransactionEdit>;
  showEdits?: boolean;
  onEdit: (transaction: Transaction) => void;
  onClone?: (transaction: Transaction) => void;
  onDelete: (transaction: Transaction) => void;
  highlightedId?: number | null;
  onViewDetail?: (transaction: Transaction) => void;
  onViewLinkedTransaction?: (transactionId: number) => void;
  /** Filter the list by the clicked category (in-page — updates filter state directly) */
  onFilterByCategory?: (categoryId: number) => void;
  /** Filter the list by the clicked account (in-page — updates filter state directly) */
  onFilterByAccount?: (accountId: number) => void;
  /** Controls date-group ordering: 'asc' = oldest first, 'desc' = newest first (default) */
  sortDirection?: 'asc' | 'desc';
}

// Icon for transaction type
const getTransactionIcon = (type: Transaction['type']) => {
  switch (type) {
    case 'INCOME':
      return <ArrowDownLeft className="h-4 w-4" />;
    case 'EXPENSE':
      return <ArrowUpRight className="h-4 w-4" />;
    case 'TRANSFER':
      return <ArrowRightLeft className="h-4 w-4" />;
  }
};

// Color classes for transaction type — machined indicator slots, rimmed
const getTransactionColor = (type: Transaction['type']) => {
  switch (type) {
    case 'INCOME':
      return 'text-success bg-success/10 border border-success/25';
    case 'EXPENSE':
      return 'text-error bg-error/10 border border-error/25';
    case 'TRANSFER':
      return 'text-primary bg-primary/10 border border-primary/30';
  }
};

// Icon for a payment method
const getPaymentMethodIcon = (method: PaymentMethod) => {
  switch (method) {
    case 'CASH':
      return <Banknote className="h-3.5 w-3.5" />;
    case 'CHEQUE':
      return <FileText className="h-3.5 w-3.5" />;
    case 'CREDIT_CARD':
    case 'DEBIT_CARD':
      return <CreditCard className="h-3.5 w-3.5" />;
    case 'BANK_TRANSFER':
    case 'DEPOSIT':
      return <Landmark className="h-3.5 w-3.5" />;
    case 'STANDING_ORDER':
    case 'DIRECT_DEBIT':
      return <Repeat className="h-3.5 w-3.5" />;
    case 'ONLINE':
      return <Globe className="h-3.5 w-3.5" />;
    default:
      return <Wallet className="h-3.5 w-3.5" />;
  }
};

// Check if transaction date is in the future
const isFutureDate = (dateString: string, today: string): boolean => dateString > today;

/**
 * PayeeAvatarWithFallback — shows logo first, then falls back to initial avatar.
 * Handles broken image URLs by rendering both and hiding the broken one via JS.
 */
function PayeeAvatarWithFallback({ payee }: { payee: Payee }) {
  const initial = payee.name.charAt(0).toUpperCase();

  if (!payee.logo) {
    return (
      <div
        className="h-10 w-10 flex shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary text-sm font-semibold border border-primary/20"
        title={payee.name}
        aria-label={payee.name}
      >
        {initial}
      </div>
    );
  }

  return (
    <div className="relative h-10 w-10 shrink-0">
      <img
        src={payee.logo}
        alt={payee.name}
        className="h-10 w-10 rounded-full object-contain bg-white p-0.5 border border-border"
        onError={e => {
          (e.currentTarget as HTMLImageElement).classList.add('hidden');
          const fallback = (e.currentTarget as HTMLImageElement)
            .nextElementSibling as HTMLElement | null;
          if (fallback) fallback.classList.remove('hidden');
        }}
      />
      {/* Fallback initial avatar — hidden by default, shown if logo fails */}
      <div
        className="hidden h-10 w-10 items-center justify-center rounded-full bg-primary/15 text-primary text-sm font-semibold border border-primary/20 absolute inset-0"
        aria-hidden="true"
      >
        {initial}
      </div>
    </div>
  );
}

/**
 * CategoryPill — renders a compact chip with a color-tinted background and the
 * category icon (or a colored dot) plus the category name. When `onClick` is
 * provided it renders as a button (the row's closest('button') guard keeps the
 * click from opening the detail view).
 */
function CategoryPill({
  name,
  color,
  icon,
  onClick,
  ariaLabel,
}: {
  name: string;
  color?: string;
  icon?: string;
  onClick?: () => void;
  ariaLabel?: string;
}) {
  const dotColor = color || 'var(--color-primary, #6366f1)';
  const pillClass =
    'inline-flex max-w-full items-center gap-1 rounded-xl px-2 py-0.5 text-left text-xs font-medium leading-snug [overflow-wrap:anywhere]';
  const style = {
    backgroundColor: `color-mix(in srgb, ${dotColor} 10%, transparent)`,
    color: `color-mix(in srgb, ${dotColor} 72%, var(--color-text-secondary))`,
  };
  const content = (
    <>
      {icon ? (
        <span className="text-sm leading-none" aria-hidden="true">
          {icon}
        </span>
      ) : (
        <span
          className="inline-block h-1.5 w-1.5 rounded-full shrink-0"
          style={{ backgroundColor: dotColor }}
          aria-hidden="true"
        />
      )}
      <span>{name}</span>
    </>
  );

  if (!onClick) {
    return (
      <span className={pillClass} style={style}>
        {content}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      className={cn(pillClass, 'min-h-6 hover:underline underline-offset-2')}
      style={style}
    >
      {content}
    </button>
  );
}

/**
 * PaymentMethodPill — small muted icon + label describing how the transaction
 * was paid.
 */
function PaymentMethodPill({ method, label }: { method: PaymentMethod; label: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-text-tertiary" title={label}>
      {getPaymentMethodIcon(method)}
      <span className="truncate max-w-32">{label}</span>
    </span>
  );
}

// Single transaction item component
function TransactionItem({
  transaction,
  categories,
  pendingEdit,
  showEdits,
  onEdit,
  onClone,
  onDelete,
  isTransferSource,
  isTransferDest,
  showConnector,
  isHighlighted,
  payeesMap,
  accountsMap,
  onViewDetail,
  onViewLinkedTransaction,
  onFilterByCategory,
  onFilterByAccount,
}: {
  transaction: Transaction;
  categories: CategoryPathNode[];
  pendingEdit?: PendingTransactionEdit;
  showEdits?: boolean;
  onEdit: (t: Transaction) => void;
  onClone?: (t: Transaction) => void;
  onDelete: (t: Transaction) => void;
  isTransferSource?: boolean;
  isTransferDest?: boolean;
  showConnector?: boolean;
  isHighlighted?: boolean;
  payeesMap: Map<string, Payee>;
  accountsMap: Map<number, Account>;
  onViewDetail?: (t: Transaction) => void;
  onViewLinkedTransaction?: (transactionId: number) => void;
  onFilterByCategory?: (categoryId: number) => void;
  onFilterByAccount?: (accountId: number) => void;
}) {
  const today = useToday();
  const { t } = useTranslation('common');
  const { t: tl } = useTranslation('transactions');

  useEffect(() => {
    if (isHighlighted) {
      const timer = setTimeout(() => {
        const element = document.getElementById(`transaction-${transaction.id}`);
        if (element) {
          element.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, ROW_HIGHLIGHT_SCROLL_DELAY_MS);
      return () => clearTimeout(timer);
    }
  }, [isHighlighted, transaction.id]);

  // REQ-SPL-4.2: collapsed by default; expand to show split lines
  const [splitsExpanded, setSplitsExpanded] = useState(false);

  // Resolve payee object from the map (keyed by name)
  const payeeObj = transaction.payee ? payeesMap.get(transaction.payee) : undefined;

  // Resolve the source account (for its institution logo)
  const accountObj = transaction.accountId ? accountsMap.get(transaction.accountId) : undefined;
  const accountName = transaction.account?.name || transaction.accountName || accountObj?.name;

  const categoryName = transactionCategoryLabel(categories, transaction);
  const categoryColor = transaction.category?.color || transaction.categoryColor;
  const categoryIcon = transaction.category?.icon || transaction.categoryIcon;

  // The title line already shows the payee when there is no description, so only
  // repeat it on the metadata line when a description occupies the title.
  const showPayeeInMeta = Boolean(
    transaction.payee &&
    transaction.description &&
    transaction.payee.trim().toLocaleLowerCase() !==
      transaction.description.trim().toLocaleLowerCase()
  );
  const paymentMethodLabel = transaction.paymentMethod
    ? tl('form.paymentMethods.' + transaction.paymentMethod, {
        defaultValue: transaction.paymentMethod,
      })
    : undefined;

  return (
    <div
      id={`transaction-${transaction.id}`}
      className={cn(
        'selection-item record-card grid grid-cols-[auto_minmax(0,1fr)] min-[480px]:grid-cols-[auto_minmax(0,1fr)_auto] sm:grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-3 p-4 bg-surface rounded-[10px] border border-border hover:bg-surface-elevated hover:border-border-strong transition-all duration-300 group relative',
        (transaction.bankReviewPending || pendingEdit) && 'bg-primary/5 border-primary/30',
        isHighlighted &&
          'ring-2 ring-primary ring-offset-2 ring-offset-background bg-primary/5 shadow-plate-lift scale-[1.02] z-30',
        onViewDetail && 'cursor-pointer'
      )}
      onClick={e => {
        if (onViewDetail) activateRecord(e, () => onViewDetail(transaction));
      }}
    >
      {/* Join the avatar dots across the row gap; mobile actions sit below the content. */}
      {showConnector && (
        <div className="absolute left-[2.25rem] top-0 h-[calc(100%-2rem)] w-0.5 bg-primary/30 -translate-y-[calc(50%+2rem)] sm:-translate-y-[calc(50%+0.25rem)]" />
      )}

      {/* Left avatar area: payee logo/initial (if payee known) OR type-icon circle */}
      <div className="relative shrink-0">
        {payeeObj ? (
          <>
            {/* Payee avatar */}
            <PayeeAvatarWithFallback payee={payeeObj} />
            {/* Transaction-type badge overlaid at bottom-right of avatar - only for TRANSFERS per user request */}
            {transaction.type === 'TRANSFER' && (
              <div
                className={cn(
                  'absolute -bottom-0.5 -right-0.5 flex h-[1.1rem] w-[1.1rem] items-center justify-center rounded-full border-2 border-background z-10',
                  getTransactionColor(transaction.type)
                )}
                title={transaction.type.charAt(0) + transaction.type.slice(1).toLowerCase()}
              >
                <span className="[&>svg]:h-2.5 [&>svg]:w-2.5">
                  {getTransactionIcon(transaction.type)}
                </span>
              </div>
            )}
          </>
        ) : (
          /* No payee — show the classic type-indicator slot */
          <div
            className={cn(
              'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg z-10',
              getTransactionColor(transaction.type)
            )}
          >
            {getTransactionIcon(transaction.type)}
          </div>
        )}

        {/* Transfer source / destination connector dots */}
        {(isTransferSource || isTransferDest) && (
          <div
            className={cn(
              'absolute left-1/2 -translate-x-1/2 w-3 h-3 rounded-full border-2 border-background z-20',
              isTransferSource ? 'bg-error -bottom-1.5' : 'bg-success -top-1.5'
            )}
            title={isTransferSource ? tl('list.aria.transferSource') : tl('list.aria.transferDest')}
          />
        )}
      </div>

      {/* Main content */}
      <div className="flex-1 min-w-0">
        {/* Primary line: description */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex min-w-0 items-center">
            <p className="font-medium text-text-primary truncate">
              <LinkedRecordTitle
                text={transaction.description || transaction.payee || t('noDescription')}
                onActivate={onViewDetail ? () => onViewDetail(transaction) : undefined}
              />
            </p>
            {pendingEdit && !showEdits && <AIEditBadge />}
          </div>
          {transaction.bankReviewPending && <BankSyncBadge />}
          {isFutureDate(transaction.date, today) && (
            <Badge
              variant="warning"
              className="shrink-0 flex items-center gap-1"
              title={tl('list.badges.future')}
            >
              <Calendar className="h-3 w-3" />
              <span className="text-xs">{tl('list.badges.future')}</span>
            </Badge>
          )}
          <SplitPaymentLink
            transactionId={transaction.splitParentId}
            onView={onViewLinkedTransaction}
          />
          {/* REQ-SPL-4.1: "Split" badge when transaction.hasSplits is true */}
          {transaction.hasSplits && (
            <HelpTooltip text={tl('list.badges.splitHint')}>
              <button
                type="button"
                onClick={() => setSplitsExpanded(prev => !prev)}
                aria-expanded={splitsExpanded}
                aria-label={t('aria.toggleSplitDetails')}
                className="inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-accent-blue/30 bg-accent-blue/10 px-2 py-1 text-xs font-medium whitespace-nowrap text-text-primary transition-colors select-none hover:bg-accent-blue/20"
              >
                <Scissors aria-hidden="true" className="size-3 text-accent-blue" />
                <span className="text-xs">{tl('list.badges.split')}</span>
                {splitsExpanded ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
              </button>
            </HelpTooltip>
          )}
        </div>

        {/* Secondary line: payee name • category pill • payment method (replaces account name) */}
        <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
          {showPayeeInMeta && (
            <span className="text-sm text-text-secondary font-medium truncate max-w-[min(100%,12rem)]">
              {transaction.payee}
            </span>
          )}
          {showPayeeInMeta && categoryName && (
            <span className="text-text-tertiary text-xs" aria-hidden="true">
              ·
            </span>
          )}
          {categoryName && (
            <CategoryPill
              name={categoryName}
              color={categoryColor}
              icon={categoryIcon}
              onClick={
                onFilterByCategory && transaction.categoryId
                  ? () => onFilterByCategory(transaction.categoryId!)
                  : undefined
              }
              ariaLabel={
                onFilterByCategory && transaction.categoryId
                  ? tl('list.aria.filterByCategory', { category: categoryName })
                  : undefined
              }
            />
          )}
          {/* For transfers show the destination account */}
          {transaction.type === 'TRANSFER' &&
            (transaction.toAccount?.name || transaction.toAccountName) && (
              <>
                {(showPayeeInMeta || categoryName) && (
                  <span className="text-text-tertiary text-xs" aria-hidden="true">
                    →
                  </span>
                )}
                <span className="text-xs text-text-secondary truncate">
                  {transaction.toAccount?.name || transaction.toAccountName}
                </span>
              </>
            )}
        </div>

        <LinkedOperationHint transaction={transaction} />

        {/* Tags */}
        {(() => {
          const rawTags: unknown = transaction.tags;
          const tags = Array.isArray(rawTags)
            ? rawTags
            : typeof rawTags === 'string'
              ? rawTags
                  .split(',')
                  .map((tag: string) => tag.trim())
                  .filter((tag: string) => tag.length > 0)
              : [];

          return tags.length > 0 ? (
            <div className="flex flex-wrap gap-1 mt-1.5">
              {tags.map((tag: string, index: number) => (
                <Badge key={index} variant="info" className="text-xs px-2 py-0.5">
                  {tag}
                </Badge>
              ))}
            </div>
          ) : null;
        })()}

        {/* REQ-SPL-4.3, REQ-SPL-4.4: inline split details (collapsed by default) */}
        {transaction.hasSplits && splitsExpanded && transaction.splits && (
          <SplitDetail
            splits={transaction.splits}
            categories={categories}
            currency={transaction.currency}
            transaction={transaction}
            onViewTransfer={onViewLinkedTransaction}
          />
        )}
      </div>

      {/* Amount + account name (secondary) */}
      <div className="col-start-2 min-w-0 min-[480px]:col-start-auto min-[480px]:text-right">
        <p
          className={cn(
            'font-mono font-semibold',
            transaction.type === 'INCOME' && 'text-success',
            transaction.type === 'EXPENSE' && 'text-error',
            transaction.type === 'TRANSFER' && 'text-text-primary'
          )}
        >
          {transaction.type === 'INCOME' && '+'}
          {transaction.type === 'EXPENSE' && '-'}
          {/* Reference REQ-9.1: Display transaction amount with base-currency conversion when available */}
          <TransactionAmount transaction={transaction} inline />
        </p>
        {/* Account (logo + name) shown below amount as tertiary info */}
        {accountName && (
          <div className="mt-0.5 flex items-center min-[480px]:justify-end gap-1 text-xs text-text-tertiary">
            {accountObj?.institution?.logo && (
              <img
                src={accountObj.institution.logo}
                alt=""
                aria-hidden="true"
                className="h-3.5 w-3.5 rounded-full object-contain shrink-0"
                onError={e => {
                  (e.currentTarget as HTMLImageElement).style.display = 'none';
                }}
              />
            )}
            {onFilterByAccount && transaction.accountId ? (
              <button
                type="button"
                onClick={() => onFilterByAccount(transaction.accountId!)}
                aria-label={tl('list.aria.filterByAccount', {
                  account: accountName,
                })}
                className="text-link min-h-6 max-w-32 truncate"
              >
                {accountName}
              </button>
            ) : (
              <span className="truncate max-w-32">{accountName}</span>
            )}
          </div>
        )}
        {/* Payment method shown under the account name */}
        {transaction.paymentMethod && paymentMethodLabel && (
          <div className="mt-0.5 flex min-[480px]:justify-end">
            <PaymentMethodPill method={transaction.paymentMethod} label={paymentMethodLabel} />
          </div>
        )}
      </div>

      {/* Action buttons */}
      <div className="selection-actions col-span-full sm:col-span-1 flex items-center justify-end gap-1 shrink-0">
        <SelectionCheckbox
          id={transaction.id}
          className={
            transaction.bankReviewPending || pendingEdit
              ? 'opacity-100! pointer-events-auto!'
              : undefined
          }
        />
        <RecordActionsMenu
          name={transaction.description || transaction.payee || t('noDescription')}
          actions={[
            {
              label:
                transaction.splitParentId != null
                  ? tl('splitDetail.editPayment')
                  : transaction.transferId
                    ? tl('list.aria.editTransfer')
                    : t('aria.editTransaction'),
              icon: Edit2,
              onSelect: () => onEdit(transaction),
            },
            onClone && {
              label:
                transaction.splitParentId != null
                  ? tl('splitDetail.clonePayment')
                  : transaction.transferId || transaction.type === 'TRANSFER'
                    ? tl('list.aria.cloneTransfer')
                    : tl('list.aria.cloneTransaction'),
              icon: Copy,
              onSelect: () => onClone(transaction),
            },
            {
              label: t('aria.deleteTransaction'),
              icon: Trash2,
              onSelect: () => onDelete(transaction),
              destructive: true,
            },
          ]}
        />
      </div>
      {pendingEdit && showEdits && (
        <AIEditReview key={pendingEdit.id} edit={pendingEdit} currency={transaction.currency} />
      )}
    </div>
  );
}

export function TransactionList({
  transactions,
  categories = [],
  pendingEdits,
  showEdits,
  onEdit,
  onClone,
  onDelete,
  highlightedId,
  onViewDetail,
  onViewLinkedTransaction,
  onFilterByCategory,
  onFilterByAccount,
  sortDirection = 'desc',
}: TransactionListProps) {
  const { t } = useTranslation('transactions');
  const { data: settings } = useUserSettings();
  // Fetch payees to resolve logos and display names from payee name strings
  const { data: payees = [] } = useActivePayees();

  // Build a name → Payee lookup map for O(1) access in each row
  const payeesMap = new Map<string, Payee>(payees.map(p => [p.name, p]));

  // Fetch all accounts (incl. closed) to resolve institution logos per row
  const { data: accounts = [] } = useAccounts('all');
  const accountsMap = new Map<number, Account>(accounts.map(a => [a.id, a]));

  // Group transactions by date
  const grouped = groupByDate(transactions, settings?.dateFormat);
  const sortedDates = Array.from(grouped.keys()).sort((a, b) => {
    // Display dates follow the user's locale and must never be parsed as dates.
    const order = grouped.get(a)![0].date.localeCompare(grouped.get(b)![0].date);
    return sortDirection === 'asc' ? order : -order;
  });

  if (transactions.length === 0) {
    return <div className="text-center py-12 text-text-secondary">{t('empty.noResults')}</div>;
  }

  return (
    <div className="space-y-6">
      {sortedDates.map(dateKey => {
        const dateTransactions = grouped.get(dateKey) || [];
        const renderedTransferIds = new Set<string>();

        return (
          <div key={dateKey}>
            {/* Date group header — engraved register date over a brass hairline */}
            <h3 className="plate-label mb-3 sticky top-0 bg-background/95 backdrop-blur-sm py-2 z-10 border-b border-border">
              {dateKey}
            </h3>

            <div className="space-y-2">
              {dateTransactions.map((transaction, index) => {
                // Handle transfer pairs
                if (transaction.transferId) {
                  if (renderedTransferIds.has(transaction.transferId)) {
                    return null; // already rendered as part of a pair
                  }

                  const pairTransaction = dateTransactions.find(
                    t => t.transferId === transaction.transferId && t.id !== transaction.id
                  );

                  if (pairTransaction) {
                    renderedTransferIds.add(transaction.transferId);
                    const sourceTx = transaction.type === 'EXPENSE' ? transaction : pairTransaction;
                    const destTx = transaction.type === 'INCOME' ? transaction : pairTransaction;

                    return (
                      <div
                        key={`transfer-${transaction.transferId}`}
                        className="relative stagger-item"
                        style={{ '--stagger-index': index } as React.CSSProperties}
                      >
                        <TransactionItem
                          transaction={sourceTx}
                          categories={categories}
                          pendingEdit={pendingEdits?.get(sourceTx.id)}
                          showEdits={showEdits}
                          onEdit={onEdit}
                          onClone={onClone}
                          onDelete={onDelete}
                          isTransferSource
                          isHighlighted={highlightedId === sourceTx.id}
                          payeesMap={payeesMap}
                          accountsMap={accountsMap}
                          onViewDetail={onViewDetail}
                          onViewLinkedTransaction={onViewLinkedTransaction}
                          onFilterByCategory={onFilterByCategory}
                          onFilterByAccount={onFilterByAccount}
                        />
                        <div className="mt-2">
                          <TransactionItem
                            transaction={destTx}
                            categories={categories}
                            pendingEdit={pendingEdits?.get(destTx.id)}
                            showEdits={showEdits}
                            onEdit={onEdit}
                            onClone={onClone}
                            onDelete={onDelete}
                            isTransferDest
                            showConnector
                            isHighlighted={highlightedId === destTx.id}
                            payeesMap={payeesMap}
                            accountsMap={accountsMap}
                            onViewDetail={onViewDetail}
                            onViewLinkedTransaction={onViewLinkedTransaction}
                            onFilterByCategory={onFilterByCategory}
                            onFilterByAccount={onFilterByAccount}
                          />
                        </div>
                      </div>
                    );
                  }
                }

                // Regular (non-transfer) transaction
                return (
                  <div
                    key={transaction.id}
                    className="stagger-item"
                    style={{ '--stagger-index': index } as React.CSSProperties}
                  >
                    <TransactionItem
                      transaction={transaction}
                      categories={categories}
                      pendingEdit={pendingEdits?.get(transaction.id)}
                      showEdits={showEdits}
                      onEdit={onEdit}
                      onClone={onClone}
                      onDelete={onDelete}
                      isHighlighted={highlightedId === transaction.id}
                      payeesMap={payeesMap}
                      accountsMap={accountsMap}
                      onViewDetail={onViewDetail}
                      onViewLinkedTransaction={onViewLinkedTransaction}
                      onFilterByCategory={onFilterByCategory}
                      onFilterByAccount={onFilterByAccount}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
