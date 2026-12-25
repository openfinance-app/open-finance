import { useArchiveAction } from '@/components/ownership/use-archive-action';
import { ArchiveDialog } from '@/components/ownership/ArchiveDialog';
import { useState } from 'react';
import { DetailFooter, DetailAction, detailFrameClass } from '@/components/ui/DetailPanel';
import { LiabilityDeleteDialog } from '@/components/liabilities/LiabilityDeleteDialog';
import { DetailTabs } from '@/components/ui/DetailTabs';
import { MovementGroup, MovementItem } from '@/components/ui/MovementGroup';
import { useMovementGroups } from '@/hooks/useMovementGroups';
import { useToday } from '@/hooks/useReportingCalendar';
import { decimalValue, ExactDecimal } from '@/utils/exact-decimal';
import { Link } from 'react-router';
import { buildTransactionsLink } from '@/utils/navigation';
import { useViewState } from '@/hooks/useViewState';
import { useAnimatedClose } from '@/hooks/useAnimatedClose';
import { RecordLoanPayment } from '@/components/liabilities/RecordLoanPayment';
import { AssetFinancingSection } from '@/components/assets/AssetFinancingSection';
/**
 * LiabilityDetailDialog Component
 * Unified tabbed dialog for viewing all details of a liability.
 *
 * Requirement 2.1: Display comprehensive cost breakdown including total cost,
 * principal paid, interest paid, insurance paid, fees paid, and projections.
 * Requirement 3.2: Display linked transactions in a dedicated tab.
 *
 * Merges the previous separate Amortization Schedule dialog and Breakdown dialog
 * into a single "Liability Details" view with three tabs:
 *   - Overview: cost breakdown + total cost hero card
 *   - Amortization Schedule: full payment schedule table
 *   - Linked Payments: transactions linked to this liability
 */
import { useTranslation } from 'react-i18next';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { AlertCircle, ArrowLeftRight, Banknote, CreditCard } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { CurrencyAmount } from '@/components/ui/CurrencyAmount';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/Tooltip';
import { cn } from '@/lib/utils';
import { AmortizationSchedule } from '@/components/liabilities/AmortizationSchedule';
import { LiabilityBreakdownPanel } from '@/components/liabilities/LiabilityBreakdownPanel';
import { TrancheDrawdownsTab } from '@/components/liabilities/TrancheDrawdownsTab';
import { AttachmentList, AttachmentUpload } from '@/components/attachments';
import { AttachmentEntityType } from '@/types/attachment';
import {
  useAmortizationSchedule,
  useLiabilityBreakdown,
  useLiabilityTransactions,
} from '@/hooks/useLiabilities';
import { useTranches, getTrancheLabel } from '@/hooks/useTranches';
import type { Liability } from '@/types/liability';
import type { Transaction } from '@/types/transaction';

type DetailTab = 'overview' | 'assets' | 'schedule' | 'payments' | 'drawdowns' | 'attachments';

interface LiabilityDetailDialogProps {
  /** The liability to show details for, or null to close the dialog */
  liability: Liability | null;
  /** Initial tab to show when the dialog opens (defaults to 'overview') */
  initialTab?: DetailTab;
  onEdit?: (liability: Liability) => void;
  onDelete?: (id: number) => void | Promise<void>;
  /** Called when the dialog should be closed */
  onClose: () => void;
}

/**
 * TotalCostHero renders a prominent summary card at the top of the Overview tab
 * showing the grand total cost of the liability broken down by component.
 *
 * Requirement 2.1: Total cost = principal + total interest + total insurance + fees
 */
