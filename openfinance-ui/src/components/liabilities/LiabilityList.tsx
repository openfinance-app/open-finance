import { RecordTitleButton } from '@/components/RecordTitleButton';
import { RecordActionsMenu } from '@/components/ui/RecordActionsMenu';
import { LinkedText } from '@/components/ui/LinkedText';
import { useToday } from '@/hooks/useReportingCalendar';
import { decimalValue, ExactDecimal } from '@/utils/exact-decimal';
import { SelectionCheckbox } from '@/components/bulk/BulkSelection';
import { formatDecimal } from '@/utils/format';
import { useDateFormatter } from '@/hooks/useDateFormatter';
/**
 * LiabilityList Component
 * Task 6.2.1: Create LiabilityList component
 *
 * Displays liabilities with progress bars and responsive cards.
 * Each card opens the unified LiabilityDetailDialog.
 */
import { useState, useEffect } from 'react';
import { isAxiosError } from 'axios';
import { ROW_HIGHLIGHT_SCROLL_DELAY_MS } from '@/constants/timing';
import { useTranslation } from 'react-i18next';
import { Pencil, Trash2, CreditCard } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { ConfirmationDialog } from '@/components/ConfirmationDialog';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { CurrencyAmount } from '@/components/ui/CurrencyAmount';
import { cn } from '@/lib/utils';
import {
  getLiabilityTypeName,
  getLiabilityTypeBadgeVariant,
  calculateMonthsRemaining,
} from '@/hooks/useLiabilities';
import type { Liability } from '@/types/liability';

interface LiabilityListProps {
  liabilities: Liability[];
  onEdit: (liability: Liability) => void;
  onDelete: (liabilityId: number) => void | Promise<void>;
  /** Requirement 2.1: Callback to open the unified details dialog for a liability */
  onViewDetails?: (liability: Liability) => void;
  highlightedId?: number | null;
}

