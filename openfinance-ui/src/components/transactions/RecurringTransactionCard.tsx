import { activateRecord } from '@/utils/activate-record';
import { LinkedRecordTitle } from '@/components/RecordTitleButton';
import { RecordActionsMenu } from '@/components/ui/RecordActionsMenu';
import { LinkedText } from '@/components/ui/LinkedText';
import { useToday } from '@/hooks/useReportingCalendar';
import { ExactDecimal, decimalValue } from '@/utils/exact-decimal';
import { SelectionCheckbox } from '@/components/bulk/BulkSelection';
import { useDateFormatter } from '@/hooks/useDateFormatter';
/**
 * RecurringTransactionCard Component
 * Task 12.2.10: Create RecurringTransactionCard component
 *
 * Displays individual recurring transaction with frequency, next occurrence, and pause/resume functionality
 */
import {
  Calendar,
  Pause,
  Play,
  Edit,
  Eye,
  Trash2,
  TrendingUp,
  TrendingDown,
  ArrowRightLeft,
} from 'lucide-react';
import { differenceInCalendarDays, parseISO } from 'date-fns';
import { useTranslation } from 'react-i18next';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { useAuthContext } from '@/context/AuthContext';
import { useLatestExchangeRate } from '@/hooks/useCurrency';
import { useLocale } from '@/context/LocaleContext';
import type { RecurringTransaction } from '@/types/recurringTransaction';

interface RecurringTransactionCardProps {
  recurringTransaction: RecurringTransaction;
  onEdit?: (recurringTransaction: RecurringTransaction) => void;
  onDelete?: (recurringTransaction: RecurringTransaction) => void;
  onPause?: (id: number) => void;
  onResume?: (id: number) => void;
  onViewDetail?: (recurringTransaction: RecurringTransaction) => void;
  isPausing?: boolean;
  isResuming?: boolean;
  pending?: boolean;
  error?: string | null;
}

