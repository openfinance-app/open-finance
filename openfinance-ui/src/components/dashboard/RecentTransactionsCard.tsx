import { LinkedText } from '@/components/ui/LinkedText';
import { useToday } from '@/hooks/useReportingCalendar';
import { ArrowRight, ArrowUpRight, ArrowDownRight, Calendar, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { ROUTES } from '@/constants/routes';
import type { Transaction } from '../../types/transaction';
import type { Payee } from '../../types/payee';
import { formatDate } from '../../utils/date';
import { Badge } from '@/components/ui/Badge';
import { AIEditBadge } from '@/components/transactions/AIEditBadge';
import { BankSyncBadge } from '@/components/transactions/BankSyncBadge';
import { TransactionAmount } from '@/components/transactions/TransactionAmount';
import { useActivePayees } from '@/hooks/usePayees';
import { useCategories } from '@/hooks/useCategories';
import { transactionCategoryLabel } from '@/utils/category-path';
import { buildTransactionsLink } from '@/utils/navigation';
import { useUserSettings } from '@/hooks/useUserSettings';
import PeriodLabel from '@/components/dashboard/PeriodLabel';
import type { DateRange } from '@/utils/dashboard-period';

interface RecentTransactionsCardProps {
  transactions: Transaction[];
  /** Compact label for the selected period, e.g. "last 30d" or "31d". */
  periodLabel?: string;
  periodRange?: DateRange;
  /** Whether transactions are being loaded */
  isLoading?: boolean;
}

// Check if transaction date is in the future
const isFutureDate = (dateString: string, today: string): boolean => dateString > today;

/**
 * MiniPayeeAvatar — compact payee logo or initial avatar for the dashboard row.
 */
function MiniPayeeAvatar({ payee, type }: { payee: Payee | undefined; type: Transaction['type'] }) {
  const isIncome = type === 'INCOME';
  const isExpense = type === 'EXPENSE';
  const bgColor = isIncome
    ? 'bg-green-500/15 text-success border-green-500/20'
    : isExpense
      ? 'bg-red-500/15 text-error border-red-500/20'
      : 'bg-primary/15 text-primary border-primary/20';
  const TypeIcon = isIncome ? ArrowUpRight : ArrowDownRight;

  if (payee?.logo) {
    return (
      <span className="relative block h-8 w-8 shrink-0">
        <img
          src={payee.logo}
          alt={payee.name}
          className="h-8 w-8 rounded-full object-contain bg-surface p-0.5 border border-border"
          onError={e => {
            (e.currentTarget as HTMLImageElement).classList.add('hidden');
            const fallback = (e.currentTarget as HTMLImageElement)
              .nextElementSibling as HTMLElement | null;
            if (fallback) fallback.classList.remove('hidden');
          }}
        />
        {/* Fallback initial */}
        <span
          className={`hidden absolute inset-0 h-8 w-8 items-center justify-center rounded-full border text-xs font-semibold ${bgColor}`}
          aria-hidden="true"
        >
          {payee.name.charAt(0).toUpperCase()}
        </span>
      </span>
    );
  }

  if (payee) {
    return (
      <span
        className={`h-8 w-8 shrink-0 flex items-center justify-center rounded-full border text-xs font-semibold ${bgColor}`}
        title={payee.name}
        aria-label={payee.name}
      >
        {payee.name.charAt(0).toUpperCase()}
      </span>
    );
  }

  // No payee — show transaction type icon
  return (
    <span
      className={`h-8 w-8 shrink-0 flex items-center justify-center rounded-full border ${bgColor}`}
    >
      {type !== 'TRANSFER' ? (
        <TypeIcon className="h-4 w-4" />
      ) : (
        <ArrowUpRight className="h-4 w-4" />
      )}
    </span>
  );
}

/**
 * TransactionsCard - Shows transactions for the selected period
 *
 * Design:
 * - Avatar | Description + payee·category | Date | Amount
 * - Amount color-coded: green (income), red (expense)
 * - Link to full transaction list at bottom
 * - Period label shown in subheading
 */
export default function RecentTransactionsCard({
  transactions,
  periodLabel,
  periodRange,
  isLoading,
}: RecentTransactionsCardProps) {
  const today = useToday();
  const { t } = useTranslation('dashboard');
  const navigate = useNavigate();
  const { data: settings } = useUserSettings();
  const { data: categories = [] } = useCategories();
  // Fetch payees to resolve logos for avatars
  const { data: payees = [] } = useActivePayees();
  const payeesMap = new Map<string, Payee>(payees.map(p => [p.name, p]));

  if (isLoading) {
    return (
      <div className="bg-surface rounded-lg p-6 border border-border h-full flex flex-col">
        <h3 className="plate-label  mb-1">{t('transactions.title')}</h3>
        {periodLabel && (
          <p className="text-xs text-text-secondary mb-4">
            <PeriodLabel range={periodRange}>{periodLabel}</PeriodLabel>
          </p>
        )}
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="h-6 w-6 text-text-muted animate-spin" />
        </div>
      </div>
    );
  }

  if (transactions.length === 0) {
    return (
      <div className="bg-surface rounded-lg p-6 border border-border h-full flex flex-col">
        <h3 className="plate-label  mb-1">{t('transactions.title')}</h3>
        {periodLabel && (
          <p className="text-xs text-text-secondary mb-4">
            <PeriodLabel range={periodRange}>{periodLabel}</PeriodLabel>
          </p>
        )}
        <div className="text-center py-8">
          <ArrowUpRight className="h-12 w-12 text-text-muted mx-auto mb-3" />
          <p className="text-text-secondary text-sm">{t('transactions.empty.title')}</p>
          <p className="text-text-muted text-xs mt-1">
            {periodLabel
              ? t('transactions.empty.period', { period: periodLabel })
              : t('transactions.empty.first')}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-surface rounded-lg p-6 border border-border h-full flex flex-col">
      <div className="flex flex-wrap gap-1 items-start justify-between mb-4">
        <div>
          <h3 className="plate-label  leading-tight">{t('transactions.title')}</h3>
          {periodLabel && (
            <p className="text-xs text-text-secondary mt-0.5">
              <PeriodLabel range={periodRange}>{periodLabel}</PeriodLabel>
            </p>
          )}
        </div>
        <Link
          to={ROUTES.TRANSACTIONS}
          className="text-link mt-1 inline-flex shrink-0 items-center gap-1 text-xs font-medium"
        >
          {t('transactions.viewAll')} <ArrowRight className="size-3.5" aria-hidden="true" />
        </Link>
      </div>

      <div className="space-y-1 flex-1 overflow-y-auto min-h-0 pr-2 scrollbar-thin @max-[25rem]:-mx-3">
        {transactions.map(transaction => {
          const isIncome = transaction.type === 'INCOME';
          const isExpense = transaction.type === 'EXPENSE';
          const amountColor = isIncome
            ? 'text-success'
            : isExpense
              ? 'text-error'
              : 'text-text-primary';

          const payeeObj = transaction.payee ? payeesMap.get(transaction.payee) : undefined;
          const title = transaction.description || transaction.payee || t('common:noDescription');
          const showPayee =
            transaction.payee &&
            transaction.payee.trim().toLocaleLowerCase() !== title.trim().toLocaleLowerCase();

          // Keep the leaf on the compact row and the full path in its tooltip.
          const categoryPath = transactionCategoryLabel(categories, transaction);
          const categoryName =
            categoryPath &&
            (transaction.category?.name ||
              transaction.categoryName ||
              categories.find(c => c.id === transaction.categoryId)?.name);
          const categoryColor = transaction.category?.color || transaction.categoryColor;
          const categoryIcon = transaction.category?.icon || transaction.categoryIcon;

          return (
            <div
              key={transaction.id}
              onClick={() => navigate(buildTransactionsLink({ recordId: transaction.id }))}
              className="flex flex-wrap cursor-pointer items-center gap-x-2.5 @max-[25rem]:gap-x-1.5 gap-y-1 py-2 px-3 rounded-lg hover:bg-surface-elevated transition-colors"
            >
              {/* Payee avatar / type icon */}
              <button
                type="button"
                aria-label={t('transactions.viewTransaction')}
                className="shrink-0 cursor-pointer rounded-full focus-visible:outline-2 focus-visible:outline-primary"
              >
                <MiniPayeeAvatar payee={payeeObj} type={transaction.type} />
              </button>

              {/* Description + payee · category sub-line */}
              <div className="flex-[1_1_6rem] min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <div className="flex min-w-0 items-center">
                    <span className="truncate text-sm text-text-primary">
                      <LinkedText text={title} />
                    </span>
                    {transaction.aiReviewPending && <AIEditBadge />}
                  </div>
                  {transaction.bankReviewPending && <BankSyncBadge />}
                  {isFutureDate(transaction.date, today) && (
                    <Badge
                      variant="warning"
                      className="shrink-0 flex items-center gap-1"
                      title={t('transactions.future.title', { date: transaction.date })}
                    >
                      <Calendar className="h-3 w-3" />
                      <span className="text-xs">{t('transactions.future.badge')}</span>
                    </Badge>
                  )}
                </div>
                {/* Sub-line: payee · category  */}
                <div className="flex items-center gap-1 mt-0.5 empty:hidden">
                  {showPayee && (
                    <span
                      className="text-xs text-text-secondary font-medium truncate shrink-0 max-w-[45%] only:max-w-full"
                      title={transaction.payee}
                    >
                      {transaction.payee}
                    </span>
                  )}
                  {showPayee && categoryName && (
                    <span className="text-text-muted text-xs" aria-hidden="true">
                      ·
                    </span>
                  )}
                  {categoryName && (
                    <span className="inline-flex min-w-0 items-center gap-1 text-xs text-text-secondary">
                      {categoryIcon ? (
                        <span className="shrink-0 text-sm leading-none" aria-hidden="true">
                          {categoryIcon}
                        </span>
                      ) : (
                        <span
                          className="inline-block h-1.5 w-1.5 rounded-full shrink-0"
                          style={{
                            backgroundColor: categoryColor || 'var(--color-primary, #6366f1)',
                          }}
                          aria-hidden="true"
                        />
                      )}
                      <span className="truncate" title={categoryPath}>
                        {categoryName}
                      </span>
                    </span>
                  )}
                </div>
              </div>

              {/* Date */}
              <div className="hidden shrink-0 text-right text-xs whitespace-nowrap text-text-muted sm:block">
                {formatDate(transaction.date, settings?.dateFormat)}
              </div>

              {/* Amount */}
              <div className="ms-auto flex max-w-full items-center gap-0.5">
                <span className={`text-sm font-semibold font-mono ${amountColor}`}>
                  {isExpense && '-'}
                  {isIncome && '+'}
                </span>
                <TransactionAmount
                  transaction={transaction}
                  inline
                  className={`text-sm font-semibold font-mono ${amountColor}`}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