function TotalCostHero({ liability }: { liability: Liability }) {
  const { t } = useTranslation('liabilities');
  const { data: breakdown } = useLiabilityBreakdown(liability.id);

  if (!breakdown) return null;
  if (breakdown.totalProjectedCost == null) return null;

  // Grand total = what has already been paid + what is still projected to be paid
  const grandTotal = new ExactDecimal(decimalValue(breakdown, 'totalPaid') ?? breakdown.totalPaid)
    .plus(decimalValue(breakdown, 'totalProjectedCost') ?? breakdown.totalProjectedCost)
    .toFixed();

  // Component totals across the full lifetime of the loan.
  // additionalFees is a one-time fee already counted in feesPaid; projectedFees is always 0.
  const interestPaid = decimalValue(breakdown, 'interestPaid') ?? breakdown.interestPaid;
  const insurancePaid = decimalValue(breakdown, 'insurancePaid') ?? breakdown.insurancePaid;
  const totalInterest = new ExactDecimal(interestPaid)
    .plus(decimalValue(breakdown, 'projectedInterest') ?? 0)
    .toFixed();
  const totalInsurance = new ExactDecimal(insurancePaid)
    .plus(decimalValue(breakdown, 'projectedInsurance') ?? 0)
    .toFixed();
  const totalFees = decimalValue(breakdown, 'feesPaid') ?? breakdown.feesPaid; // one-time fee — no projected portion
  const totalPrincipal =
    decimalValue(liability, 'fundedAmount') ??
    decimalValue(breakdown, 'principal') ??
    breakdown.principal;
  const share = (amount: string | number) =>
    new ExactDecimal(amount).dividedBy(grandTotal).times(100).toNumber();

  /** Convert a native amount to base currency if the liability has conversion data */
  const toBase = (amount: number | string): string | undefined =>
    liability.isConverted && liability.exchangeRate != null
      ? new ExactDecimal(amount)
          .times(decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate)
          .toFixed()
      : undefined;

  return (
    <div className="bg-primary/10 border border-primary/20 rounded-lg p-5 mb-4">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-semibold text-text-primary uppercase tracking-wide">
          {t('detail.totalLifetimeCost')}
        </h3>
        <span className="text-2xl font-bold font-mono text-text-primary">
          <ConvertedAmount
            amount={grandTotal}
            currency={liability.currency}
            convertedAmount={toBase(grandTotal)}
            baseCurrency={liability.baseCurrency}
            exchangeRate={decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate}
            isConverted={liability.isConverted}
          />
        </span>
      </div>
      {/* Breakdown bar */}
      <div className="flex rounded-full overflow-hidden h-3 mb-3">
        {new ExactDecimal(totalPrincipal).gt(0) && (
          <TooltipProvider delayDuration={150}>
            <Tooltip>
              <TooltipTrigger asChild>
                <div
                  className="bg-primary transition-all"
                  style={{ width: `${share(totalPrincipal)}%` }}
                />
              </TooltipTrigger>
              <TooltipContent
                className="bg-surface-elevated text-xs whitespace-nowrap border-border shadow-md"
                sideOffset={4}
              >
                {t('detail.principal')}:{' '}
                <CurrencyAmount
                  amount={totalPrincipal}
                  currency={liability.currency}
                  inline
                  baseCurrency={liability.baseCurrency}
                  exchangeRate={decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate}
                  isConverted={liability.isConverted}
                />
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )}
        {new ExactDecimal(totalInterest).gt(0) && (
          <TooltipProvider delayDuration={150}>
            <Tooltip>
              <TooltipTrigger asChild>
                <div
                  className="bg-warning transition-all"
                  style={{ width: `${share(totalInterest)}%` }}
                />
              </TooltipTrigger>
              <TooltipContent
                className="bg-surface-elevated text-xs whitespace-nowrap border-border shadow-md"
                sideOffset={4}
              >
                {t('detail.interestTotal')}:{' '}
                <CurrencyAmount
                  amount={totalInterest}
                  currency={liability.currency}
                  inline
                  baseCurrency={liability.baseCurrency}
                  exchangeRate={decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate}
                  isConverted={liability.isConverted}
                />
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )}
        {new ExactDecimal(totalInsurance).gt(0) && (
          <TooltipProvider delayDuration={150}>
            <Tooltip>
              <TooltipTrigger asChild>
                <div
                  className="bg-info transition-all"
                  style={{ width: `${share(totalInsurance)}%` }}
                />
              </TooltipTrigger>
              <TooltipContent
                className="bg-surface-elevated text-xs whitespace-nowrap border-border shadow-md"
                sideOffset={4}
              >
                {t('detail.insuranceTotal')}:{' '}
                <CurrencyAmount
                  amount={totalInsurance}
                  currency={liability.currency}
                  inline
                  baseCurrency={liability.baseCurrency}
                  exchangeRate={decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate}
                  isConverted={liability.isConverted}
                />
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )}
        {new ExactDecimal(totalFees).gt(0) && (
          <TooltipProvider delayDuration={150}>
            <Tooltip>
              <TooltipTrigger asChild>
                <div
                  className="bg-error transition-all"
                  style={{ width: `${share(totalFees)}%` }}
                />
              </TooltipTrigger>
              <TooltipContent
                className="bg-surface-elevated text-xs whitespace-nowrap border-border shadow-md"
                sideOffset={4}
              >
                {t('detail.oneTimeFee')}:{' '}
                <CurrencyAmount
                  amount={totalFees}
                  currency={liability.currency}
                  inline
                  baseCurrency={liability.baseCurrency}
                  exchangeRate={decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate}
                  isConverted={liability.isConverted}
                />
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )}
      </div>
      {/* Legend */}
      <div className="grid grid-cols-1 gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-text-secondary">
            <span className="h-2 w-2 rounded-full bg-primary inline-block" />
            {t('detail.principal')}
          </span>
          <span className="font-mono text-text-primary">
            <ConvertedAmount
              amount={totalPrincipal}
              currency={liability.currency}
              convertedAmount={toBase(totalPrincipal)}
              baseCurrency={liability.baseCurrency}
              exchangeRate={decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate}
              isConverted={liability.isConverted}
              inline
            />
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-text-secondary">
            <span className="h-2 w-2 rounded-full bg-warning inline-block" />
            {t('detail.interestPaidTotal')}
          </span>
          <span className="font-mono text-text-primary">
            <ConvertedAmount
              amount={interestPaid}
              currency={liability.currency}
              convertedAmount={toBase(interestPaid)}
              baseCurrency={liability.baseCurrency}
              exchangeRate={decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate}
              isConverted={liability.isConverted}
              inline
            />
            {' / '}
            <ConvertedAmount
              amount={totalInterest}
              currency={liability.currency}
              convertedAmount={toBase(totalInterest)}
              baseCurrency={liability.baseCurrency}
              exchangeRate={decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate}
              isConverted={liability.isConverted}
              inline
            />
          </span>
        </div>
        {new ExactDecimal(totalInsurance).gt(0) && (
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-text-secondary">
              <span className="h-2 w-2 rounded-full bg-info inline-block" />
              {t('detail.insurancePaidTotal')}
            </span>
            <span className="font-mono text-text-primary">
              <ConvertedAmount
                amount={insurancePaid}
                currency={liability.currency}
                convertedAmount={toBase(insurancePaid)}
                baseCurrency={liability.baseCurrency}
                exchangeRate={decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate}
                isConverted={liability.isConverted}
                inline
              />
              {' / '}
              <ConvertedAmount
                amount={totalInsurance}
                currency={liability.currency}
                convertedAmount={toBase(totalInsurance)}
                baseCurrency={liability.baseCurrency}
                exchangeRate={decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate}
                isConverted={liability.isConverted}
                inline
              />
            </span>
          </div>
        )}
        {new ExactDecimal(totalFees).gt(0) && (
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-text-secondary">
              <span className="h-2 w-2 rounded-full bg-error inline-block" />
              {t('detail.oneTimeFee')}
            </span>
            <span className="font-mono text-text-primary">
              <ConvertedAmount
                amount={totalFees}
                currency={liability.currency}
                convertedAmount={toBase(totalFees)}
                baseCurrency={liability.baseCurrency}
                exchangeRate={decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate}
                isConverted={liability.isConverted}
                inline
              />
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * LinkedPaymentsTab renders the list of transactions linked to a liability.
 * Requirement 3.2: Display linked transactions in a dedicated tab.
 */
function LinkedPaymentsTab({ liability }: { liability: Liability }) {
  const { t } = useTranslation('liabilities');
  const { date } = useDateFormatter();
  const { groupProps, openGroup } = useMovementGroups<'payments' | 'drawdowns' | 'other'>(
    `liability:${liability.id}`
  );
  const { data: breakdown } = useLiabilityBreakdown(liability.id);
  const { data: transactions = [], isLoading, error } = useLiabilityTransactions(liability.id);
  const { data: tranches = [] } = useTranches(liability.id);

  const paymentTypes = ['REPAYMENT', 'INTEREST', 'INSURANCE', 'FEE'];
  const isInterestCredit = (tx: Transaction): boolean =>
    tx.accountId === liability.convertedFromAccountId &&
    tx.type === 'INCOME' &&
    tx.movementType === 'INTEREST';
  const isPayment = (tx: Transaction): boolean =>
    paymentTypes.includes(tx.movementType ?? '') && !isInterestCredit(tx);
  const rows = transactions.map(tx => {
    // On a settled loan statement the parent amount is only the reduction in principal.
    const paymentTransfer =
      tx.accountId === liability.convertedFromAccountId &&
      tx.liabilityId === liability.id &&
      tx.movementType === 'REPAYMENT' &&
      tx.type === 'INCOME'
        ? tx.splits?.find(
            line => line.transferTransactionId != null && line.direction !== 'EXPENSE'
          )
        : undefined;
    return {
      ...tx,
      paymentTransfer,
      displayAmount:
        decimalValue(paymentTransfer, 'amount') ?? decimalValue(tx, 'amount') ?? tx.amount,
    };
  });
  const groups = (
    [
      { key: 'payments', icon: CreditCard, items: rows.filter(isPayment) },
      {
        key: 'drawdowns',
        icon: Banknote,
        items: rows.filter(tx => tx.movementType === 'DISBURSEMENT'),
      },
      {
        key: 'other',
        icon: ArrowLeftRight,
        items: rows.filter(tx => tx.movementType !== 'DISBURSEMENT' && !isPayment(tx)),
      },
    ] as const
  ).filter(group => group.items.length > 0);

  // trancheId → T{n} label, for repayments allocated to a specific tranche
  const trancheLabelById = new Map(tranches.map(tr => [tr.id, getTrancheLabel(tr.trancheNo)]));

  /** Convert a native amount to base using the parent liability's rate */
  const toBase = (amount: number | string): string | undefined =>
    liability.isConverted && liability.exchangeRate != null
      ? new ExactDecimal(amount)
          .times(decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate)
          .toFixed()
      : undefined;

  const sections = groups.map((group, index) => (
    <MovementGroup
      key={group.key}
      title={t(`detail.operationGroups.${group.key}`)}
      icon={group.icon}
      count={group.items.length}
      {...groupProps(group.key, index)}
    >
      {() =>
        group.items.map(tx => (
          <MovementItem
            key={tx.id}
            amount={
              <ConvertedAmount
                amount={tx.displayAmount}
                currency={tx.currency}
                convertedAmount={
                  tx.currency === liability.currency ? toBase(tx.displayAmount) : undefined
                }
                baseCurrency={liability.baseCurrency}
                exchangeRate={decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate}
                isConverted={tx.currency === liability.currency ? liability.isConverted : false}
                inline
              />
            }
          >
            <div className="min-w-0 flex-1 basis-28 [overflow-wrap:anywhere]">
              <div className="text-sm text-text-primary flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                <Link
                  to={buildTransactionsLink({ liabilityId: liability.id, highlight: tx.id })}
                  className="truncate text-text-primary group-hover:underline after:absolute after:inset-0 hover:text-primary"
                >
                  {tx.description || tx.payee || t('detail.transaction')}
                </Link>
                {tx.movementType && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-surface-elevated text-text-secondary border border-border text-xs font-medium flex-shrink-0">
                    {isInterestCredit(tx)
                      ? t('amortization.interestCredit')
                      : t(`movementTypes.${tx.movementType}`)}
                  </span>
                )}
                {tx.trancheId != null &&
                  !tx.principalAllocations?.length &&
                  trancheLabelById.has(tx.trancheId) && (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-primary/10 text-primary border border-primary/30 text-xs font-mono font-medium flex-shrink-0">
                      {trancheLabelById.get(tx.trancheId)}
                    </span>
                  )}
              </div>
              <div className="text-xs text-text-secondary">
                {tx.principalAllocations?.map((allocation, index) => (
                  <span className="block" key={index}>
                    {allocation.trancheId == null
                      ? t('payments.openingPrincipal')
                      : (trancheLabelById.get(allocation.trancheId) ?? t('drawdowns.tranche'))}
                    {': '}
                    <CurrencyAmount
                      amount={decimalValue(allocation, 'amount') ?? allocation.amount}
                      currency={liability.currency}
                      inline
                      conversionDate={tx.date}
                    />
                  </span>
                ))}
                {tx.accountName && (
                  <>
                    <Link
                      to={`/accounts?highlight=${tx.accountId}`}
                      className="text-link relative z-10"
                    >
                      {tx.accountName}
                    </Link>{' '}
                    ·{' '}
                  </>
                )}
                {date(tx.date)}
                {tx.paymentTransfer?.transferTransactionId != null && (
                  <Link
                    className="text-link relative z-10 block w-fit py-1"
                    to={buildTransactionsLink({
                      accountId: tx.paymentTransfer.toAccountId,
                      highlight: tx.paymentTransfer.transferTransactionId,
                    })}
                  >
                    {t('conversion.settlement.bankDebit')}
                  </Link>
                )}
                {tx.payee && tx.description && tx.payee !== tx.description && (
                  <span className="ml-2 text-text-tertiary">{tx.payee}</span>
                )}
              </div>
            </div>
          </MovementItem>
        ))
      }
    </MovementGroup>
  ));

  return (
    <div className="flex h-full flex-col">
      <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 empty:hidden">
        {transactions.length > 0 && (
          <Link
            to={buildTransactionsLink({ liabilityId: liability.id })}
            className="text-link inline-flex min-h-11 items-center text-sm max-[480px]:order-last max-[480px]:w-full"
          >
            {t('assets:costEntry.transactions')}
          </Link>
        )}
        <RecordLoanPayment liability={liability} onRecorded={() => openGroup('payments')} />
      </div>
      {isLoading ? (
        <div className="space-y-2 animate-pulse py-4">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-12 bg-surface border border-border rounded-lg" />
          ))}
        </div>
      ) : error ? (
        <div className="flex items-center gap-2 p-4 bg-error/10 border border-error/20 rounded-lg text-error text-sm">
          <AlertCircle className="h-4 w-4 flex-shrink-0" />
          <span>{t('detail.paymentsError')}</span>
        </div>
      ) : transactions.length === 0 ? (
        <div className="text-center py-12">
          <CreditCard className="h-10 w-10 text-text-tertiary mx-auto mb-3" />
          <div className="flex items-center justify-center gap-2">
            <p className="text-text-secondary text-sm">{t('detail.noPayments')}</p>
            <HelpTooltip text={t('detail.paymentsHint')} />
          </div>
        </div>
      ) : (
        <>
          {liability.convertedFromAccountId != null && liability.balanceStartDate && (
            <p className="mb-3 shrink-0 text-sm text-text-secondary">
              {liability.fundingStatus === 'PAID'
                ? t('conversion.settlement.history')
                : t('conversion.importedHistory', { date: date(liability.balanceStartDate) })}
            </p>
          )}
          {/* Summary banner */}
          {breakdown && (
            <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2 bg-surface border border-border rounded-lg px-4 py-3 text-sm">
              <span className="text-text-secondary">
                {t('detail.linkedCount', { count: transactions.length })}
              </span>
              <span className="font-semibold font-mono text-text-primary">
                {t('breakdown.totalPaid')}:{' '}
                <ConvertedAmount
                  amount={decimalValue(breakdown, 'totalPaid') ?? breakdown.totalPaid}
                  currency={liability.currency}
                  convertedAmount={toBase(
                    decimalValue(breakdown, 'totalPaid') ?? breakdown.totalPaid
                  )}
                  baseCurrency={liability.baseCurrency}
                  exchangeRate={decimalValue(liability, 'exchangeRate') ?? liability.exchangeRate}
                  isConverted={liability.isConverted}
                  inline
                />
              </span>
            </div>
          )}
          {sections}
        </>
      )}
    </div>
  );
}

