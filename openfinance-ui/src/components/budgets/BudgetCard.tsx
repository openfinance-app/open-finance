import { useDateFormatter } from '@/hooks/useDateFormatter';
import { activateRecord } from '@/utils/activate-record';
import { RecordTitleButton } from '@/components/RecordTitleButton';
import { RecordActionsMenu } from '@/components/ui/RecordActionsMenu';
import { ExactDecimal, decimalValue } from '@/utils/exact-decimal';
import { SelectionCheckbox } from '@/components/bulk/BulkSelection';
/**
 * BudgetCard Component
 * TASK-8.2.9: Create BudgetCard component with progress bar
 * TASK-8.4.3: Add click-to-detail navigation support
 *
 * Displays budget information with progress tracking and color coding
 */

import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { Edit2, Trash2, Calendar, TrendingDown } from 'lucide-react';
import { useSecondaryConversion } from '@/hooks/useSecondaryConversion';
import { formatPercentage } from '@/utils/format';
import { useTranslation } from 'react-i18next';
import type { BudgetProgressResponse } from '@/types/budget';
import { cn } from '@/lib/utils';

interface BudgetCardProps {
  budget: BudgetProgressResponse;
  onEdit: (budgetId: number) => void;
  onDelete: (budgetId: number) => void;
  /** Optional callback to navigate to the budget detail/history view */
  onViewDetail?: (budgetId: number) => void;
}

/**
 * Get progress bar color based on budget status
 */
function getProgressColor(status: string): string {
  switch (status) {
    case 'ON_TRACK':
      return 'bg-success';
    case 'WARNING':
      return 'bg-warning';
    case 'EXCEEDED':
      return 'bg-error';
    default:
      return 'bg-text-tertiary';
  }
}

/**
 * Get status badge variant based on budget status
 */
function getStatusVariant(status: string): 'success' | 'warning' | 'error' | 'default' {
  switch (status) {
    case 'ON_TRACK':
      return 'success';
    case 'WARNING':
      return 'warning';
    case 'EXCEEDED':
      return 'error';
    default:
      return 'default';
  }
}

