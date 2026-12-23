import { SectionTab } from '@/components/ui/SectionTab';
import { LinkedText } from '@/components/ui/LinkedText';
import { useAnimatedClose } from '@/hooks/useAnimatedClose';
import { useViewState } from '@/hooks/useViewState';
import { useViewScroll } from '@/hooks/useViewScroll';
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
import { useEffect, useLayoutEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import {
  X,
  ArrowUpRight,
  ArrowDownLeft,
  ArrowRightLeft,
  Paperclip,
  Scissors,
  Pencil,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { BankSyncBadge } from '@/components/transactions/BankSyncBadge';
import { ConfirmBankSync } from '@/components/bank/ConfirmBankSync';
import { AttachmentList, AttachmentUpload } from '@/components/attachments';
import { AttachmentEntityType } from '@/types/attachment';
import { TransactionAmount } from '@/components/transactions/TransactionAmount';
import { LinkedOperationDetails } from '@/components/transactions/LinkedOperationDetails';
import { linkedOperationSummary } from '@/utils/linked-operation';
import { SplitDetail } from './SplitDetail';
import { SplitPaymentLink } from './SplitPaymentLink';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { cn } from '@/lib/utils';
import type { Transaction } from '@/types/transaction';

// ─── Props ────────────────────────────────────────────────────────────────────

interface TransactionDetailModalProps {
  transaction: Transaction;
  onClose: () => void;
  onEdit?: (transaction: Transaction) => void;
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
  onClose: onClosed,
  onEdit,
  onViewLinkedTransaction,
  fromSplitLink = false,
}: TransactionDetailModalProps) {
  const { onClose, closing, onAnimationEnd } = useAnimatedClose(onClosed);
  const [activeTab, setActiveTab] = useViewState<Tab>(
    `transaction:${transaction.id}:tab`,
    'overview'
  );
  const navigate = useNavigate();
  const detailScrollRef = useViewScroll(`transaction:${transaction.id}:scroll`);
  const { format: formatCurrency } = useFormatCurrency();
  const { t: tc } = useTranslation('common');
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

  // Close on Escape
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  const typeConfig = TYPE_CONFIG[transaction.type];

  // Resolve tags to an array regardless of server format
  const tags: string[] = Array.isArray(transaction.tags)
    ? transaction.tags
    : typeof transaction.tags === 'string'
      ? (transaction.tags as string)
          .split(',')
          .map((t: string) => t.trim())
          .filter(Boolean)
      : [];

  const tabs: { key: Tab; label: string }[] = [
    { key: 'overview', label: t('detail.tabs.overview') },
    ...(transaction.hasSplits ? [{ key: 'splits' as Tab, label: t('detail.tabs.splits') }] : []),
    { key: 'attachments', label: t('detail.tabs.attachments') },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Backdrop */}
      <div
        data-state={closing ? 'closed' : 'open'}
        className="detail-overlay absolute inset-0 bg-background/80 backdrop-blur-sm"
        onClick={onClose}
      />

      {/* Modal panel */}
      <div
        ref={detailScrollRef}
        data-state={closing ? 'closed' : 'open'}
        onAnimationEnd={onAnimationEnd}
        role="dialog"
        aria-modal="true"
        aria-label={transaction.description || transaction.payee || t('detail.title')}
        className="detail-panel relative bg-surface border border-border-strong rounded-[var(--radius-card)] shadow-plate-lift max-w-2xl w-full max-h-[90vh] overflow-y-auto m-4"
      >
        {/* ── Header ── */}
        <div className="sticky top-0 z-10 bg-surface border-b border-border p-4 min-[480px]:px-6 flex items-center justify-between gap-3">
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
              <h2 className="break-words text-lg min-[480px]:text-xl font-bold text-foreground">
                <LinkedText
                  text={transaction.description || transaction.payee || t('detail.title')}
                />
              </h2>
              <p className="break-words text-sm text-muted-foreground">
                {t('form.types.' + transaction.type)}
                {transaction.payee && ` · ${transaction.payee}`}
                {' · '}
                <time dateTime={transaction.date} className="inline-block max-w-full">
                  {formatDate(transaction.date)}
                </time>
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {onEdit && (
              <Button
                variant="secondary"
                size="sm"
                aria-label={t('detail.edit')}
                onClick={() => {
                  onClose();
                  onEdit(transaction);
                }}
                className="w-11 shrink-0 px-0 sm:w-auto sm:px-3"
              >
                <Pencil className="h-4 w-4 sm:mr-1.5" />
                <span className="hidden sm:inline">{t('detail.edit')}</span>
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onClose}
              className="text-text-secondary hover:text-text-primary"
              aria-label={tc('aria.closeModal')}
            >
              <X className="size-5" />
            </Button>
          </div>
        </div>

        {/* ── Content ── */}
        <div className="p-4 min-[480px]:p-6">
          {/* Amount hero */}
          <div className="mb-6 p-4 bg-background border border-border rounded-lg flex flex-wrap gap-2 items-center justify-between">
            <div>
              <p className="text-sm text-muted-foreground mb-1">{t('detail.amountLabel')}</p>
              <p
                className={cn(
                  'text-2xl min-[480px]:text-3xl font-bold font-mono',
                  typeConfig.color
                )}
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

          {transaction.bankReviewPending && (
            <div className="mb-5 flex flex-wrap items-center gap-3">
              <p className="flex-[1_1_15rem] text-sm text-text-secondary">{t('bankReview.hint')}</p>
              <ConfirmBankSync ids={[transaction.id]} onConfirmed={onClosed} />
            </div>
          )}

          {/* Tabs */}
          <div className="border-b border-border mb-6">
            <div className="grid grid-flow-col auto-cols-fr min-[480px]:flex min-[480px]:flex-wrap min-[480px]:gap-x-4">
              {tabs.map(tab => (
                <SectionTab
                  key={tab.key}
                  className="min-w-0 px-1 text-xs min-[480px]:px-3 min-[480px]:text-sm"
                  selected={activeTab === tab.key}
                  autoFocus={tab.key === linkedTab}
                  onClick={() => setActiveTab(tab.key)}
                >
                  {tab.key === 'attachments' ? (
                    <span className="inline-flex items-center gap-1.5">
                      <Paperclip className="hidden min-[480px]:block size-3.5" />
                      {tab.label}
                    </span>
                  ) : (
                    tab.label
                  )}
                </SectionTab>
              ))}
            </div>
          </div>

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
                  {(transaction.category?.name || transaction.categoryName) && (
                    <div>
                      <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                        {t('detail.fields.category')}
                      </dt>
                      <dd className="text-sm font-medium text-foreground">
                        {transaction.category?.icon && (
                          <span className="mr-1">{transaction.category.icon}</span>
                        )}
                        {transaction.category?.name || transaction.categoryName}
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
        </div>
      </div>
    </div>
  );
}
