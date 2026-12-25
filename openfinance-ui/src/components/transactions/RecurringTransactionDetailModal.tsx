import { SectionTab } from '@/components/ui/SectionTab';
import { LinkedText } from '@/components/ui/LinkedText';
import { ExactDecimal, decimalValue } from '@/utils/exact-decimal';
import { useAnimatedClose } from '@/hooks/useAnimatedClose';
import { useDateFormatter } from '@/hooks/useDateFormatter';
/**
 * RecurringTransactionDetailModal Component
 *
 * Modal displaying detailed information for a recurring transaction with
 * tabbed sections:
 * - Overview: all fields (description, payee, category, frequency, schedule)
 * - Attachments: file attachments for the recurring transaction
 *
 * Follows the same hand-rolled overlay pattern as AssetDetailModal /
 * AccountDetailModal.
 */
import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowUpRight, ArrowDownLeft, ArrowRightLeft, Calendar, Paperclip } from 'lucide-react';
import { parseISO, formatDistanceToNow } from 'date-fns';
import { DetailPanel, DetailFooter, detailBodyClass } from '@/components/ui/DetailPanel';
import { Badge } from '@/components/ui/Badge';
import { AttachmentList, AttachmentUpload } from '@/components/attachments';
import { AttachmentEntityType } from '@/types/attachment';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { useAuthContext } from '@/context/AuthContext';
import { useLatestExchangeRate } from '@/hooks/useCurrency';
import { useLocale } from '@/context/LocaleContext';
import { cn } from '@/lib/utils';
import type { RecurringTransaction } from '@/types/recurringTransaction';

// ─── Props ────────────────────────────────────────────────────────────────────

interface RecurringTransactionDetailModalProps {
  recurringTransaction: RecurringTransaction;
  onClose: () => void;
  onEdit?: (recurringTransaction: RecurringTransaction) => void;
  onDelete?: (recurringTransaction: RecurringTransaction) => void;
}

// ─── Tab type ─────────────────────────────────────────────────────────────────

type Tab = 'overview' | 'attachments';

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

