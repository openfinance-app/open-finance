import { DetailTabs } from '@/components/ui/DetailTabs';
import { LinkedText } from '@/components/ui/LinkedText';
import { useAnimatedClose } from '@/hooks/useAnimatedClose';
import { useViewState } from '@/hooks/useViewState';
import { useDateFormatter } from '@/hooks/useDateFormatter';
/**
 * TransactionDetailModal Component
 *
 * Modal displaying detailed information for a single transaction with
 * tabbed sections:
 * - Overview: all transaction fields, tags, notes
 * - Splits: split lines (shown only when hasSplits is true)
 * - Attachments: file attachments for the transaction
 *
 * Follows the same hand-rolled overlay pattern as AssetDetailModal /
 * AccountDetailModal.
 */
import { useLayoutEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { ArrowUpRight, ArrowDownLeft, ArrowRightLeft, Paperclip, Scissors } from 'lucide-react';
import { DetailPanel, detailTitleClass, DetailFooter } from '@/components/ui/DetailPanel';
import { Badge } from '@/components/ui/Badge';
import { BankSyncBadge } from '@/components/transactions/BankSyncBadge';
import { AIEditReview } from '@/components/transactions/AIEditReview';
import { ConfirmBankSync } from '@/components/bank/ConfirmBankSync';
import { AttachmentList, AttachmentUpload } from '@/components/attachments';
import { AttachmentEntityType } from '@/types/attachment';
import { TransactionAmount } from '@/components/transactions/TransactionAmount';
import { LinkedOperationDetails } from '@/components/transactions/LinkedOperationDetails';
import { transactionCategoryLabel, type CategoryPathNode } from '@/utils/category-path';
import { linkedOperationSummary } from '@/utils/linked-operation';
import { SplitDetail } from './SplitDetail';
import { SplitPaymentLink } from './SplitPaymentLink';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { cn } from '@/lib/utils';
import type { PendingTransactionEdit, Transaction } from '@/types/transaction';

// ─── Props ────────────────────────────────────────────────────────────────────

interface TransactionDetailModalProps {
  transaction: Transaction;
  categories?: CategoryPathNode[];
  pendingEdit?: PendingTransactionEdit;
  onClose: () => void;
  onEdit?: (transaction: Transaction) => void;
  onDelete?: (transaction: Transaction) => void;
  onViewLinkedTransaction?: (transactionId: number) => void;
  fromSplitLink?: boolean;
}

// ─── Tab type ─────────────────────────────────────────────────────────────────

type Tab = 'overview' | 'splits' | 'attachments';

// ─── Helpers ─────────────────────────────────────────────────────────────────

const TYPE_CONFIG = {
  INCOME: {
    label: 'Income',
    icon: <ArrowDownLeft className="h-5 w-5" />,
    color: 'text-success',
    bg: 'bg-success/10',
    sign: '+',
  },
  EXPENSE: {
    label: 'Expense',
    icon: <ArrowUpRight className="h-5 w-5" />,
    color: 'text-error',
    bg: 'bg-error/10',
    sign: '-',
  },
  TRANSFER: {
    label: 'Transfer',
    icon: <ArrowRightLeft className="h-5 w-5" />,
    color: 'text-primary',
    bg: 'bg-primary/10',
    sign: '',
  },
} as const;

// ─── Component ────────────────────────────────────────────────────────────────

export function TransactionDetailModal({
  transaction,
  categories = [],
  pendingEdit,
  onClose: onClosed,
  onEdit,
  onDelete,
  onViewLinkedTransaction,
  fromSplitLink = false,
}: TransactionDetailModalProps) {
  const { onClose, closing, onAnimationEnd } = useAnimatedClose(onClosed);
  const [selectedTab, setActiveTab] = useViewState<Tab>(
    `transaction:${transaction.id}:tab`,
    'overview'
  );
  const activeTab = selectedTab === 'splits' && !transaction.hasSplits ? 'overview' : selectedTab;
  const navigate = useNavigate();
  const { format: formatCurrency } = useFormatCurrency();
  const { date: formatDate } = useDateFormatter();
  const { t } = useTranslation('transactions');

  // Follow each link to the relevant tab, even after a previous visit to Attachments.
  const linkedTab = fromSplitLink ? (transaction.hasSplits ? 'splits' : 'overview') : undefined;
  useLayoutEffect(() => {
    if (linkedTab) setActiveTab(linkedTab);
  }, [linkedTab, setActiveTab]);

  const handleAccountClick = () => {
    if (!transaction.accountId) return;
    navigate(`/accounts?highlight=${transaction.accountId}`);
  };

  const typeConfig = TYPE_CONFIG[transaction.type];
  const categoryName = transactionCategoryLabel(categories, transaction);

  // Resolve tags to an array regardless of server format
  const tags: string[] = Array.isArray(transaction.tags)
    ? transaction.tags
    : typeof transaction.tags === 'string'
      ? (transaction.tags as string)
          .split(',')
          .map((t: string) => t.trim())
          .filter(Boolean)
      : [];

  const tabs = [
    { key: 'overview', label: t('detail.tabs.overview') },
    ...(transaction.hasSplits ? [{ key: 'splits' as Tab, label: t('detail.tabs.splits') }] : []),
    {
      key: 'attachments',
      label: t('detail.tabs.attachments'),
      icon: <Paperclip aria-hidden="true" className="hidden min-[480px]:block size-3.5" />,
    },
  ] as const;

  return (
    <DetailPanel
      label={transaction.description || transaction.payee || t('detail.title')}
      closing={closing}
      onAnimationEnd={onAnimationEnd}
      onClose={onClose}
      className="max-w-2xl"
      header={
        <div className="flex min-w-0 items-center gap-3">
          <div
            className={cn(
              'hidden min-[480px]:flex h-10 w-10 items-center justify-center rounded-xl shrink-0',
              typeConfig.bg,
              typeConfig.color
            )}
          >
            {typeConfig.icon}
          </div>
          <div className="min-w-0">
            <h2 className={detailTitleClass}>
              <LinkedText
                text={transaction.description || transaction.payee || t('detail.title')}
              />
            </h2>
            <p className="line-clamp-2 break-words text-sm text-muted-foreground">
              {t('form.types.' + transaction.type)}
              {transaction.payee && ` · ${transaction.payee}`}
              {' · '}
              <time dateTime={transaction.date} className="inline-block max-w-full">
                {formatDate(transaction.date)}
              </time>
            </p>
          </div>
        </div>
      }
    >
      {/* ── Content ── */}
      <DetailTabs
        viewKey={`transaction:${transaction.id}`}
        label={t('detail.title')}
        autoFocusTab={linkedTab}
        tabs={tabs}
        activeTab={activeTab}
        onChange={setActiveTab}
      >
        {/* Amount hero */}
        <div className="mb-6 p-4 bg-background border border-border rounded-lg flex flex-wrap gap-2 items-center justify-between">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p className="text-sm text-muted-foreground mb-1">{t('detail.amountLabel')}</p>
            <p
              className={cn('text-2xl min-[480px]:text-3xl font-bold font-mono', typeConfig.color)}
            >
              {typeConfig.sign}
              <TransactionAmount transaction={transaction} />
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap justify-end">
            {transaction.bankReviewPending && <BankSyncBadge />}
            {transaction.isReconciled && (
              <Badge variant="success">{t('detail.badges.reconciled')}</Badge>
            )}
            <SplitPaymentLink
              transactionId={transaction.splitParentId}
              onView={onViewLinkedTransaction}
            />
            {transaction.hasSplits && (
              <Badge variant="info" className="inline-flex items-center gap-1">
                <Scissors className="h-3 w-3" />
                {t('detail.badges.split')}
              </Badge>
            )}
          </div>
        </div>

        {pendingEdit && (
          <div className="mb-5">
            <AIEditReview key={pendingEdit.id} edit={pendingEdit} currency={transaction.currency} />
          </div>
        )}
        {transaction.bankReviewPending && (
          <div className="mb-5 flex flex-wrap items-center gap-3">
            <p className="flex-[1_1_15rem] text-sm text-text-secondary">{t('bankReview.hint')}</p>
            <ConfirmBankSync ids={[transaction.id]} onConfirmed={onClosed} />
          </div>
        )}

        {/* ── Overview Tab ── */}
        {activeTab === 'overview' && (
          <div className="space-y-6">
            {/* Core fields */}
            <div className="bg-background border border-border rounded-lg p-6">
              <h3 className="text-base font-semibold text-foreground mb-4">
                {t('detail.sections.details')}
              </h3>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                    {t('detail.fields.date')}
                  </dt>
                  <dd className="text-sm font-medium text-foreground">
                    {formatDate(transaction.date)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                    {t('detail.fields.type')}
                  </dt>
                  <dd className="text-sm font-medium text-foreground">
                    {t('form.types.' + transaction.type)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                    {t('detail.fields.account')}
                  </dt>
                  <dd className="text-sm font-medium text-foreground">
                    <button
                      type="button"
                      onClick={handleAccountClick}
                      className="text-link"
                      aria-label={t('detail.aria.viewAccount')}
                    >
                      {transaction.account?.name ||
                        transaction.accountName ||
                        t('detail.aria.viewAccount')}
                    </button>
                  </dd>
                </div>
                {(transaction.type === 'TRANSFER' || transaction.transferId) &&
                  (transaction.toAccount?.name || transaction.toAccountName) && (
                    <div>
                      <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                        {t(
                          transaction.type === 'INCOME'
                            ? 'detail.fields.fromAccount'
                            : 'detail.fields.toAccount'
                        )}
                      </dt>
                      <dd className="text-sm font-medium text-foreground">
                        {transaction.toAccount?.name || transaction.toAccountName}
                      </dd>
                    </div>
                  )}
                {transaction.payee && (
                  <div>
                    <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                      {t('detail.fields.payee')}
                    </dt>
                    <dd className="text-sm font-medium text-foreground">{transaction.payee}</dd>
                  </div>
                )}
                {transaction.description && (
                  <div className="sm:col-span-2">
                    <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                      {t('detail.fields.description')}
                    </dt>
                    <dd className="text-sm font-medium text-foreground">
                      <LinkedText text={transaction.description} />
                    </dd>
                  </div>
                )}
                {categoryName && (
                  <div>
                    <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                      {t('detail.fields.category')}
                    </dt>
                    <dd className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">
                      {transaction.category?.icon && (
                        <span className="mr-1">{transaction.category.icon}</span>
                      )}
                      {categoryName}
                    </dd>
                  </div>
                )}
                {transaction.paymentMethod && (
                  <div>
                    <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                      {t('detail.fields.paymentMethod')}
                    </dt>
                    <dd className="text-sm font-medium text-foreground">
                      {t('form.paymentMethods.' + transaction.paymentMethod, {
                        defaultValue: transaction.paymentMethod,
                      })}
                    </dd>
                  </div>
                )}
                {transaction.currency && (
                  <div>
                    <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                      {t('detail.fields.currency')}
                    </dt>
                    <dd className="text-sm font-medium text-foreground">
                      {transaction.currency}
                      {transaction.isConverted && transaction.exchangeRate && (
                        <span className="ml-2 text-xs text-muted-foreground">
                          (1 {transaction.currency} ={' '}
                          {formatCurrency(
                            transaction.exchangeRate,
                            transaction.baseCurrency ?? transaction.currency
                          )}
                          )
                        </span>
                      )}
                    </dd>
                  </div>
                )}
                {linkedOperationSummary(transaction) && (
                  <LinkedOperationDetails transaction={transaction} />
                )}
              </dl>
            </div>

            {/* Notes */}
            {transaction.notes && (
              <div className="bg-background border border-border rounded-lg p-6">
                <h3 className="text-base font-semibold text-foreground mb-3">
                  {t('detail.sections.notes')}
                </h3>
                <p className="text-sm text-foreground whitespace-pre-wrap">
                  <LinkedText text={transaction.notes} />
                </p>
              </div>
            )}

            {/* Tags */}
            {tags.length > 0 && (
              <div className="bg-background border border-border rounded-lg p-6">
                <h3 className="text-base font-semibold text-foreground mb-3">
                  {t('detail.sections.tags')}
                </h3>
                <div className="flex flex-wrap gap-2">
                  {tags.map((tag, i) => (
                    <Badge key={i} variant="info">
                      {tag}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── Splits Tab ── */}
        {activeTab === 'splits' && transaction.hasSplits && (
          <div className="bg-background border border-border rounded-lg p-4 min-[480px]:p-6">
            <h3 className="text-base font-semibold text-foreground mb-4">
              {t('detail.sections.splitLines')}
            </h3>
            {transaction.splits && transaction.splits.length > 0 ? (
              <SplitDetail
                splits={transaction.splits}
                categories={categories}
                currency={transaction.currency}
                transaction={transaction}
                onViewTransfer={onViewLinkedTransaction}
              />
            ) : (
              <p className="text-sm text-muted-foreground">{t('splitDetail.noSplitDetails')}</p>
            )}
          </div>
        )}

        {/* ── Attachments Tab ── */}
        {activeTab === 'attachments' && (
          <div className="space-y-4">
            <AttachmentList
              entityType={AttachmentEntityType.TRANSACTION}
              entityId={transaction.id}
            />
            <AttachmentUpload
              entityType={AttachmentEntityType.TRANSACTION}
              entityId={transaction.id}
            />
          </div>
        )}
      </DetailTabs>
      <DetailFooter
        onClose={onClose}
        onEdit={
          onEdit
            ? () => {
                onClose();
                onEdit(transaction);
              }
            : undefined
        }
        onDelete={
          onDelete
            ? () => {
                onClosed();
                onDelete(transaction);
              }
            : undefined
        }
      />
    </DetailPanel>
  );
}