export function LiabilityList({
  liabilities,
  onEdit,
  onDelete,
  onViewDetails,
  highlightedId,
}: LiabilityListProps) {
  const today = useToday();
  const [deletingLiability, setDeletingLiability] = useState<Liability | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const { t: tc } = useTranslation('common');
  const { t } = useTranslation('liabilities');
  const { date: formatDate } = useDateFormatter();

  useEffect(() => {
    if (highlightedId && liabilities.length > 0) {
      const timer = setTimeout(() => {
        const element = document.getElementById(`liability-${highlightedId}`);
        if (element) {
          element.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, ROW_HIGHLIGHT_SCROLL_DELAY_MS);
      return () => clearTimeout(timer);
    }
  }, [highlightedId, liabilities]);

  const handleDeleteClick = (liability: Liability) => {
    setDeleteError(null);
    setDeletingLiability(liability);
  };

  const handleConfirmDelete = async () => {
    if (!deletingLiability || isDeleting) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      await onDelete(deletingLiability.id);
      setDeletingLiability(null);
    } catch (error) {
      setDeleteError(
        isAxiosError<{ message?: string }>(error) && error.response?.data?.message
          ? error.response.data.message
          : t('deleteError')
      );
    } finally {
      setIsDeleting(false);
    }
  };

  // Calculate progress percentage
  const calculateProgress = (current: number, principal: number): number => {
    if (principal === 0) return 0;
    const paidOff = ((principal - current) / principal) * 100;
    return Math.max(0, Math.min(100, paidOff));
  };

  if (liabilities.length === 0) {
    return (
      <div className="text-center py-12">
        <CreditCard className="h-12 w-12 text-text-tertiary mx-auto mb-4" />
        <p className="text-text-secondary">{t('list.empty')}</p>
      </div>
    );
  }

  return (
    <>
      {/* Results Count */}
      <div className="text-sm text-text-secondary mb-4">
        {t('list.showingCount', { count: liabilities.length })}
      </div>

      {/* Liability Cards */}
      <div className="space-y-4">
        {liabilities.map(liability => {
          const progress = calculateProgress(
            liability.currentBalance,
            liability.fundedAmount ?? liability.principal
          );
          const monthsRemaining = calculateMonthsRemaining(liability.endDate, today);
          const monthlyPayment =
            liability.currentBalance > 0
              ? (decimalValue(liability, 'effectiveMonthlyPayment') ??
                decimalValue(liability, 'minimumPayment') ??
                0)
              : 0;

          return (
            <div
              key={liability.id}
              id={`liability-${liability.id}`}
              onClick={event => {
                const target = event.target as Element;
                if (
                  !event.currentTarget.contains(target) ||
                  target.closest('button, a, label, input')
                )
                  return;
                onViewDetails?.(liability);
              }}
              className={cn(
                'selection-item p-5 bg-surface border border-border rounded-lg hover:border-primary/50 transition-all duration-300 relative',
                onViewDetails && 'cursor-pointer',
                highlightedId === liability.id &&
                  'ring-2 ring-primary ring-offset-2 ring-offset-background bg-primary/5 shadow-lg scale-[1.01] z-30'
              )}
            >
              {/* Header */}
              <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 mb-4">
                <div className="flex items-start gap-3 flex-1 min-w-0">
                  {liability.institution?.logo && (
                    <img
                      src={liability.institution.logo}
                      alt=""
                      className="h-9 w-9 shrink-0 rounded-md border border-border bg-white object-contain p-0.5"
                    />
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <h3 className="font-display text-base uppercase tracking-[0.06em] text-text-primary">
                        {onViewDetails ? (
                          <RecordTitleButton
                            onActivate={() => onViewDetails(liability)}
                            className="rounded-sm focus-visible:outline-2 focus-visible:outline-primary"
                          >
                            {liability.name}
                          </RecordTitleButton>
                        ) : (
                          liability.name
                        )}{' '}
                        {liability.fundingStatus && (
                          <span className="text-xs text-text-secondary">
                            {t(`fundingStatus.${liability.fundingStatus}`)}
                          </span>
                        )}
                      </h3>
                      <Badge variant={getLiabilityTypeBadgeVariant(liability.type)} size="sm">
                        {getLiabilityTypeName(liability.type)}
                      </Badge>
                    </div>
                    {(liability.notes || liability.institution) && (
                      <p className="text-sm text-text-tertiary line-clamp-1">
                        {liability.institution?.name
                          ? `${liability.institution.name}${liability.notes ? ' • ' : ''}`
                          : ''}
                        <LinkedText text={liability.notes || ''} />
                      </p>
                    )}
                  </div>
                </div>
                <div className="selection-actions flex shrink-0 items-center gap-1 ml-auto">
                  <SelectionCheckbox id={liability.id} />
                  <RecordActionsMenu
                    name={liability.name}
                    actions={[
                      {
                        label: tc('aria.editLiability'),
                        icon: Pencil,
                        onSelect: () => onEdit(liability),
                      },
                      {
                        label: tc('aria.deleteLiability'),
                        icon: Trash2,
                        onSelect: () => handleDeleteClick(liability),
                        destructive: true,
                        disabled: liability.convertedFromAccountId != null,
                      },
                    ]}
                  />
                </div>
              </div>

              {/* Balance Information */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
                <div>
                  <div className="text-xs text-text-secondary mb-1">{t('list.currentBalance')}</div>
                  {/* REQ-10.2: Display liability balance with base-currency conversion hint */}
                  <div className="text-sm font-semibold text-text-primary font-mono">
                    <ConvertedAmount
                      amount={decimalValue(liability, 'currentBalance') ?? liability.currentBalance}
                      currency={liability.currency}
                      convertedAmount={
                        decimalValue(liability, 'balanceInBaseCurrency') ??
                        liability.balanceInBaseCurrency
                      }
                      baseCurrency={liability.baseCurrency}
                      exchangeRate={
                        decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate
                      }
                      isConverted={liability.isConverted}
                      secondaryAmount={
                        decimalValue(liability, 'balanceInSecondaryCurrency') ??
                        liability.balanceInSecondaryCurrency
                      }
                      secondaryCurrency={liability.secondaryCurrency}
                      inline
                    />
                  </div>
                </div>
                <div>
                  <div className="text-xs text-text-secondary mb-1">
                    {t('list.originalPrincipal')}
                  </div>
                  <div className="text-sm font-mono text-text-tertiary">
                    <ConvertedAmount
                      amount={decimalValue(liability, 'principal') ?? liability.principal}
                      currency={liability.currency}
                      convertedAmount={
                        liability.isConverted && liability.exchangeRate
                          ? new ExactDecimal(
                              decimalValue(liability, 'principal') ?? liability.principal
                            )
                              .times(
                                decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate
                              )
                              .toFixed()
                          : undefined
                      }
                      baseCurrency={liability.baseCurrency}
                      exchangeRate={
                        decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate
                      }
                      isConverted={liability.isConverted}
                      inline
                    />
                  </div>
                </div>
                {/* Group interest rate and insurance rate into a single column */}
                {(liability.interestRate != null ||
                  (liability.insurancePercentage != null && liability.insurancePercentage > 0)) && (
                  <div>
                    <div className="text-xs text-text-secondary mb-1">
                      {liability.insurancePercentage && liability.insurancePercentage > 0
                        ? t('list.interestInsurance')
                        : t('list.interestRate')}
                    </div>
                    <div className="text-sm font-mono text-text-primary">
                      {liability.interestRate != null
                        ? `${formatDecimal(liability.interestRate, 2)}%`
                        : '—'}
                      {liability.insurancePercentage && liability.insurancePercentage > 0 && (
                        <span className="text-text-tertiary">
                          {' '}
                          / {formatDecimal(liability.insurancePercentage, 2)}%
                        </span>
                      )}
                    </div>
                  </div>
                )}
                {(liability.effectiveMonthlyPayment != null ||
                  liability.minimumPayment != null) && (
                  <div>
                    <div className="text-xs text-text-secondary mb-1">
                      {t('list.monthlyPayment')}
                    </div>
                    <div className="text-sm font-mono text-text-primary">
                      <ConvertedAmount
                        amount={monthlyPayment}
                        currency={liability.currency}
                        convertedAmount={
                          liability.isConverted && liability.exchangeRate
                            ? new ExactDecimal(monthlyPayment)
                                .times(
                                  decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate
                                )
                                .toFixed()
                            : undefined
                        }
                        baseCurrency={liability.baseCurrency}
                        exchangeRate={
                          decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate
                        }
                        isConverted={liability.isConverted}
                        inline
                      />
                    </div>
                  </div>
                )}
              </div>

              {liability.type !== 'CREDIT_CARD' && liability.fundedAmount != null && (
                <div className="flex flex-wrap gap-4 text-xs text-text-secondary mb-3">
                  <span>
                    {t('funding.funded')}:{' '}
                    <CurrencyAmount
                      amount={decimalValue(liability, 'fundedAmount') ?? liability.fundedAmount}
                      currency={liability.currency}
                      inline
                      baseCurrency={liability.baseCurrency}
                      exchangeRate={
                        decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate
                      }
                      isConverted={liability.isConverted}
                    />
                  </span>
                  <span>
                    {t('funding.repaid')}:{' '}
                    <CurrencyAmount
                      amount={
                        decimalValue(liability, 'principalPaid') ?? liability.principalPaid ?? 0
                      }
                      currency={liability.currency}
                      inline
                      baseCurrency={liability.baseCurrency}
                      exchangeRate={
                        decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate
                      }
                      isConverted={liability.isConverted}
                    />
                  </span>
                </div>
              )}
              {/* Payoff progress applies to term loans; revolving cards can draw again. */}
              {liability.type !== 'CREDIT_CARD' && (
                <div className="mb-3">
                  <div className="flex justify-between text-xs text-text-secondary mb-1">
                    <span>{t('list.paidOff')}</span>
                    <span>{formatDecimal(progress, 1)}%</span>
                  </div>
                  <div className="h-2 bg-surface-elevated rounded-full overflow-hidden">
                    <div
                      className="h-full bg-success transition-all duration-300"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                </div>
              )}
              {/* End Date Info */}
              {liability.endDate && (
                <div className="text-xs text-text-tertiary">
                  {monthsRemaining > 0 ? (
                    <>
                      {t('list.monthsRemaining', { count: monthsRemaining })}
                      {' • '}
                      {t('list.ends', { date: formatDate(liability.endDate) })}
                    </>
                  ) : (
                    <>{t('list.ended', { date: formatDate(liability.endDate) })}</>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Delete Confirmation Dialog */}
      <ConfirmationDialog
        open={!!deletingLiability}
        onOpenChange={open => !open && setDeletingLiability(null)}
        onConfirm={handleConfirmDelete}
        title={t('dialogs.deleteTitle')}
        description={t('dialogs.deleteDescription', { name: deletingLiability?.name })}
        confirmText={t('dialogs.deleteConfirm')}
        variant="danger"
        loading={isDeleting}
      >
        {deleteError && (
          <p role="alert" className="text-sm text-error">
            {deleteError}
          </p>
        )}
      </ConfirmationDialog>
    </>
  );
}