export function RecurringTransactionDetailModal({
  recurringTransaction,
  onClose: onClosed,
  onEdit,
  onDelete,
}: RecurringTransactionDetailModalProps) {
  const { onClose, closing, onAnimationEnd } = useAnimatedClose(onClosed);
  const { date: formatDate } = useDateFormatter();
  const { t: tr } = useTranslation('recurring');
  const [activeTab, setActiveTab] = useState<Tab>('overview');
  const { baseCurrency } = useAuthContext();
  const { dateFnsLocale } = useLocale();

  const isSameCurrency = recurringTransaction.currency === baseCurrency;
  const { data: exchangeRateData } = useLatestExchangeRate(
    recurringTransaction.currency,
    baseCurrency
  );
  const exchangeRate = isSameCurrency ? 1 : decimalValue(exchangeRateData, 'rate');
  const convertedAmount =
    exchangeRate != null
      ? new ExactDecimal(decimalValue(recurringTransaction, 'amount')!)
          .times(exchangeRate)
          .toFixed()
      : undefined;
  const isConverted = isSameCurrency || (exchangeRate != null && convertedAmount !== undefined);

  // Close on Escape
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  const typeConfig = TYPE_CONFIG[recurringTransaction.type];
  const statusText = (() => {
    if (recurringTransaction.isEnded) return tr('status.ended');
    if (!recurringTransaction.isActive) return tr('status.paused');
    if (recurringTransaction.isDue) return tr('status.dueNow');
    if (recurringTransaction.daysUntilNext <= 7 && recurringTransaction.daysUntilNext >= 0)
      return tr('status.dueSoon');
    return tr('status.active');
  })();

  const formatNextOccurrence = () => {
    try {
      const date = parseISO(recurringTransaction.nextOccurrence);
      return `${formatDate(recurringTransaction.nextOccurrence)} (${formatDistanceToNow(date, { addSuffix: true, locale: dateFnsLocale })})`;
    } catch {
      return recurringTransaction.nextOccurrence;
    }
  };

  const tabs: { key: Tab; label: string }[] = [
    { key: 'overview', label: tr('detail.tabs.overview') },
    { key: 'attachments', label: tr('detail.tabs.attachments') },
  ];

  return (
    <DetailPanel
      label={recurringTransaction.description || tr('detail.tabs.overview')}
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
            <h2 className="line-clamp-2 min-w-0 [overflow-wrap:anywhere] text-lg font-semibold text-foreground">
              <LinkedText text={recurringTransaction.description} />
            </h2>
            <p className="line-clamp-2 break-words text-sm text-muted-foreground">
              {tr('types.' + recurringTransaction.type)} ·{' '}
              {tr('filters.' + recurringTransaction.frequency.toLowerCase())}
              {recurringTransaction.payee && ` · ${recurringTransaction.payee}`}
            </p>
          </div>
        </div>
      }
    >
      {/* ── Content ── */}
      <div className={detailBodyClass}>
        {/* Amount hero */}
        <div className="mb-6 p-4 bg-background border border-border rounded-lg flex flex-wrap gap-2 items-center justify-between">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p className="text-sm text-muted-foreground mb-1">{tr('detail.amountLabel')}</p>
            <div
              className={cn('text-2xl min-[480px]:text-3xl font-bold font-mono', typeConfig.color)}
            >
              {typeConfig.sign}
              <ConvertedAmount
                amount={decimalValue(recurringTransaction, 'amount') ?? recurringTransaction.amount}
                currency={recurringTransaction.currency}
                baseCurrency={baseCurrency}
                convertedAmount={convertedAmount}
                exchangeRate={exchangeRate}
                isConverted={isConverted}
              />
            </div>
          </div>
          <div className="flex gap-2 flex-wrap justify-end">
            <Badge
              variant={
                recurringTransaction.isEnded
                  ? 'default'
                  : recurringTransaction.isActive
                    ? 'success'
                    : 'info'
              }
            >
              {statusText}
            </Badge>
          </div>
        </div>

        {/* Tabs */}
        <div className="border-b border-border mb-6">
          <div className="grid grid-flow-col auto-cols-fr min-[480px]:flex min-[480px]:flex-wrap min-[480px]:gap-x-4">
            {tabs.map(tab => (
              <SectionTab
                key={tab.key}
                className="min-w-0 px-1 text-xs min-[480px]:px-3 min-[480px]:text-sm"
                selected={activeTab === tab.key}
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
            {/* Schedule section */}
            <div className="bg-background border border-border rounded-lg p-6">
              <h3 className="text-base font-semibold text-foreground mb-4 flex items-center gap-2">
                <Calendar className="h-4 w-4 text-muted-foreground" />
                {tr('detail.sections.schedule')}
              </h3>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                    {tr('detail.fields.frequency')}
                  </dt>
                  <dd className="text-sm font-medium text-foreground">
                    {tr('filters.' + recurringTransaction.frequency.toLowerCase())}
                  </dd>
                </div>
                {!recurringTransaction.isEnded && (
                  <div>
                    <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                      {tr('detail.fields.nextOccurrence')}
                    </dt>
                    <dd className="text-sm font-medium text-foreground">
                      {formatNextOccurrence()}
                    </dd>
                  </div>
                )}
                {recurringTransaction.endDate && (
                  <div>
                    <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                      {recurringTransaction.isEnded
                        ? tr('detail.fields.endedOn')
                        : tr('detail.fields.endDate')}
                    </dt>
                    <dd className="text-sm font-medium text-foreground">
                      {formatDate(recurringTransaction.endDate)}
                    </dd>
                  </div>
                )}
                <div>
                  <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                    {tr('detail.fields.created')}
                  </dt>
                  <dd className="text-sm font-medium text-foreground">
                    {formatDate(recurringTransaction.createdAt)}
                  </dd>
                </div>
              </dl>
            </div>

            {/* Details section */}
            <div className="bg-background border border-border rounded-lg p-6">
              <h3 className="text-base font-semibold text-foreground mb-4">
                {tr('detail.sections.details')}
              </h3>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                    {tr('detail.fields.type')}
                  </dt>
                  <dd className="text-sm font-medium text-foreground">
                    {tr('types.' + recurringTransaction.type)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                    {tr('detail.fields.account')}
                  </dt>
                  <dd className="text-sm font-medium text-foreground">
                    {recurringTransaction.accountName}
                  </dd>
                </div>
                {recurringTransaction.type === 'TRANSFER' && recurringTransaction.toAccountName && (
                  <div>
                    <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                      {tr('detail.fields.toAccount')}
                    </dt>
                    <dd className="text-sm font-medium text-foreground">
                      {recurringTransaction.toAccountName}
                    </dd>
                  </div>
                )}
                {recurringTransaction.payee && (
                  <div>
                    <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                      {tr('detail.fields.payee')}
                    </dt>
                    <dd className="text-sm font-medium text-foreground">
                      {recurringTransaction.payee}
                    </dd>
                  </div>
                )}
                {recurringTransaction.categoryName && (
                  <div>
                    <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                      {tr('detail.fields.category')}
                    </dt>
                    <dd className="text-sm font-medium text-foreground">
                      {recurringTransaction.categoryIcon && (
                        <span className="mr-1">{recurringTransaction.categoryIcon}</span>
                      )}
                      {recurringTransaction.categoryName}
                    </dd>
                  </div>
                )}
                <div>
                  <dt className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                    {tr('detail.fields.currency')}
                  </dt>
                  <dd className="text-sm font-medium text-foreground">
                    {recurringTransaction.currency}
                  </dd>
                </div>
              </dl>
            </div>

            {/* Notes */}
            {recurringTransaction.notes && (
              <div className="bg-background border border-border rounded-lg p-6">
                <h3 className="text-base font-semibold text-foreground mb-3">
                  {tr('detail.sections.notes')}
                </h3>
                <p className="text-sm text-foreground whitespace-pre-wrap">
                  <LinkedText text={recurringTransaction.notes} />
                </p>
              </div>
            )}
          </div>
        )}

        {/* ── Attachments Tab ── */}
        {activeTab === 'attachments' && (
          <div className="space-y-4">
            <AttachmentList
              entityType={AttachmentEntityType.RECURRING_TRANSACTION}
              entityId={recurringTransaction.id}
            />
            <AttachmentUpload
              entityType={AttachmentEntityType.RECURRING_TRANSACTION}
              entityId={recurringTransaction.id}
            />
          </div>
        )}
      </div>
      <DetailFooter
        onClose={onClose}
        onEdit={
          onEdit
            ? () => {
                onClose();
                onEdit(recurringTransaction);
              }
            : undefined
        }
        onDelete={
          onDelete
            ? () => {
                onClosed();
                onDelete(recurringTransaction);
              }
            : undefined
        }
      />
    </DetailPanel>
  );
}