/**
 * LiabilityDetailDialog — unified tabbed dialog for liability details.
 *
 * Requirement 2.1: Overview tab shows cost breakdown with total cost hero card.
 * Requirement 3.2: Linked Payments tab shows all transactions linked to the liability.
 * Amortization Schedule tab shows the full payment schedule (only for interest-bearing loans).
 */
export function LiabilityDetailDialog({
  liability,
  initialTab = 'overview',
  onEdit,
  onDelete,
  onClose: onClosed,
}: LiabilityDetailDialogProps) {
  const today = useToday();
  const { onClose, closing, onAnimationEnd } = useAnimatedClose(onClosed);
  const { t } = useTranslation('liabilities');
  const { date: formatDate } = useDateFormatter();
  const { t: tc } = useTranslation('common');
  const archive = useArchiveAction('liabilities', onClosed);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [selectedTab, setActiveTab] = useViewState<DetailTab>(
    `liability:${liability?.id}:tab`,
    initialTab
  );

  // Recorded history stays available even when repayment terms are incomplete.
  const hasSchedule = !!liability && liability.representedByAccountId == null;
  const activeTab = selectedTab === 'schedule' && !hasSchedule ? 'overview' : selectedTab;
  const {
    data: amortizationSchedule,
    isLoading: isLoadingSchedule,
    error: scheduleError,
    refetch: retrySchedule,
  } = useAmortizationSchedule(activeTab === 'schedule' && hasSchedule ? liability : null);

  // Interest-only phase note (Task 9): a DRAWN tranche flagged interest-only whose window is
  // still open suppresses the principal during that period.
  const { data: scheduleTranches = [] } = useTranches(
    activeTab === 'schedule' && hasSchedule ? (liability?.id ?? null) : null
  );
  // Local-timezone today (getToday), derived once per render batch — the UTC-based
  // toISOString().split('T')[0] would shift the interest-only window check by a day for
  // users west of UTC in the evening (and east of UTC in the early morning).
  const activeInterestOnlyTranche = scheduleTranches.find(
    tr =>
      tr.status === 'DRAWN' &&
      tr.interestOnly &&
      (!tr.interestOnlyUntil || tr.interestOnlyUntil >= today)
  );

  if (!liability) return null;

  return (
    <Dialog open={!closing} onOpenChange={open => !open && onClose()}>
      <DialogContent
        onAnimationEnd={onAnimationEnd}
        closeLabel={tc('aria.closeModal')}
        className={cn(detailFrameClass, 'max-w-5xl')}
      >
        <DialogHeader className="min-w-0 shrink-0 py-4 pl-4 pr-14 text-left sm:pl-6 [@media(max-height:480px)]:py-2">
          <DialogTitle className="line-clamp-2 [overflow-wrap:anywhere]">
            {t('detail.title', { name: liability.name })}
          </DialogTitle>
        </DialogHeader>

        <DetailTabs
          viewKey={`liability:${liability.id}`}
          label={t('detail.sections')}
          activeTab={activeTab}
          onChange={setActiveTab}
          bodyClassName="space-y-4"
          tabs={(
            [
              'overview',
              'assets',
              'payments',
              ...(hasSchedule ? (['schedule'] as const) : []),
              'drawdowns',
              'attachments',
            ] as const
          ).map(key => ({
            key,
            label: t(key === 'drawdowns' ? 'drawdowns.tab' : `detail.${key}`),
          }))}
        >
          {activeTab === 'assets' && <AssetFinancingSection liabilityId={liability.id} />}
          {/* Tab 1: Overview */}
          {activeTab === 'overview' && (
            <div>
              {liability.representedByAccountId != null ? (
                <div className="flex items-center gap-2 text-sm text-text-secondary">
                  <span>{t('form.accountSource')}</span>
                  <HelpTooltip text={t('form.accountSourceHint')} />
                </div>
              ) : (
                <>
                  <TotalCostHero liability={liability} />
                  <LiabilityBreakdownPanel liability={liability} />
                </>
              )}
            </div>
          )}

          {/* Tab 2: Amortization Schedule */}
          {activeTab === 'schedule' && hasSchedule && (
            <div>
              {(activeInterestOnlyTranche ||
                (liability.amortizationStartDate && liability.amortizationStartDate > today)) && (
                <p
                  data-testid="interest-only-banner"
                  className="mb-3 px-3 py-2 rounded-md bg-info/10 border border-info/30 text-info text-sm"
                >
                  {activeInterestOnlyTranche
                    ? activeInterestOnlyTranche.interestOnlyUntil
                      ? t('schedule.interestOnlyPhase', {
                          date: activeInterestOnlyTranche.interestOnlyUntil,
                        })
                      : t('schedule.interestOnlyPhaseOpen')
                    : t('schedule.principalStarts', {
                        date: formatDate(liability.amortizationStartDate!),
                      })}
                </p>
              )}
              {isLoadingSchedule && (
                <div className="py-12 text-center text-text-secondary text-sm">
                  {t('detail.loadingSchedule')}
                </div>
              )}
              {scheduleError && (
                <div
                  role="alert"
                  className="space-y-2 p-3 rounded-lg border border-error/20 text-error text-sm"
                >
                  <p>{t('detail.scheduleError')}</p>
                  <Button variant="secondary" size="sm" onClick={() => void retrySchedule()}>
                    {t('detail.retry')}
                  </Button>
                </div>
              )}
              {!scheduleError && amortizationSchedule && (
                <>
                  {liability.fundedAmount != null &&
                    liability.fundedAmount < liability.principal && (
                      <p className="mb-3 text-sm text-text-secondary">
                        {t('schedule.drawnBalanceForecast')}
                      </p>
                    )}
                  <AmortizationSchedule
                    schedule={amortizationSchedule}
                    contractualEndDate={liability.endDate}
                  />
                </>
              )}
            </div>
          )}

          {/* Tab 3: Linked Payments */}
          {activeTab === 'payments' &&
            (liability.representedByAccountId != null ? (
              <div className="flex items-center gap-2 text-sm text-text-secondary">
                <span>{t('form.accountSource')}</span>
                <HelpTooltip text={t('form.accountSourceHint')} />
              </div>
            ) : (
              <LinkedPaymentsTab liability={liability} />
            ))}

          {/* Tab 4: Drawdowns (staged loan tranches) */}
          {activeTab === 'drawdowns' && (
            <div>
              {liability.representedByAccountId != null ? (
                <div className="flex items-center gap-2 text-sm text-text-secondary">
                  <span>{t('form.accountSource')}</span>
                  <HelpTooltip text={t('form.accountSourceHint')} />
                </div>
              ) : (
                <TrancheDrawdownsTab liability={liability} />
              )}
            </div>
          )}

          {/* Tab 4: Attachments */}
          {activeTab === 'attachments' && (
            <div className="space-y-4">
              <AttachmentList entityType={AttachmentEntityType.LIABILITY} entityId={liability.id} />
              <AttachmentUpload
                entityType={AttachmentEntityType.LIABILITY}
                entityId={liability.id}
              />
            </div>
          )}
        </DetailTabs>
        <DetailFooter
          onClose={onClose}
          onEdit={
            onEdit
              ? () => {
                  onClosed();
                  onEdit(liability);
                }
              : undefined
          }
          onDelete={onDelete ? () => setConfirmDelete(true) : undefined}
          deleteDisabled={liability.convertedFromAccountId != null}
          ownershipActions={onDelete && <DetailAction action={archive.action(liability)} />}
        />
        {archive.dialog && <ArchiveDialog {...archive.dialog} />}
        {confirmDelete && onDelete && (
          <LiabilityDeleteDialog
            liability={liability}
            onCancel={() => setConfirmDelete(false)}
            onDeleted={onClosed}
            onDelete={onDelete}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