export function BudgetCard({ budget, onEdit, onDelete, onViewDetail }: BudgetCardProps) {
  const displayCurrency = budget.nativeCurrency ?? budget.currency;
  const budgeted = decimalValue(budget, 'nativeBudgeted') ?? decimalValue(budget, 'budgeted') ?? 0;
  const spent = decimalValue(budget, 'nativeSpent') ?? decimalValue(budget, 'spent') ?? 0;
  const remaining =
    decimalValue(budget, 'nativeRemaining') ?? decimalValue(budget, 'remaining') ?? 0;
  const {
    convert: convertNumber,
    convertExact,
    secondaryCurrency: secCurrency,
    secondaryExchangeRate,
  } = useSecondaryConversion(displayCurrency);
  const convert = convertExact ?? convertNumber;
  const { date } = useDateFormatter();
  const { t } = useTranslation('budgets');
  const { t: tc } = useTranslation('common');
  const isOverBudget = new ExactDecimal(remaining).lt(0);
  const progressWidth = Math.max(
    0,
    Math.min(budget.percentageSpent ?? (isOverBudget ? 100 : 0), 100)
  );

  return (
    <Card
      className={cn(
        'selection-item record-card p-4 sm:p-6 transition-colors duration-150 hover:bg-surface-elevated',
        onViewDetail && 'cursor-pointer'
      )}
      onClick={
        onViewDetail
          ? event => activateRecord(event, () => onViewDetail(budget.budgetId))
          : undefined
      }
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 mb-4">
        <div className="flex-[1_1_9rem] min-w-0">
          <h3 className="font-display text-base uppercase tracking-[0.06em] text-text-primary truncate">
            {onViewDetail ? (
              <RecordTitleButton
                onActivate={() => onViewDetail(budget.budgetId)}
                aria-label={t('card.viewHistory', { category: budget.categoryName })}
                className="block max-w-full truncate rounded-sm text-left uppercase focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
              >
                {budget.categoryName}
              </RecordTitleButton>
            ) : (
              budget.categoryName
            )}
          </h3>
          <p className="plate-label mt-1">
            {budget.recurring === false
              ? t('form.singleAllowance')
              : t('form.periods.' + budget.period)}{' '}
            {t('card.budget')}
          </p>
          <p className="mt-1 text-xs text-text-secondary">
            <time dateTime={budget.startDate}>{date(budget.startDate)}</time> –{' '}
            <time dateTime={budget.endDate}>{date(budget.endDate)}</time>
          </p>
        </div>

        {/* Actions */}
        <div className="selection-actions ml-auto flex shrink-0 items-center gap-1">
          <SelectionCheckbox id={budget.budgetId} />
          <RecordActionsMenu
            name={budget.categoryName}
            actions={[
              {
                label: tc('aria.editBudget'),
                icon: Edit2,
                onSelect: () => onEdit(budget.budgetId),
              },
              {
                label: tc('aria.deleteBudget'),
                icon: Trash2,
                onSelect: () => onDelete(budget.budgetId),
                destructive: true,
              },
            ]}
          />
        </div>
      </div>

      {/* Budget Amount */}
      <div className="space-y-1 mb-4">
        <div className="record-value">
          <span className="text-sm text-text-secondary">{t('card.budgeted')}</span>
          <span className="text-sm font-medium font-mono text-text-primary">
            <ConvertedAmount
              amount={budgeted}
              convertedAmount={decimalValue(budget, 'budgeted') ?? budget.budgeted}
              currency={displayCurrency}
              baseCurrency={budget.currency}
              isConverted={displayCurrency !== budget.currency}
              secondaryAmount={convert(budgeted)}
              secondaryCurrency={secCurrency}
              secondaryExchangeRate={secondaryExchangeRate}
              inline
            />
          </span>
        </div>
        <div className="record-value">
          <span className="text-sm text-text-secondary">{t('card.spent')}</span>
          <span className="text-sm font-medium font-mono text-text-primary">
            <ConvertedAmount
              amount={spent}
              convertedAmount={decimalValue(budget, 'spent') ?? budget.spent}
              currency={displayCurrency}
              baseCurrency={budget.currency}
              isConverted={displayCurrency !== budget.currency}
              secondaryAmount={convert(spent)}
              secondaryCurrency={secCurrency}
              secondaryExchangeRate={secondaryExchangeRate}
              inline
            />
          </span>
        </div>
        <div className="record-value">
          <span className="text-sm text-text-secondary">{t('card.remaining')}</span>
          <span
            className={cn(
              'text-sm font-medium font-mono',
              isOverBudget ? 'text-error' : 'text-success'
            )}
          >
            <ConvertedAmount
              amount={remaining}
              convertedAmount={decimalValue(budget, 'remaining') ?? budget.remaining}
              currency={displayCurrency}
              baseCurrency={budget.currency}
              isConverted={displayCurrency !== budget.currency}
              secondaryAmount={convert(remaining)}
              secondaryCurrency={secCurrency}
              secondaryExchangeRate={secondaryExchangeRate}
              inline
            />
          </span>
        </div>
      </div>

      {(budget.nativeCarryover ?? budget.carryover ?? 0) !== 0 && (
        <p className="mb-3 record-value text-xs text-text-secondary">
          <span>{t('card.includesCarry')}</span>
          <ConvertedAmount
            amount={
              decimalValue(budget, 'nativeCarryover') ??
              budget.nativeCarryover ??
              decimalValue(budget, 'carryover') ??
              budget.carryover ??
              0
            }
            currency={displayCurrency}
            convertedAmount={decimalValue(budget, 'carryover') ?? budget.carryover ?? 0}
            baseCurrency={budget.currency}
            isConverted={displayCurrency !== budget.currency}
            inline
          />
        </p>
      )}
      {/* Progress Bar */}
      <div className="mb-4">
        <div className="record-value mb-2">
          <span className="text-xs text-text-secondary">{t('card.progress')}</span>
          <span className="text-xs font-medium font-mono text-text-primary">
            {budget.percentageSpent == null
              ? t('card.noAllowance')
              : formatPercentage(budget.percentageSpent, 1)}
          </span>
        </div>
        <div className="h-2 bg-background rounded-full overflow-hidden shadow-slot border border-border">
          <div
            className={cn('h-full rounded-full progress-fill', getProgressColor(budget.status))}
            style={{ transform: `scaleX(${progressWidth / 100})` }}
          />
        </div>
        {isOverBudget && (
          <div className="flex items-center gap-1.5 mt-2 text-error">
            <TrendingDown className="h-3.5 w-3.5" />
            <span className="text-xs font-medium">
              {t('card.overBudgetBy')}{' '}
              <ConvertedAmount
                amount={new ExactDecimal(remaining).abs().toFixed()}
                convertedAmount={new ExactDecimal(
                  decimalValue(budget, 'remaining') ?? budget.remaining
                )
                  .abs()
                  .toFixed()}
                currency={displayCurrency}
                baseCurrency={budget.currency}
                isConverted={displayCurrency !== budget.currency}
                secondaryAmount={convert(new ExactDecimal(remaining).abs().toFixed())}
                secondaryCurrency={secCurrency}
                secondaryExchangeRate={secondaryExchangeRate}
                inline
              />
            </span>
          </div>
        )}
      </div>

      {/* Footer with Status and Days Remaining */}
      <div className="flex flex-wrap gap-2 items-center justify-between pt-4 border-t border-border">
        <Badge variant={getStatusVariant(budget.status)} size="sm">
          {t(
            `card.status.${budget.status === 'ON_TRACK' ? 'onTrack' : budget.status.toLowerCase()}`
          )}
        </Badge>
        <div className="flex items-center gap-1.5 text-text-secondary">
          <Calendar className="h-3.5 w-3.5" />
          <span className="text-xs">
            {budget.daysRemaining > 0
              ? t('card.daysLeft', { count: budget.daysRemaining })
              : budget.daysRemaining === 0
                ? t('card.endsToday')
                : t('card.expired')}
          </span>
        </div>
      </div>
    </Card>
  );
}
