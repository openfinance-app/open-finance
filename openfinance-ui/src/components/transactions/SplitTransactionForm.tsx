import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { LinkedText } from '@/components/ui/LinkedText';
import { ExactDecimal, distributeExact } from '@/utils/exact-decimal';
import { isMixed, splitNet } from '@/utils/split-postings';
import type { Account } from '@/types/account';
import type { SplitDirection, TransactionType } from '@/types/transaction';
/**
 * SplitTransactionForm Component
 * Task 12 (REQ-SPL-3.2, REQ-SPL-3.3, REQ-SPL-3.4, REQ-SPL-3.5, REQ-SPL-3.7, REQ-SPL-3.8)
 *
 * Renders a list of split entries for a transaction, allowing the user to allocate
 * the parent transaction's amount across multiple categories.
 */
import { Plus, Trash2, AlertCircle, ChevronRight } from 'lucide-react';
import { Trans, useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { NumberInput } from '@/components/ui/NumberInput';
import { SimpleSelect } from '@/components/ui/SimpleSelect';
import { CategorySelect } from '@/components/ui/CategorySelect';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { TagInput } from '@/components/transactions/TagInput';
import { cn } from '@/lib/utils';
import { decimalPlaces } from '@/utils/money';
import { getMonetaryScale } from '@/utils/currency';
import { useId, useRef, useState, type ReactNode } from 'react';
import type { LoanComponent, TransactionSplitRequest } from '@/types/transaction';

const splitField =
  'min-h-11 min-w-0 bg-background/60 shadow-slot hover:border-border-strong md:min-h-10';

interface SplitTransactionFormProps {
  /** The parent transaction total amount */
  totalAmount: number | string;
  statementType?: TransactionType;
  accountId?: number;
  accounts?: Account[];
  /** ISO 4217 currency code, e.g. "EUR" */
  currency: string;
  /** Current list of split lines managed by the parent form */
  splits: TransactionSplitRequest[];
  /** Called whenever the split list changes */
  onChange: (splits: TransactionSplitRequest[]) => void;
  /** Account currency to convert to on save; when different from `currency`, a converted total is shown */
  accountCurrency?: string;
  /** 1 unit of `currency` = `exchangeRate` units of `accountCurrency` (latest rate) */
  exchangeRate?: number | string;
  tagSuggestions?: string[];
  loanPayment?: boolean;
  compact?: boolean;
  renderCategory?: (index: number) => ReactNode;
  /** Reviewed mixed statements may change descriptions, tags and categories, but keep their postings. */
  fixedAmounts?: boolean;
  commitTagsOnBlur?: boolean;
  splitKey?: (index: number) => number;
}

function SplitLineDetails({
  index,
  summary,
  children,
}: {
  index: number;
  summary: string;
  children: ReactNode;
}) {
  const { t } = useTranslation('transactions');
  const [open, setOpen] = useState(false);
  const fields = useRef<HTMLDivElement>(null);
  const id = useId();
  return (
    <div className="review-split-details col-span-full min-w-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-label={t('splitForm.lineDetails', { index: index + 1 })}
        className="text-link inline-flex max-w-full items-center gap-1 py-1 text-xs"
        title={summary || undefined}
        onClick={() => {
          const invalid = fields.current?.querySelector<HTMLInputElement>('input:invalid');
          if (open && invalid) invalid.reportValidity();
          else setOpen(!open);
        }}
      >
        <ChevronRight aria-hidden="true" className={open ? 'size-3 rotate-90' : 'size-3'} />
        <span className="min-w-0 truncate">
          {!open && summary ? summary : t('splitForm.notesAndTags')}
        </span>
      </button>
      <div ref={fields} id={id} hidden={!open} className="col-span-full min-w-0">
        <div className="grid min-w-0 gap-2 pt-1 sm:grid-cols-2">{children}</div>
      </div>
    </div>
  );
}

/**
 * SplitTransactionForm renders an editable list of split entries.
 * Each entry has a category selector, an amount input, an optional description
 * field, and a remove button.  A running total and validation banner are shown
 * so the user always knows how much is left to allocate.
 */
export function SplitTransactionForm({
  totalAmount,
  statementType = 'EXPENSE',
  accountId,
  accounts,
  currency,
  splits,
  onChange,
  accountCurrency,
  exchangeRate,
  tagSuggestions = [],
  loanPayment = false,
  compact = false,
  renderCategory,
  fixedAmounts = false,
  commitTagsOnBlur,
  splitKey,
}: SplitTransactionFormProps) {
  const { t } = useTranslation('transactions');
  const minimumHelpId = useId();
  const decimals = Math.max(
    getMonetaryScale(currency),
    decimalPlaces(totalAmount || 0),
    ...splits.map(split => decimalPlaces(split.amount))
  );
  const splitTotal = splitNet(splits, statementType);
  const mixed = isMixed(splits, statementType);
  const statementSign = mixed && statementType === 'EXPENSE' ? -1 : 1;
  const signedNet = new ExactDecimal(splitTotal).times(statementSign);
  const showTargets = !compact && !loanPayment && accounts != null;
  const exactRemaining = new ExactDecimal(totalAmount || 0).minus(splitTotal);
  const remaining = exactRemaining.toNumber();
  const isValid = exactRemaining.isZero();
  const canDistribute = splits.length >= 2 && !isValid && !mixed;

  // REQ-SPL-1.2: allocate the leftover across lines so the splits sum exactly to the total.
  const handleDistribute = () => {
    const amounts = distributeExact(
      totalAmount || 0,
      splits.map(s => s.amount || 0),
      decimals
    );
    onChange(splits.map((s, i) => ({ ...s, amount: amounts[i] })));
  };

  // Show an ≈ converted total in the account currency when the user is entering splits in a
  // different currency than the account (the amounts themselves are converted on save).
  const showConverted = !!accountCurrency && accountCurrency !== currency && exchangeRate != null;

  // REQ-SPL-3.7: add a new blank split line
  const handleAddSplit = () => {
    onChange([
      ...splits,
      {
        categoryId: undefined,
        // Keep the currency's precision, including satoshis for crypto.
        amount: exactRemaining.gt(0) ? exactRemaining.toFixed() : '0',
        description: undefined,
      },
    ]);
  };

  // REQ-SPL-3.8: remove a split line by index
  const handleRemove = (index: number) => {
    onChange(splits.filter((_, i) => i !== index));
  };

  const replaceLine = (index: number, next: TransactionSplitRequest) =>
    onChange(splits.map((line, i) => (i === index ? next : line)));

  const handleChangeField = <K extends keyof TransactionSplitRequest>(
    index: number,
    field: K,
    value: TransactionSplitRequest[K]
  ) => {
    const updated = splits.map((s, i) => (i === index ? { ...s, [field]: value } : s));
    onChange(updated);
  };

  return (
    <div
      className={
        compact
          ? !fixedAmounts && splits.length > 2
            ? 'review-split-list-many'
            : 'review-split-list'
          : '@container space-y-3'
      }
    >
      {/* Split entry rows */}
      {compact && (
        <div
          aria-hidden="true"
          className="review-split-columns text-xs font-medium text-text-secondary"
        >
          <span>{t('form.category')}</span>
          <span>{t('form.amount')}</span>
        </div>
      )}
      {splits.map((split, index) => {
        const transfer = split.toAccountId != null;
        const target = transfer
          ? accounts?.find(account => account.id === split.toAccountId)
          : undefined;
        const direction = split.direction ?? statementType;
        const changeKind = (kind: string) => {
          const toAccount = kind.startsWith('TRANSFER_');
          const next = kind.replace('TRANSFER_', '') as SplitDirection;
          replaceLine(index, {
            ...split,
            direction: next,
            categoryId: toAccount ? undefined : split.categoryId,
            toAccountId: toAccount ? (split.toAccountId ?? 0) : undefined,
            transferTransactionId: toAccount ? split.transferTransactionId : undefined,
            transferAmount: toAccount ? split.transferAmount : undefined,
          });
        };
        const noteField = (
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <Input
              className={compact ? undefined : splitField}
              value={split.description ?? ''}
              onChange={e => handleChangeField(index, 'description', e.target.value || undefined)}
              placeholder={t('splitForm.notesPlaceholder')}
              maxLength={255}
              aria-label={t('splitForm.descriptionLabel', { index: index + 1 })}
            />
            <LinkedText text={split.description} linksOnly />
          </div>
        );
        const tagField = (
          <TagInput
            commitOnBlur={commitTagsOnBlur}
            value={split.tags ?? []}
            onChange={tags => handleChangeField(index, 'tags', tags)}
            suggestions={tagSuggestions}
            placeholder={t(compact ? 'form.tagsPlaceholder' : 'splitForm.tagsPlaceholder')}
            className={compact ? undefined : `${splitField} px-3`}
            aria-label={t('splitForm.tagsLabel', { index: index + 1 })}
          />
        );
        return (
          <div
            key={splitKey?.(index) ?? index}
            className={
              compact
                ? 'review-split-columns border-b border-border py-1.5'
                : 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-lg border border-border bg-surface p-3'
            }
          >
            <div
              className={
                compact
                  ? 'contents'
                  : 'col-span-full grid min-w-0 grid-cols-1 items-start gap-2 @md:col-span-1 @md:grid-cols-[minmax(11.25rem,2fr)_minmax(0,3fr)]'
              }
            >
              {showTargets && (
                <SimpleSelect
                  className={splitField}
                  aria-label={t('splitForm.kind', { index: index + 1 })}
                  value={transfer ? `TRANSFER_${direction}` : direction}
                  onChange={event => changeKind(event.target.value)}
                >
                  <option value="EXPENSE">{t('splitForm.expense')}</option>
                  <option value="INCOME">{t('splitForm.income')}</option>
                  <option value="TRANSFER_EXPENSE">{t('splitForm.transferOut')}</option>
                  <option value="TRANSFER_INCOME">{t('splitForm.transferIn')}</option>
                </SimpleSelect>
              )}
              <div className={compact || showTargets ? 'min-w-0' : 'col-span-full min-w-0'}>
                {transfer ? (
                  <SimpleSelect
                    className={splitField}
                    aria-label={t('splitForm.otherAccount', { index: index + 1 })}
                    value={split.toAccountId || ''}
                    required
                    onChange={event =>
                      replaceLine(index, {
                        ...split,
                        toAccountId: Number(event.target.value),
                        transferAmount: undefined,
                      })
                    }
                  >
                    <option value="">{t('splitForm.chooseAccount')}</option>
                    {accounts
                      ?.filter(
                        a =>
                          a.id !== accountId && (a.isActive !== false || a.id === split.toAccountId)
                      )
                      .map(account => (
                        <option key={account.id} value={account.id}>
                          {account.name} · {account.currency}
                        </option>
                      ))}
                  </SimpleSelect>
                ) : renderCategory ? (
                  renderCategory(index)
                ) : (
                  <CategorySelect
                    className={compact ? undefined : splitField}
                    aria-label={t('splitForm.categoryLabel', { index: index + 1 })}
                    value={split.categoryId}
                    onValueChange={value => handleChangeField(index, 'categoryId', value)}
                    placeholder={t('splitForm.categoryPlaceholder')}
                    allowNone={true}
                    allowCreateInline
                  />
                )}
              </div>

              {loanPayment && (
                <div className="col-span-full min-w-0">
                  <label
                    className="block text-sm text-text-secondary mb-1"
                    htmlFor={`loan-component-${index}`}
                  >
                    {t('splitForm.loanComponent', { index: index + 1 })}
                  </label>
                  <SimpleSelect
                    id={`loan-component-${index}`}
                    value={split.loanComponent ?? ''}
                    className={splitField}
                    onChange={event =>
                      handleChangeField(
                        index,
                        'loanComponent',
                        (event.target.value || undefined) as LoanComponent | undefined
                      )
                    }
                  >
                    <option value="">{t('splitForm.loanComponents.AUTO')}</option>
                    {(['PRINCIPAL', 'INTEREST', 'INSURANCE', 'FEE', 'OTHER'] as const).map(
                      component => (
                        <option key={component} value={component}>
                          {t(`splitForm.loanComponents.${component}`)}
                        </option>
                      )
                    )}
                  </SimpleSelect>
                </div>
              )}

              <div className="min-w-0">
                {fixedAmounts ? (
                  <span className="font-mono text-sm">
                    <ConvertedAmount
                      amount={new ExactDecimal(split.amount || 0)
                        .times(direction === 'EXPENSE' ? -1 : 1)
                        .toFixed()}
                      currency={currency}
                      inline
                    />
                  </span>
                ) : (
                  <NumberInput
                    calculable
                    value={split.amount === 0 || split.amount === '0' ? '' : String(split.amount)}
                    onChange={val => handleChangeField(index, 'amount', val || '0')}
                    placeholder="0.00"
                    aria-label={t('splitForm.amountLabel', { index: index + 1 })}
                    className={compact ? 'font-mono' : `${splitField} font-mono tabular-nums`}
                    min="0"
                  />
                )}
              </div>

              {!compact && noteField}
              {target && target.currency !== (accountCurrency ?? currency) && (
                <label className="col-span-full grid min-w-0 gap-1 text-sm text-text-secondary [overflow-wrap:anywhere] @md:grid-cols-subgrid @md:items-center @md:gap-2">
                  {t('splitForm.otherAmount', { currency: target.currency, account: target.name })}
                  <NumberInput
                    calculable
                    min="0"
                    className={`${splitField} font-mono tabular-nums`}
                    placeholder="0.00"
                    aria-label={t('splitForm.otherAmount', {
                      currency: target.currency,
                      account: target.name,
                    })}
                    value={String(split.transferAmount ?? '')}
                    onChange={value =>
                      handleChangeField(index, 'transferAmount', value || undefined)
                    }
                  />
                </label>
              )}
            </div>

            {!compact && <div className="min-w-0">{tagField}</div>}
            {/* Remove button */}
            {!fixedAmounts && (!compact || splits.length > 2) && (
              <div
                className={
                  compact
                    ? 'review-split-remove flex justify-end'
                    : 'flex justify-end @md:col-start-2 @md:row-span-2 @md:row-start-1'
                }
              >
                <Button
                  type="button"
                  variant="danger-ghost"
                  size={compact ? 'icon-sm' : 'icon'}
                  onClick={() => handleRemove(index)}
                  aria-label={t('splitForm.removeLabel', { index: index + 1 })}
                  disabled={splits.length <= 2}
                  aria-describedby={splits.length <= 2 ? minimumHelpId : undefined}
                  title={splits.length > 2 ? t('splitForm.removeTitle') : undefined}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            )}
            {compact && (
              <SplitLineDetails
                index={index}
                summary={[split.description, ...(split.tags ?? [])].filter(Boolean).join(' · ')}
              >
                {noteField}
                {tagField}
              </SplitLineDetails>
            )}
          </div>
        );
      })}

      {!fixedAmounts && (
        <div
          className={
            compact
              ? 'flex flex-wrap items-center gap-x-3 py-1'
              : canDistribute
                ? 'grid gap-2 @lg:grid-cols-2'
                : undefined
          }
        >
          <div
            className={
              compact
                ? 'flex items-center gap-1'
                : 'flex items-center rounded-lg outline-1 outline-dashed -outline-offset-1 outline-border hover:outline-primary'
            }
          >
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleAddSplit}
              className={
                compact
                  ? 'px-1 text-primary'
                  : cn(
                      'min-w-0 flex-1 gap-2 self-stretch text-text-secondary hover:text-primary md:min-h-10',
                      splits.length <= 2 && 'pl-12 pr-1 md:pl-10 md:pr-2'
                    )
              }
            >
              <Plus className={compact ? 'mr-2 size-4' : 'size-4'} />
              {t('splitForm.addSplit')}
            </Button>
            {splits.length <= 2 && (
              <HelpTooltip
                text={t('splitForm.removeDisabledTitle')}
                descriptionId={minimumHelpId}
                className={compact ? undefined : 'size-11 md:size-8'}
              />
            )}
          </div>

          {canDistribute && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleDistribute}
              className={
                compact
                  ? 'px-1 text-primary'
                  : 'w-full border border-dashed border-border text-text-secondary hover:border-primary hover:text-primary md:min-h-10'
              }
            >
              {t('splitForm.distribute')}
            </Button>
          )}
        </div>
      )}
      {/* Running total summary — REQ-SPL-3.3, REQ-SPL-3.4 */}
      {compact ? (
        <div
          aria-live="polite"
          className="flex flex-wrap items-baseline justify-between gap-2 bg-surface-elevated rounded px-3 py-2 text-sm"
        >
          <span className="text-text-secondary">
            {t('splitForm.splitTotal')}{' '}
            <span className="font-mono">
              <ConvertedAmount
                amount={
                  fixedAmounts && statementType === 'EXPENSE'
                    ? new ExactDecimal(splitTotal).negated().toFixed()
                    : splitTotal
                }
                currency={currency}
                inline
              />
            </span>
          </span>
          <span className={isValid ? 'text-success font-medium' : 'text-warning font-medium'}>
            {t(
              isValid
                ? 'splitForm.balanced'
                : remaining > 0
                  ? 'splitForm.remaining'
                  : 'splitForm.overBy'
            )}
            {!isValid && (
              <span className="ml-1 font-mono">
                <ConvertedAmount
                  amount={exactRemaining.abs().toFixed()}
                  currency={currency}
                  inline
                />
              </span>
            )}
          </span>
        </div>
      ) : (
        <div className="rounded-lg border border-border bg-surface-elevated p-3 text-sm">
          {mixed && <p className="mb-2 text-xs text-text-secondary">{t('splitForm.mixedHint')}</p>}
          <div className="flex justify-between text-text-secondary">
            <span>{t('splitForm.transactionTotal')}</span>
            <span className="font-mono">
              <ConvertedAmount
                amount={new ExactDecimal(totalAmount || 0).times(statementSign).toFixed()}
                currency={currency}
                inline
              />
            </span>
          </div>
          <div className="flex justify-between text-text-secondary mt-1">
            <span>{t(mixed ? 'splitForm.netTotal' : 'splitForm.splitTotal')}</span>
            <span className="font-mono">
              <ConvertedAmount amount={signedNet.toFixed()} currency={currency} inline />
            </span>
          </div>
          <div
            className={`flex justify-between font-medium mt-1 pt-1 border-t border-border ${
              isValid ? 'text-success' : remaining > 0 ? 'text-warning' : 'text-error'
            }`}
          >
            <span>
              {isValid
                ? t('splitForm.balanced')
                : remaining > 0
                  ? t('splitForm.remaining')
                  : t('splitForm.overBy')}
            </span>
            <span className="font-mono">
              {isValid ? (
                '✓'
              ) : (
                <ConvertedAmount
                  amount={exactRemaining.abs().toFixed()}
                  currency={currency}
                  inline
                />
              )}
            </span>
          </div>
          {showConverted && (
            <div className="mt-1 text-right text-xs text-text-secondary font-mono">
              ≈{' '}
              <ConvertedAmount
                amount={signedNet.times(exchangeRate!).toFixed()}
                currency={accountCurrency}
                inline
              />
            </div>
          )}
        </div>
      )}

      {/* Validation error banner — REQ-SPL-3.5 */}
      {!compact && splits.length > 0 && !isValid && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-error/30 bg-error/5 px-3 py-2 text-sm text-error"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>
            <Trans
              t={t}
              i18nKey={remaining > 0 ? 'splitForm.validation.short' : 'splitForm.validation.over'}
              components={{
                bold: <strong />,
                total: <ConvertedAmount amount={totalAmount} currency={currency} inline />,
                amount: (
                  <ConvertedAmount
                    amount={exactRemaining.abs().toFixed()}
                    currency={currency}
                    inline
                  />
                ),
              }}
            />
          </span>
        </div>
      )}
    </div>
  );
}