export function RecurringTransactionCard({
  recurringTransaction,
  onEdit,
  onDelete,
  onPause,
  onResume,
  onViewDetail,
  isPausing = false,
  isResuming = false,
  pending,
  error,
}: RecurringTransactionCardProps) {
  const today = useToday();
  const { baseCurrency } = useAuthContext();
  const { t } = useTranslation('recurring');
  const { date: formatDate } = useDateFormatter();
  const { locale } = useLocale();

  const getStatusText = () => {
    if (recurringTransaction.isEnded) return t('status.ended');
    if (!recurringTransaction.isActive) return t('status.paused');
    if (recurringTransaction.isDue) return t('status.dueNow');
    if (recurringTransaction.daysUntilNext <= 7 && recurringTransaction.daysUntilNext >= 0)
      return t('status.dueSoon');
    return t('status.active');
  };

  // Fetch live exchange rate for currency → baseCurrency conversion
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

  const isTransfer = recurringTransaction.type === 'TRANSFER';
  const isIncome = recurringTransaction.type === 'INCOME';
  const isExpense = recurringTransaction.type === 'EXPENSE';

  const getTypeIcon = () => {
    if (isTransfer) return <ArrowRightLeft className="h-5 w-5" />;
    if (isIncome) return <TrendingUp className="h-5 w-5 text-success" />;
    return <TrendingDown className="h-5 w-5 text-error" />;
  };

  const getAmountColor = () => {
    if (isIncome) return 'text-success';
    if (isExpense) return 'text-error';
    return 'text-info';
  };

  const formatNextOccurrence = () => {
    try {
      const days = differenceInCalendarDays(
        parseISO(recurringTransaction.nextOccurrence),
        parseISO(today)
      );
      return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(days, 'day');
    } catch {
      return recurringTransaction.nextOccurrence;
    }
  };

  return (
    <Card className="selection-item record-card p-4 hover:shadow-md transition-shadow">
      <div
        className="flex flex-wrap items-start justify-between gap-4 cursor-pointer"
        onClick={e => {
          if (onViewDetail) activateRecord(e, () => onViewDetail(recurringTransaction));
        }}
      >
        {/* Left: Icon and Details */}
        <div className="flex items-start gap-3 flex-1 basis-48 min-w-0">
          <div className="mt-1 flex-shrink-0">{getTypeIcon()}</div>

          <div className="flex-1 min-w-0">
            {/* Description */}
            <h3 className="font-display text-base uppercase tracking-[0.06em] text-text-primary truncate">
              <LinkedRecordTitle
                text={recurringTransaction.description || t('common:noDescription')}
                onActivate={onViewDetail ? () => onViewDetail(recurringTransaction) : undefined}
              />
            </h3>

            {/* Account and Category Info */}
            <div className="flex flex-wrap items-center gap-2 mt-1 text-sm text-muted-foreground">
              <span className="truncate">{recurringTransaction.accountName}</span>
              {isTransfer && recurringTransaction.toAccountName && (
                <>
                  <ArrowRightLeft className="h-3 w-3" />
                  <span className="truncate">{recurringTransaction.toAccountName}</span>
                </>
              )}
              {recurringTransaction.categoryName && (
                <>
                  <span>•</span>
                  <span className="truncate">{recurringTransaction.categoryName}</span>
                </>
              )}
            </div>

            {/* Frequency and Next Occurrence */}
            <div className="flex flex-wrap items-center gap-2 mt-2">
              <Badge variant="default">
                {t('filters.' + recurringTransaction.frequency.toLowerCase())}
              </Badge>
              <Badge variant="info">{getStatusText()}</Badge>
              {!recurringTransaction.isEnded && (
                <span className="text-xs text-muted-foreground flex items-center gap-1">
                  <Calendar className="h-3 w-3" />
                  <span>{t('card.next', { date: formatNextOccurrence() })}</span>
                </span>
              )}
            </div>

            {/* End Date */}
            {recurringTransaction.endDate && (
              <div className="text-xs text-muted-foreground mt-1">
                {recurringTransaction.isEnded
                  ? t('card.endedOn', {
                      date: formatDate(recurringTransaction.endDate),
                    })
                  : t('card.endsOn', {
                      date: formatDate(recurringTransaction.endDate),
                    })}
              </div>
            )}

            {/* Notes (if present) */}
            {recurringTransaction.notes && (
              <p className="text-xs text-muted-foreground mt-2 line-clamp-2">
                <LinkedText text={recurringTransaction.notes} />
              </p>
            )}
          </div>
        </div>

        {/* Right: Amount and Actions */}
        <div className="ml-auto flex max-w-full flex-col items-end gap-2 flex-shrink-0">
          {/* Amount */}
          <div
            className={`number-display max-w-full text-right text-lg font-semibold ${getAmountColor()}`}
          >
            {isIncome && '+'}
            {isExpense && '-'}
            <ConvertedAmount
              amount={decimalValue(recurringTransaction, 'amount') ?? recurringTransaction.amount}
              currency={recurringTransaction.currency}
              baseCurrency={baseCurrency}
              convertedAmount={convertedAmount}
              exchangeRate={exchangeRate}
              isConverted={isConverted}
              inline
            />
          </div>

          {/* Action Buttons */}
          <div className="selection-actions flex items-center gap-1">
            <SelectionCheckbox id={recurringTransaction.id} />
            <RecordActionsMenu
              name={recurringTransaction.description || t('common:noDescription')}
              actions={[
                onViewDetail && {
                  label: t('common:view'),
                  icon: Eye,
                  onSelect: () => onViewDetail(recurringTransaction),
                },
                !recurringTransaction.isEnded &&
                  recurringTransaction.isActive && {
                    label: t('card.aria.pause'),
                    icon: Pause,
                    onSelect: () => onPause?.(recurringTransaction.id),
                    disabled: isPausing,
                  },
                !recurringTransaction.isEnded &&
                  !recurringTransaction.isActive && {
                    label: t('card.aria.resume'),
                    icon: Play,
                    onSelect: () => onResume?.(recurringTransaction.id),
                    disabled: isResuming,
                  },
                {
                  label: t('card.aria.edit'),
                  icon: Edit,
                  onSelect: () => onEdit?.(recurringTransaction),
                },
                {
                  label: t('card.aria.delete'),
                  icon: Trash2,
                  onSelect: () => onDelete?.(recurringTransaction),
                  destructive: true,
                },
              ]}
            />
          </div>
        </div>
      </div>
      {pending && (
        <p role="status" className="mt-2 text-sm text-text-secondary">
          {t('common:loading')}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-error">
          {error}
        </p>
      )}
    </Card>
  );
}
